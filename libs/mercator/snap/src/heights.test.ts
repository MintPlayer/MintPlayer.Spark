import { Arc, Circle, Layer, Line, LwPolyline, LwPolylineVertex, Point, polyline3D, Polyline3D, PolylineFlags, XY, XYZ, type Entity } from '@mintplayer/mercator-cad';
import type { Segment, TangentCurve, Vec2 } from '@mintplayer/mercator-core';
import { describe, expect, it } from 'vitest';
import { heightAt, heightsOf } from './heights';
import { runKernel, type KernelOp, type KernelOutcome } from './kernel-edits';
import { reverseEntity, stretchEntity } from './more-modify';

// Heights in the modify tools (docs/mercator_leftovers_PRD.md D1 to D5, #842), in Lambert 72 coordinates as survey drawings have them.

const X = 150_000;
const Y = 170_000;
const layer = new Layer('0');
const round = (n: number): number => Math.round(n * 1e6) / 1e6 + 0;
const at = (x: number, y: number): Vec2 => [X + x, Y + y];
type Corner = readonly [x: number, y: number, z: number];
const xyz = ([x, y, z]: Corner): XYZ => new XYZ(X + x, Y + y, z);

function line(from: Corner, to: Corner): Line {
  const result = new Line();
  result.layer = layer;
  result.startPoint = xyz(from);
  result.endPoint = xyz(to);
  return result;
}

function arc(cx: number, cy: number, z: number, radius: number, start: number, end: number): Arc {
  const result = new Arc();
  result.layer = layer;
  result.center = xyz([cx, cy, z]);
  result.radius = radius;
  result.startAngle = start;
  result.endAngle = end;
  return result;
}

function flat(elevation: number, points: readonly (readonly [number, number, number?])[], closed = false): LwPolyline {
  const result = new LwPolyline();
  result.layer = layer;
  result.vertices = points.map(([x, y, bulge]) => {
    const vertex = new LwPolylineVertex(new XY(X + x, Y + y));
    vertex.bulge = bulge ?? 0;
    return vertex;
  });
  result.isClosed = closed;
  result.elevation = elevation;
  return result;
}

function solid(corners: readonly Corner[], closed = false): Polyline3D {
  const result = polyline3D(corners.map(xyz), closed);
  result.layer = layer;
  return result;
}

const seg = (a: Vec2, b: Vec2): Segment => ({ a, b, bulge: 0 });
const carrier = (l: Line): TangentCurve => ({ kind: 'line', a: [l.startPoint.x, l.startPoint.y], b: [l.endPoint.x, l.endPoint.y] });
const local = (p: XYZ): number[] => [round(p.x - X), round(p.y - Y), round(p.z)];

/** An entity's corners with their heights; the type first, so a test sees what it became. */
function shown(entity: Entity): [string, ...number[][]] {
  if (entity instanceof Line) return ['line', local(entity.startPoint), local(entity.endPoint)];
  if (entity instanceof Polyline3D) return [entity.isClosed() ? 'closed 3D' : '3D', ...entity.vertices.map((v) => local(v.location))];
  if (entity instanceof LwPolyline) return [entity.isClosed ? 'closed flat' : 'flat', ...entity.vertices.map((v) => [round(v.location.x - X), round(v.location.y - Y), round(entity.elevation)])];
  if (entity instanceof Circle) return [entity instanceof Arc ? 'arc' : 'circle', local(entity.center)];
  if (entity instanceof Point) return ['point', local(entity.location)];
  throw new Error(`No corners of ${entity.objectName()}`);
}

const pieces = (out: KernelOutcome): ReturnType<typeof shown>[] => out.replaced.flatMap((r) => r.pieces).map(shown);
const run = (entities: readonly Entity[], op: KernelOp): ReturnType<typeof shown>[] => pieces(runKernel(entities, op));

/** #842's line: 5 m up over 10 m. */
const slope = (): Line => line([0, 0, 100], [10, 0, 105]);

