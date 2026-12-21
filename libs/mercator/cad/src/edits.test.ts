import { describe, expect, it } from 'vitest';
import {
  Arc,
  BlockRecord,
  blockModelSpaceName,
  blockPaperSpaceName,
  CadDictionary,
  CadDocument,
  Circle,
  Ellipse,
  Face3D,
  Layer,
  Line,
  LwPolyline,
  LwPolylineVertex,
  Point,
  Polyline3D,
  Spline,
  SplineFlags,
  Ray,
  SortEntitiesTable,
  XLine,
  XY,
  XYZ,
  addEntitiesCommand,
  applyOperations,
  type Operation,
  currentLayer,
  draftEntity,
  EditHistory,
  entityRecordHandles,
  eraseCommand,
  faceCorners,
  HandleSeed,
  NEW_PLACE_BASE,
  newEntitiesCommand,
  numberParts,
  ownersOf,
  polyline3D,
  PartialDocument,
  replaceCommand,
  setFaceCorners,
  toRecords,
  transformEntity,
  translation,
  type Entity,
  type RecordObject,
} from './index';

// Model space with three lines on layer 0, and a layer "Survey" the header names as current; every object has a handle,
// as a read drawing has them. With `ordered`, model space has a draw order that puts the lines back to front.
function drawing(ordered = false): CadDocument {
  const document = new CadDocument();
  const tables = [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports];
  tables.forEach((table, i) => (table.handle = 1 + i));
  const layer0 = new Layer('0');
  layer0.handle = 0x10;
  document.layers.add(layer0);
  const survey = new Layer('Survey');
  survey.handle = 0x12;
  document.layers.add(survey);
  document.header.currentLayerName = 'Survey';
  const model = new BlockRecord(blockModelSpaceName);
  model.handle = 0x11;
  document.blockRecords.add(model);
  for (let i = 0; i < 3; i++) {
    const line = new Line();
    line.handle = 0x20 + i;
    line.startPoint = new XYZ(i * 100, 0, 0);
    line.endPoint = new XYZ(i * 100 + 50, 10, 0);
    line.layer = layer0;
    line.owner = model;
    model.entities.push(line);
  }
  if (ordered) {
    const dictionary = new CadDictionary();
    dictionary.handle = 0x30;
    dictionary.owner = model;
    model.xDictionary = dictionary;
    const table = new SortEntitiesTable();
    table.handle = 0x31;
    table.blockOwner = model;
    dictionary.add('ACAD_SORTENTS', table);
    [...model.entities].reverse().forEach((entity, i) => table.add(entity, 0x40 + i));
  }
  document.header.handleSeed = 0x100;
  return document;
}

const opened = (document: CadDocument) => PartialDocument.open(toRecords(document));
const handlesOf = (entities: readonly Entity[]) => entities.map((entity) => entity.handle.toString(16).toUpperCase());

