import {
  addEntitiesCommand,
  BlockRecord,
  blockModelSpaceName,
  CadDocument,
  currentLayer,
  draftEntity,
  Entity,
  HandleSeed,
  Layer,
  Line,
  PartialDocument,
  toRecords,
  travelsWith,
  XYZ,
  type CadRecords,
  type Operation,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { CellSceneBuilder, readCellRecords, type CellRecords } from './cell-scenes';
import { buildScene } from './scene';

// A model space of six lines, every object given a handle as a read drawing has them.
function drawing(): CadDocument {
  const document = new CadDocument();
  const tables = [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports];
  tables.forEach((table, i) => (table.handle = 1 + i));
  const layer0 = new Layer('0');
  layer0.handle = 0x10;
  document.layers.add(layer0);
  const model = new BlockRecord(blockModelSpaceName);
  model.handle = 0x11;
  document.blockRecords.add(model);
  for (let i = 0; i < 6; i++) {
    const line = new Line();
    line.handle = 0x20 + i;
    line.startPoint = new XYZ(i * 100, 0, 0);
    line.endPoint = new XYZ(i * 100 + 50, 10 * (i + 1), 0);
    line.layer = layer0;
    line.owner = model;
    model.entities.push(line);
  }
  return document;
}

// The records as the import stores them: the head, and the entities in two cells by their places, odd and even.
function stored(document: CadDocument) {
  const records = toRecords(document);
  const head = new Map<string, RecordObject>();
  const cells: CellRecords[] = [[], []];
  for (const [handle, record] of records.records) {
    const entity = travelsWith(records.records, handle);
    if (entity === null) head.set(handle, record);
    else cells[(records.records.get(entity)!['$k'] as number) % 2].push([handle, record]);
  }
  return { head: { schema: records.schema, document: records.document, records: head }, cells };
}

const counts = (scene: ReturnType<typeof buildScene>) => [scene.stats.entities, scene.stats.segments];
const keyed = (records: CellRecords, i: number) => ({ key: `cell ${i}`, records });

describe('the scenes of a layout\'s cells (D33, PRD §5.17)', () => {
  it('draws each cell\'s own entities into a scene of its own, which together draw the drawing', () => {
    const document = drawing();
    const { head, cells } = stored(document);
    expect(cells.map((cell) => cell.length)).toEqual([3, 3]);
    const builder = new CellSceneBuilder(head, []);
    const [even, odd] = builder.build(cells.map(keyed));
    expect(counts(even)).toEqual([3, 3]);
    expect(counts(odd)).toEqual([3, 3]);
    // The even cell holds the lines from x = 0, 200 and 400; the odd one those from 100, 300 and 500.
    expect(even.bounds[0]).toBe(0);
    expect(odd.bounds[0]).toBe(100);
    expect(even.stats.segments + odd.stats.segments).toBe(buildScene(document, {}).stats.segments);
  });

  it('draws a cell the same whatever else its batch holds', () => {
    const { head, cells } = stored(drawing());
    const builder = new CellSceneBuilder(head, []);
    const [, inBatch] = builder.build(cells.map(keyed));
    const [alone] = new CellSceneBuilder(head, []).build([keyed(cells[1], 1)]);
    expect(alone.tiles.map((t) => [...t.segments])).toEqual(inBatch.tiles.map((t) => [...t.segments]));
  });

  it('keeps its document between batches, and draws a cell it holds again without loading it twice', () => {
    const { head, cells } = stored(drawing());
    const builder = new CellSceneBuilder(head, []);
    const [first] = builder.build([keyed(cells[0], 0)]);
    const [again, odd] = builder.build([keyed(cells[0], 0), keyed(cells[1], 1)]);
    expect(builder.opened).toBe(1);
    expect(counts(again)).toEqual(counts(first));
    expect(again.tiles.map((t) => [...t.segments])).toEqual(first.tiles.map((t) => [...t.segments]));
    expect(counts(odd)).toEqual([3, 3]);
  });

  it('opens a new document once it holds more records than its limit', () => {
    const { head, cells } = stored(drawing());
    // Each cell holds three records: the second batch passes a limit of four, so the third opens anew.
    const builder = new CellSceneBuilder(head, [], {}, 4);
    builder.build([keyed(cells[0], 0)]);
    builder.build([keyed(cells[1], 1)]);
    expect(builder.opened).toBe(1);
    const [even] = builder.build([keyed(cells[0], 0)]);
    expect(builder.opened).toBe(2);
    expect(counts(even)).toEqual([3, 3]);
  });

  it('reads a cell\'s body as the server stores it', async () => {
    const lines = '["20",{"$t":"Line"}]\n["21",{"$t":"Line"}]\n';
    const gzipped = await new Response(new Blob([lines]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
    expect(await readCellRecords(gzipped)).toEqual([
      ['20', { $t: 'Line' }],
      ['21', { $t: 'Line' }],
    ]);
  });
});

describe('the edit layer (PRD §5.33)', () => {
  // A command that draws a line in model space ("11"), on the current layer, from the builder's document.
  const addLine = (builder: CellSceneBuilder, seed: HandleSeed) => {
    const { document } = builder.entities([]);
    return addEntitiesCommand('line', [draftEntity({ kind: 'line', from: [0, -50], to: [600, -50] })], document.modelSpace()!, currentLayer(document), seed);
  };

  it('draws a command\'s entities apart from the cells, and lets them go on undo', () => {
    const { head, cells } = stored(drawing());
    const builder = new CellSceneBuilder(head, []);
    const command = addLine(builder, new HandleSeed(0x100));
    builder.apply(command.operations);
    expect(builder.editEntities('11').entities.map(([handle]) => handle)).toEqual(['100']);
    const edits = builder.buildEdits('11');
    expect(counts(edits)).toEqual([1, 1]);
    expect(edits.bounds[1]).toBe(-50);
    // The cells draw what they drew before.
    expect(builder.build(cells.map(keyed)).map(counts)).toEqual([
      [3, 3],
      [3, 3],
    ]);
    // Another block record's edit layer is empty.
    expect(counts(builder.buildEdits('12'))).toEqual([0, 0]);

    builder.apply(command.inverses);
    expect(builder.editEntities('11').entities).toEqual([]);
    expect(counts(builder.buildEdits('11'))).toEqual([0, 0]);
    builder.apply(command.operations);
    expect(counts(builder.buildEdits('11'))).toEqual([1, 1]);
  });

  it('keeps the edit layer in a new document, and applies a command before any document is open', () => {
    const { head, cells } = stored(drawing());
    const builder = new CellSceneBuilder(head, [], {}, 4);
    const command = addLine(new CellSceneBuilder(head, []), new HandleSeed(0x100));
    // No batch yet: the builder has no document, and the first it opens loads the edit.
    builder.apply(command.operations);
    builder.build([keyed(cells[0], 0)]);
    builder.build([keyed(cells[1], 1)]);
    builder.build([keyed(cells[0], 0)]);
    expect(builder.opened).toBe(2);
    expect(counts(builder.buildEdits('11'))).toEqual([1, 1]);
  });

  it('draws an edited record of a cell in the edit layer, not in its cell, in every document', () => {
    const { head, cells } = stored(drawing());
    const builder = new CellSceneBuilder(head, [], {}, 4);
    const [handle, before] = cells[0][0];
    const moved = { ...before, endPoint: { ...(before['endPoint'] as RecordObject), y: 999 } };
    builder.apply([{ op: 'put', handle, record: moved }]);
    for (let i = 0; i < 3; i++) {
      const [even] = builder.build([keyed(cells[i % 2], i % 2)]);
      if (i % 2 === 0) expect(counts(even)).toEqual([2, 2]);
      const edits = builder.buildEdits('11');
      expect(counts(edits)).toEqual([1, 1]);
      expect(edits.bounds[3]).toBe(999);
    }
    expect(builder.opened).toBe(2);
  });
});

describe('the head as the session left it (surveying PRD S2)', () => {
  /** The head's record of the one layer table, with a layer put beside the ones it has. */
  const withLayer = (head: CadRecords, name: string, handle: string): Operation[] => {
    const [table, record] = [...head.records].find(([, r]) => r.$t === 'Table' && JSON.stringify(r['byName'] ?? null).includes('"0"'))!;
    const layer = [...head.records].find(([, r]) => r.$t === 'Layer')!;
    const items = record['items'] as RecordObject[];
    const pairs = (record['byName'] as unknown as { $m: [string, number][] }).$m;
    return [
      { op: 'put', handle: table, record: { ...record, items: [...items, { $h: handle }], byName: { $m: [...pairs, [name.toUpperCase(), items.length]] } } as unknown as RecordObject },
      { op: 'put', handle, record: { ...layer[1], name } },
    ];
  };

  it('opens a document beside the builder\'s with the layer a command made, where the head as opened has none', () => {
    const { head, cells } = stored(drawing());
    const builder = new CellSceneBuilder(head, []);
    const [handle, record] = cells[0][0];
    const onNew: RecordObject = { ...record, layer: { $h: '200' } };
    builder.apply([...withLayer(head, 'Survey', '200'), { op: 'put', handle, record: onNew }]);

    const current = builder.currentRecords((key) => key === handle);
    expect(current.head.records.has(handle)).toBe(false);
    const partial = PartialDocument.open(current.head);
    partial.load([[handle, onNew]]);
    expect((partial.object(handle) as Entity).layer?.name).toBe('Survey');
    expect(partial.document.layers.get('Survey')?.handle).toBe(0x200);
    // The head as the drawing was opened is not changed, and has no such layer.
    expect(() => PartialDocument.open(head).load([[handle, onNew]])).toThrow('Record 200 is referred to, but missing.');
  });

  it('keeps a new layer, and a changed header, in the next document it opens itself', () => {
    const { head, cells } = stored(drawing());
    const builder = new CellSceneBuilder(head, [], {}, 4);
    builder.entities([]);
    builder.apply([...withLayer(head, 'Survey', '200'), { op: 'header', set: { lineTypeScale: 7 }, unset: [] }]);
    builder.build([keyed(cells[0], 0)]);
    builder.build([keyed(cells[1], 1)]);
    builder.build([keyed(cells[0], 0)]);
    expect(builder.opened).toBe(2);
    const { document } = builder.entities([]);
    expect(document.layers.get('Survey')?.handle).toBe(0x200);
    expect(document.header.lineTypeScale).toBe(7);
  });

  it('leaves out a block\'s shape a command erased, and takes the one it made', () => {
    const { head, cells } = stored(drawing());
    const [[first, shape], [second]] = cells[0];
    const builder = new CellSceneBuilder(head, cells[0]);
    builder.apply([{ op: 'remove', handle: second }, { op: 'put', handle: first, record: { ...shape, lineTypeScale: 3 } }]);
    const blocks = new Map(builder.currentRecords().blocks);
    expect(blocks.has(second)).toBe(false);
    expect(blocks.get(first)!['lineTypeScale']).toBe(3);
  });
});

describe('a loaded entity\'s records (PRD §5.37)', () => {
  it('gives an entity\'s records from its cell, or the edit layer\'s where a command changed one', () => {
    const { head, cells } = stored(drawing());
    const builder = new CellSceneBuilder(head, []);
    const [handle, record] = cells[1][0];
    const found = builder.entityRecords(handle, keyed(cells[1], 1))!;
    expect(found.records).toEqual([[handle, record]]);
    expect(found.entity).toBeInstanceOf(Line);
    expect(found.entity.handle.toString(16).toUpperCase()).toBe(handle);
    expect(builder.holds('cell 1')).toBe(true);
    expect(builder.holds('cell 0')).toBe(false);
    const moved = { ...record, endPoint: { ...(record['endPoint'] as RecordObject), y: 999 } };
    builder.apply([{ op: 'put', handle, record: moved }]);
    expect(builder.entityRecords(handle, keyed(cells[1], 1))?.records).toEqual([[handle, moved]]);
    expect((builder.entityRecords(handle, null)?.entity as Line).endPoint.y).toBe(999);
    // An entity of the edit layer needs no cell.
    expect(builder.entityRecords(handle, null)?.records).toEqual([[handle, moved]]);
    builder.apply([{ op: 'remove', handle }]);
    expect(builder.entityRecords(handle, keyed(cells[1], 1))).toBeNull();
    // Not in the cell given: none.
    expect(builder.entityRecords(cells[0][0][0], keyed(cells[1], 1))).toBeNull();
  });

  it('gives the records of a block definition\'s entity, which came with the head and is in no cell', () => {
    const { head, cells } = stored(drawing());
    const [[handle, record], [second]] = cells[0];
    const builder = new CellSceneBuilder(head, cells[0]);
    expect(builder.definitionRecords(handle)?.records).toEqual([[handle, record]]);
    // Again, and beside a cell: nothing is loaded twice.
    expect(builder.entityRecords(cells[1][0][0], keyed(cells[1], 1))).not.toBeNull();
    const thick = { ...record, lineTypeScale: 3 };
    builder.apply([{ op: 'put', handle, record: thick }, { op: 'remove', handle: second }]);
    expect(builder.definitionRecords(handle)?.records).toEqual([[handle, thick]]);
    expect(builder.definitionRecords(second)).toBeNull();
  });

  it('draws a cell again without an entity a command erased, and with it after the undo, in the edit layer', () => {
    const { head, cells } = stored(drawing());
    const builder = new CellSceneBuilder(head, []);
    expect(counts(builder.build([keyed(cells[0], 0)])[0])).toEqual([3, 3]);
    const [handle, record] = cells[0][1];
    builder.apply([{ op: 'remove', handle }]);
    expect(counts(builder.build([keyed(cells[0], 0)])[0])).toEqual([2, 2]);
    expect(counts(builder.buildEdits('11'))).toEqual([0, 0]);
    builder.apply([{ op: 'put', handle, record }]);
    expect(counts(builder.build([keyed(cells[0], 0)])[0])).toEqual([2, 2]);
    expect(counts(builder.buildEdits('11'))).toEqual([1, 1]);
  });

  it('copies an entity\'s records out of its document, and gives the entity a command put (M5b)', () => {
    const { head, cells } = stored(drawing());
    const builder = new CellSceneBuilder(head, []);
    const [handle, record] = cells[1][0];
    const found = builder.entityRecords(handle, keyed(cells[1], 1))!;
    const [copy] = builder.detached(found.records);
    expect(copy).not.toBe(found.entity);
    expect(copy).toBeInstanceOf(Line);
    expect(copy.owner).toBe(found.entity.owner);
    const [renumbered] = builder.detached(found.records, new Map([[handle, 0x500]]));
    expect(renumbered.handle).toBe(0x500);
    expect(builder.entity(handle)).toBe(found.entity);
    expect(builder.entity('500')).toBeNull();
    const moved = { ...record, endPoint: { ...(record['endPoint'] as RecordObject), y: 999 } };
    builder.apply([{ op: 'put', handle, record: moved }]);
    expect((builder.entity(handle) as Line).endPoint.y).toBe(999);
    builder.apply([{ op: 'remove', handle }]);
    expect(builder.entity(handle)).toBeNull();
  });
});
