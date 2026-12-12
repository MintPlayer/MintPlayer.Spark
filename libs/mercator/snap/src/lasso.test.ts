import { Arc, BlockRecord, blockModelSpaceName, CadDocument, Circle, Layer, Line, LwPolyline, LwPolylineVertex, XY, XYZ, type Entity } from '@mintplayer/mercator-cad';
import { DrawContext, type LayerState } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { layerFilter, packSnaps, SnapCellSet } from './cell-snaps';
import { Loop } from './lasso';
import type { MeasureContext } from './measure-tool';
import { EntityGeometry, type Primitive } from './primitives';
import { SelectionSet } from './selection';

// The lasso's geometry (docs/mercator_lasso_select_PRD.md, D14, D15, S1): a freehand loop selects by the nonzero winding
// rule, and a concave loop is tested per primitive wherever an item's box straddles its edge.

const X = 150_000;
const Y = 170_000;

const at = (x: number, y: number): [number, number] => [X + x, Y + y];
const loopOf = (...points: [number, number][]) => points.map(([x, y]) => at(x, y));

function line(x0: number, y0: number, x1: number, y1: number): Line {
  const line = new Line();
  line.startPoint = new XYZ(X + x0, Y + y0, 0);
  line.endPoint = new XYZ(X + x1, Y + y1, 0);
  return line;
}

function polyline(...points: [number, number][]): LwPolyline {
  const polyline = new LwPolyline();
  for (const [x, y] of points) polyline.vertices.push(new LwPolylineVertex(new XY(X + x, Y + y)));
  return polyline;
}

function arc(cx: number, cy: number, r: number, start: number, end: number): Arc {
  const arc = new Arc();
  arc.center = new XYZ(X + cx, Y + cy, 0);
  arc.radius = r;
  arc.startAngle = start;
  arc.endAngle = end;
  return arc;
}

function circle(cx: number, cy: number, r: number): Circle {
  const circle = new Circle();
  circle.center = new XYZ(X + cx, Y + cy, 0);
  circle.radius = r;
  return circle;
}

/**
 * Each case lives 100 units to the right of the last, so one cell serves them all:
 *  - 0, the C case: an L-shaped polyline (L) and a line in the C's notch (N);
 *  - 100, the arc case: an upper half circle (A), a small arc (S) and a circle (K);
 *  - 200, the figure eight: a line in each lobe (E1, E2) and one below the crossing (E3);
 *  - 300, the overshoot: a line in the doubly enclosed region (D), one in the ring (R) and one outside (O);
 *  - 400, a line on a hidden layer (H).
 */
function snaps(): SnapCellSet {
  const document = new CadDocument();
  const layers = ['0', 'Hid'].map((name) => {
    const layer = new Layer(name);
    document.layers.add(layer);
    return layer;
  });
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const entities: [string, Entity, Layer][] = [
    ['L', polyline([0, 10], [0, 0], [10, 0]), layers[0]],
    ['N', line(5, 5, 6, 6), layers[0]],
    ['A', arc(100, 0, 5, 0, Math.PI), layers[0]],
    ['S', arc(100, 0, 1, 0, Math.PI), layers[0]],
    ['K', circle(100, 0, 10), layers[0]],
    ['E1', line(201, 4, 201, 6), layers[0]],
    ['E2', line(209, 4, 209, 6), layers[0]],
    ['E3', line(205, 1, 205, 2), layers[0]],
    ['D', line(304, 4, 306, 6), layers[0]],
    ['R', line(309, 3, 309, 7), layers[0]],
    ['O', line(311, 3, 311, 7), layers[0]],
    ['H', line(401, 1, 403, 1), layers[1]],
  ];
  for (const [, entity, layer] of entities) {
    entity.layer = layer;
    entity.owner = model;
    model.entities.push(entity);
  }
  const geometry = new EntityGeometry(new DrawContext(document), 'all');
  const set = new SnapCellSet();
  set.add(0, packSnaps(geometry, entities.map(([id, entity]) => [id, entity] as [string, Entity])));
  return set;
}

const states = (hidden: Partial<Record<number, Partial<LayerState>>> = {}): LayerState[] =>
  [0, 1].map((i) => ({ name: `${i}`, rgb: [255, 255, 255], mode: 'edit' as const, ...hidden[i] }));

// A C-shaped loop, opening to the upper right, round the L: the L's box reaches (10, 10), which the loop leaves out.
const C = loopOf([-1, 11], [-1, -1], [11, -1], [11, 1], [1, 1], [1, 11]);
// A rectangle that the upper half circle's ends lie in and its bulge leaves.
const FLAT = loopOf([94, -1], [106, -1], [106, 2], [94, 2]);
// A bow tie: two lobes with opposite windings, crossing at (205, 5).
const EIGHT = loopOf([200, 0], [210, 10], [210, 0], [200, 10]);
// A loop that goes round twice, an outer ring then an inner one: (305, 5) is enclosed twice, (309, 5) once.
const SPIRAL = loopOf([300, 0], [310, 0], [310, 10], [300, 10], [300, 1], [302, 2], [308, 2], [308, 8], [302, 8], [302, 3]);
const AROUND_HIDDEN = loopOf([400, 0], [404, 0], [404, 2], [400, 2]);