describe('editing (D12, PRD §5.33)', () => {
  it('adds an entity with the next handle, above everything, on the current layer, and undoes and redoes it', () => {
    const partial = opened(drawing());
    const model = partial.document.modelSpace()!;
    const seed = new HandleSeed(partial.document.header.handleSeed);
    const command = addEntitiesCommand('line', [draftEntity({ kind: 'line', from: [0, 0], to: [10, 20] })], model, currentLayer(partial.document), seed);

    expect(command.operations.map((operation) => [operation.op, operation.handle])).toEqual([['put', '100']]);
    expect(command.inverses).toEqual([{ op: 'remove', handle: '100' }]);
    expect(ownersOf(command)).toEqual(['11']);
    expect(ownersOf({ name: 'undo', operations: command.inverses, inverses: command.operations })).toEqual(['11']);
    const put = command.operations[0];
    expect(put.op === 'put' && put.record['$k']).toBe(NEW_PLACE_BASE + 0x100);
    expect(seed.value).toBe(0x101);

    applyOperations(partial, command.operations);
    expect(handlesOf(model.entities)).toEqual(['20', '21', '22', '100']);
    const line = partial.object('100') as Line;
    expect(line).toBeInstanceOf(Line);
    expect(line.layer?.name).toBe('Survey');
    expect(line.owner).toBe(model);
    expect([line.endPoint.x, line.endPoint.y]).toEqual([10, 20]);

    applyOperations(partial, command.inverses);
    expect(handlesOf(model.entities)).toEqual(['20', '21', '22']);
    expect(partial.object('100')).toBeUndefined();

    applyOperations(partial, command.operations);
    expect(handlesOf(model.entities)).toEqual(['20', '21', '22', '100']);
  });

  it('keeps new entities in creation order, after the imported ones, whatever order they load in', () => {
    const partial = opened(drawing());
    const model = partial.document.modelSpace()!;
    const seed = new HandleSeed(0x100);
    const layer = currentLayer(partial.document);
    const first = addEntitiesCommand('circle', [draftEntity({ kind: 'circle', center: [0, 0], radius: 5 })], model, layer, seed);
    const second = addEntitiesCommand('point', [draftEntity({ kind: 'point', at: [1, 1] })], model, layer, seed);
    applyOperations(partial, second.operations);
    applyOperations(partial, first.operations);
    expect(handlesOf(model.entities)).toEqual(['20', '21', '22', '100', '101']);
  });

  it('raises the handle seed past another tab\'s saved handles, and never lowers it (§5.36)', () => {
    const seed = new HandleSeed(0x100);
    seed.raise(0x180);
    expect(seed.take()).toBe(0x180);
    seed.raise(0x120);
    expect(seed.value).toBe(0x181);
  });

  it('replaces a loaded record with a put, and the inverse puts the record before back', () => {
    const records = toRecords(drawing());
    const partial = PartialDocument.open(records);
    const before = records.records.get('21')!;
    const moved = { ...before, endPoint: { ...(before['endPoint'] as RecordObject), x: 999 } };
    applyOperations(partial, [{ op: 'put', handle: '21', record: moved }]);
    const model = partial.document.modelSpace()!;
    expect(handlesOf(model.entities)).toEqual(['20', '21', '22']);
    expect((partial.object('21') as Line).endPoint.x).toBe(999);
    applyOperations(partial, [{ op: 'put', handle: '21', record: before }]);
    expect((partial.object('21') as Line).endPoint.x).toBe(150);
    expect(model.entities[1]).toBe(partial.object('21'));
  });

  it('replaces many records in one go, and the last put of a record counts', () => {
    const records = toRecords(drawing());
    const partial = PartialDocument.open(records);
    const calls: string[] = [];
    const { load, remove } = partial;
    partial.load = (loaded) => void (calls.push('load'), load.call(partial, loaded));
    partial.remove = (handles) => void (calls.push('remove'), remove.call(partial, handles));
    const puts = ['20', '21', '22'].map((handle): Operation => ({ op: 'put', handle, record: records.records.get(handle)! }));
    applyOperations(partial, puts);
    expect(calls).toEqual(['remove', 'load']);
    const model = partial.document.modelSpace()!;
    expect(handlesOf(model.entities)).toEqual(['20', '21', '22']);

    const before = records.records.get('21')!;
    const at = (x: number): Operation => ({ op: 'put', handle: '21', record: { ...before, endPoint: { ...(before['endPoint'] as RecordObject), x } } });
    applyOperations(partial, [at(1), at(2)]);
    expect((partial.object('21') as Line).endPoint.x).toBe(2);

    calls.length = 0;
    applyOperations(partial, ['20', '21', '22'].map((handle): Operation => ({ op: 'remove', handle })));
    expect(calls).toEqual(['remove']);
    expect(model.entities).toEqual([]);
    applyOperations(partial, [...puts, { op: 'remove', handle: '21' }]);
    expect(handlesOf(model.entities)).toEqual(['20', '22']);
  });

  it('removes an entity from its block record\'s list and from its draw order', () => {
    const partial = opened(drawing(true));
    const model = partial.document.modelSpace()!;
    const table = model.xDictionary!.get('ACAD_SORTENTS') as SortEntitiesTable;
    expect(table.sorters.map((sorter) => sorter.entity.handle)).toEqual([0x22, 0x21, 0x20]);
    partial.remove(['21']);
    expect(handlesOf(model.entities)).toEqual(['20', '22']);
    expect(table.sorters.map((sorter) => sorter.entity.handle)).toEqual([0x22, 0x20]);
    expect(partial.isLoaded('21')).toBe(false);
  });

  it('erases a loaded entity with what travels with it, and the inverse puts back the records it had (§5.37)', () => {
    const document = drawing(true);
    const line = document.modelSpace()!.entities[1];
    const dictionary = new CadDictionary();
    dictionary.handle = 0x50;
    dictionary.owner = line;
    line.xDictionary = dictionary;
    const records = toRecords(document);
    const partial = PartialDocument.open(records);
    const model = partial.document.modelSpace()!;

    expect(entityRecordHandles(partial.object('21') as Entity)).toEqual(['21', '50']);
    expect(entityRecordHandles(partial.object('20') as Entity)).toEqual(['20']);
    const group: [string, RecordObject][] = ['21', '50'].map((handle) => [handle, records.records.get(handle)!]);
    const command = eraseCommand('erase', [group]);
    expect(command.name).toBe('erase');
    expect(command.operations).toEqual([
      { op: 'remove', handle: '21' },
      { op: 'remove', handle: '50' },
    ]);
    expect(command.inverses.map((operation) => [operation.op, operation.handle])).toEqual([
      ['put', '21'],
      ['put', '50'],
    ]);
    expect(ownersOf(command)).toEqual(['11']);

    applyOperations(partial, command.operations);
    expect(handlesOf(model.entities)).toEqual(['20', '22']);
    expect(partial.isLoaded('50')).toBe(false);
    applyOperations(partial, command.inverses);
    expect(handlesOf(model.entities)).toEqual(['20', '21', '22']);
    expect(partial.object('21')!.xDictionary).toBe(partial.object('50'));
    // Back in its draw order, at its place.
    const table = model.xDictionary!.get('ACAD_SORTENTS') as SortEntitiesTable;
    expect(table.sorters.map((sorter) => sorter.entity.handle)).toEqual([0x22, 0x21, 0x20]);
  });

  it('moves a loaded entity at its place, in its draw order, and the inverse puts back what it had (§5.37)', () => {
    const document = drawing(true);
    const records = toRecords(document);
    const partial = PartialDocument.open(records);
    const model = partial.document.modelSpace()!;
    const live = partial.object('21') as Line;
    const group: [string, RecordObject][] = [['21', records.records.get('21')!]];

    // A copy of its own: the document's line is untouched, and the copy refers to the document's layer and block.
    const [copy] = partial.detached(group);
    expect(copy).not.toBe(live);
    expect(copy).toBeInstanceOf(Line);
    expect(copy.handle).toBe(0x21);
    expect((copy as Line).layer).toBe(live.layer);
    expect(copy.owner).toBe(model);
    transformEntity(copy as Entity, translation(0, 5));
    expect(live.startPoint.y).toBe(0);

    const command = replaceCommand('move', [{ records: group, entity: copy as Entity }]);
    expect(command.operations.map((operation) => [operation.op, operation.handle])).toEqual([['put', '21']]);
    const put = command.operations[0];
    expect(put.op === 'put' && put.record['$k']).toBe(records.records.get('21')!['$k']);
    expect(command.inverses).toEqual([{ op: 'put', handle: '21', record: records.records.get('21') }]);

    applyOperations(partial, command.operations);
    expect(handlesOf(model.entities)).toEqual(['20', '21', '22']);
    expect((partial.object('21') as Line).startPoint.y).toBe(5);
    const table = model.xDictionary!.get('ACAD_SORTENTS') as SortEntitiesTable;
    expect(table.sorters.map((sorter) => sorter.entity.handle)).toEqual([0x22, 0x21, 0x20]);
    applyOperations(partial, command.inverses);
    expect((partial.object('21') as Line).startPoint.y).toBe(0);
  });

  it('puts a 3D polyline in the place of a flat one, under its handle, and the inverse takes its corners away again', () => {
    const document = drawing(true);
    const flat = new LwPolyline();
    flat.handle = 0x70;
    flat.layer = document.layers.get('Survey')!;
    flat.owner = document.modelSpace()!;
    flat.vertices = [new LwPolylineVertex(new XY(0, 0)), new LwPolylineVertex(new XY(40, 0))];
    document.modelSpace()!.entities.push(flat);
    const records = toRecords(document);
    const partial = PartialDocument.open(records);
    const model = partial.document.modelSpace()!;
    const group: [string, RecordObject][] = [['70', records.records.get('70')!]];
    const [copy] = partial.detached(group) as LwPolyline[];

    const sloped = polyline3D([new XYZ(0, 0, 5), new XYZ(40, 0, 6)], false);
    sloped.handle = copy.handle;
    sloped.layer = copy.layer;
    sloped.owner = copy.owner;
    numberParts(sloped, new HandleSeed(0x300));
    expect([...sloped.vertices, sloped.seqend!].map((part) => part.handle)).toEqual([0x300, 0x301, 0x302]);
    // A second call leaves the parts that have a handle alone.
    numberParts(sloped, new HandleSeed(0x900));
    expect(sloped.seqend!.handle).toBe(0x302);

    const before = handlesOf(model.entities);
    const command = replaceCommand('corner height', [{ records: group, entity: sloped }]);
    applyOperations(partial, command.operations);
    expect(handlesOf(model.entities)).toEqual(before);
    const stored = partial.object('70') as Polyline3D;
    expect(stored).toBeInstanceOf(Polyline3D);
    expect(stored.layer).toBe(partial.document.layers.get('Survey'));
    expect(stored.vertices.map((vertex) => [vertex.location.x, vertex.location.z])).toEqual([[0, 5], [40, 6]]);
    expect(partial.object('301')).toBeDefined();

    applyOperations(partial, command.inverses);
    expect(handlesOf(model.entities)).toEqual(before);
    expect(partial.object('70')).toBeInstanceOf(LwPolyline);
    expect(partial.object('300')).toBeUndefined();
    expect(partial.object('302')).toBeUndefined();
  });

  it('copies a loaded entity with what travels with it under new handles, above everything (§5.37)', () => {
    const document = drawing();
    const line = document.modelSpace()!.entities[1];
    const dictionary = new CadDictionary();
    dictionary.handle = 0x50;
    dictionary.owner = line;
    line.xDictionary = dictionary;
    const records = toRecords(document);
    const partial = PartialDocument.open(records);
    const model = partial.document.modelSpace()!;
    const seed = new HandleSeed(0x100);
    const group: [string, RecordObject][] = ['21', '50'].map((handle) => [handle, records.records.get(handle)!]);

    const handles = new Map(group.map(([handle]) => [handle, seed.take()]));
    const [copy, copiedDictionary] = partial.detached(group, handles);
    expect(copy.handle).toBe(0x100);
    expect(copiedDictionary.handle).toBe(0x101);
    expect(copy.xDictionary).toBe(copiedDictionary);
    expect(copiedDictionary.owner).toBe(copy);
    transformEntity(copy as Entity, translation(1000, 0));
    const command = newEntitiesCommand('copy', [copy as Entity]);
    expect(command.operations.map((operation) => [operation.op, operation.handle])).toEqual([
      ['put', '100'],
      ['put', '101'],
    ]);
    const put = command.operations[0];
    expect(put.op === 'put' && put.record['$k']).toBe(NEW_PLACE_BASE + 0x100);
    expect(command.inverses).toEqual([
      { op: 'remove', handle: '101' },
      { op: 'remove', handle: '100' },
    ]);

    applyOperations(partial, command.operations);
    expect(handlesOf(model.entities)).toEqual(['20', '21', '22', '100']);
    expect((partial.object('100') as Line).startPoint.x).toBe(1100);
    expect((partial.object('100') as Line).layer?.name).toBe('0');
    expect(partial.object('100')!.xDictionary).toBe(partial.object('101'));
    expect(partial.object('21')!.xDictionary).toBe(partial.object('50'));
  });

  it('one command can edit model space and a paper layout together, and one undo takes both back (PCB S2)', () => {
    // A PCB design's sync puts the board's edit in the schematic edit's command (docs/mercator_pcb_PRD.md D4, S2).
    const document = drawing();
    const paper = new BlockRecord(blockPaperSpaceName);
    paper.handle = 0x13;
    document.blockRecords.add(paper);
    const partial = opened(document);
    const model = partial.document.modelSpace()!;
    const sheet = partial.object('13') as BlockRecord;
    const seed = new HandleSeed(partial.document.header.handleSeed);
    const layer = currentLayer(partial.document);
    const onSheet = addEntitiesCommand('wire', [draftEntity({ kind: 'line', from: [0, 0], to: [10, 0] })], sheet, layer, seed);
    const onBoard = addEntitiesCommand('wire', [draftEntity({ kind: 'line', from: [5, 5], to: [15, 5] })], model, layer, seed);
    const command = {
      name: 'wire',
      operations: [...onSheet.operations, ...onBoard.operations],
      inverses: [...onBoard.inverses, ...onSheet.inverses],
    };
    expect(ownersOf(command).sort()).toEqual(['11', '13']);
    const history = new EditHistory();
    applyOperations(partial, command.operations);
    history.record(command);
    expect(handlesOf(sheet.entities)).toEqual(['100']);
    expect(handlesOf(model.entities)).toEqual(['20', '21', '22', '101']);
    applyOperations(partial, history.undo()!.inverses);
    expect(sheet.entities).toEqual([]);
    expect(handlesOf(model.entities)).toEqual(['20', '21', '22']);
    applyOperations(partial, history.redo()!.operations);
    expect(handlesOf(sheet.entities)).toEqual(['100']);
    expect(handlesOf(model.entities)).toEqual(['20', '21', '22', '101']);
  });

  it('undoes and redoes in order, and a new command clears what was undone', () => {
    const history = new EditHistory();
    const command = (name: string) => ({ name, operations: [], inverses: [] });
    expect(history.undo()).toBeNull();
    expect(history.last).toBeNull();
    history.record(command('line'));
    const circle = command('circle');
    history.record(circle);
    expect(history.last).toBe(circle);
    expect(history.names).toEqual({ undo: 'circle', redo: null });
    expect(history.depth).toBe(2);
    expect(history.undo()?.name).toBe('circle');
    expect(history.names).toEqual({ undo: 'line', redo: 'circle' });
    expect(history.depth).toBe(1);
    expect(history.redo()?.name).toBe('circle');
    expect(history.undo()?.name).toBe('circle');
    history.record(command('arc'));
    expect(history.canRedo).toBe(false);
    expect(history.redo()).toBeNull();
    expect([history.undo()?.name, history.undo()?.name, history.undo()]).toEqual(['arc', 'line', null]);
  });

  it('makes each draft\'s entity', () => {
    const arc = draftEntity({ kind: 'arc', center: [1, 2], radius: 3, start: 0.5, end: 2 }) as Arc;
    expect(arc).toBeInstanceOf(Arc);
    expect([arc.center.x, arc.center.y, arc.radius, arc.startAngle, arc.endAngle]).toEqual([1, 2, 3, 0.5, 2]);
    expect(draftEntity({ kind: 'circle', center: [0, 0], radius: 2 })).toBeInstanceOf(Circle);
    expect(draftEntity({ kind: 'point', at: [4, 5] })).toBeInstanceOf(Point);

    const polyline = draftEntity({ kind: 'polyline', vertices: [[0, 0, 0], [10, 0, 1], [10, 10, 0]], closed: true }) as LwPolyline;
    expect(polyline.isClosed).toBe(true);
    expect(polyline.vertices.map((vertex) => [vertex.location.x, vertex.location.y, vertex.bulge])).toEqual([[0, 0, 0], [10, 0, 1], [10, 10, 0]]);

    const ray = draftEntity({ kind: 'ray', from: [1, 1], direction: [3, 4] }) as Ray;
    expect([ray.direction.x, ray.direction.y]).toEqual([0.6, 0.8]);
    const xline = draftEntity({ kind: 'xline', through: [0, 0], direction: [0, -2] }) as XLine;
    expect([xline.direction.x, xline.direction.y]).toEqual([0, -1]);
    expect(() => draftEntity({ kind: 'ray', from: [0, 0], direction: [0, 0] })).toThrow();
  });

  it('takes the current layer, or layer 0 when the header names none the drawing has', () => {
    const document = drawing();
    expect(currentLayer(document)?.name).toBe('Survey');
    document.header.currentLayerName = 'Gone';
    expect(currentLayer(document)?.name).toBe('0');
  });
});

