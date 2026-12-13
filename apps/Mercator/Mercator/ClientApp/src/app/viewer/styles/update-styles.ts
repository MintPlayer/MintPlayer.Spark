import {
  blockCreateCommand,
  lineTypeCreateCommand,
  ownersOf,
  type BlockSpec,
  type Command,
  type Operation,
  type RecordObject,
  type RecordValue,
} from '@mintplayer/mercator-cad';
import { applyItems, staleItems, styleItems, type StyleDrawingData, type TargetDefinition } from '@mintplayer/mercator-snap';
import { shapeSpec, sourceOf, symbolSpec } from './styles-apply';
import { emptyCommand, HEAD_PLACE, hexOf, joined, type StylesHost } from './styles-host';
import type { LibraryUse } from './style-uses';

// Update from library (styles PRD D25): the copies in the drawing are older than their source; the user asks, and each is
// replaced under its own name, IN PLACE: its handle stays, so INSERTs and the linetype references keep working. It never
// happens by itself.

const targetsOf = (host: StylesHost): TargetDefinition[] => {
  const { document } = host.view.builder.entities([]);
  return [...document.blockRecords.entries(), ...document.lineTypes.entries()].map((o) => ({ name: o.name, source: sourceOf(o) }));
};

/** Which copies in the drawing are out of date: answered to the page, which offers "update from library" (D25). */
export function staleStyles(host: StylesHost, request: { seq: number; drawings: StyleDrawingData[] }): void {
  host.post({ type: 'staleStyles', seq: request.seq, stale: staleItems(targetsOf(host), request.drawings) });
}

// The records of a scratch table, so a builder can be asked for a record without adding it to a real table.
const SCRATCH: [string, RecordObject] = ['SCRATCH', { $t: 'Table', byName: { $m: [] }, items: [] } as unknown as RecordObject];

/** A value with the `$h` references in `map` rewritten. */
function remap(value: RecordValue, map: ReadonlyMap<string, string>): RecordValue {
  if (Array.isArray(value)) return value.map((item) => remap(item, map));
  if (value === null || typeof value !== 'object') return value;
  const copy: { [key: string]: RecordValue } = {};
  for (const [key, member] of Object.entries(value)) copy[key] = key === '$h' && typeof member === 'string' && map.has(member) ? map.get(member)! : remap(member, map);
  return copy;
}

/** The block's shape records in the block cells: the entity records and what travels with them, by owner. */
async function shapesOf(host: StylesHost, block: string): Promise<{ handle: string; record: RecordObject; cell: string }[]> {
  const view = host.view;
  const layouts = new Set(view.layoutOwners);
  const found: { handle: string; record: RecordObject; cell: string }[] = [];
  for (const cell of view.cellVersions.keys()) {
    if (layouts.has(cell.split(':')[0])) continue;
    for (const [handle, record] of await host.cellRecords(cell)) {
      const owner = record['owner'] as { $h?: string } | undefined;
      if (owner?.$h === block && typeof record['$k'] === 'number') found.push({ handle, record, cell });
    }
  }
  return found;
}

/** Replaces a block's definition by a spec, keeping the block's, BLOCK's and ENDBLK's handles. */
async function updateBlock(host: StylesHost, name: string, existing: { handle: number; begin: number; end: number }, spec: BlockSpec, source: Readonly<Record<string, string | number | boolean>>): Promise<Command> {
  const view = host.view;
  let fake = 0x7fff0000;
  const made = blockCreateCommand(name, SCRATCH, spec, () => fake++, source, view.styles.appIds);
  if ('refused' in made) return emptyCommand(name);
  const block = hexOf(existing.handle);
  const map = new Map<string, string>([
    [hexOf(0x7fff0000), block],
    [hexOf(0x7fff0001), hexOf(existing.begin)],
    [hexOf(0x7fff0002), hexOf(existing.end)],
  ]);
  const [, record, begin, end, ...shapes] = made.operations;
  const operations: Operation[] = [];
  const inverses: Operation[] = [];
  // The head's three records keep their handles: only what they say changes.
  for (const operation of [record, begin, end]) {
    if (operation.op !== 'put') continue;
    const real = map.get(operation.handle)!;
    const old = view.head.records.get(real);
    view.saves.loaded(real, HEAD_PLACE);
    operations.push({ op: 'put', handle: real, record: remap(operation.record, map) as RecordObject });
    if (old !== undefined) inverses.unshift({ op: 'put', handle: real, record: old });
  }
  // The old shapes go, and the new ones take their handles from the seed.
  for (const old of await shapesOf(host, block)) {
    view.saves.loaded(old.handle, { cell: old.cell, entity: typeof old.record['$k'] === 'number', primitives: 1, box: null });
    operations.push({ op: 'remove', handle: old.handle });
    inverses.unshift({ op: 'put', handle: old.handle, record: old.record });
  }
  const cell = view.saves.cellFor(block, null);
  for (const operation of shapes) {
    if (operation.op !== 'put') continue;
    map.set(operation.handle, hexOf(view.seed.take()));
  }
  let own = '';
  for (const operation of shapes) {
    if (operation.op !== 'put') continue;
    const real = map.get(operation.handle)!;
    const entity = typeof operation.record['$k'] === 'number';
    if (entity) own = real;
    view.saves.placed(real, { cell, entity, primitives: entity ? 1 : 0, box: null, with: entity ? undefined : own });
    operations.push({ op: 'put', handle: real, record: remap(operation.record, map) as RecordObject });
    inverses.unshift({ op: 'remove', handle: real });
  }
  return { name, operations, inverses };
}

