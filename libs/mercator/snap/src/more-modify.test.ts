import { Arc, Circle, Layer, Line, LwPolyline, LwPolylineVertex, Point, Polyline3D, Solid, TextEntity, XY, XYZ, type Entity } from '@mintplayer/mercator-cad';
import type { TangentCurve, Vec2 } from '@mintplayer/mercator-core';
import { describe, expect, it } from 'vitest';
import { entityPolyline } from './entity-polyline';
import { runKernel } from './kernel-edits';
import { alignSimilarity, copyPlan, insideWindow, pathMatrices, polarMatrices, rectangularMatrices, reverseEntity, stretchEntity, type Place } from './more-modify';

// M5e's tools (PRD §5.40) on real entities, in Lambert 72 coordinates as survey drawings have them.

const X = 150_000;
const Y = 170_000;
const layer = new Layer('0');

const line = (x0: number, y0: number, x1: number, y1: number): Line => {
  const result = new Line();
  result.layer = layer;
  result.startPoint = new XYZ(X + x0, Y + y0, 0);
  result.endPoint = new XYZ(X + x1, Y + y1, 0);
  return result;
};

const arc = (cx: number, cy: number, radius: number, start: number, end: number): Arc => {
  const result = new Arc();
  result.layer = layer;
  result.center = new XYZ(X + cx, Y + cy, 0);
  result.radius = radius;
  result.startAngle = start;
  result.endAngle = end;
  return result;
};

const polyline = (points: [number, number, number?][], closed = false): LwPolyline => {
  const result = new LwPolyline();
  result.layer = layer;
  result.vertices = points.map(([x, y, bulge]) => {
    const vertex = new LwPolylineVertex(new XY(X + x, Y + y));
    vertex.bulge = bulge ?? 0;
    return vertex;
  });
  result.isClosed = closed;
  return result;
};

const local = (p: { x: number; y: number }): [number, number] => [Math.round((p.x - X) * 1e6) / 1e6, Math.round((p.y - Y) * 1e6) / 1e6];
const at = (x: number, y: number): Vec2 => [X + x, Y + y];
const box = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

describe('M5e: array matrices', () => {
  it('ARRAYRECT: every cell but the original, rows up and columns across', () => {
    const matrices = rectangularMatrices(2, 3, 5, 10);
    expect(matrices).toHaveLength(5);
    expect(matrices.map((m) => [m[4], m[5]])).toEqual([[10, 0], [20, 0], [0, 5], [10, 5], [20, 5]]);
  });

  it('ARRAYPOLAR: a whole turn spaces the items evenly, rotating them', () => {
    const matrices = polarMatrices(at(0, 0), 4, 2 * Math.PI, true, at(1, 0));
    expect(matrices).toHaveLength(3);
    expect(Math.atan2(matrices[0][1], matrices[0][0])).toBeCloseTo(Math.PI / 2, 9);
  });

  it('ARRAYPOLAR: a part of a turn puts the last item at its end; items that do not rotate keep their look', () => {
    const matrices = polarMatrices(at(0, 0), 3, Math.PI, false, at(10, 0));
    expect(matrices).toHaveLength(2);
    // Not rotating: a pure move, 10 across turned by 90 degrees is (0, 10), so the move is (-10, 10).
    expect([matrices[0][0], matrices[0][1]]).toEqual([1, 0]);
    expect(matrices[0][4]).toBeCloseTo(-10, 6);
    expect(matrices[0][5]).toBeCloseTo(10, 6);
  });

  it('ARRAYPATH: items spaced along the path from its start, turned with it when aligned', () => {
    const path = entityPolyline(polyline([[0, 0], [10, 0], [10, 10]]))!;
    const matrices = pathMatrices(path, 3, null, true, at(0, 0));
    // Three items over 20 m: at the start (the original's place, left out), at 10 m (the corner), at 20 m.
    expect(matrices).toHaveLength(2);
    expect(pathMatrices(path, 3, null, false, at(0, 0)).map((m) => [m[4], m[5]])).toEqual([[10, 0], [10, 10]]);
    // The last item stands at (10, 10) with the path's turn of 90 degrees.
    const last = matrices[1];
    expect(Math.atan2(last[1], last[0])).toBeCloseTo(Math.PI / 2, 9);
    const spaced = pathMatrices(path, null, 4, false, at(0, 0));
    expect(spaced).toHaveLength(5);
  });

  it('copyPlan: the path is not copied', () => {
    const plan = copyPlan({ op: 'arrayPath', count: 2, spacing: null, align: false, base: at(0, 0) }, [polyline([[0, 0], [10, 0]]), line(0, 0, 1, 1)])!;
    expect(plan.skip).toBe(1);
    expect(plan.matrices).toHaveLength(1);
    expect(copyPlan({ op: 'reverse' }, [])).toBeNull();
  });
});

describe('M5e: align', () => {
  it('one pair moves, two pairs turn, and scale only when asked', () => {
    expect(alignSimilarity([[at(0, 0), at(5, 5)]], false)).toEqual([1, 0, 0, 1, 5 + 0 * 0, 5]);
    const turned = alignSimilarity([[at(0, 0), at(0, 0)], [at(10, 0), at(0, 20)]], false)!;
    expect(turned[0]).toBeCloseTo(0, 9);
    expect(turned[1]).toBeCloseTo(1, 9);
    const scaled = alignSimilarity([[at(0, 0), at(0, 0)], [at(10, 0), at(0, 20)]], true)!;
    expect(scaled[1]).toBeCloseTo(2, 9);
    expect(alignSimilarity([[at(0, 0), at(1, 1)], [at(0, 0), at(5, 5)]], false)).toBeNull();
  });
});

