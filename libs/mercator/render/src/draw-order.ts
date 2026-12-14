import { SortEntitiesTable, sortEntitiesTableEntryName, type BlockRecord, type CadDocument, type Entity } from '@mintplayer/mercator-cad';

/**
 * A block's entities in the order AutoCAD draws them (annotation PRD D13): the SORTENTSTABLE of its extension dictionary,
 * which gives an entity a sort handle, and the entities by sort handle, an entity the table doesn't name taking its own
 * handle (AutoCAD's rule), ties in the block's own order. A plot asks for it, so what DRAWORDER put in front is drawn last;
 * the screen draws in tile and pass order and does not.
 *
 * Only a table that is the block's own counts (its `blockOwner`). When a table names an entity twice, the first sorter
 * wins, as the records' draw order does (`records.ts`). `_document` is the document the block is in, for a caller that has it; nothing is read from it yet.
 */
export function entitiesInOrder(block: BlockRecord, _document?: CadDocument): Entity[] {
  const entities = [...block.entities];
  const table = tableOf(block);
  if (table === null || entities.length < 2) return entities;
  const sortHandles = new Map<number, number>();
  for (const sorter of table.sorters) {
    const handle = sorter.entity?.handle ?? 0;
    if (handle !== 0 && !sortHandles.has(handle)) sortHandles.set(handle, sorter.sortHandle);
  }
  if (sortHandles.size === 0) return entities;
  return entities
    .map((entity, position) => ({ entity, position, key: sortHandles.get(entity.handle) ?? entity.handle }))
    .sort((a, b) => a.key - b.key || a.position - b.position)
    .map((item) => item.entity);
}

function tableOf(block: BlockRecord): SortEntitiesTable | null {
  const own = block.xDictionary?.get(sortEntitiesTableEntryName);
  return own instanceof SortEntitiesTable && (own.blockOwner === null || own.blockOwner === block || own.blockOwner.handle === block.handle) ? own : null;
}

/**
 * The entities of block definitions in draw order, for drawing inserts (annotation PRD D13): sorted once per block and kept, but only
 * for a block that has a SORTENTSTABLE; any other block gives its own list. What an edit changes is what the cache is keyed on: the
 * list and the table's sorters are replaced when entities join, leave or are sorted again, so a changed block is sorted again.
 * A context holds one, so a document opened again starts empty.
 */
export class BlockOrders {
  private readonly held = new Map<BlockRecord, { entities: Entity[]; count: number; sorters: unknown; sorterCount: number; ordered: Entity[] }>();

  of(block: BlockRecord): readonly Entity[] {
    const table = tableOf(block);
    if (table === null) return block.entities;
    const found = this.held.get(block);
    if (found !== undefined && found.entities === block.entities && found.count === block.entities.length && found.sorters === table.sorters && found.sorterCount === table.sorters.length) {
      return found.ordered;
    }
    const ordered = entitiesInOrder(block);
    this.held.set(block, { entities: block.entities, count: block.entities.length, sorters: table.sorters, sorterCount: table.sorters.length, ordered });
    return ordered;
  }
}
