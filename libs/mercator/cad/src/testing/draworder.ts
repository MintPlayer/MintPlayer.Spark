import { BlockRecord, CadDictionary, CadDocument, SortEntitiesTable, Sorter } from '../index';

/**
 * Gives model space a draw order (D33): a SORTENTSTABLE in its extension dictionary that puts its entities back to
 * front, with sort handles of their own. With `odd`, two sorters that cannot travel with an entity are added: a second
 * one naming model space's first entity (the earlier of the two is the one that travels), and one naming an entity of
 * another block. Null when the drawing lacks model space entities or another block with entities.
 */
export function addDrawOrder(document: CadDocument, odd: boolean): SortEntitiesTable | null {
  const model = document.modelSpace();
  const other = document.blockRecords.entries().find((record: BlockRecord) => record !== model && record.entities.length > 0);
  if (model === null || other === undefined || model.entities.length < 3) return null;
  let next = Math.max(document.header.handleSeed, 0x10000);
  let dictionary = model.xDictionary;
  if (dictionary === null) {
    dictionary = new CadDictionary();
    dictionary.handle = next++;
    dictionary.owner = model;
    model.xDictionary = dictionary;
  }
  const table = new SortEntitiesTable();
  table.handle = next++;
  table.blockOwner = model;
  dictionary.add('ACAD_SORTENTS', table);
  [...model.entities].reverse().forEach((entity, i) => table.add(entity, next + i));
  if (odd) {
    table.sorters.splice(1, 0, new Sorter(model.entities[0], next + model.entities.length));
    table.sorters.splice(3, 0, new Sorter(other.entities[0], next + model.entities.length + 1));
  }
  document.header.handleSeed = next + model.entities.length + 2;
  return table;
}