describe('M5e: chamfer', () => {
  const lines = () => [line(0, 0, 10, 0), line(0, 0, 0, 10)];

  it('cuts two lines and adds the joining line', () => {
    const [a, b] = lines();
    const out = runKernel([a, b], { op: 'chamfer', picks: [at(8, 0), at(0, 8)], d1: 2, d2: 3, trim: true });
    expect(out.replaced).toHaveLength(2);
    const first = out.replaced[0].pieces[0] as Line;
    expect([local(first.startPoint), local(first.endPoint)]).toEqual([[10, 0], [2, 0]]);
    const joining = out.added[0] as Line;
    expect([local(joining.startPoint), local(joining.endPoint)]).toEqual([[2, 0], [0, 3]]);
  });

  it('without Trim the lines stay', () => {
    const [a, b] = lines();
    const out = runKernel([a, b], { op: 'chamfer', picks: [at(8, 0), at(0, 8)], d1: 2, d2: 2, trim: false });
    expect(out.replaced).toHaveLength(0);
    expect(out.added).toHaveLength(1);
  });

  it('refuses an arc, and says why a distance is too large', () => {
    const [a] = lines();
    expect(runKernel([a, arc(0, 0, 5, 0, 1)], { op: 'chamfer', picks: [at(8, 0), at(5, 1)], d1: 1, d2: 1, trim: true }).refused).toEqual(['ARC']);
    const [c, d] = lines();
    expect(runKernel([c, d], { op: 'chamfer', picks: [at(8, 0), at(0, 8)], d1: 11, d2: 1, trim: true }).said).toEqual(['chamferTooLarge']);
  });

  it('the Polyline option cuts every vertex between straight segments, not the ends', () => {
    const square = polyline([[0, 0], [10, 0], [10, 10], [0, 10]], true);
    const out = runKernel([square], { op: 'chamferPolyline', d1: 1, d2: 1 });
    const result = out.replaced[0].pieces[0] as LwPolyline;
    expect(result.vertices).toHaveLength(8);
    expect(result.isClosed).toBe(true);
    const open = runKernel([polyline([[0, 0], [10, 0], [10, 10]])], { op: 'chamferPolyline', d1: 2, d2: 2 });
    expect((open.replaced[0].pieces[0] as LwPolyline).vertices.map((v) => [v.location.x - X, v.location.y - Y])).toEqual([[0, 0], [8, 0], [10, 2], [10, 10]]);
  });
});

describe('M5e: stretch', () => {
  it('insideWindow: a polygon, not only a rectangle', () => {
    expect(insideWindow(box(0, 0, 10, 10), at(5, 5))).toBe(true);
    expect(insideWindow(box(0, 0, 10, 10), at(11, 5))).toBe(false);
  });

  it('a line moves the end inside the window', () => {
    const l = line(0, 0, 10, 0);
    expect(stretchEntity(l, box(8, -1, 12, 1), [0, 5])).toBe(true);
    expect([local(l.startPoint), local(l.endPoint)]).toEqual([[0, 0], [10, 5]]);
  });

  it('an entity wholly inside moves whole; one outside stays', () => {
    const l = line(1, 1, 2, 2);
    expect(stretchEntity(l, box(0, 0, 5, 5), [10, 0])).toBe(true);
    expect(local(l.startPoint)).toEqual([11, 1]);
    expect(stretchEntity(line(20, 20, 30, 30), box(0, 0, 5, 5), [10, 0])).toBe(false);
  });

  it('a polyline moves the vertices inside and keeps its bulges', () => {
    const p = polyline([[0, 0], [10, 0, 0.5], [10, 10]]);
    expect(stretchEntity(p, box(9, -1, 11, 1), [0, -2])).toBe(true);
    expect(p.vertices.map((v) => [v.location.x - X, v.location.y - Y, v.bulge])).toEqual([[0, 0, 0], [10, -2, 0.5], [10, 10, 0]]);
  });

  it('a circle, a text and a point move only with their centre or insertion point inside', () => {
    const circle = new Circle();
    circle.center = new XYZ(X + 5, Y + 5, 0);
    circle.radius = 20;
    expect(stretchEntity(circle, box(0, 0, 10, 10), [1, 1])).toBe(true);
    expect(local(circle.center)).toEqual([6, 6]);
    const outside = new Circle();
    outside.center = new XYZ(X + 50, Y, 0);
    outside.radius = 100;
    expect(stretchEntity(outside, box(0, 0, 10, 10), [1, 1])).toBe(false);
    const point = new Point();
    point.location = new XYZ(X + 2, Y + 2, 0);
    expect(stretchEntity(point, box(0, 0, 10, 10), [0, 3])).toBe(true);
    const text = new TextEntity();
    text.insertPoint = new XYZ(X + 50, Y, 0);
    expect(stretchEntity(text, box(0, 0, 10, 10), [0, 3])).toBe(false);
  });

  it('an arc stretched at one end keeps its included angle and follows the chord', () => {
    // A quarter circle of radius 10 from (10, 0) to (0, 10); its start moves 10 up the x axis.
    const a = arc(0, 0, 10, 0, Math.PI / 2);
    expect(stretchEntity(a, box(9, -1, 11, 1), [10, 0])).toBe(true);
    const [first, last] = [entityPolyline(a)!.vertices[0], entityPolyline(a)!.vertices.at(-1)!];
    expect([first[0] - X, first[1] - Y]).toEqual([expect.closeTo(20, 6), expect.closeTo(0, 6)]);
    expect([last[0] - X, last[1] - Y]).toEqual([expect.closeTo(0, 6), expect.closeTo(10, 6)]);
    expect(a.radius).toBeCloseTo(Math.hypot(20, 10) / (2 * Math.sin(Math.PI / 4)), 6);
    expect(((a.endAngle - a.startAngle) + 2 * Math.PI) % (2 * Math.PI)).toBeCloseTo(Math.PI / 2, 6);
  });

  it('the kernel op returns the changed entities and says when nothing was in the window', () => {
    const out = runKernel([line(0, 0, 10, 0), line(100, 0, 110, 0)], { op: 'stretch', window: box(8, -1, 12, 1), by: [0, 1] });
    expect(out.replaced).toHaveLength(1);
    expect(runKernel([line(100, 0, 110, 0)], { op: 'stretch', window: box(8, -1, 12, 1), by: [0, 1] }).said).toEqual(['stretchNothing']);
  });
});

