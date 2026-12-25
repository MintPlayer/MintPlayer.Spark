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
  [0, 1, 2].map((i) => ({ name: `${i}`, rgb: [255, 255, 255], mode: 'edit' as const, ...hidden[i] }));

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

  it('takes a drawn corner before the points of a cloud, however many are nearer, and such a point where nothing is drawn (3D views PRD D45)', () => {
    const { pairs, geometry } = drawing();
    // Layer 1 has a cloud: 900 points within 3 cm of the end of line 1, and one alone.
    const kadaster = pairs.find(([id]) => id === '6')![1].layer;
    const cloud = Array.from({ length: 900 }, (_, i) => [X + ((i % 30) - 15) * 0.002, Y + (Math.floor(i / 30) - 15) * 0.002]);
    const points = [...cloud, [X + 8, Y + 0.05]].map(([x, y], i): [string, Entity] => [`p${i}`, Object.assign(new Point(), { location: new XYZ(x, y, 0), layer: kadaster })]);
    const cells = [new CellSnaps(packSnaps(geometry, [...pairs, ...points]))];
    const filter = layerFilter(states({ 1: { mode: 'snap', under: true } }), 'snap');
    const snap = (x: number, y: number, radius = 0.1) => snapCells(cells, [x, y], radius, {}, filter);
    // At this place 256 points are nearer than the corner is.
    expect(snap(X + 0.02, Y + 0.02)).toMatchObject({ kind: 'endpoint', ids: ['1'] });
    // Beside a line, a point of the cloud goes before a mere place on that line.
    expect(snap(X + 8.01, Y + 0.04)).toMatchObject({ kind: 'node', ids: ['p900'] });
    expect(snap(X + 9.01, Y + 0.04)).toMatchObject({ kind: 'nearest', ids: ['1'] });
    // Hidden, they are not there at all.
    const hidden = layerFilter(states({ 1: { mode: 'hidden', under: true } }), 'snap');
    expect(snapCells(cells, [X + 8.01, Y + 0.04], 0.1, {}, hidden)).toMatchObject({ kind: 'nearest' });
  });

  it('finds an intersection of two entities in different cells', () => {
    const a = new CellSnaps(packSnaps(geometry, pairs.filter(([id]) => id === '1')));
    const b = new CellSnaps(packSnaps(geometry, pairs.filter(([id]) => id === '2')));
    const result = snapCells([a, b], [X + 5.04, Y + 0.03], 0.1);
    expect(result).toMatchObject({ kind: 'intersection', point: [X + 5, Y] });
    expect([...result!.ids].sort()).toEqual(['1', '2']);
  });

  it('snaps on Edit and Snap layers, and not on Frozen or Hidden ones (styles PRD D43)', () => {
    const at = (mode: LayerState['mode']) => snapCells([cell], [X + 50.01, Y], 0.1, only('endpoint'), layerFilter(states({ 1: { mode } }), 'snap'))?.ids ?? null;
    expect(at('edit')).toEqual(['6']);
    expect(at('snap')).toEqual(['6']);
    expect(at('frozen')).toBeNull();
    expect(at('hidden')).toBeNull();
    // The INSERT's post is on "Kadaster", under "Kader": the top-level layer decides too, as AutoCAD (a block's layer-0
    // entities take the INSERT's layer).
    const post = (mode: LayerState['mode']) => snapCells([cell], [X + 59.02, Y], 0.1, only('endpoint'), layerFilter(states({ 2: { mode } }), 'snap'))?.ids ?? null;
    expect(post('snap')).toEqual(['7']);
    expect(post('frozen')).toBeNull();
    expect(post('hidden')).toBeNull();
  });

  it('picks only on Edit layers, and draws all but Hidden ones', () => {
    for (const mode of ['edit', 'snap', 'frozen', 'hidden'] as const) {
      const filters = (purpose: 'draw' | 'snap' | 'pick') => layerFilter(states({ 1: { mode } }), purpose)(1, 0);
      expect(filters('pick')).toBe(mode !== 'edit');
      expect(filters('snap')).toBe(mode === 'frozen' || mode === 'hidden');
      expect(filters('draw')).toBe(mode === 'hidden');
    }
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

  // A large selection is drawn one primitive at a time, never all of them at once (styles PRD S7).
  it('visits a selection\'s primitives as primitivesOf gives them, and in a window only the items that reach into it', () => {
    const set = new SnapCellSet();
    set.add(3, packed('1', '2', '3'));
    set.setEdits('1F', packed('4', '7'));
    const handles = new Set(['1', '3', '4', '7']);
    const visited: unknown[] = [];
    set.eachPrimitiveOf(handles, [3], '1F', undefined, {}, (primitive) => visited.push(primitive));
    expect(visited).toEqual(set.primitivesOf(handles, [3], '1F'));
    expect(visited.length).toBeGreaterThan(3);
    // A window around the circle alone (X + 20, Y, radius 2): the line from X to X + 12 and the arc at X + 30 stay out.
    const near: unknown[] = [];
    set.eachPrimitiveOf(handles, [3], '1F', undefined, { window: [X + 17, Y - 3, X + 23, Y + 3] }, (primitive) => near.push(primitive));
    expect(near).toEqual(set.primitivesOf(new Set(['3']), [3]));
  });

  // Zoomed out, a shape a pixel or two across is drawn as a dot: its primitives are not walked (styles PRD S7).
  it('gives an item smaller than `under` both ways as the centre of its box, and the larger ones as primitives', () => {
    const set = new SnapCellSet();
    set.add(3, packed('1', '2', '3', '5'));
    const handles = new Set(['1', '2', '3', '5']);
    const visited: unknown[] = [];
    const small: [number, number][] = [];
    set.eachPrimitiveOf(handles, [3], undefined, undefined, { under: 5, small: (x, y) => small.push([x, y]) }, (primitive) => visited.push(primitive));
    // The lines are 12 and 8 long; the circle is 4 across and the point has no size.
    expect(visited).toEqual(set.primitivesOf(new Set(['1', '2']), [3]));
    expect(small).toEqual([
      [X + 20, Y],
      [X + 40, Y],
    ]);
    // An item on a hidden layer gives no dot either.
    const none: unknown[] = [];
    set.eachPrimitiveOf(handles, [3], undefined, () => true, { under: 5, small: (x, y) => none.push([x, y]) }, () => undefined);
    expect(none).toEqual([]);
  });

  // What the page draws from it (a selection's outlines) is kept while nothing it holds changed (styles PRD S7).
  it('counts each change of what it holds, and nothing else', () => {
    const set = new SnapCellSet();
    const seen = [set.revision];
    const moved = () => {
      expect(seen).not.toContain(set.revision);
      seen.push(set.revision);
    };
    set.add(3, packed('1'));
    moved();
    set.add(4, packed('2'));
    moved();
    set.ask([5]);
    set.failed();
    set.retain(() => true);
    expect(set.revision).toBe(seen.at(-1));
    set.retain((cell) => cell === 4);
    moved();
    set.setEdits('1F', packed('2'));
    moved();
    set.setEdits('1F', null);
    moved();
    set.clear();
    moved();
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

  it('picks the curve under the cursor: a segment, a circle, an arc, the edit layer\'s too (PRD §5.35)', () => {
    const set = new SnapCellSet();
    set.add(3, packed('1', '3', '4', '5'));
    set.setEdits('1F', packed('2'));
    // Line 1, away from its ends: its segment, and the point on it.
    expect(set.pickObject([X + 8, Y + 0.05], 0.1, [3])).toMatchObject({ id: '1', primitive: { k: 'segment', a: [X, Y], b: [X + 12, Y] }, point: [X + 8, Y] });
    // The circle at its right, and the arc at 45°, outside it.
    expect(set.pickObject([X + 22.05, Y], 0.1, [3])).toMatchObject({ id: '3', primitive: { k: 'arc', c: [X + 20, Y], r: 2, full: true } });
    const out = 3.05 * Math.SQRT1_2;
    expect(set.pickObject([X + 30 + out, Y + out], 0.1, [3])).toMatchObject({ id: '4', primitive: { k: 'arc', c: [X + 30, Y], r: 3, full: false } });
    // A survey point is no curve; nothing within the aperture is nothing.
    expect(set.pickObject([X + 40.01, Y], 0.1, [3])).toBeNull();
    expect(set.pickObject([X + 8, Y + 0.5], 0.1, [3])).toBeNull();
    // The edit layer's line, where the cell shows as a raster.
    expect(set.pickObject([X + 5.03, Y - 3], 0.1, [], undefined, '1F')?.id).toBe('2');
  });
});