// Several tabs at work on one drawing (docs/mercator_multi_board_PRD.md §8.2 items 3 and 6).
describe('a tab beside others', () => {
  it('gives handles of its own range, and stores a seed above every handle it knows of', () => {
    const seed = new HandleSeed(0x100);
    seed.range(0x100, 0x103);
    expect([seed.take(), seed.take()]).toEqual([0x100, 0x101]);
    // Another tab saved with handles of a range behind this one's.
    seed.raise(0x9000);
    expect(seed.upcoming).toBe(0x102);
    expect(seed.value).toBe(0x9000);
    expect(seed.state).toEqual({ next: 0x102, end: 0x103, seed: 0x9000 });
    seed.take();
    expect(() => seed.take()).toThrow('This tab has no handles left. Open the drawing again.');
    // The server gives it another one.
    seed.range(0xa000, null);
    expect(seed.take()).toBe(0xa000);
    expect(seed.value).toBe(0xa001);
  });

  it('goes on after another tab\'s handles as long as it has no range', () => {
    const seed = new HandleSeed(0x100);
    seed.raise(0x200);
    expect(seed.take()).toBe(0x200);
    seed.raise(0x150);
    expect(seed.take()).toBe(0x201);
  });

  it('forgets what it did once another tab changed the same record, and keeps it for a list that both add to', () => {
    const history = new EditHistory();
    const line = (n: number): Operation => ({ op: 'put', handle: 'A0', record: { $t: 'Line', $k: n } });
    const layers: Operation = { op: 'put', handle: '3', record: { $t: 'Table' } };
    history.record({ name: 'Line', operations: [layers, line(2)], inverses: [line(1), layers] });
    expect(history.forgetOver([{ op: 'remove', handle: 'B0' }, layers])).toBe(false);
    expect(history.canUndo).toBe(true);
    expect(history.forgetOver([line(3)])).toBe(true);
    expect(history.canUndo).toBe(false);
    expect(history.forgetOver([line(3)])).toBe(false);

    const scale: Operation = { op: 'header', set: { lineTypeScale: 2 }, unset: [] };
    history.record({ name: 'Scale', operations: [scale], inverses: [{ op: 'header', set: {}, unset: ['lineTypeScale'] }] });
    history.undo();
    expect(history.forgetOver([{ op: 'header', set: { pointStyle: 3 }, unset: [] }])).toBe(false);
    expect(history.next?.name).toBe('Scale');
    expect(history.forgetOver([{ op: 'header', set: {}, unset: ['lineTypeScale'] }])).toBe(true);
    expect(history.next).toBeNull();
  });

  it('forgets what puts something on what another tab took away', () => {
    const history = new EditHistory();
    const footprint: Operation = { op: 'put', handle: 'A0', record: { $t: 'Insert', owner: { $h: '50' } } };
    const list: Operation = { op: 'put', handle: '3', record: { $t: 'Table', items: [{ $h: '50' }] } };
    history.record({ name: 'Colour', operations: [list], inverses: [list] });
    history.record({ name: 'Erase', operations: [{ op: 'remove', handle: 'A0' }], inverses: [footprint] });
    // A list names what is gone too, and is joined with the other tab's.
    expect(history.forgetOver([{ op: 'remove', handle: 'B0' }, list])).toBe(false);
    expect(history.depth).toBe(2);
    expect(history.forgetOver([{ op: 'remove', handle: '50' }])).toBe(true);
    expect(history.depth).toBe(0);

    history.record({ name: 'Place', operations: [footprint], inverses: [{ op: 'remove', handle: 'A0' }] });
    history.undo();
    expect(history.forgetOver([{ op: 'remove', handle: '50' }])).toBe(true);
    expect(history.next).toBeNull();
  });

  it('takes a step back out of the history that stopped halfway, and no redo brings it back', () => {
    const history = new EditHistory();
    history.record({ name: 'One', operations: [{ op: 'remove', handle: 'A0' }], inverses: [] });
    history.record({ name: 'Two', operations: [{ op: 'remove', handle: 'A1' }], inverses: [] });
    expect(history.withdraw()?.name).toBe('Two');
    expect([history.last?.name, history.canRedo, history.depth]).toEqual(['One', false, 1]);
  });
});

