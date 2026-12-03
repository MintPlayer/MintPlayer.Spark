import { BlockRecord, blockModelSpaceName, CadDictionary, CadDocument, Layer, Line, toRecords, travelsWith, XYZ, type RecordObject } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { CellSceneBuilder, type CellRecords } from './cell-scenes';

// Hidden objects (PRD §5.41): a cell is drawn again without them, and they are not among the entities the snaps take.

function stored() {
  const document = new CadDocument();
  const tables = [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports];
  tables.forEach((table, i) => (table.handle = 1 + i));
  const layer0 = new Layer('0');
  layer0.handle = 0x10;
  document.layers.add(layer0);
  const model = new BlockRecord(blockModelSpaceName);
  model.handle = 0x11;
  document.blockRecords.add(model);
  for (let i = 0; i < 4; i++) {
    const line = new Line();
    line.handle = 0x20 + i;
    line.startPoint = new XYZ(i * 100, 0, 0);
    line.endPoint = new XYZ(i * 100 + 50, 10, 0);
    line.layer = layer0;
    line.owner = model;
    model.entities.push(line);
  }
  const root = new CadDictionary();
  root.handle = 0x50;
  document.rootDictionary = root;
  const records = toRecords(document);
  const head = new Map<string, RecordObject>();
  const cell: CellRecords = [];
  for (const [handle, record] of records.records) {
    if (travelsWith(records.records, handle) === null) head.set(handle, record);
    else cell.push([handle, record]);
  }
  return { head: { schema: records.schema, document: records.document, records: head }, cell };
}

describe('hidden objects in the cell scenes (§5.41)', () => {
  it('draws a cell again without the hidden entities, and lists the rest for the snaps', () => {
    const { head, cell } = stored();
    const builder = new CellSceneBuilder(head, []);
    const cells = [{ key: 'a', records: cell }];
    expect(builder.build(cells)[0].stats.entities).toBe(4);

    builder.hidden = (handle) => handle === '21' || handle === '22';
    expect(builder.build(cells)[0].stats.entities).toBe(2);
    expect(builder.entities(cells).entities[0].map(([handle]) => handle)).toEqual(['20', '23']);

    builder.hidden = () => false;
    expect(builder.build(cells)[0].stats.entities).toBe(4);
  });

  it('leaves them out of the edit layer too', () => {
    const { head, cell } = stored();
    const builder = new CellSceneBuilder(head, []);
    const record = cell.find(([handle]) => handle === '20')![1];
    builder.apply([{ op: 'put', handle: '20', record: { ...record, $k: 2 ** 40 } }]);
    expect(builder.editEntities('11').entities.map(([handle]) => handle)).toEqual(['20']);
    builder.hidden = (handle) => handle === '20';
    expect(builder.editEntities('11').entities).toEqual([]);
  });

  it('gives the places of an owner\'s entities as they stand, the edit layer\'s over the cell\'s', () => {
    const { head, cell } = stored();
    const builder = new CellSceneBuilder(head, []);
    const record = cell.find(([handle]) => handle === '20')![1];
    builder.apply([{ op: 'put', handle: '20', record: { ...record, $k: 7.5 } }]);
    const places = builder.placesOf('11', cell);
    expect(places.find((p) => p.handle === '20')?.place).toBe(7.5);
    expect(places.map((p) => p.handle).sort()).toEqual(['20', '21', '22', '23']);
    // A hidden entity keeps its place: a draw order is not a view.
    builder.hidden = () => true;
    expect(builder.placesOf('11', cell)).toHaveLength(4);
  });

  it('opens a new document with a head record the edit layer changed, as it does with the entities', () => {
    const { head, cell } = stored();
    const builder = new CellSceneBuilder(head, [], {}, 0);
    const cells = [{ key: 'a', records: cell }];
    builder.build(cells);
    const root = head.records.get('50')!;
    builder.apply([{ op: 'put', handle: '50', record: { ...root, name: 'Root' } }]);
    expect(builder.build(cells)[0].stats.entities).toBe(4);
    expect(builder.opened).toBe(2);
  });
});