describe('heightsOf', () => {
  it('a line has its slope, past its ends too, and beside it', () => {
    const heights = heightsOf(slope());
    expect([at(0, 0), at(5, 0), at(10, 0), at(12, 0), at(-2, 0), at(5, 3)].map((p) => round(heights(p)))).toEqual([100, 102.5, 105, 106, 99, 102.5]);
  });

  it('an end has its height to the last digit, and a line of no length its start height', () => {
    expect(heightsOf(line([0, 0, 1 / 3], [7, 3, 2 / 3]))(at(7, 3))).toBe(2 / 3);
    expect(heightsOf(line([0, 0, 5], [0, 0, 9]))(at(4, 4))).toBe(5);
  });

  it('an arc, a circle and a flat polyline have one height; one that faces down counts it downwards', () => {
    expect(heightsOf(arc(0, 0, 7, 2, 0, 1))(at(50, 50))).toBe(7);
    expect(heightsOf(flat(8, [[0, 0], [5, 0]]))(at(2, 0))).toBe(8);
    const below = arc(0, 0, -7, 2, 0, 1);
    below.normal = new XYZ(0, 0, -1);
    expect(heightsOf(below)(at(0, 0))).toBe(7);
  });

  it('a 3D polyline has the slope of the piece that is nearest, and a corner at a corner', () => {
    const heights = heightsOf(solid([[0, 0, 100], [10, 0, 110], [10, 10, 100]]));
    expect([at(5, 0), at(10, 0), at(10, 5), at(-2, 0), at(10, 12)].map((p) => round(heights(p)))).toEqual([105, 110, 105, 98, 98]);
    // Where the outside and the inside corner of a copy beside it lie: on the line that halves the corner.
    expect([at(11, -1), at(9, 1)].map((p) => round(heights(p)))).toEqual([110, 110]);
  });

  it('where it crosses itself, a place beside it says which piece is meant', () => {
    const heights = heightsOf(solid([[0, 0, 100], [10, 0, 100], [10, 10, 50], [5, 10, 50], [5, -5, 50]]));
    expect([heights(at(5, 0), at(2, 0)), heights(at(5, 0), at(5, 4))].map(round)).toEqual([100, 50]);
  });

  it('several shapes: the nearest answers, and where two meet the first that has a height there', () => {
    const none = line([0, 0, 0], [10, 0, 0]);
    const heights = heightsOf(none, line([10, 0, 50], [10, 10, 60]));
    expect([at(2, 0), at(10, 0), at(10, 10)].map((p) => round(heights(p)))).toEqual([0, 50, 60]);
  });

  it('heightAt: the clicked piece carries on; 0 and a shape of another kind give none', () => {
    const l = solid([[15, 13, 55], [15, 3, 50], [30, 3, 80]]);
    expect(round(heightAt(l, at(15, 0), at(15, 5))!)).toBe(48.5);
    expect(heightAt(line([0, 0, 0], [0, 5, 0]), at(0, 9), at(0, 4))).toBeNull();
    const point = new Point();
    point.location = xyz([0, 0, 12]);
    expect(heightAt(point, at(0, 0), at(0, 0))).toBeNull();
  });
});