describe('a 3D face from a draft (3D views PRD D25)', () => {
  const at = ({ x, y, z }: XYZ) => [x, y, z];

  it('has three corners or four', () => {
    const four = draftEntity({ kind: 'face', corners: [[0, 0], [4, 0], [4, 3], [0, 3]] }) as Face3D;
    expect(faceCorners(four).map(at)).toEqual([[0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0]]);
    const three = draftEntity({ kind: 'face', corners: [[0, 0], [4, 0], [4, 3]] }) as Face3D;
    expect(at(three.fourthCorner)).toEqual([4, 3, 0]);
    expect(faceCorners(three)).toHaveLength(3);
  });

  it('stays a triangle when its last corner moves, and keeps a fourth corner that is right above the third', () => {
    const face = draftEntity({ kind: 'face', corners: [[0, 0], [4, 0], [4, 3]] }) as Face3D;
    setFaceCorners(face, [new XYZ(0, 0, 0), new XYZ(4, 0, 0), new XYZ(5, 5, 5)]);
    expect(faceCorners(face)).toHaveLength(3);
    setFaceCorners(face, [new XYZ(0, 0, 0), new XYZ(4, 0, 0), new XYZ(4, 0, 5), new XYZ(4, 0, 6)]);
    expect(faceCorners(face)).toHaveLength(4);
  });
});