describe('M5e: lengthen', () => {
  const lengthen = (entity: Entity, extra: Partial<{ mode: 'delta' | 'percent' | 'total' | 'dynamic'; value: number; angle: boolean; pick: Vec2; to: Vec2 | null }>) =>
    runKernel([entity], { op: 'lengthen', mode: 'delta', value: 0, angle: false, pick: at(0, 0), to: null, ...extra });

  it('Delta lengthens the end nearest the pick', () => {
    const out = lengthen(line(0, 0, 10, 0), { value: 5, pick: at(9, 0) });
    const l = out.replaced[0].pieces[0] as Line;
    expect([local(l.startPoint), local(l.endPoint)]).toEqual([[0, 0], [15, 0]]);
    const other = lengthen(line(0, 0, 10, 0), { value: -4, pick: at(1, 0) }).replaced[0].pieces[0] as Line;
    expect([local(other.startPoint), local(other.endPoint)]).toEqual([[4, 0], [10, 0]]);
  });

  it('Percent and Total', () => {
    const percent = lengthen(line(0, 0, 10, 0), { mode: 'percent', value: 150, pick: at(9, 0) }).replaced[0].pieces[0] as Line;
    expect(local(percent.endPoint)).toEqual([15, 0]);
    const total = lengthen(line(0, 0, 10, 0), { mode: 'total', value: 7, pick: at(9, 0) }).replaced[0].pieces[0] as Line;
    expect(local(total.endPoint)).toEqual([7, 0]);
  });

  it('Dynamic follows the point along the line', () => {
    const l = lengthen(line(0, 0, 10, 0), { mode: 'dynamic', pick: at(9, 0), to: at(13, 4) }).replaced[0].pieces[0] as Line;
    expect(local(l.endPoint)).toEqual([13, 0]);
  });

  it('an arc takes a delta in length or in angle at its end', () => {
    const byLength = lengthen(arc(0, 0, 10, 0, Math.PI / 2), { value: 10 * (Math.PI / 4), pick: at(0, 10) }).replaced[0].pieces[0] as Arc;
    expect(byLength.endAngle).toBeCloseTo((3 * Math.PI) / 4, 6);
    const byAngle = lengthen(arc(0, 0, 10, 0, Math.PI / 2), { value: Math.PI / 4, angle: true, pick: at(10, 0) }).replaced[0].pieces[0] as Arc;
    expect(byAngle.startAngle).toBeCloseTo(-Math.PI / 4 + 2 * Math.PI, 6);
  });

  it('an open polyline changes its end segment; a closed one or a shrink to nothing is refused with a message', () => {
    const out = lengthen(polyline([[0, 0], [10, 0], [10, 10]]), { value: 5, pick: at(10, 9) }).replaced[0].pieces[0] as LwPolyline;
    expect(out.vertices.map((v) => [v.location.x - X, v.location.y - Y])).toEqual([[0, 0], [10, 0], [10, 15]]);
    expect(lengthen(polyline([[0, 0], [1, 0], [1, 1]], true), { value: 1 }).said).toEqual(['lengthenClosed']);
    expect(lengthen(line(0, 0, 10, 0), { value: -10, pick: at(9, 0) }).said).toEqual(['lengthenNothing']);
  });
});