describe('D1: the tools keep a line’s slope', () => {
  it('trim, extend, break, lengthen, remove slice and split', () => {
    expect(run([slope()], { op: 'trim', pick: at(8, 0), edges: [seg(at(6, -1), at(6, 1))] })).toEqual([['line', [0, 0, 100], [6, 0, 103]]]);
    expect(run([slope()], { op: 'extend', pick: at(9, 0), boundaries: [seg(at(14, -1), at(14, 1))] })).toEqual([['line', [0, 0, 100], [14, 0, 107]]]);
    expect(run([slope()], { op: 'break', first: at(4, 0), second: at(6, 0) })).toEqual([['line', [0, 0, 100], [4, 0, 102]], ['line', [6, 0, 103], [10, 0, 105]]]);
    expect(run([slope()], { op: 'lengthen', mode: 'delta', value: 2, angle: false, pick: at(9, 0), to: null })).toEqual([['line', [0, 0, 100], [12, 0, 106]]]);
    expect(run([slope()], { op: 'lengthen', mode: 'delta', value: 2, angle: false, pick: at(1, 0), to: null })).toEqual([['line', [-2, 0, 99], [10, 0, 105]]]);
    const places = [{ kind: 'point', point: at(2, 0) }, { kind: 'point', point: at(8, 0) }] as const;
    expect(run([slope()], { op: 'removeSlice', pick: at(5, 0), places })).toEqual([['line', [0, 0, 100], [2, 0, 101]], ['line', [8, 0, 104], [10, 0, 105]]]);
    expect(run([slope()], { op: 'split', pick: at(5, 0), places: [places[0]] })).toEqual([['line', [0, 0, 100], [2, 0, 101]], ['line', [2, 0, 101], [10, 0, 105]]]);
  });

  it('offset: the copy has the heights of the line beside it', () => {
    const out = runKernel([slope()], { op: 'offset', side: at(5, 1), distance: 1 });
    expect(out.added.map(shown)).toEqual([['line', [0, 1, 100], [10, 1, 105]]]);
  });

  it('fillet: each line keeps its slope, and the arc lies at the first one’s height where it starts (D4)', () => {
    const out = runKernel([slope(), line([10, 0, 50], [10, 10, 60])], { op: 'fillet', picks: [at(5, 0), at(10, 5)], radius: 2 });
    expect(pieces(out)).toEqual([['line', [0, 0, 100], [8, 0, 104]], ['line', [10, 2, 52], [10, 10, 60]]]);
    expect(out.added.map(shown)).toEqual([['arc', [8, 2, 104]]]);
  });

  it('chamfer: the line between the cuts runs from the one height to the other, without trimming too', () => {
    const lines = () => [slope(), line([10, 0, 50], [10, 10, 60])];
    const op = { op: 'chamfer', picks: [at(5, 0), at(10, 5)], d1: 2, d2: 3 } as const;
    const out = runKernel(lines(), { ...op, trim: true });
    expect(pieces(out)).toEqual([['line', [0, 0, 100], [8, 0, 104]], ['line', [10, 3, 53], [10, 10, 60]]]);
    expect(out.added.map(shown)).toEqual([['line', [8, 0, 104], [10, 3, 53]]]);
    expect(runKernel(lines(), { ...op, trim: false }).added.map(shown)).toEqual([['line', [8, 0, 104], [10, 3, 53]]]);
  });

  it('DIVIDE and MEASURE put their points on the line', () => {
    expect(runKernel([slope()], { op: 'divide', parts: 4 }).added.map(shown)).toEqual([['point', [2.5, 0, 101.25]], ['point', [5, 0, 102.5]], ['point', [7.5, 0, 103.75]]]);
    expect(runKernel([slope()], { op: 'measure', length: 4, pick: at(9, 0) }).added.map(shown)).toEqual([['point', [6, 0, 103]], ['point', [2, 0, 101]]]);
  });

  it('a flat shape keeps its height, facing down too', () => {
    const trimmed = run([flat(8, [[0, 0], [10, 0], [10, 10]])], { op: 'trim', pick: at(10, 8), edges: [seg(at(9, 5), at(11, 5))] });
    expect(trimmed).toEqual([['flat', [0, 0, 8], [10, 0, 8], [10, 5, 8]]]);
    const below = new Circle();
    below.normal = new XYZ(0, 0, -1);
    below.center = new XYZ(-X, Y, -7);
    below.radius = 5;
    const [copy] = runKernel([below], { op: 'offset', side: at(8, 0), distance: 1 }).added as Circle[];
    expect([copy.radius, copy.center.z, copy.normal.z].map(round)).toEqual([6, -7, -1]);
  });
});