describe('a loop (D14, D15)', () => {
  it('holds a point by the nonzero winding rule: a figure eight\'s lobes both, a twice-enclosed sliver too', () => {
    const eight = new Loop(EIGHT);
    expect(eight.contains(at(201, 5))).toBe(true);
    expect(eight.contains(at(209, 5))).toBe(true);
    expect(eight.contains(at(205, 1))).toBe(false);
    expect(eight.contains(at(205, 9))).toBe(false);
    const spiral = new Loop(SPIRAL);
    expect(spiral.winding(at(305, 5))).toBe(2);
    expect(spiral.winding(at(309, 5))).toBe(1);
    expect(spiral.contains(at(305, 5))).toBe(true);
    expect(spiral.contains(at(311, 5))).toBe(false);
    // The even-odd test the STRETCH window uses would leave the sliver out.
    expect(spiral.winding(at(305, 5)) % 2).toBe(0);
  });

  it('sorts a box as inside, apart or straddling an edge', () => {
    const c = new Loop(C);
    expect(c.boxState([X - 0.5, Y - 0.5, X + 0.5, Y + 0.5])).toBe('in');
    expect(c.boxState([X + 5, Y + 5, X + 6, Y + 6])).toBe('out');
    expect(c.boxState([X - 20, Y - 20, X - 10, Y - 10])).toBe('out');
    // The L's own box: its corners are in, but the loop's notch cuts through it.
    expect(c.boxState([X, Y, X + 10, Y + 10])).toBe('straddle');
    // A box round the whole loop is not inside it.
    expect(c.boxState([X - 20, Y - 20, X + 20, Y + 20])).toBe('straddle');
  });

  const segment = (a: [number, number], b: [number, number]): Primitive => ({ k: 'segment', a: at(...a), b: at(...b) });
  const arcOf = (cx: number, cy: number, r: number, start: number, end: number, full = false): Primitive => ({
    k: 'arc',
    c: at(cx, cy),
    r,
    start,
    end,
    full,
  });

  it('holds a point, and a segment whose ends are in and which crosses no edge', () => {
    const c = new Loop(C);
    expect(c.holds({ k: 'point', p: at(0, 5), kind: 'node' })).toBe(true);
    expect(c.holds({ k: 'point', p: at(5, 5), kind: 'node' })).toBe(false);
    expect(c.holds(segment([0, 10], [0, 0]))).toBe(true);
    // Both ends in the C's two arms, the segment through the notch.
    expect(c.holds(segment([0, 10], [10, 0]))).toBe(false);
    expect(c.holds(segment([0, 5], [5, 5]))).toBe(false);
  });

  it('touches a segment with an end in the loop, or crossing an edge, and no other', () => {
    const c = new Loop(C);
    expect(c.touches(segment([0, 5], [5, 5]))).toBe(true);
    // Through the C's arm from outside to outside.
    expect(c.touches(segment([-5, 5], [5, 5]))).toBe(true);
    expect(c.touches(segment([4, 4], [6, 6]))).toBe(false);
    expect(c.touches({ k: 'point', p: at(5, 5), kind: 'node' })).toBe(false);
  });

  it('tests an arc exactly: its ends in, its bulge out; a circle round the loop touches it and holds nothing', () => {
    const flat = new Loop(FLAT);
    expect(flat.holds(arcOf(100, 0, 5, 0, Math.PI))).toBe(false);
    expect(flat.touches(arcOf(100, 0, 5, 0, Math.PI))).toBe(true);
    // The same arc, flatter: it fits.
    expect(flat.holds(arcOf(100, 0, 1, 0, Math.PI))).toBe(true);
    // A circle round the whole loop crosses no edge, holds none of it and has no point in it.
    const small = new Loop(loopOf([99, -1], [101, -1], [101, 1], [99, 1]));
    expect(small.holds(arcOf(100, 0, 10, 0, 0, true))).toBe(false);
    expect(small.touches(arcOf(100, 0, 10, 0, 0, true))).toBe(false);
    // A circle in the loop is held.
    expect(small.holds(arcOf(100, 0, 0.5, 0, 0, true))).toBe(true);
    // The arc on the other side of the circle from the loop is apart from it.
    expect(flat.touches(arcOf(100, 0, 5, Math.PI, 2 * Math.PI))).toBe(true);
    expect(small.touches(arcOf(100, 0, 5, 0, Math.PI / 4))).toBe(false);
  });
});