describe('an ellipse and a spline from a draft (§5.37, M5d)', () => {
  it('an ellipse keeps its centre, major axis vector, ratio and parameters', () => {
    const ellipse = draftEntity({ kind: 'ellipse', center: [1, 2], major: [4, 0], ratio: 0.5, start: 0, end: 2 * Math.PI });
    expect(ellipse).toBeInstanceOf(Ellipse);
    const e = ellipse as Ellipse;
    expect([e.center.x, e.center.y, e.majorAxisEndPoint.x, e.majorAxisEndPoint.y, e.radiusRatio]).toEqual([1, 2, 4, 0, 0.5]);
    expect([e.startParameter, e.endParameter]).toEqual([0, 2 * Math.PI]);
  });

  it('a spline keeps its fit points and gets cubic control points and clamped knots, as AutoCAD writes it', () => {
    const fit: [number, number][] = [[0, 0], [2, 3], [5, 3.5], [7, 1], [10, 2]];
    const spline = draftEntity({ kind: 'spline', fit, closed: false }) as Spline;
    expect(spline).toBeInstanceOf(Spline);
    expect(spline.degree).toBe(3);
    expect(spline.fitPoints.map((p) => [p.x, p.y])).toEqual(fit);
    expect(spline.controlPoints).toHaveLength(5);
    expect(spline.knots).toHaveLength(9);
    expect(spline.knots.slice(0, 4)).toEqual([0, 0, 0, 0]);
    expect(spline.controlPoints[0].x).toBe(0);
    expect(spline.flags & SplineFlags.Planar).toBe(SplineFlags.Planar);
    expect(spline.flags & SplineFlags.Closed).toBe(0);
  });

  it('a closed spline is flagged closed and periodic, with its control points wrapped', () => {
    const spline = draftEntity({ kind: 'spline', fit: [[0, 0], [4, 0], [4, 4], [0, 4]], closed: true }) as Spline;
    expect(spline.flags & SplineFlags.Closed).toBe(SplineFlags.Closed);
    expect(spline.flags & SplineFlags.Periodic).toBe(SplineFlags.Periodic);
    expect(spline.controlPoints).toHaveLength(7);
    expect(spline.knots).toHaveLength(11);
  });
});
