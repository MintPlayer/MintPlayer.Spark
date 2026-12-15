import { referenceKey, type CadObject, type Entity, type Operation, type PartialDocument, type RecordObject } from '@mintplayer/mercator-cad';
import { DrawContext, EntityMeasurer, ROW_FLOATS } from '@mintplayer/mercator-render';
import { textOptions } from '../fonts/drawing-fonts';
import type { Opened } from '../view.worker';

// A command that replaces a definition (docs/mercator_library_update_PRD.md S4): the block of a symbol, or a linetype. No
// record of what uses it changes, and still every INSERT of the block and every line of the linetype looks different: their
// cells are drawn again, the save names the cells so no older raster over them is shown, and the rasters are drawn again.
//
// Almost every command replaces none, so `replacedDefinitions` only looks at the operations, and nothing else runs then.

/** What a command replaces: blocks by their handles, and whether a linetype is among it. */
export interface ReplacedDefinitions {
  readonly blocks: ReadonlySet<string>;
  readonly lineTypes: boolean;
}

/**
 * The definitions that operations replace, or null when they replace none. Read before they are applied. A block or a
 * linetype the same operations make, or take away, has nothing that uses it yet, or any more; an anonymous block (a layout, a
 * dimension's) is its own entity's.
 */
export function replacedDefinitions(view: Opened, operations: readonly Operation[]): ReplacedDefinitions | null {
  const layouts = new Set(view.layoutOwners);
  const blocks = new Set<string>();
  const removed = new Set<string>();
  let lineTypes = false;
  const replaced = (handle: string | undefined): void => {
    if (handle === undefined || layouts.has(handle) || blocks.has(handle)) return;
    const record = view.builder.record(handle);
    if (record?.$t === 'BlockRecord' && !String(record['name']).startsWith('*')) blocks.add(handle);
  };
  for (const operation of operations) {
    if (operation.op === 'header') continue;
    const { handle } = operation;
    if (operation.op === 'remove') {
      const record = view.builder.record(handle);
      if (record === undefined) continue;
      if (record.$t === 'BlockRecord') removed.add(handle);
      else if (typeof record['$k'] === 'number') replaced(referenceKey(record['owner']));
      continue;
    }
    const { record } = operation;
    if (record.$t === 'BlockRecord') {
      const old = view.builder.record(handle);
      if (old !== undefined && old !== record) replaced(handle);
    } else if (record.$t === 'LineType') {
      const old = view.styleRecords.get(handle);
      if (old !== undefined && old !== record) lineTypes = true;
    } else if (typeof record['$k'] === 'number' || record.$t === 'Block') {
      const owner = referenceKey(record['owner']);
      if (owner !== undefined && !layouts.has(owner) && view.builder.record(handle) !== record) replaced(owner);
    }
  }
  for (const handle of removed) blocks.delete(handle);
  return blocks.size === 0 && !lineTypes ? null : { blocks, lineTypes };
}

/** What draws otherwise than before: blocks, linetypes, and the layers that give a ByLayer shape such a linetype. */
interface Changed {
  readonly blocks: Set<string>;
  readonly lineTypes: Set<string>;
  readonly layers: Set<string>;
}

const nameOf = (record: RecordObject): string => String(record['name'] ?? '').toUpperCase();

/** Whether an entity's record draws something that changed. */
function uses(record: RecordObject, changed: Changed, byLayer: string | undefined): boolean {
  const block = referenceKey(record['block']);
  if (block !== undefined && changed.blocks.has(block)) return true;
  const lineType = referenceKey(record['lineType']);
  if (lineType !== undefined && changed.lineTypes.has(lineType)) return true;
  if (changed.layers.size === 0) return false;
  // An INSERT's layer gives its linetype to what the block has on layer 0.
  const follows = lineType === undefined || lineType === byLayer || record.$t === 'Insert';
  const layer = referenceKey(record['layer']);
  return follows && layer !== undefined && changed.layers.has(layer);
}

const byLayerOf = (view: Opened): string | undefined => [...view.styleRecords].find(([, record]) => record.$t === 'LineType' && nameOf(record) === 'BYLAYER')?.[0];

/** The linetypes whose place in the shader's table, pattern or off-line geometry differs, or whose geometry's block changed. */
function changedLineTypes(view: Opened, before: DrawContext, after: DrawContext, blocks: ReadonlySet<string>): Set<string> {
  const shapes = new Set([...blocks].map((handle) => view.builder.record(handle)).flatMap((record) => (record === undefined ? [] : [nameOf(record)])));
  const changed = new Set<string>();
  const rowOf = (context: DrawContext, index: number): string => context.linetypes.data.subarray(index * ROW_FLOATS, (index + 1) * ROW_FLOATS).join();
  for (const [handle, record] of view.styleRecords) {
    if (record.$t !== 'LineType') continue;
    const name = nameOf(record);
    const [old, now] = [before.linetypes.index(name), after.linetypes.index(name)];
    const [oldShape, shape] = [before.linetypes.shape(old), after.linetypes.shape(now)];
    const same = old === now && rowOf(before, old) === rowOf(after, now) && oldShape?.block === shape?.block && oldShape?.period === shape?.period;
    if (!same || (shape !== undefined && shapes.has(shape.block.toUpperCase()))) changed.add(handle);
  }
  return changed;
}