describe('D5, D7: join', () => {
  const join = (...entities: Entity[]): KernelOutcome => runKernel(entities, { op: 'join' });

  it('lines that run on at one slope become one line', () => {
    expect(pieces(join(slope(), line([10, 0, 105], [20, 0, 110])))).toEqual([['line', [0, 0, 100], [20, 0, 110]]]);
  });

  it('lines of different slopes keep the corner between them, in a 3D polyline', () => {
    expect(pieces(join(slope(), line([10, 0, 105], [20, 0, 105])))).toEqual([['3D', [0, 0, 100], [10, 0, 105], [20, 0, 105]]]);
    expect(pieces(join(slope(), line([10, 8, 101], [10, 0, 105])))).toEqual([['3D', [0, 0, 100], [10, 0, 105], [10, 8, 101]]]);
  });

  it('where they meet at different heights, the line selected first counts', () => {
    expect(pieces(join(slope(), line([10, 0, 50], [10, 8, 60])))).toEqual([['3D', [0, 0, 100], [10, 0, 105], [10, 8, 60]]]);
  });

  it('lines at one height make a flat polyline at it, and so does one that has no height', () => {
    expect(pieces(join(line([0, 0, 7], [10, 0, 7]), line([10, 0, 7], [10, 8, 7])))).toEqual([['flat', [0, 0, 7], [10, 0, 7], [10, 8, 7]]]);
    expect(pieces(join(line([0, 0, 0], [10, 0, 0]), line([10, 0, 7], [10, 8, 7])))).toEqual([['flat', [0, 0, 7], [10, 0, 7], [10, 8, 7]]]);
  });

  it('an arc among them: at one height it joins, at several it says why not', () => {
    const quarter = (z: number): Arc => arc(10, 2, z, 2, -Math.PI / 2, 0);
    expect(pieces(join(line([0, 0, 7], [10, 0, 7]), quarter(0)))).toEqual([['flat', [0, 0, 7], [10, 0, 7], [12, 2, 7]]]);
    expect(pieces(join(solid([[0, 0, 7], [10, 0, 7]]), quarter(7)))).toEqual([['flat', [0, 0, 7], [10, 0, 7], [12, 2, 7]]]);
    const refused = join(slope(), quarter(105));
    expect([refused.said, refused.replaced]).toEqual([['joinHeights'], []]);
  });

  it('a ring of lines closes', () => {
    const out = join(line([0, 0, 1], [10, 0, 2]), line([10, 0, 2], [10, 10, 3]), line([10, 10, 3], [0, 0, 1]));
    expect(pieces(out)).toEqual([['closed 3D', [0, 0, 1], [10, 0, 2], [10, 10, 3]]]);
  });
});

describe('D2: the line clicked last decides the corner’s height (Pythagoras, S1)', () => {
  // A rises from 100 to 102 over 10 m and is at 103 where they meet; B from 50 to 55, and is at 48.5 there. Both end before it.
  const A = (): Line => line([0, 0, 100], [10, 0, 102]);
  const B = (): Line => line([15, 3, 50], [15, 13, 55]);
  const connect = (a: Line, b: Line, both: boolean, ownSlopes = false): ReturnType<typeof shown>[] => {
    const clicked = (l: Line): Vec2 => [(l.startPoint.x + l.endPoint.x) / 2, (l.startPoint.y + l.endPoint.y) / 2];
    return run([a, b], { op: 'connect', picks: [clicked(a), clicked(b)], boundary: carrier(b), both, ownSlopes });
  };

  it('A, then double-click B: one corner at B’s height, its slope carried on', () => {
    expect(connect(A(), B(), true)).toEqual([['line', [0, 0, 100], [15, 0, 48.5]], ['line', [15, 0, 48.5], [15, 13, 55]]]);
  });

  it('B, then double-click A: one corner at A’s height', () => {
    expect(connect(B(), A(), true)).toEqual([['line', [15, 0, 103], [15, 13, 55]], ['line', [0, 0, 100], [15, 0, 103]]]);
  });

  it('with Shift each line keeps its slope, so there are two heights at one place', () => {
    expect(connect(A(), B(), true, true)).toEqual([['line', [0, 0, 100], [15, 0, 103]], ['line', [15, 0, 48.5], [15, 13, 55]]]);
  });

  it('a single click on B: A comes to its height, and B stays as it was', () => {
    expect(connect(A(), B(), false)).toEqual([['line', [0, 0, 100], [15, 0, 48.5]]]);
  });

  it('a line without heights: it takes the other’s at the corner, and never takes a height away', () => {
    const none = (): Line => line([0, 0, 0], [10, 0, 0]);
    expect(connect(none(), B(), true)).toEqual([['line', [0, 0, 0], [15, 0, 48.5]], ['line', [15, 0, 48.5], [15, 13, 55]]]);
    // Pythagoras loses B's slope here; Mercator doesn't (D2).
    expect(connect(B(), none(), true)).toEqual([['line', [15, 0, 48.5], [15, 13, 55]], ['line', [0, 0, 0], [15, 0, 48.5]]]);
  });

  it('a flat polyline becomes a 3D one for it; one with an arc keeps its height, and the command says so', () => {
    const op = { op: 'connect', picks: [at(9, 0), at(15, 8)], boundary: carrier(B()), both: false } as const;
    expect(run([flat(20, [[5, 5], [5, 0], [10, 0]]), B()], op)).toEqual([['3D', [5, 5, 20], [5, 0, 20], [15, 0, 48.5]]]);
    const round = runKernel([flat(20, [[4, 1, Math.SQRT2 - 1], [5, 0], [10, 0]]), B()], op);
    expect([pieces(round)[0][0], (round.replaced[0].pieces[0] as LwPolyline).elevation, round.said]).toEqual(['flat', 20, ['heightFlat']]);
  });

  it('Extend selected: the ends take the boundary’s height, and without it (Shift) keep their slope; it stays itself', () => {
    const a = A();
    const b = B();
    b.handle = 0x2a;
    const op = { op: 'reach', mode: 'extend', boundary: carrier(b), pick: at(15, 8) } as const;
    expect(run([a, b], { ...op, onto: '2A' })).toEqual([['line', [0, 0, 100], [15, 0, 48.5]]]);
    expect(run([A()], op)).toEqual([['line', [0, 0, 100], [15, 0, 103]]]);
  });

  it('Trim selected never changes a slope', () => {
    const wall = line([5, -5, 7], [5, 5, 7]);
    expect(run([A()], { op: 'reach', mode: 'trim', boundary: carrier(wall) })).toEqual([['line', [0, 0, 100], [5, 0, 101]]]);
  });
});

