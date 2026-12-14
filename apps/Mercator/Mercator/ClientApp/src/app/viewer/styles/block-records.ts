import { referenceKey, type ClipboardShape, type CurrentBlock, type Operation, type RecordObject } from '@mintplayer/mercator-cad';
import { HEAD_PLACE, type StylesHost } from './styles-host';

// The records of a block's definition for a command that changes or replaces it (docs/mercator_library_update_PRD.md D1): as the
// drawing has them now, what isn't saved yet included, and each known to the saves by the cell it is in.

/** Where the shapes of a new definition are saved: in a cell of the block's own, each with the records that travel with it. */
export function placeShapes(view: StylesHost['view'], block: string, operations: readonly Operation[]): void {
  const cell = view.saves.cellFor(block, null);
  let own = '';
  for (const operation of operations) {
    if (operation.op !== 'put') continue;
    const { handle } = operation;
    const entity = typeof operation.record['$k'] === 'number';
    if (entity) own = handle;
    view.saves.placed(handle, { cell, entity, primitives: entity ? 1 : 0, box: null, with: entity ? undefined : own });
  }
}

/** The cell each of these shapes is in on the server: those of the blocks are read once, all together. */
async function cellsOf(host: StylesHost, shapes: ReadonlySet<string>): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (shapes.size === 0) return found;
  const layouts = new Set(host.view.layoutOwners);
  for (const cell of host.view.cellVersions.keys()) {
    if (layouts.has(cell.split(':')[0])) continue;
    for (const [handle] of await host.cellRecords(cell)) if (shapes.has(handle)) found.set(handle, cell);
    if (found.size === shapes.size) break;
  }
  return found;
}

/** The blocks as they stand, by their handles. One that is gone, or that the drawing holds only half, is left out. */
export async function currentBlocks(host: StylesHost, handles: Iterable<string>): Promise<Map<string, CurrentBlock>> {
  const { builder, saves } = host.view;
  const blocks = new Map<string, CurrentBlock>();
  for (const handle of handles) {
    const record = builder.record(handle);
    const partOf = (member: string): [string, RecordObject] | null => {
      const key = referenceKey(record?.[member]);
      const part = key === undefined ? undefined : builder.record(key);
      return key === undefined || part === undefined ? null : [key, part];
    };
    const [begin, end] = [partOf('begin'), partOf('end')];
    if (record === undefined || begin === null || end === null) continue;
    blocks.set(handle, { record: [handle, record], begin, end, shapes: builder.blockEntities(handle).map(({ records }) => records) });
  }

  const shapes: ClipboardShape[] = [...blocks.values()].flatMap((block) => block.shapes);
  const cells = await cellsOf(host, new Set(shapes.map(([[handle]]) => handle).filter((handle) => saves.cellOf(handle) === undefined)));
  for (const { record, begin, end } of blocks.values()) for (const [handle] of [record, begin, end]) saves.loaded(handle, HEAD_PLACE);
  for (const records of shapes) {
    const [entity] = records[0];
    const cell = saves.cellOf(entity) ?? cells.get(entity);
    if (cell === undefined) throw new Error(`The shape ${entity} of a block is in no cell.`);
    for (const [handle] of records) saves.loaded(handle, handle === entity ? { cell, entity: true, primitives: 1, box: null } : { cell, entity: false, primitives: 0, box: null, with: entity });
  }
  return blocks;
}
