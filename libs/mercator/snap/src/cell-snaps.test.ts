import { Arc, BlockRecord, blockModelSpaceName, CadDocument, Circle, Entity, Insert, Layer, Line, Point, XYZ } from '@mintplayer/mercator-cad';
import { DrawContext, type LayerState } from '@mintplayer/mercator-render';
import { CellSnaps, layerFilter, packSnaps, SnapCellSet, snapCells } from './cell-snaps';
import { EntityGeometry } from './primitives';
import { SnapIndex, type SnapKind } from './snap-index';

const X = 150_000;
const Y = 170_000;
const only = (...kinds: SnapKind[]) => ({ kinds: new Set(kinds) });

function line(x0: number, y0: number, x1: number, y1: number): Line {
  const line = new Line();
  line.startPoint = new XYZ(x0, y0, 0);
  line.endPoint = new XYZ(x1, y1, 0);
  return line;
}

/** Two crossing lines, a circle, an arc and a survey point on layer 0; a line on "Kadaster"; an INSERT on "Kader". */
function drawing() {
  const document = new CadDocument();
  const layers = ['0', 'Kadaster', 'Kader'].map((name) => {
    const layer = new Layer(name);
    document.layers.add(layer);
    return layer;
  });
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const block = new BlockRecord('PAAL');
  document.blockRecords.add(block);
  const post = line(-1, 0, 1, 0);
  post.layer = layers[1];
  post.owner = block;
  block.entities.push(post);

  const circle = new Circle();
  circle.center = new XYZ(X + 20, Y, 0);
  circle.radius = 2;
  const arc = new Arc();
  arc.center = new XYZ(X + 30, Y, 0);
  arc.radius = 3;
  arc.startAngle = 0;
  arc.endAngle = Math.PI / 2;
  const point = new Point();
  point.location = new XYZ(X + 40, Y, 0);
  const insert = new Insert();
  insert.block = block;
  insert.insertPoint = new XYZ(X + 60, Y, 0);
  const entities: [string, Entity, Layer][] = [
    ['1', line(X, Y, X + 12, Y), layers[0]],
    ['2', line(X + 5, Y - 5, X + 5, Y + 3), layers[0]],
    ['3', circle, layers[0]],
    ['4', arc, layers[0]],
    ['5', point, layers[0]],
    ['6', line(X + 50, Y, X + 52, Y), layers[1]],
    ['7', insert, layers[2]],
  ];
  for (const [, entity, layer] of entities) {
    entity.layer = layer;
    entity.owner = model;
    model.entities.push(entity);
  }
  const context = new DrawContext(document);
  const pairs = entities.map(([id, entity]) => [id, entity] as [string, Entity]);
  return { context, pairs, index: new SnapIndex(new EntityGeometry(context), pairs), geometry: new EntityGeometry(context, 'all') };
}

const states = (hidden: Partial<Record<number, Partial<LayerState>>> = {}): LayerState[] =>
  [0, 1, 2].map((i) => ({ name: `${i}`, rgb: [255, 255, 255], on: true, frozen: false, locked: false, ...hidden[i] }));