describe('styles PRD D44: Pythagoras\' extend, trim and connect', () => {
  const wall = (x: number): TangentCurve => ({ kind: 'line', a: at(x, -50), b: at(x, 50) });
  const ends = (entity: Entity): [number, number][] => {
    const l = entity as Line;
    return [local(l.startPoint), local(l.endPoint)];
  };

  it('extendSelected carries each short line to the boundary\'s line, extended; lines that reach it stay', () => {
    const lines = [line(0, 0, 4, 0), line(0, 5, 4, 7), line(0, 9, 20, 9), line(0, 20, 4, 20)];
    const out = runKernel(lines, { op: 'reach', mode: 'extend', boundary: wall(10) });
    expect(out.replaced.map((r) => lines.indexOf(r.original as Line))).toEqual([0, 1, 3]);
    expect(ends(out.replaced[0].pieces[0])).toEqual([[0, 0], [10, 0]]);
    expect(ends(out.replaced[1].pieces[0])).toEqual([[0, 5], [10, 10]]);
  });

  it('extendSelected says so when nothing changed', () => {
    expect(runKernel([line(0, 0, 20, 0)], { op: 'reach', mode: 'extend', boundary: wall(10) }).said).toEqual(['reachNothing']);
  });

  it('trimSelected cuts each line that crosses the boundary back to it', () => {
    const out = runKernel([line(0, 0, 12, 0), line(8, 3, 30, 3), line(0, 5, 4, 5)], { op: 'reach', mode: 'trim', boundary: wall(10) });
    expect(out.replaced).toHaveLength(2);
    expect(ends(out.replaced[0].pieces[0])).toEqual([[0, 0], [10, 0]]);
    expect(ends(out.replaced[1].pieces[0])).toEqual([[10, 3], [30, 3]]);
  });

  it('an arc extends to a line and trims to it', () => {
    const extended = runKernel([arc(0, 0, 10, 0, Math.PI / 12)], { op: 'reach', mode: 'extend', boundary: { kind: 'line', a: at(-50, 5), b: at(50, 5) } });
    expect((extended.replaced[0].pieces[0] as Arc).endAngle).toBeCloseTo(Math.asin(0.5), 6);
    const trimmed = runKernel([arc(0, 0, 10, 0, Math.PI / 2)], { op: 'reach', mode: 'trim', boundary: { kind: 'line', a: at(-50, 5), b: at(50, 5) } });
    expect((trimmed.replaced[0].pieces[0] as Arc).startAngle).toBeCloseTo(Math.asin(0.5), 6);
  });

  it('connectTrim brings the end of the first line, nearest its pick, to where the two lines meet, extended', () => {
    const first = line(0, 0, 4, 0);
    const out = runKernel([first], { op: 'connect', picks: [at(3.5, 0), at(10, 3)], boundary: { kind: 'line', a: at(10, -5), b: at(10, 5) }, both: false });
    expect(ends(out.replaced[0].pieces[0])).toEqual([[0, 0], [10, 0]]);
    expect(out.replaced).toHaveLength(1);
  });

  it('connectTrim shortens a line that runs past the other, and the part that was clicked stays (F8)', () => {
    const out = runKernel([line(0, 0, 15, 0)], { op: 'connect', picks: [at(14, 0), at(10, 3)], boundary: wall(10), both: false });
    expect(ends(out.replaced[0].pieces[0])).toEqual([[10, 0], [15, 0]]);
  });

  it('a double-click brings the second object to the meeting point too', () => {
    const out = runKernel([line(0, 0, 4, 0), line(10, 5, 10, 8)], {
      op: 'connect',
      picks: [at(3.5, 0), at(10, 5.5)],
      boundary: { kind: 'line', a: at(10, 5), b: at(10, 8) },
      both: true,
    });
    expect(out.replaced).toHaveLength(2);
    expect(ends(out.replaced[0].pieces[0])).toEqual([[0, 0], [10, 0]]);
    expect(ends(out.replaced[1].pieces[0])).toEqual([[10, 0], [10, 8]]);
  });

  it('connectTrim of parallel lines says so', () => {
    const out = runKernel([line(0, 0, 4, 0)], { op: 'connect', picks: [at(3.5, 0), at(2, 3)], boundary: { kind: 'line', a: at(0, 3), b: at(4, 3) }, both: false });
    expect(out.said).toEqual(['connectNothing']);
  });
});

describe('extrude (3D views PRD D25)', () => {
  it('gives what is flat, or a straight line, a thickness, and 0 takes it away', () => {
    const shapes = [line(0, 0, 4, 0), arc(0, 0, 2, 0, 1), new Circle(), polyline([[0, 0], [4, 0], [4, 3]], true), new Solid()];
    const outcome = runKernel(shapes, { op: 'extrude', height: 2.5 });
    expect(shapes.map(({ thickness }) => thickness)).toEqual([2.5, 2.5, 2.5, 2.5, 2.5]);
    expect(outcome.replaced.map(({ original }) => original)).toEqual(shapes);
    runKernel(shapes, { op: 'extrude', height: 0 });
    expect(shapes.map(({ thickness }) => thickness)).toEqual([0, 0, 0, 0, 0]);
  });

  it('raises what is turned down as well: its thickness runs along its normal', () => {
    const turned = polyline([[0, 0], [4, 0], [4, 3]], true);
    turned.normal = new XYZ(0, 0, -1);
    runKernel([turned], { op: 'extrude', height: 3 });
    expect(turned.thickness).toBe(-3);
    runKernel([turned], { op: 'extrude', height: 0 });
    expect(turned.thickness).toBe(0);
  });

  it('refuses what has no thickness, by name', () => {
    expect(runKernel([new TextEntity(), new Polyline3D()], { op: 'extrude', height: 1 }).refused).toEqual(['TEXT', 'POLYLINE']);
  });
});

describe('M5e: reverse', () => {
  it('a line swaps its ends', () => {
    const l = line(0, 0, 10, 5);
    expect(reverseEntity(l)).toBe(true);
    expect([local(l.startPoint), local(l.endPoint)]).toEqual([[10, 5], [0, 0]]);
  });

  it('an arc keeps its look: the ends swap through the opposite normal', () => {
    const a = arc(0, 0, 10, 0, Math.PI / 2);
    reverseEntity(a);
    expect(a.normal.z).toBe(-1);
    const polyline = entityPolyline(a)!;
    // Run clockwise now: from (0, 10) to (10, 0).
    expect([polyline.vertices[0][0] - X, polyline.vertices[0][1] - Y]).toEqual([expect.closeTo(0, 6), expect.closeTo(10, 6)]);
    const end = polyline.vertices.at(-1)!;
    expect([end[0] - X, end[1] - Y]).toEqual([expect.closeTo(10, 6), expect.closeTo(0, 6)]);
    reverseEntity(a);
    expect(a.normal.z).toBe(1);
    expect(a.startAngle).toBeCloseTo(0, 9);
    expect(a.endAngle).toBeCloseTo(Math.PI / 2, 9);
  });

  it('a polyline runs back to front, each bulge turned round', () => {
    const p = polyline([[0, 0, 0.5], [10, 0, 0], [10, 10]]);
    reverseEntity(p);
    expect(p.vertices.map((v) => [v.location.x - X, v.location.y - Y, v.bulge])).toEqual([[10, 10, 0], [10, 0, -0.5], [0, 0, 0]]);
  });

  it('a closed polygon keeps its first vertex', () => {
    const p = polyline([[0, 0], [10, 0], [10, 10]], true);
    reverseEntity(p);
    expect(p.vertices.map((v) => [v.location.x - X, v.location.y - Y])).toEqual([[0, 0], [10, 10], [10, 0]]);
  });

  it('a type without a direction is refused by name', () => {
    expect(runKernel([new Circle()], { op: 'reverse' }).refused).toEqual(['CIRCLE']);
  });
});

