import { Arc, BlockRecord, blockModelSpaceName, CadDocument, Circle, Entity, Insert, Layer, Line, Point, XYZ } from '@mintplayer/mercator-cad';
import { DrawContext, type LayerState } from '@mintplayer/mercator-render';
import { layerFilter, packSnaps, SnapCellSet } from './cell-snaps';
import { EntityGeometry, type Box } from './primitives';
import { primitiveDrafts, SelectionSet, selectionModeOf, type SelectedEntity } from './selection';

// Selection (docs/mercator_PRD.md §5.37, M5a): a click picks the entity under the cursor, a drag selects by window or
// crossing, among the cells the page holds snaps for and the edit layer.

const X = 150_000;
const Y = 170_000;

function line(x0: number, y0: number, x1: number, y1: number): Line {
  const line = new Line();
  line.startPoint = new XYZ(x0, y0, 0);
  line.endPoint = new XYZ(x1, y1, 0);
  return line;
}

/**
 * Two crossing lines (1, 2), a circle (3), a quarter arc (4) and a survey point (5) on layer 0; a line on "Kadaster" (6)
 * in one cell; an INSERT of a 2-unit post on "Kader" (7) in another; a line in the edit layer (8).
 */
function snaps(): SnapCellSet {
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
  post.layer = layers[0];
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
  const cells: [string, Entity, Layer][][] = [
    [
      ['1', line(X, Y, X + 12, Y), layers[0]],
      ['2', line(X + 5, Y - 5, X + 5, Y + 3), layers[0]],
      ['3', circle, layers[0]],
      ['4', arc, layers[0]],
      ['5', point, layers[0]],
      ['6', line(X + 50, Y, X + 52, Y), layers[1]],
    ],
    [['7', insert, layers[2]]],
    [['8', line(X + 70, Y, X + 72, Y), layers[0]]],
  ];
  for (const [, entity, layer] of cells.flat()) {
    entity.layer = layer;
    entity.owner = model;
    model.entities.push(entity);
  }
  const geometry = new EntityGeometry(new DrawContext(document), 'all');
  const pack = (cell: [string, Entity, Layer][]) => packSnaps(geometry, cell.map(([id, entity]) => [id, entity] as [string, Entity]));
  const set = new SnapCellSet();
  set.add(0, pack(cells[0]));
  set.add(1, pack(cells[1]));
  set.setEdits('1F', pack(cells[2]));
  return set;
}

const states = (hidden: Partial<Record<number, Partial<LayerState>>> = {}): LayerState[] =>
  [0, 1, 2].map((i) => ({ name: `${i}`, rgb: [255, 255, 255], mode: 'edit' as const, ...hidden[i] }));

const box = (minX: number, minY: number, maxX: number, maxY: number): Box => [X + minX, Y + minY, X + maxX, Y + maxY];

const handles = (entities: readonly SelectedEntity[]) => entities.map((e) => e.handle).sort();