/** Replaces the out-of-date copies of the library's items, as one command. */
export async function updateStyles(host: StylesHost, request: { name: string; library: LibraryUse[] }): Promise<void> {
  const started = performance.now();
  const view = host.view;
  const { name } = request;
  const { document } = view.builder.entities([]);
  const scale = view.styles.scale;
  const layer0 = [...view.layerRecords].find(([, record]) => record.$t === 'Layer' && record['name'] === '0');
  const byBlock = [...view.styleRecords].find(([, record]) => record.$t === 'LineType' && String(record['name']).toUpperCase() === 'BYBLOCK');
  if (layer0 === undefined) {
    await host.applyEdit([], [], started);
    return;
  }
  let command = emptyCommand(name);
  const targets = targetsOf(host);
  for (const use of request.library) {
    const items = styleItems(use.drawing).filter((item) => item.invalid === null);
    const { replace } = applyItems(items, use.drawing, targets, scale, 'update');
    for (const plan of replace) {
      if (plan.kind === 'symbol') {
        const block = document.blockRecords.get(plan.block.name);
        if (block === null) continue;
        const item = items.find((i) => i.layer === plan.block.data['layer']);
        const records = item === undefined ? [] : item.shapes.map((shape) => use.records[shape.handle]);
        command = joined(command, await updateBlock(host, name, { handle: block.handle, begin: block.begin.handle, end: block.end.handle }, symbolSpec(plan.block, records, layer0[0], byBlock?.[0] ?? null, view.styles.appIds), plan.block.data));
      } else if (plan.kind === 'lineStyle') {
        const lt = plan.lineType;
        const existing = document.lineTypes.get(lt.name);
        if (existing === null) continue;
        const made = lineTypeCreateCommand(name, SCRATCH, { name: lt.name, description: lt.name, elements: lt.elements.map((length) => ({ kind: 'dash' as const, length })) }, 0x7ffffffe, new Map(), lt.data, view.styles.appIds);
        const put = 'refused' in made ? undefined : made.operations[1];
        if (put === undefined || put.op !== 'put') continue;
        const real = hexOf(existing.handle);
        const old = view.styleRecords.get(real);
        view.saves.loaded(real, HEAD_PLACE);
        command = joined(command, { name, operations: [{ op: 'put', handle: real, record: { ...put.record, owner: old?.['owner'] ?? put.record['owner'] } as RecordObject }], inverses: old === undefined ? [] : [{ op: 'put', handle: real, record: old }] });
        if (lt.shape !== null) {
          const shape = document.blockRecords.get(lt.shape.name);
          const k = typeof lt.data['printScale'] === 'number' ? scale / 1000 : 1;
          if (shape !== null) command = joined(command, await updateBlock(host, name, { handle: shape.handle, begin: shape.begin.handle, end: shape.end.handle }, shapeSpec(lt.shape, k, layer0[0], byBlock?.[0] ?? null), lt.shape.data));
        }
      }
    }
  }
  if (command.operations.length === 0) {
    await host.applyEdit([], [], started);
    return;
  }
  command = host.recorded(command);
  await host.applyEdit(command.operations, ownersOf(command), started);
}