describe('M5e: divide and measure', () => {
  const positions = (points: Entity[]) => points.map((p) => local((p as Point).location));

  it('DIVIDE puts one fewer points than parts on an open object, from its start', () => {
    const out = runKernel([line(0, 0, 12, 0)], { op: 'divide', parts: 4 });
    expect(positions(out.added)).toEqual([[3, 0], [6, 0], [9, 0]]);
  });

  it('DIVIDE of a closed object puts as many points as parts, the first at its start', () => {
    const out = runKernel([polyline([[0, 0], [10, 0], [10, 10], [0, 10]], true)], { op: 'divide', parts: 4 });
    expect(positions(out.added)).toEqual([[0, 0], [10, 0], [10, 10], [0, 10]]);
  });

  it('MEASURE counts from the end nearest the pick and stops short of the other end', () => {
    const out = runKernel([line(0, 0, 10, 0)], { op: 'measure', length: 4, pick: at(9, 0) });
    expect(positions(out.added)).toEqual([[6, 0], [2, 0]]);
    expect(runKernel([line(0, 0, 3, 0)], { op: 'measure', length: 4, pick: at(0, 0) }).said).toEqual(['measureNothing']);
  });

  it('the points keep the layer of the object', () => {
    expect(runKernel([line(0, 0, 12, 0)], { op: 'divide', parts: 2 }).added[0].layer).toBe(layer);
  });
});