describe('a cell\'s snaps (PRD §5.24)', () => {
  const { pairs, index, geometry } = drawing();
  const cell = new CellSnaps(packSnaps(geometry, pairs));

  it('snaps as the whole drawing\'s index does, from the snaps packed in doubles', () => {
    const queries: [number, number, ReturnType<typeof only> | object][] = [
      [X + 0.03, Y + 0.02, {}],
      [X + 6.03, Y + 0.02, {}],
      [X + 5.04, Y + 0.03, {}],
      [X + 22.05, Y + 0.3, only('center')],
      [X + 30.02, Y + 3.01, only('quadrant')],
      [X + 40.05, Y, {}],
      [X + 22.05, Y, only('nearest')],
      [X + 60.01, Y + 0.01, only('insertion')],
      [X + 59.02, Y, only('endpoint')],
      [X + 7.02, Y + 0.05, { kinds: new Set(['perpendicular']), from: [X + 7, Y + 3] }],
    ];
    for (const [x, y, options] of queries) {
      const expected = index.snap([x, y], 0.1, options);
      expect(expected).not.toBeNull();
      expect(snapCells([cell], [x, y], 0.1, options)).toEqual(expected);
    }
    expect(cell.bytes).toBeGreaterThan(0);
  });

  it('finds an intersection of two entities in different cells', () => {
    const a = new CellSnaps(packSnaps(geometry, pairs.filter(([id]) => id === '1')));
    const b = new CellSnaps(packSnaps(geometry, pairs.filter(([id]) => id === '2')));
    const result = snapCells([a, b], [X + 5.04, Y + 0.03], 0.1);
    expect(result).toMatchObject({ kind: 'intersection', point: [X + 5, Y] });
    expect([...result!.ids].sort()).toEqual(['1', '2']);
  });

  it('leaves out what the session\'s layer state hides: an own layer off or frozen, a top-level layer frozen', () => {
    expect(snapCells([cell], [X + 50.01, Y], 0.1, only('endpoint'), layerFilter(states()))?.ids).toEqual(['6']);
    expect(snapCells([cell], [X + 50.01, Y], 0.1, only('endpoint'), layerFilter(states({ 1: { on: false } })))).toBeNull();
    expect(snapCells([cell], [X + 50.01, Y], 0.1, only('endpoint'), layerFilter(states({ 1: { frozen: true } })))).toBeNull();
    // The INSERT's post is on "Kadaster", under "Kader": "Kader" off leaves it, "Kader" frozen hides it, as AutoCAD (a
    // block's layer-0 entities take the INSERT's layer, so they would go with "Kader" off as well).
    expect(snapCells([cell], [X + 59.02, Y], 0.1, only('endpoint'), layerFilter(states({ 2: { on: false } })))?.ids).toEqual(['7']);
    expect(snapCells([cell], [X + 59.02, Y], 0.1, only('endpoint'), layerFilter(states({ 2: { frozen: true } })))).toBeNull();
  });
});

describe('the page\'s cells\' snaps (PRD §5.24)', () => {
  const { pairs, geometry } = drawing();
  const packed = (...ids: string[]) => packSnaps(geometry, pairs.filter(([id]) => ids.includes(id)));

  it('asks once for each drawn cell it lacks, and again after a failure', () => {
    const set = new SnapCellSet();
    expect(set.ask([3, 4, 5])).toEqual([3, 4, 5]);
    expect(set.ask([3, 4, 5, 6])).toEqual([6]);
    set.add(3, packed('1'));
    expect(set.ask([3, 4])).toEqual([]);
    set.failed();
    expect(set.ask([3, 4, 5, 6])).toEqual([4, 5, 6]);
  });

  it('snaps only among the cells the frame draws as vectors, and lets go of what the view no longer holds', () => {
    const set = new SnapCellSet();
    set.add(3, packed('1'));
    set.add(4, packed('2'));
    expect(set.snap([X + 5.04, Y + 0.03], 0.1, {}, [3, 4])?.kind).toBe('intersection');
    // Cell 4 shows as a raster now: its entity does not snap (D18), and the intersection goes with it.
    expect(set.snap([X + 5.04, Y + 0.03], 0.1, {}, [3])?.kind).toBe('nearest');
    const bytes = set.bytes;
    set.retain((cell) => cell === 4);
    expect(set.bytes).toBeLessThan(bytes);
    expect(set.snap([X + 0.03, Y], 0.1, {}, [3, 4])).toBeNull();
    expect(set.ask([3])).toEqual([3]);
    set.clear();
    expect(set.bytes).toBe(0);
  });

  it('snaps to the layout\'s edit layer everywhere, over rasters too, and keeps it after the tool (PRD §5.33)', () => {
    const set = new SnapCellSet();
    set.add(3, packed('1'));
    set.setEdits('1F', packed('2'));
    const cursor: [number, number] = [X + 5.04, Y + 0.03];
    // Cell 3 shows as a raster: only the edit layer snaps.
    expect(set.snap(cursor, 0.1, {}, [], undefined, '1F')?.kind).toBe('nearest');
    expect(set.snap(cursor, 0.1, {}, [], undefined, '22')).toBeNull();
    expect(set.snap(cursor, 0.1, {}, [])).toBeNull();
    // Drawn as vectors, the cell's line and the edit's cross.
    expect(set.snap(cursor, 0.1, {}, [3], undefined, '1F')?.kind).toBe('intersection');
    // The worker sends the edit layer on each edit, not when asked: ending a tool keeps it.
    set.clear();
    expect(set.bytes).toBeGreaterThan(0);
    expect(set.snap(cursor, 0.1, {}, [], undefined, '1F')?.kind).toBe('nearest');
    set.setEdits('1F', null);
    expect(set.bytes).toBe(0);
    expect(set.snap(cursor, 0.1, {}, [], undefined, '1F')).toBeNull();
  });
});