describe('D5: the tools take 3D polylines', () => {
  const road = (): Polyline3D => solid([[0, 0, 100], [10, 0, 110], [10, 10, 100]]);

  it('trim, extend, break and lengthen', () => {
    expect(run([road()], { op: 'trim', pick: at(10, 8), edges: [seg(at(9, 5), at(11, 5))] })).toEqual([['3D', [0, 0, 100], [10, 0, 110], [10, 5, 105]]]);
    expect(run([road()], { op: 'extend', pick: at(10, 9), boundaries: [seg(at(9, 12), at(11, 12))] })).toEqual([['3D', [0, 0, 100], [10, 0, 110], [10, 12, 98]]]);
    expect(run([road()], { op: 'break', first: at(5, 0), second: at(10, 5) })).toEqual([['3D', [0, 0, 100], [5, 0, 105]], ['3D', [10, 5, 105], [10, 10, 100]]]);
    expect(run([road()], { op: 'lengthen', mode: 'delta', value: 2, angle: false, pick: at(0, 0), to: null })).toEqual([['3D', [-2, 0, 98], [10, 0, 110], [10, 10, 100]]]);
  });

  it('offset: to both sides the corners keep their heights, and an outside corner stays a corner', () => {
    const side = (p: Vec2) => runKernel([road()], { op: 'offset', side: p, distance: 1 }).added.map(shown);
    expect(side(at(5, 2))).toEqual([['3D', [0, 1, 100], [9, 1, 110], [9, 10, 100]]]);
    expect(side(at(5, -2))).toEqual([['3D', [0, -1, 100], [11, -1, 110], [11, 10, 100]]]);
  });

  it('offset round a hairpin: short straight pieces at the corner’s height, as it has no arcs', () => {
    const [copy] = runKernel([solid([[0, 0, 100], [10, 0, 110], [0, 0.001, 100]])], { op: 'offset', side: at(5, -1), distance: 1 }).added;
    const corners = (copy as Polyline3D).vertices.map((v) => local(v.location));
    expect(copy).toBeInstanceOf(Polyline3D);
    expect(corners.length).toBeGreaterThan(8);
    expect(corners.filter(([x]) => x > 10).every(([, , z]) => Math.abs(z - 110) < 1e-3)).toBe(true);
  });

  it('a ring keeps its heights all the way round', () => {
    const ring = solid([[0, 0, 1], [10, 0, 2], [10, 10, 3], [0, 10, 4]], true);
    expect(runKernel([ring], { op: 'offset', side: at(5, 1), distance: 1 }).added.map(shown)).toEqual([['closed 3D', [1, 1, 1], [9, 1, 2], [9, 9, 3], [1, 9, 4]]]);
  });

  it('cut where it crosses itself, each end has the height of its own piece', () => {
    const loop = solid([[0, 0, 100], [10, 0, 100], [10, 10, 50], [5, 10, 50], [5, -5, 50]]);
    const out = run([loop], { op: 'trim', pick: at(10, 5), edges: [seg(at(4, -1), at(6, 1))] });
    expect(out).toEqual([['3D', [0, 0, 100], [5, 0, 100]], ['3D', [5, 0, 50], [5, -5, 50]]]);
  });

  it('explode gives its lines, reverse turns its corners, and stretch moves them in the plan', () => {
    expect(run([road()], { op: 'explode' })).toEqual([['line', [0, 0, 100], [10, 0, 110]], ['line', [10, 0, 110], [10, 10, 100]]]);
    const turned = road();
    expect(reverseEntity(turned)).toBe(true);
    expect(shown(turned)).toEqual(['3D', [10, 10, 100], [10, 0, 110], [0, 0, 100]]);
    const ring = solid([[0, 0, 1], [10, 0, 2], [10, 10, 3]], true);
    reverseEntity(ring);
    expect(shown(ring)).toEqual(['closed 3D', [0, 0, 1], [10, 10, 3], [10, 0, 2]]);
    const stretched = road();
    expect(stretchEntity(stretched, [at(9, -1), at(11, -1), at(11, 1), at(9, 1)], [3, 0])).toBe(true);
    expect(shown(stretched)).toEqual(['3D', [0, 0, 100], [13, 0, 110], [10, 10, 100]]);
  });

  it('chamfer cuts its corners on their slopes', () => {
    expect(run([road()], { op: 'chamferPolyline', d1: 2, d2: 2 })).toEqual([['3D', [0, 0, 100], [8, 0, 108], [10, 2, 108], [10, 10, 100]]]);
  });

  it('one drawn as a curve beside its corners is refused', () => {
    const fitted = road();
    fitted.setFlags(PolylineFlags.SplineFit);
    expect(runKernel([fitted], { op: 'offset', side: at(5, 2), distance: 1 }).refused).toEqual(['POLYLINE']);
  });
});