describe('M5e: overkill', () => {
  it('deletes a duplicate, even drawn the other way, and says so', () => {
    const [a, b, c] = [line(0, 0, 10, 0), line(10, 0, 0, 0), line(0, 5, 10, 5)];
    const out = runKernel([a, b, c], { op: 'overkill', tolerance: 1e-6, ignore: [] });
    expect(out.replaced.map((r) => [r.original === b, r.pieces.length])).toEqual([[true, 0]]);
    expect(out.said).toEqual(['overkill:1:0']);
  });

  it('keeps a duplicate that differs in a general property unless Ignore names it', () => {
    const other = new Layer('Roads');
    const [a, b] = [line(0, 0, 10, 0), line(0, 0, 10, 0)];
    b.layer = other;
    expect(runKernel([a, b], { op: 'overkill', tolerance: 1e-6, ignore: [] }).said).toEqual(['overkillNothing']);
    expect(runKernel([a, b], { op: 'overkill', tolerance: 1e-6, ignore: ['Layer'] }).said).toEqual(['overkill:1:0']);
  });

  it('merges lines that overlap or touch along one line, not those apart', () => {
    const [a, b, c, apart] = [line(0, 0, 6, 0), line(4, 0, 10, 0), line(10, 0, 12, 0), line(20, 0, 25, 0)];
    const out = runKernel([a, b, c, apart], { op: 'overkill', tolerance: 1e-6, ignore: [] });
    expect(out.said).toEqual(['overkill:0:2']);
    expect([local(a.startPoint), local(a.endPoint)]).toEqual([[0, 0], [12, 0]]);
    expect(out.replaced.filter((r) => r.pieces.length === 0).map((r) => r.original)).toEqual([b, c]);
    expect(out.replaced.some((r) => r.original === apart)).toBe(false);
  });

  it('does not merge lines that are not collinear', () => {
    expect(runKernel([line(0, 0, 10, 0), line(5, 1, 15, 1)], { op: 'overkill', tolerance: 1e-6, ignore: [] }).said).toEqual(['overkillNothing']);
  });

  it('merges concentric arcs that overlap or touch', () => {
    const [a, b] = [arc(0, 0, 10, 0, 1), arc(0, 0, 10, 0.5, 2)];
    const out = runKernel([a, b], { op: 'overkill', tolerance: 1e-6, ignore: [] });
    expect(out.said).toEqual(['overkill:0:1']);
    expect(a.startAngle).toBeCloseTo(0, 9);
    expect(a.endAngle).toBeCloseTo(2, 9);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// #804: Pythagoras' four line tools (docs/mercator_line_tools_PRD.md)

describe('#804: Connect (SC1 to SC8, SC11, F8)', () => {
  const circleAt = (cx: number, cy: number, radius: number): Circle => {
    const result = new Circle();
    result.layer = layer;
    result.center = new XYZ(X + cx, Y + cy, 0);
    result.radius = radius;
    return result;
  };
  const wallLine = (x: number): Line => line(x, -5, x, 5);
  const carrier = (l: Line): TangentCurve => ({ kind: 'line', a: [l.startPoint.x, l.startPoint.y], b: [l.endPoint.x, l.endPoint.y] });
  const connect = (a: Entity, b: Entity, picks: [Vec2, Vec2], boundary: TangentCurve, both = false) => runKernel([a, b], { op: 'connect', picks, boundary, both });
  const ends = (entity: Entity): [number, number][] => [local((entity as Line).startPoint), local((entity as Line).endPoint)];
  const vertices = (entity: Entity): [number, number][] => (entity as LwPolyline).vertices.map((v) => local(v.location));

  it('SC1: a line short of the other runs its nearer end on to it', () => {
    const wall = wallLine(10);
    const out = connect(line(0, 0, 4, 0), wall, [at(3.5, 0), at(10, 3)], carrier(wall));
    expect(ends(out.replaced[0].pieces[0])).toEqual([[0, 0], [10, 0]]);
    expect(out.replaced).toHaveLength(1);
  });

  it('SC2, F8: a line that runs past the other is cut back and the part that was clicked stays', () => {
    const wall = wallLine(10);
    const past = connect(line(0, 0, 15, 0), wall, [at(14, 0), at(10, 3)], carrier(wall));
    expect(ends(past.replaced[0].pieces[0])).toEqual([[10, 0], [15, 0]]);
    const short = connect(line(0, 0, 15, 0), wall, [at(2, 0), at(10, 3)], carrier(wall));
    expect(ends(short.replaced[0].pieces[0])).toEqual([[0, 0], [10, 0]]);
  });

  it('SC3: a double-click brings the second object to the corner too, each keeping the part clicked', () => {
    const wall = wallLine(10);
    const out = connect(line(0, 0, 15, 0), wall, [at(14, 0), at(10, 4)], carrier(wall), true);
    expect(out.replaced).toHaveLength(2);
    expect(ends(out.replaced[0].pieces[0])).toEqual([[10, 0], [15, 0]]);
    expect(ends(out.replaced[1].pieces[0])).toEqual([[10, 0], [10, 5]]);
  });

  it('SC3: a second line that stops short is brought to the meeting by its end nearest the click', () => {
    const second = line(10, 5, 10, 8);
    const out = connect(line(0, 0, 4, 0), second, [at(3.5, 0), at(10, 5.5)], carrier(second), true);
    expect(ends(out.replaced[0].pieces[0])).toEqual([[0, 0], [10, 0]]);
    expect(ends(out.replaced[1].pieces[0])).toEqual([[10, 0], [10, 8]]);
  });

  it('SC4: against a circle the crossing nearest the click on the circle is taken', () => {
    const ring = circleAt(10, 0, 3);
    const boundary: TangentCurve = { kind: 'circle', center: at(10, 0), radius: 3 };
    const near7 = connect(line(0, 0, 4, 0), ring, [at(3.5, 0), at(7.1, 0.5)], boundary);
    expect(ends(near7.replaced[0].pieces[0])).toEqual([[0, 0], [7, 0]]);
    const near13 = connect(line(0, 0, 4, 0), ring, [at(3.5, 0), at(12.9, 0.5)], boundary);
    expect(ends(near13.replaced[0].pieces[0])).toEqual([[0, 0], [13, 0]]);
    // A line that crosses it twice is cut at the one nearest the click, and the clicked part stays.
    const crossing = connect(line(0, 0, 20, 0), ring, [at(1, 0), at(12.9, 0.5)], boundary);
    expect(ends(crossing.replaced[0].pieces[0])).toEqual([[0, 0], [13, 0]]);
    const beyond = connect(line(0, 0, 20, 0), ring, [at(19, 0), at(12.9, 0.5)], boundary);
    expect(ends(beyond.replaced[0].pieces[0])).toEqual([[13, 0], [20, 0]]);
  });

  it('SC5: an arc changes as little as possible', () => {
    const horizontal = line(-50, 5, 50, 5);
    const boundary = carrier(horizontal);
    const extended = connect(arc(0, 0, 10, 0, Math.PI / 12), horizontal, [at(9.66, 2.59), at(8.66, 5)], boundary);
    const longer = extended.replaced[0].pieces[0] as Arc;
    expect(longer.startAngle).toBeCloseTo(0, 6);
    expect(longer.endAngle).toBeCloseTo(Math.PI / 6, 6);
    // An arc crossing it keeps the clicked part.
    const first = connect(arc(0, 0, 10, 0, Math.PI / 2), horizontal, [at(10, 0), at(8.66, 5)], boundary).replaced[0].pieces[0] as Arc;
    expect([first.startAngle, first.endAngle]).toEqual([expect.closeTo(0, 6), expect.closeTo(Math.PI / 6, 6)]);
    const last = connect(arc(0, 0, 10, 0, Math.PI / 2), horizontal, [at(0, 10), at(8.66, 5)], boundary).replaced[0].pieces[0] as Arc;
    expect([last.startAngle, last.endAngle]).toEqual([expect.closeTo(Math.PI / 6, 6), expect.closeTo(Math.PI / 2, 6)]);
  });

  it('SC6: the end segment of an open polyline runs on, and the other segments are untouched', () => {
    const top = line(0, 10, 20, 10);
    const out = connect(polyline([[0, 0], [10, 0], [10, 5]]), top, [at(10, 4.5), at(5, 10)], carrier(top));
    expect(vertices(out.replaced[0].pieces[0])).toEqual([[0, 0], [10, 0], [10, 10]]);
    // Its start, when the pick is nearer it.
    const left = wallLine(-5);
    const start = connect(polyline([[0, 0], [10, 0], [10, 5]]), left, [at(1, 0), at(-5, 3)], carrier(left));
    expect(vertices(start.replaced[0].pieces[0])).toEqual([[-5, 0], [10, 0], [10, 5]]);
  });

  it('SC7: a polyline is cut back at a crossing in its third segment, and the clicked part stays', () => {
    const stick = polyline([[0, 0], [10, 0], [10, 10], [20, 10], [20, 0]]);
    const wall = line(15, 5, 15, 15);
    const near = connect(stick, wall, [at(12, 10), at(15, 9)], carrier(wall));
    expect(vertices(near.replaced[0].pieces[0])).toEqual([[0, 0], [10, 0], [10, 10], [15, 10]]);
    const far = connect(stick, wall, [at(20, 2), at(15, 9)], carrier(wall));
    expect(vertices(far.replaced[0].pieces[0])).toEqual([[15, 10], [20, 10], [20, 0]]);
  });

  it('a second object that is a polyline: its true crossings come first, else the clicked segment\'s carrier', () => {
    const second = polyline([[10, -5], [10, 5], [20, 5]]);
    const crossing = connect(line(0, 0, 15, 0), second, [at(14, 0), at(10, 3)], { kind: 'line', a: at(10, -5), b: at(10, 5) });
    expect(ends(crossing.replaced[0].pieces[0])).toEqual([[10, 0], [15, 0]]);
    const carried = connect(line(0, 0, 4, 0), second, [at(3.5, 0), at(10, 3)], { kind: 'line', a: at(10, -5), b: at(10, 5) });
    expect(ends(carried.replaced[0].pieces[0])).toEqual([[0, 0], [10, 0]]);
    expect(connect(line(0, 0, 4, 0), second, [at(3.5, 0), at(15, 5)], { kind: 'line', a: at(10, 5), b: at(20, 5) }).said).toEqual(['connectNothing']);
  });

  it('SC8: a POINT picked first is projected onto the second object', () => {
    const p = new Point();
    p.location = new XYZ(X + 3, Y + 4, 0);
    const onLine = connect(p, line(0, 0, 10, 0), [at(3, 4), at(5, 0)], { kind: 'line', a: at(0, 0), b: at(10, 0) });
    expect(local(p.location)).toEqual([3, 0]);
    const q = new Point();
    q.location = new XYZ(X + 6, Y + 8, 0);
    const onCircle = connect(q, circleAt(0, 0, 5), [at(6, 8), at(3, 4)], { kind: 'circle', center: at(0, 0), radius: 5 });
    expect(onCircle.replaced).toHaveLength(1);
    expect(local(q.location)).toEqual([3, 4]);
  });

  it('SC11: parallel lines say they never meet and change nothing', () => {
    const second = line(0, 3, 4, 3);
    const out = connect(line(0, 0, 4, 0), second, [at(3.5, 0), at(2, 3)], carrier(second));
    expect(out.said).toEqual(['connectNothing']);
    expect(out.replaced).toEqual([]);
  });

  it('a closed first object (a circle, a closed polyline) is refused, the message pointing to Remove slice', () => {
    const wall = wallLine(10);
    expect(connect(circleAt(0, 0, 5), wall, [at(5, 0), at(10, 3)], carrier(wall)).said).toEqual(['connectClosed']);
    expect(connect(polyline([[0, 0], [4, 0], [4, 4]], true), wall, [at(2, 0), at(10, 3)], carrier(wall)).said).toEqual(['connectClosed']);
  });
});

describe('#804: Extend (SC12, SC13, SC16, SC17)', () => {
  const lengthenBy = (entity: Entity, value: number, pick: Vec2) =>
    runKernel([entity], { op: 'lengthen', mode: 'delta', value, angle: false, pick, to: null });
  const local2 = (e: Entity): [number, number][] => [local((e as Line).startPoint), local((e as Line).endPoint)];

  it('SC12, SC13: a change typed is added to the length, and a negative one shortens', () => {
    expect(local2(lengthenBy(line(0, 0, 10, 0), 2.5, at(10, 0)).replaced[0].pieces[0])).toEqual([[0, 0], [12.5, 0]]);
    expect(local2(lengthenBy(line(0, 0, 10, 0), -1, at(10, 0)).replaced[0].pieces[0])).toEqual([[0, 0], [9, 0]]);
    expect(local2(lengthenBy(line(0, 0, 10, 0), 3, at(0, 0)).replaced[0].pieces[0])).toEqual([[-3, 0], [10, 0]]);
  });

  it('SC16: an arc is longer by its length along the curve', () => {
    const out = lengthenBy(arc(0, 0, 10, 0, Math.PI / 2), 1.5, at(0, 10)).replaced[0].pieces[0] as Arc;
    expect(out.endAngle).toBeCloseTo(Math.PI / 2 + 0.15, 9);
  });

  it('SC17: only the end segment of a polyline changes', () => {
    const out = lengthenBy(polyline([[0, 0], [10, 0], [10, 5]]), 2, at(10, 5)).replaced[0].pieces[0] as LwPolyline;
    expect(out.vertices.map((v) => local(v.location))).toEqual([[0, 0], [10, 0], [10, 7]]);
  });
});

describe('#804: Remove slice (SC19, SC20, SC22, SC23)', () => {
  const slice = (entity: Entity, pick: Vec2, a: Place, b: Place) => runKernel([entity], { op: 'removeSlice', pick, places: [a, b] });
  const spot = (x: number, y = 0): Place => ({ kind: 'point', point: at(x, y) });
  const crossing = (x: number, pickY = 3): Place => ({ kind: 'curve', curve: { kind: 'line', a: at(x, -5), b: at(x, 5) }, pick: at(x, pickY) });
  const ends = (entity: Entity): [number, number][] => [local((entity as Line).startPoint), local((entity as Line).endPoint)];

  it('SC19: two crossing lines as the places; the stretch between goes and the pieces keep their layer', () => {
    const original = line(0, 0, 20, 0);
    const out = slice(original, at(8, 0), crossing(5), crossing(12));
    expect(out.replaced[0].pieces.map(ends)).toEqual([[[0, 0], [5, 0]], [[12, 0], [20, 0]]]);
    expect(out.replaced[0].pieces.every((p) => p.layer === layer)).toBe(true);
  });

  it('SC20: two spots held on the object with distances typed (3 and 4)', () => {
    const out = slice(line(0, 0, 10, 0), at(5, 0), spot(3), spot(6));
    expect(out.replaced[0].pieces.map(ends)).toEqual([[[0, 0], [3, 0]], [[6, 0], [10, 0]]]);
  });

  it('SC23: a coordinate off the object is projected onto it, in either order', () => {
    const out = slice(line(0, 0, 10, 0), at(5, 0), spot(8, -3), spot(2, 5));
    expect(out.replaced[0].pieces.map(ends)).toEqual([[[0, 0], [2, 0]], [[8, 0], [10, 0]]]);
  });

  it('a place at an end leaves one piece; both ends take the whole object away', () => {
    expect(slice(line(0, 0, 10, 0), at(5, 0), spot(0), spot(4)).replaced[0].pieces.map(ends)).toEqual([[[4, 0], [10, 0]]]);
    expect(slice(line(0, 0, 10, 0), at(5, 0), spot(0), spot(10)).replaced[0].pieces).toEqual([]);
  });

  it('a shape that does not cross the object, and the same place twice, say so', () => {
    expect(slice(line(0, 0, 10, 0), at(5, 0), crossing(15), spot(4)).said).toEqual(['placeNoCrossing']);
    expect(slice(line(0, 0, 10, 0), at(5, 0), spot(4), spot(4)).said).toEqual(['removeSliceNothing']);
  });

  it('SC22: a circle with two places keeps the arc that was not clicked', () => {
    const ring = new Circle();
    ring.layer = layer;
    ring.center = new XYZ(X, Y, 0);
    ring.radius = 10;
    const inside = slice(ring, at(7.07, 7.07), spot(10, 0), spot(0, 10)).replaced[0].pieces[0] as Arc;
    // The quarter that was clicked goes; the three quarters stay, from 90 degrees round to 0.
    expect(inside).toBeInstanceOf(Arc);
    expect(inside.startAngle).toBeCloseTo(Math.PI / 2, 6);
    expect(Math.cos(inside.endAngle)).toBeCloseTo(1, 6);
    expect(Math.sin(inside.endAngle)).toBeCloseTo(0, 6);
    const outside = slice(ring, at(-10, 0), spot(10, 0), spot(0, 10)).replaced[0].pieces[0] as Arc;
    expect(outside.startAngle).toBeCloseTo(0, 6);
    expect(outside.endAngle).toBeCloseTo(Math.PI / 2, 6);
  });

  it('a closed polyline loses the stretch that holds the click', () => {
    const square = polyline([[0, 0], [10, 0], [10, 10], [0, 10]], true);
    const out = slice(square, at(10, 2), spot(5, 0), spot(10, 5)).replaced[0].pieces[0] as LwPolyline;
    expect(out.isClosed).toBe(false);
    expect(out.vertices.map((v) => local(v.location))).toEqual([[10, 5], [10, 10], [0, 10], [0, 0], [5, 0]]);
    const other = slice(square, at(0, 5), spot(5, 0), spot(10, 5)).replaced[0].pieces[0] as LwPolyline;
    expect(other.vertices.map((v) => local(v.location))).toEqual([[5, 0], [10, 0], [10, 5]]);
  });
});

describe('#804: Split (SC24 to SC27)', () => {
  const split = (entity: Entity, places: Place[]) => runKernel([entity], { op: 'split', pick: at(1, 0), places });
  const spot = (x: number, y = 0): Place => ({ kind: 'point', point: at(x, y) });
  const length = (e: Entity): number => {
    const l = e as Line;
    return Math.hypot(l.endPoint.x - l.startPoint.x, l.endPoint.y - l.startPoint.y);
  };

  it('SC24: at the crossing with another line; the first piece comes first and the junction is named', () => {
    const out = split(line(0, 0, 20, 0), [{ kind: 'curve', curve: { kind: 'line', a: at(8, -5), b: at(8, 5) }, pick: at(8, 2) }]);
    expect(out.replaced[0].pieces.map((p) => [local((p as Line).startPoint), local((p as Line).endPoint)])).toEqual([[[0, 0], [8, 0]], [[8, 0], [20, 0]]]);
    expect(out.junctions!.map((j) => [Math.round((j[0] - X) * 1e6) / 1e6, Math.round((j[1] - Y) * 1e6) / 1e6])).toEqual([[8, 0]]);
  });

  it('SC25: a spot held 4.20 from an end gives 4.20 and the rest', () => {
    const out = split(line(0, 0, 10, 0), [spot(4.2)]);
    expect(out.replaced[0].pieces.map(length).map((l) => Math.round(l * 1e6) / 1e6)).toEqual([4.2, 5.8]);
  });

  it('SC26: a point off the line splits it at the foot of the perpendicular', () => {
    const out = split(line(0, 0, 10, 0), [spot(4, 3)]);
    expect(out.replaced[0].pieces.map((p) => local((p as Line).endPoint))).toEqual([[4, 0], [10, 0]]);
  });

  it('a polyline splits into two polylines', () => {
    const out = split(polyline([[0, 0], [10, 0], [10, 10]]), [spot(10, 4)]);
    expect(out.replaced[0].pieces).toHaveLength(2);
    expect((out.replaced[0].pieces[0] as LwPolyline).vertices.map((v) => local(v.location))).toEqual([[0, 0], [10, 0], [10, 4]]);
    expect((out.replaced[0].pieces[1] as LwPolyline).vertices.map((v) => local(v.location))).toEqual([[10, 4], [10, 10]]);
  });

  it('a place at an end changes nothing', () => {
    expect(split(line(0, 0, 10, 0), [spot(0)]).said).toEqual(['splitNothing']);
  });

  it('SC27: a closed polyline takes a second place and becomes two open pieces, with two junctions', () => {
    const square = polyline([[0, 0], [10, 0], [10, 10], [0, 10]], true);
    expect(split(square, [spot(5, 0)]).said).toEqual(['splitNeedsTwo']);
    const out = split(square, [spot(5, 0), spot(10, 5)]);
    expect(out.replaced[0].pieces.map((p) => (p as LwPolyline).vertices.map((v) => local(v.location)))).toEqual([
      [[5, 0], [10, 0], [10, 5]],
      [[10, 5], [10, 10], [0, 10], [0, 0], [5, 0]],
    ]);
    expect(out.junctions).toHaveLength(2);
  });

  it('a circle splits into two arcs', () => {
    const ring = new Circle();
    ring.layer = layer;
    ring.center = new XYZ(X, Y, 0);
    ring.radius = 10;
    const out = split(ring, [spot(10, 0), spot(-10, 0)]);
    expect(out.replaced[0].pieces.every((p) => p instanceof Arc)).toBe(true);
    expect(out.replaced[0].pieces).toHaveLength(2);
  });
});