/** Everything that draws otherwise: what was replaced, the layers of the linetypes, and the blocks that hold a user of any. */
function changedBy(view: Opened, replaced: ReplacedDefinitions, before: DrawContext, after: DrawContext): Changed {
  const lineTypes = changedLineTypes(view, before, after, replaced.blocks);
  const layers = new Set([...view.layerRecords].filter(([, record]) => record.$t === 'Layer' && lineTypes.has(referenceKey(record['lineType']) ?? '')).map(([handle]) => handle));
  const changed: Changed = { blocks: new Set(replaced.blocks), lineTypes, layers };
  const byLayer = byLayerOf(view);
  const layouts = new Set(view.layoutOwners);
  const { head, blocks } = view.builder.currentRecords();
  const inner: [string, RecordObject][] = [];
  for (const records of [head.records, blocks]) {
    for (const [, record] of records) {
      const owner = typeof record['$k'] === 'number' ? referenceKey(record['owner']) : undefined;
      if (owner !== undefined && !layouts.has(owner)) inner.push([owner, record]);
    }
  }
  for (let grew = true; grew; ) {
    grew = false;
    for (const [owner, record] of inner) {
      if (changed.blocks.has(owner) || !uses(record, changed, byLayer)) continue;
      changed.blocks.add(owner);
      grew = true;
    }
  }
  return changed;
}

type Box = readonly [number, number, number, number];

/** How far a changed linetype's geometry stands off its line: within one period (`ShapeSink`), as written. */
function reachOf(view: Opened, changed: Changed, contexts: readonly DrawContext[]): number {
  let reach = 0;
  for (const handle of changed.lineTypes) {
    const record = view.styleRecords.get(handle);
    if (record === undefined) continue;
    for (const { linetypes, lineTypeScale } of contexts) reach = Math.max(reach, (linetypes.shape(linetypes.index(nameOf(record)))?.period ?? 0) * lineTypeScale);
  }
  return reach;
}

/** What the worker draws again: the drawn cells, by number, and the layouts whose edit layer holds a user. */
export interface Redefined {
  readonly cells: ReadonlySet<number>;
  readonly owners: ReadonlySet<string>;
}

const NOTHING: Redefined = { cells: new Set(), owners: new Set() };

/**
 * What uses the replaced definitions, after the operations were applied: the cells and layouts to draw again. `held` is the
 * document as it was before (`CellSceneBuilder.hold`). With `cells` null the edit is this tab's own: every cell of every
 * layout is read, and the saves are told which look different, and where (the box of each user before and after). Else it is
 * another tab's, whose save named the cells, and only those are read.
 */
export async function redefined(
  view: Opened,
  replaced: ReplacedDefinitions,
  held: PartialDocument,
  cells: ReadonlySet<string> | null,
  cellText: (name: string) => Promise<string>,
  atOnce: number,
): Promise<Redefined> {
  const before = new DrawContext(held.document, textOptions());
  const after = new DrawContext(view.builder.entities([]).document, textOptions());
  const changed = changedBy(view, replaced, before, after);
  const handles = [...changed.blocks, ...changed.lineTypes, ...changed.layers];
  if (handles.length === 0) return NOTHING;
  const byLayer = byLayerOf(view);
  const reach = reachOf(view, changed, [before, after]);

  const [measuredBefore, measuredAfter] = [new EntityMeasurer(before), new EntityMeasurer(after)];
  const boxOf = (object: CadObject | undefined, measurer: EntityMeasurer): Box | null => {
    if (object === undefined) return null;
    const entity = object as Entity;
    const { box } = measurer.measure(entity);
    const off = reach * (entity.lineTypeScale > 0 ? entity.lineTypeScale : 1);
    return box === null || off === 0 ? box : [box[0] - off, box[1] - off, box[2] + off, box[3] + off];
  };
  const boxesOf = (handle: string, record: RecordObject): (Box | null)[] => [
    boxOf(held.detached([[handle, record]])[0], measuredBefore),
    boxOf(view.builder.detached([[handle, record]])[0], measuredAfter),
  ];

  // A cell's text tells which cells have a user at all, so only those are parsed, and only the lines that name a changed one.
  const named = new RegExp(`"\\$h":"(?:${handles.join('|')})"`);
  const drawn = new Set<number>();
  const numbers = view.cells.flatMap(({ name }, i) => (view.cellVersions.has(name) && (cells === null || (cells.has(name) && view.drawnCells.has(i))) ? [i] : []));
  for (let from = 0; from < numbers.length; from += atOnce) {
    const batch = numbers.slice(from, from + atOnce);
    const texts = await Promise.all(batch.map((cell) => cellText(view.cells[cell].name)));
    batch.forEach((cell, i) => {
      const { name } = view.cells[cell];
      const boxes: (Box | null)[] = [];
      let found = false;
      for (const line of texts[i].split('\n')) {
        if (!named.test(line)) continue;
        const [handle, record] = JSON.parse(line) as [string, RecordObject];
        // The edit layer stands for what the session changed: it is drawn, and noted, below.
        if (typeof record['$k'] !== 'number' || view.builder.isEdited(handle) || !uses(record, changed, byLayer)) continue;
        found = true;
        if (cells === null) boxes.push(...boxesOf(handle, record));
      }
      if (!found) return;
      if (cells === null) view.saves.redrawn(name, boxes);
      if (view.drawnCells.has(cell)) drawn.add(cell);
    });
  }

  const owners = new Set<string>();
  for (const owner of view.layoutOwners) {
    for (const { handle } of view.builder.placesOf(owner, null)) {
      const record = view.builder.record(handle);
      if (record === undefined || !uses(record, changed, byLayer)) continue;
      owners.add(owner);
      const cell = view.saves.cellOf(handle);
      if (cells !== null || typeof cell !== 'string') continue;
      const boxes = boxesOf(handle, record);
      view.saves.redrawn(cell, boxes);
      // A later erase of it redraws where it stands now.
      view.saves.reshaped(handle, boxes[1] === null ? null : [...boxes[1]]);
    }
  }
  return { cells: drawn, owners };
}