describe('OVERKILL looks at heights', () => {
  const overkill = (...entities: Entity[]): KernelOutcome => runKernel(entities, { op: 'overkill', tolerance: 1e-6, ignore: [] });
  const point = (z: number): Point => {
    const result = new Point();
    result.layer = layer;
    result.location = xyz([1, 1, z]);
    return result;
  };

  it('points, lines and polylines on top of each other at other heights all stay', () => {
    expect(overkill(point(10), point(12)).said).toEqual(['overkillNothing']);
    expect(overkill(slope(), line([0, 0, 50], [10, 0, 55])).said).toEqual(['overkillNothing']);
    expect(overkill(flat(1, [[0, 0], [5, 0], [5, 5]]), flat(2, [[0, 0], [5, 0], [5, 5]])).said).toEqual(['overkillNothing']);
    expect(overkill(arc(0, 0, 1, 5, 0, 1), arc(0, 0, 2, 5, 0.5, 2)).said).toEqual(['overkillNothing']);
    expect(overkill(point(10), point(10)).said).toEqual(['overkill:1:0']);
  });

  it('a 3D polyline and its double, drawn the other way round, are one', () => {
    const road: Corner[] = [[0, 0, 100], [10, 0, 110], [10, 10, 100]];
    expect(overkill(solid(road), solid([...road].reverse())).said).toEqual(['overkill:1:0']);
    expect(overkill(solid(road), solid([road[0], road[1], [10, 10, 101]])).said).toEqual(['overkillNothing']);
  });

  it('two lines on one slope become one with the heights of its ends, whatever way they run', () => {
    const out = overkill(line([6, 0, 103], [0, 0, 100]), line([4, 0, 102], [10, 0, 105]));
    expect(out.said).toEqual(['overkill:0:1']);
    const [kept] = pieces(out);
    expect([...kept.slice(1)].sort((p, q) => (p as number[])[0] - (q as number[])[0])).toEqual([[0, 0, 100], [10, 0, 105]]);
  });
});