describe('selectPolygon (D14, D15)', () => {
  const set = snaps();
  const drawn = [0];
  const pick = (loop: [number, number][], crossing: boolean, hidden?: ReturnType<typeof layerFilter>) =>
    set.selectPolygon(loop, crossing, drawn, hidden).map((e) => e.handle).sort();

  it('takes an L-shaped polyline a C-shaped loop encloses, though its box pokes out, and leaves the notch alone', () => {
    expect(pick(C, false)).toEqual(['L']);
    expect(pick(C, true)).toEqual(['L']);
  });

  it('takes the L by crossing when the loop cuts it, and not by window', () => {
    const cut = loopOf([-1, -1], [5, -1], [5, 1], [-1, 1]);
    expect(pick(cut, false)).toEqual([]);
    expect(pick(cut, true)).toEqual(['L']);
  });

  it('holds an arc by window only when its bulge is in too, and by crossing when any of it is', () => {
    expect(pick(FLAT, false)).toEqual(['S']);
    expect(pick(FLAT, true)).toEqual(['A', 'S']);
  });

  it('crosses a circle only where it runs, not where its box does', () => {
    // Inside the circle K, clear of it and of the arcs round the same centre.
    expect(pick(loopOf([99.5, -0.5], [100.5, -0.5], [100.5, 0.5], [99.5, 0.5]), true)).toEqual([]);
    // On K's top, where only K runs.
    expect(pick(loopOf([99, 9], [101, 9], [101, 11], [99, 11]), true)).toEqual(['K']);
    expect(pick(loopOf([99, 9], [101, 9], [101, 11], [99, 11]), false)).toEqual([]);
  });

  it('takes both lobes of a figure eight, by window and by crossing, and not what lies between them', () => {
    expect(pick(EIGHT, false)).toEqual(['E1', 'E2']);
    expect(pick(EIGHT, true)).toEqual(['E1', 'E2']);
  });

  it('keeps what a loop that overshoots its start encloses twice', () => {
    expect(pick(SPIRAL, false)).toEqual(['D', 'R']);
    expect(pick(SPIRAL, true)).toEqual(['D', 'R']);
  });

  it('closes the loop itself, and takes nothing from a loop of fewer than three points', () => {
    expect(pick(C.slice(0, 2), true)).toEqual([]);
    expect(pick([], false)).toEqual([]);
  });

  it('selects nothing on a hidden layer', () => {
    expect(pick(AROUND_HIDDEN, false)).toEqual(['H']);
    expect(pick(AROUND_HIDDEN, true)).toEqual(['H']);
    const hidden = layerFilter(states({ 1: { mode: 'hidden' } }), 'pick');
    expect(pick(AROUND_HIDDEN, false, hidden)).toEqual([]);
    expect(pick(AROUND_HIDDEN, true, hidden)).toEqual([]);
  });

  it('gives the cell each entity came from', () => {
    expect(set.selectPolygon(C, false, drawn)).toEqual([{ handle: 'L', cell: 0 }]);
    expect(set.selectPolygon(C, false, [])).toEqual([]);
  });
});

describe('a lasso on the selection (§5.53)', () => {
  const set = snaps();
  const context: MeasureContext = { radius: 0.1, snaps: set, drawn: [0] };
  const handles = (selection: SelectionSet) => [...selection.handles].sort();

  it('replaces the selection, and leaves nothing selected when it finds nothing', () => {
    const selection = new SelectionSet();
    expect(selection.lasso(C, false, context)).toBe(1);
    expect(handles(selection)).toEqual(['L']);
    expect(selection.lasso(EIGHT, false, context)).toBe(2);
    expect(handles(selection)).toEqual(['E1', 'E2']);
    expect(selection.lasso(loopOf([500, 0], [501, 0], [501, 1]), false, context)).toBe(0);
    expect(handles(selection)).toEqual([]);
  });

  it('adds, toggles each entity it finds, and removes', () => {
    const selection = new SelectionSet();
    selection.lasso(C, false, context);
    selection.lasso(EIGHT, false, context, 'add');
    expect(handles(selection)).toEqual(['E1', 'E2', 'L']);
    selection.lasso(loopOf([200, 0], [205, 5], [200, 10]), false, context, 'toggle');
    expect(handles(selection)).toEqual(['E2', 'L']);
    selection.lasso(C, false, context, 'remove');
    expect(handles(selection)).toEqual(['E2']);
  });

  it('keeps the selection when an add or a remove finds nothing', () => {
    const selection = new SelectionSet();
    selection.lasso(C, false, context);
    selection.lasso(loopOf([500, 0], [501, 0], [501, 1]), false, context, 'add');
    expect(handles(selection)).toEqual(['L']);
  });

  it('takes a group whole, as a window does', () => {
    const selection = new SelectionSet();
    selection.expand = (entity, ctx) => (entity.handle === 'L' ? ctx.snaps.locate(['L', 'E1'], ctx.drawn, ctx.edits) : []);
    selection.lasso(C, false, context);
    expect(handles(selection)).toEqual(['E1', 'L']);
  });

  it('selects nothing on a hidden layer', () => {
    const selection = new SelectionSet();
    const hidden = { ...context, hidden: layerFilter(states({ 1: { mode: 'hidden' } }), 'pick') };
    expect(selection.lasso(AROUND_HIDDEN, true, hidden)).toBe(0);
    expect(selection.lasso(AROUND_HIDDEN, true, context)).toBe(1);
  });
});