describe('selection (§5.37)', () => {
  const set = snaps();
  const drawn = [0, 1];

  it('picks the entity under the cursor, whatever it is, nearest first, with the cell it came from', () => {
    const pick = (dx: number, dy: number, hidden?: ReturnType<typeof layerFilter>) => set.pickEntity([X + dx, Y + dy], 0.5, drawn, hidden, '1F')?.handle ?? null;
    expect(pick(8, 0.2)).toBe('1');
    expect(pick(5.1, -3)).toBe('2');
    expect(pick(22.1, 0)).toBe('3');
    expect(pick(30.1, 3.05)).toBe('4');
    expect(pick(40.2, 0)).toBe('5');
    expect(pick(60.5, 0.1)).toBe('7');
    expect(pick(71, 0.1)).toBe('8');
    expect(pick(20, 0)).toBeNull();
    // A line on a hidden layer is not there to pick.
    expect(pick(51, 0)).toBe('6');
    expect(pick(51, 0, layerFilter(states({ 1: { mode: 'hidden' } }), 'pick'))).toBeNull();
    // Not drawn as vectors: not picked.
    expect(set.pickEntity([X + 60.5, Y + 0.1], 0.5, [0], undefined, '1F')).toBeNull();
    // The cell by its number; the edit layer's entities have none.
    expect(set.pickEntity([X + 60.5, Y + 0.1], 0.5, drawn, undefined, '1F')).toEqual({ handle: '7', cell: 1 });
    expect(set.pickEntity([X + 71, Y + 0.1], 0.5, drawn, undefined, '1F')).toEqual({ handle: '8', cell: null });
  });

  it('selects by window what lies wholly inside, and by crossing what it touches', () => {
    expect(handles(set.select(box(-1, -6, 13, 4), false, drawn, undefined, '1F'))).toEqual(['1', '2']);
    // A window that cuts line 1 off at x = 11 keeps it out.
    expect(handles(set.select(box(-1, -6, 11, 4), false, drawn, undefined, '1F'))).toEqual(['2']);
    expect(handles(set.select(box(4, -1, 6, 1), true, drawn, undefined, '1F'))).toEqual(['1', '2']);
    expect(set.select(box(55, -5, 75, 5), false, drawn, undefined, '1F')).toEqual([
      { handle: '7', cell: 1 },
      { handle: '8', cell: null },
    ]);
  });

  it('crosses a curve only where the curve runs, not where its box does', () => {
    // Inside the circle, clear of its edge.
    expect(handles(set.select(box(19.5, -0.5, 20.5, 0.5), true, drawn))).toEqual([]);
    expect(handles(set.select(box(21.5, -0.5, 22.5, 0.5), true, drawn))).toEqual(['3']);
    // On the quarter arc at 30°, and beside its circle where the arc doesn't run.
    expect(handles(set.select(box(32.5, 1, 33.5, 2), true, drawn))).toEqual(['4']);
    expect(handles(set.select(box(27.5, -2.5, 28.5, -1.5), true, drawn))).toEqual([]);
  });

  it('selects nothing on a hidden layer, and gives a selection\'s primitives to draw it highlighted', () => {
    expect(handles(set.select(box(49, -1, 53, 1), false, drawn))).toEqual(['6']);
    expect(handles(set.select(box(49, -1, 53, 1), false, drawn, layerFilter(states({ 1: { mode: 'hidden' } }), 'pick')))).toEqual([]);
    const primitives = set.primitivesOf(new Set(['3', '8']), drawn, '1F');
    expect(primitives.map((p) => p.k).sort()).toEqual(['arc', 'segment']);
    expect(primitiveDrafts(primitives)).toEqual([
      { kind: 'circle', center: [X + 20, Y], radius: 2 },
      { kind: 'line', from: [X + 70, Y], to: [X + 72, Y] },
    ]);
  });

  it('keeps a selection set: a pick adds, or takes out, a drag adds by window or crossing by its direction', () => {
    const context = { radius: 0.5, snaps: set, drawn, edits: '1F' };
    const selection = new SelectionSet();
    expect(selection.pick([X + 8, Y + 0.2], context)).toBe(true);
    expect(selection.pick([X + 20, Y], context)).toBe(false);
    expect(selection.pick([X + 22.1, Y], context)).toBe(true);
    expect([...selection.handles].sort()).toEqual(['1', '3']);
    // Out again.
    selection.pick([X + 8, Y + 0.2], context, 'remove');
    expect([...selection.handles]).toEqual(['3']);
    // Left to right, a window: line 1 runs out of it.
    selection.drag([X - 1, Y - 6], [X + 11, Y + 4], context, 'add');
    expect([...selection.handles].sort()).toEqual(['2', '3']);
    // Right to left, a crossing.
    selection.drag([X + 11, Y + 4], [X - 1, Y - 6], context, 'add');
    expect([...selection.handles].sort()).toEqual(['1', '2', '3']);
    selection.drag([X + 55, Y - 5], [X + 75, Y + 5], context, 'add');
    expect(selection.entities().find((e) => e.handle === '8')).toEqual({ handle: '8', cell: null });
    selection.forget(['1', '8']);
    expect([...selection.handles].sort()).toEqual(['2', '3', '7']);
    let changes = 0;
    selection.changed = () => changes++;
    selection.clear();
    expect(selection.size).toBe(0);
    expect(changes).toBe(1);
  });

  it('windows by the direction on the screen: in a board seen from below, left to right runs against x (docs/mercator_pcb_quality_PRD.md Q-D24)', () => {
    const context = { radius: 0.5, snaps: set, drawn, edits: '1F', mirrored: true };
    const selection = new SelectionSet();
    // To the right on that screen, a window: line 1 runs out of it.
    selection.drag([X + 11, Y + 4], [X - 1, Y - 6], context);
    expect([...selection.handles]).toEqual(['2']);
    selection.drag([X - 1, Y - 6], [X + 11, Y + 4], context);
    expect([...selection.handles].sort()).toEqual(['1', '2']);
    // A fence of taps goes by its second corner, the same way round.
    const closed = (second: readonly [number, number], third: readonly [number, number], mirrored: boolean): string[] => {
      const fence = new SelectionSet();
      for (const tap of [[X + 5, Y - 6], second, third, [X + 5, Y - 6]] as const) fence.lassoTap([tap[0], tap[1]], { ...context, mirrored }, 1, 'replace');
      return [...fence.handles].sort();
    };
    const [left, right] = [[X - 1, Y + 4], [X + 11, Y + 4]] as const;
    expect(closed(left, right, true)).toEqual(closed(right, left, false));
    expect(closed(right, left, true)).toEqual(closed(left, right, false));
    expect(closed(left, right, true)).not.toEqual(closed(right, left, true));
  });

  it('selects all: every entity of the cells drawn as vectors and the edit layer, and not those on a hidden layer (M12)', () => {
    const context = { radius: 0.5, snaps: set, drawn, edits: '1F' };
    const selection = new SelectionSet();
    expect(selection.all(context)).toBe(8);
    expect([...selection.handles].sort()).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    // Not drawn as vectors: not there.
    const some = new SelectionSet();
    expect(some.all({ ...context, drawn: [0] })).toBe(7);
    expect(some.handles.has('7')).toBe(false);
    // A hidden layer's entity is not selected; Shift (remove) takes everything out again.
    const visible = new SelectionSet();
    expect(visible.all({ ...context, hidden: layerFilter(states({ 1: { mode: 'hidden' } }), 'pick') })).toBe(7);
    expect(visible.handles.has('6')).toBe(false);
    visible.all(context, true);
    expect(visible.size).toBe(0);
  });

  it('selects as the select tool does: a click replaces, Shift adds, Ctrl toggles, and a click on nothing clears (§5.53)', () => {
    const context = { radius: 0.5, snaps: set, drawn, edits: '1F' };
    const selection = new SelectionSet();
    expect(selection.click([X + 8, Y + 0.2], context)).toBe(true);
    expect([...selection.handles]).toEqual(['1']);
    // A click on another replaces it.
    selection.click([X + 22.1, Y], context);
    expect([...selection.handles]).toEqual(['3']);
    // Shift adds, and adds again without taking out.
    selection.click([X + 8, Y + 0.2], context, 'add');
    selection.click([X + 8, Y + 0.2], context, 'add');
    expect([...selection.handles].sort()).toEqual(['1', '3']);
    // Ctrl toggles: out, then in again.
    selection.click([X + 8, Y + 0.2], context, 'toggle');
    expect([...selection.handles]).toEqual(['3']);
    selection.click([X + 8, Y + 0.2], context, 'toggle');
    expect([...selection.handles].sort()).toEqual(['1', '3']);
    // A click on nothing with a key held keeps the selection; with none, it clears it.
    expect(selection.click([X + 100, Y + 100], context, 'add')).toBe(false);
    expect(selection.click([X + 100, Y + 100], context, 'toggle')).toBe(false);
    expect(selection.size).toBe(2);
    expect(selection.click([X + 100, Y + 100], context)).toBe(false);
    expect(selection.size).toBe(0);
    // Escape lets go of the selection.
    selection.click([X + 8, Y + 0.2], context);
    expect(selection.escape()).toBe(true);
    expect(selection.size).toBe(0);
    expect(selection.escape()).toBe(false);
  });

  it('windows as the select tool does: a window replaces, Shift adds, Ctrl toggles each entity it finds (§5.53)', () => {
    const context = { radius: 0.5, snaps: set, drawn, edits: '1F' };
    const selection = new SelectionSet();
    selection.click([X + 22.1, Y], context);
    // Left to right, a window, which replaces: line 1 runs out of it, and circle 3 is let go.
    selection.drag([X - 1, Y - 6], [X + 11, Y + 4], context);
    expect([...selection.handles]).toEqual(['2']);
    // Right to left, a crossing, added with Shift.
    selection.click([X + 22.1, Y], context, 'add');
    selection.drag([X + 11, Y + 4], [X - 1, Y - 6], context, 'add');
    expect([...selection.handles].sort()).toEqual(['1', '2', '3']);
    // Ctrl: the crossing's entities flip, each by itself; what it doesn't touch stays.
    selection.click([X + 8, Y + 0.2], context, 'toggle');
    expect([...selection.handles].sort()).toEqual(['2', '3']);
    selection.drag([X + 11, Y + 4], [X - 1, Y - 6], context, 'toggle');
    expect([...selection.handles].sort()).toEqual(['1', '3']);
    // A window over nothing replaces the selection with nothing; with a key held, it keeps it.
    expect(selection.drag([X + 100, Y + 100], [X + 110, Y + 110], context, 'add')).toBe(0);
    expect(selection.size).toBe(2);
    expect(selection.drag([X + 100, Y + 100], [X + 110, Y + 110], context)).toBe(0);
    expect(selection.size).toBe(0);
  });

  it('windows with two taps on a phone: a tap on nothing places a corner, and the next tap closes the rectangle (§5.53)', () => {
    const context = { radius: 0.5, snaps: set, drawn, edits: '1F' };
    const selection = new SelectionSet();
    // On a shape, a tap picks it, as a click does.
    expect(selection.click([X + 22.1, Y], context, 'replace', true)).toBe(true);
    expect([...selection.handles]).toEqual(['3']);
    // On nothing, it places a corner, and keeps the selection.
    selection.click([X - 1, Y - 6], context, 'replace', true);
    expect(selection.corner).toEqual([X - 1, Y - 6]);
    expect(selection.size).toBe(1);
    // The next tap closes it, on a shape or not: left to right, a window, which replaces.
    selection.click([X + 11, Y + 4], context, 'replace', true);
    expect(selection.corner).toBeNull();
    expect([...selection.handles]).toEqual(['2']);
    // Right to left, a crossing, which takes out with the Remove toggle.
    selection.click([X + 6, Y + 1], context, 'remove', true);
    selection.click([X + 4, Y - 1], context, 'remove', true);
    expect(selection.size).toBe(0);
    // Escape lets go of a placed corner before the selection.
    selection.click([X + 8, Y + 0.2], context, 'replace', true);
    selection.click([X + 100, Y + 100], context, 'replace', true);
    expect(selection.escape()).toBe(true);
    expect(selection.corner).toBeNull();
    expect(selection.size).toBe(1);
    // Two taps over nothing clear it.
    selection.click([X + 100, Y + 100], context, 'replace', true);
    selection.click([X + 110, Y + 110], context, 'replace', true);
    expect(selection.size).toBe(0);
  });

  it('draws a polygon with taps (lasso PRD D4, D6): every tap is a vertex, one near the first closes it, and the second vertex decides the direction', () => {
    const context = { radius: 0.5, snaps: set, drawn, edits: '1F' };
    const selection = new SelectionSet();
    const closeRadius = 1;
    // A tap never picks: this one lies on the line and still only places a vertex.
    expect(selection.lassoTap([X + 5, Y], context, closeRadius, 'replace')).toBe(false);
    expect(selection.vertices).toEqual([[X + 5, Y]]);
    expect(selection.size).toBe(0);
    selection.escape();
    expect(selection.vertices).toEqual([]);
    // A window: the second vertex lies right of the first.
    const window: [number, number][] = [[X - 1, Y - 1], [X + 13, Y - 1], [X + 13, Y + 1], [X - 1, Y + 1]];
    for (const vertex of window) expect(selection.lassoTap(vertex, context, closeRadius, 'replace')).toBe(false);
    expect(selection.vertices).toEqual(window);
    // A tap near the first vertex closes it, and is no vertex: only what lies wholly inside is taken.
    expect(selection.lassoTap([X - 0.5, Y - 1], context, closeRadius, 'replace')).toBe(true);
    expect(selection.vertices).toEqual([]);
    expect([...selection.handles]).toEqual(['1']);
    // A crossing: the second vertex lies left of the first; it takes what the loop touches.
    const crossing: [number, number][] = [[X + 13, Y - 1], [X - 1, Y - 1], [X - 1, Y + 1], [X + 13, Y + 1]];
    for (const vertex of crossing) selection.lassoTap(vertex, context, closeRadius, 'replace');
    expect(selection.closeLasso(context, 'replace')).toBe(true);
    expect([...selection.handles].sort()).toEqual(['1', '2']);
  });

  it('places no vertex on the first one before three are down, and the check closes from three (D19)', () => {
    const context = { radius: 0.5, snaps: set, drawn, edits: '1F' };
    const selection = new SelectionSet();
    selection.lassoTap([X - 1, Y - 1], context, 1, 'replace');
    selection.lassoTap([X - 0.5, Y - 1], context, 1, 'replace');
    expect(selection.vertices.length).toBe(1);
    expect(selection.closeLasso(context, 'replace')).toBe(false);
    selection.lassoTap([X + 13, Y - 1], context, 1, 'replace');
    expect(selection.closeLasso(context, 'replace')).toBe(false);
    selection.lassoTap([X + 13, Y + 1], context, 1, 'replace');
    selection.lassoTap([X - 1, Y + 1], context, 1, 'replace');
    expect(selection.closeLasso(context, 'replace')).toBe(true);
    expect([...selection.handles]).toEqual(['1']);
    expect(selection.vertices).toEqual([]);
  });

  it('cancels an open polygon, and Add and Remove apply to a closed one (D17, D19)', () => {
    const context = { radius: 0.5, snaps: set, drawn, edits: '1F' };
    const selection = new SelectionSet();
    selection.click([X + 22.1, Y], context, 'replace');
    expect([...selection.handles]).toEqual(['3']);
    const loop: [number, number][] = [[X - 1, Y - 1], [X + 13, Y - 1], [X + 13, Y + 1], [X - 1, Y + 1]];
    for (const vertex of loop) selection.lassoTap(vertex, context, 1, 'add');
    expect(selection.cancelLasso()).toBe(true);
    expect(selection.cancelLasso()).toBe(false);
    expect(selection.vertices).toEqual([]);
    expect([...selection.handles]).toEqual(['3']);
    // Add keeps the circle and takes the line.
    for (const vertex of loop) selection.lassoTap(vertex, context, 1, 'add');
    expect(selection.closeLasso(context, 'add')).toBe(true);
    expect([...selection.handles].sort()).toEqual(['1', '3']);
    // Remove takes the line out again.
    for (const vertex of loop) selection.lassoTap(vertex, context, 1, 'remove');
    expect(selection.closeLasso(context, 'remove')).toBe(true);
    expect([...selection.handles]).toEqual(['3']);
    // Escape lets go of an open polygon before the selection.
    for (const vertex of loop) selection.lassoTap(vertex, context, 1, 'add');
    expect(selection.escape()).toBe(true);
    expect(selection.vertices).toEqual([]);
    expect(selection.size).toBe(1);
  });

  it('reads a mode from the keys and the touch toggles: Remove, then Ctrl, then Shift or Add, then the base (§5.53)', () => {
    expect(selectionModeOf({}, null)).toBe('replace');
    expect(selectionModeOf({}, null, 'add')).toBe('add');
    expect(selectionModeOf({ shift: true }, null)).toBe('add');
    expect(selectionModeOf({ ctrl: true }, null)).toBe('toggle');
    expect(selectionModeOf({ shift: true, ctrl: true }, null)).toBe('toggle');
    expect(selectionModeOf({}, 'add')).toBe('add');
    expect(selectionModeOf({ ctrl: true }, 'remove')).toBe('remove');
  });
});
