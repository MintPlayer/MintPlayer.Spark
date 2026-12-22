import {
  Arc,
  Circle,
  Ellipse,
  Face3D,
  faceCorners,
  Insert,
  Line,
  LwPolyline,
  LwPolylineVertex,
  MText,
  Point,
  Polyline3D,
  setFaceCorners,
  Spline,
  TextEntity,
  TextHorizontalAlignment,
  Vertex3D,
  XY,
  XYZ,
  Hatch,
  type Entity,
} from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { entityGrips, findGrip, gripEdit, GRIP_OBJECT_LIMIT, type Grip } from './grips';

// Grips (PRD §5.38, M6): the handles an entity shows when selected, and what dragging one does.

const near = (a: readonly number[], b: readonly number[], digits = 9) => {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i], digits));
};

const line = (x0: number, y0: number, x1: number, y1: number): Line => {
  const l = new Line();
  l.startPoint = new XYZ(x0, y0, 0);
  l.endPoint = new XYZ(x1, y1, 0);
  return l;
};

const arc = (cx: number, cy: number, r: number, start: number, end: number): Arc => {
  const a = new Arc();
  a.center = new XYZ(cx, cy, 0);
  a.radius = r;
  a.startAngle = start;
  a.endAngle = end;
  return a;
};

const polyline = (vertices: [number, number, number][], closed = false): LwPolyline => {
  const p = new LwPolyline();
  p.vertices = vertices.map(([x, y, bulge]) => {
    const v = new LwPolylineVertex(new XY(x, y));
    v.bulge = bulge;
    return v;
  });
  p.isClosed = closed;
  return p;
};

const grip = (entity: Entity, kind: Grip['kind'], index = 0): Grip => {
  const found = entityGrips(entity).find((g) => g.kind === kind && g.index === index);
  expect(found, `${kind} ${index}`).toBeDefined();
  return found!;
};

describe('entityGrips (§5.38)', () => {
  it('a line has its ends and its midpoint', () => {
    const grips = entityGrips(line(0, 0, 4, 2));
    expect(grips.map((g) => [g.kind, g.index, ...g.at])).toEqual([
      ['end', 0, 0, 0],
      ['end', 1, 4, 2],
      ['mid', 0, 2, 1],
    ]);
  });

  it('an arc has its ends, its midpoint and its centre', () => {
    const grips = entityGrips(arc(0, 0, 1, 0, Math.PI));
    near(grip(arc(0, 0, 1, 0, Math.PI), 'end', 0).at, [1, 0]);
    near(grip(arc(0, 0, 1, 0, Math.PI), 'end', 1).at, [-1, 0]);
    near(grip(arc(0, 0, 1, 0, Math.PI), 'mid').at, [0, 1]);
    near(grip(arc(0, 0, 1, 0, Math.PI), 'center').at, [0, 0]);
    expect(grips).toHaveLength(4);
  });

  it('a circle has its centre and its four quadrants', () => {
    const c = new Circle();
    c.center = new XYZ(5, 5, 0);
    c.radius = 2;
    const grips = entityGrips(c);
    expect(grips).toHaveLength(5);
    near(grip(c, 'quadrant', 0).at, [7, 5]);
    near(grip(c, 'quadrant', 1).at, [5, 7]);
    near(grip(c, 'quadrant', 2).at, [3, 5]);
    near(grip(c, 'quadrant', 3).at, [5, 3]);
  });

  it('a circle in an OCS facing down reads its grips in world coordinates', () => {
    const c = new Circle();
    c.normal = new XYZ(0, 0, -1);
    c.center = new XYZ(-3, 4, 0);
    c.radius = 1;
    near(grip(c, 'center').at, [3, 4]);
    // The OCS x axis runs the other way: its +x quadrant is the world's −x.
    near(grip(c, 'quadrant', 0).at, [2, 4]);
  });

  it('an ellipse has its centre and its axes ends', () => {
    const e = new Ellipse();
    e.center = new XYZ(1, 1, 0);
    e.majorAxisEndPoint = new XYZ(4, 0, 0);
    e.radiusRatio = 0.5;
    expect(entityGrips(e)).toHaveLength(5);
    near(grip(e, 'axis', 0).at, [5, 1]);
    near(grip(e, 'axis', 1).at, [1, 3]);
    near(grip(e, 'axis', 2).at, [-3, 1]);
    near(grip(e, 'axis', 3).at, [1, -1]);
  });

  it('a polyline has its vertices and its segments midpoints; a closed one has one more', () => {
    const open = polyline([[0, 0, 0], [2, 0, 0], [2, 2, 0]]);
    expect(entityGrips(open).filter((g) => g.kind === 'vertex')).toHaveLength(3);
    expect(entityGrips(open).filter((g) => g.kind === 'mid')).toHaveLength(2);
    const closed = polyline([[0, 0, 0], [2, 0, 0], [2, 2, 0]], true);
    expect(entityGrips(closed).filter((g) => g.kind === 'mid')).toHaveLength(3);
    near(grip(open, 'mid', 1).at, [2, 1]);
  });

  it('an arc segment of a polyline has its midpoint on the arc', () => {
    const p = polyline([[0, 0, 1], [2, 0, 0]]);
    near(grip(p, 'mid', 0).at, [1, -1]);
  });

  it('a 3D polyline has its vertices', () => {
    const p = new Polyline3D();
    for (const [x, y] of [[0, 0], [1, 1]]) {
      const v = new Vertex3D();
      v.location = new XYZ(x, y, 0);
      p.vertices.push(v);
    }
    expect(entityGrips(p).map((g) => g.kind)).toEqual(['vertex', 'vertex']);
  });

  it('a spline has its fit points, or else its control points', () => {
    const s = new Spline();
    s.controlPoints = [new XYZ(0, 0, 0), new XYZ(1, 1, 0), new XYZ(2, 0, 0)];
    expect(entityGrips(s).map((g) => g.kind)).toEqual(['control', 'control', 'control']);
    s.fitPoints = [new XYZ(0, 0, 0), new XYZ(2, 0, 0)];
    expect(entityGrips(s).map((g) => g.kind)).toEqual(['fit', 'fit']);
  });

  it('a text, an mtext, an insert and a point have their position; a text with a justification, its alignment point too', () => {
    const t = new TextEntity();
    t.insertPoint = new XYZ(1, 2, 0);
    expect(entityGrips(t).map((g) => g.kind)).toEqual(['insert']);
    t.horizontalAlignment = TextHorizontalAlignment.Center;
    t.alignmentPoint = new XYZ(3, 2, 0);
    expect(entityGrips(t).map((g) => g.kind)).toEqual(['insert', 'alignment']);
    const m = new MText();
    m.insertPoint = new XYZ(5, 5, 0);
    expect(entityGrips(m).map((g) => g.kind)).toEqual(['insert']);
    const i = new Insert();
    i.insertPoint = new XYZ(6, 6, 0);
    expect(entityGrips(i).map((g) => g.kind)).toEqual(['insert']);
    const p = new Point();
    p.location = new XYZ(7, 7, 0);
    expect(entityGrips(p).map((g) => g.kind)).toEqual(['point']);
  });

  it('an entity with no grips (a hatch) shows none', () => {
    expect(entityGrips(new Hatch())).toEqual([]);
  });

  it('finds a grip by the point the page sends', () => {
    const l = line(0, 0, 4, 2);
    expect(findGrip(l, [4, 2])?.kind).toBe('end');
    expect(findGrip(l, [2, 1])?.kind).toBe('mid');
    expect(findGrip(l, [9, 9])).toBeNull();
  });

  it('a selection shows grips up to the limit of 100 entities (GRIPOBJLIMIT)', () => {
    expect(GRIP_OBJECT_LIMIT).toBe(100);
  });
});

describe('gripEdit, STRETCH (§5.38)', () => {
  it('moves a line end, and its midpoint moves the whole line', () => {
    const l = line(0, 0, 4, 0);
    expect(gripEdit(l, grip(l, 'end', 1), [4, 3])).toBe(true);
    near([l.startPoint.x, l.startPoint.y, l.endPoint.x, l.endPoint.y], [0, 0, 4, 3]);
    const m = line(0, 0, 4, 0);
    expect(gripEdit(m, grip(m, 'mid'), [3, 5])).toBe(true);
    near([m.startPoint.x, m.startPoint.y, m.endPoint.x, m.endPoint.y], [1, 5, 5, 5]);
  });

  it('an arc end moves along the new arc through the other end and the midpoint', () => {
    const a = arc(0, 0, 1, 0, Math.PI);
    expect(gripEdit(a, grip(a, 'end', 1), [-1, 1])).toBe(true);
    // The arc still starts at (1, 0), passes (0, 1), and now ends at (-1, 1).
    const centre = [a.center.x, a.center.y];
    const at = (angle: number) => [centre[0] + a.radius * Math.cos(angle), centre[1] + a.radius * Math.sin(angle)];
    near(at(a.startAngle), [1, 0], 6);
    near(at(a.endAngle), [-1, 1], 6);
    expect(Math.hypot(0 - centre[0], 1 - centre[1])).toBeCloseTo(a.radius, 6);
  });

  it('an arc midpoint bends the arc through the new point, its ends kept', () => {
    const a = arc(0, 0, 1, 0, Math.PI);
    expect(gripEdit(a, grip(a, 'mid'), [0, 2])).toBe(true);
    near([a.center.x, a.center.y, a.radius], [0, 0.75, 1.25], 9);
    const at = (angle: number) => [a.center.x + a.radius * Math.cos(angle), a.center.y + a.radius * Math.sin(angle)];
    near(at(a.startAngle), [1, 0], 9);
    near(at(a.endAngle), [-1, 0], 9);
  });

  it('an arc centre moves the whole arc', () => {
    const a = arc(0, 0, 1, 0, Math.PI);
    expect(gripEdit(a, grip(a, 'center'), [3, 4])).toBe(true);
    near([a.center.x, a.center.y, a.radius, a.startAngle, a.endAngle], [3, 4, 1, 0, Math.PI]);
  });

  it('an arc is refused when its three points fall on a line', () => {
    const a = arc(0, 0, 1, 0, Math.PI);
    expect(gripEdit(a, grip(a, 'mid'), [0, 0])).toBe(false);
    near([a.center.x, a.center.y, a.radius], [0, 0, 1]);
  });

  it('a circle quadrant sets the radius, and its centre moves it', () => {
    const c = new Circle();
    c.center = new XYZ(1, 1, 0);
    c.radius = 2;
    expect(gripEdit(c, grip(c, 'quadrant', 1), [1, 6])).toBe(true);
    expect(c.radius).toBeCloseTo(5);
    expect(gripEdit(c, grip(c, 'center'), [0, 0])).toBe(true);
    near([c.center.x, c.center.y, c.radius], [0, 0, 5]);
  });

  it('a circle quadrant onto the centre is refused', () => {
    const c = new Circle();
    c.radius = 2;
    expect(gripEdit(c, grip(c, 'quadrant', 0), [0, 0])).toBe(false);
    expect(c.radius).toBe(2);
  });

  it('an ellipse: the centre moves it, an axis end sets that radius', () => {
    const e = new Ellipse();
    e.majorAxisEndPoint = new XYZ(4, 0, 0);
    e.radiusRatio = 0.5;
    expect(gripEdit(e, grip(e, 'axis', 1), [0, 1])).toBe(true);
    expect(e.radiusRatio).toBeCloseTo(0.25);
    expect(gripEdit(e, grip(e, 'axis', 0), [0, 8])).toBe(true);
    near([e.majorAxisEndPoint.x, e.majorAxisEndPoint.y], [0, 8]);
    // The ratio stays: the minor radius follows the major.
    expect(e.radiusRatio).toBeCloseTo(0.25);
    expect(gripEdit(e, grip(e, 'center'), [3, 3])).toBe(true);
    near([e.center.x, e.center.y], [3, 3]);
  });

  it('a polyline vertex moves; a straight segment midpoint moves the segment; an arc segment midpoint sets the bulge', () => {
    const p = polyline([[0, 0, 0], [2, 0, 0], [2, 2, 0]]);
    expect(gripEdit(p, grip(p, 'vertex', 1), [3, 1])).toBe(true);
    near([p.vertices[1].location.x, p.vertices[1].location.y], [3, 1]);
    const q = polyline([[0, 0, 0], [2, 0, 0], [2, 2, 0]]);
    expect(gripEdit(q, grip(q, 'mid', 1), [4, 1])).toBe(true);
    near([q.vertices[1].location.x, q.vertices[1].location.y, q.vertices[2].location.x, q.vertices[2].location.y], [4, 0, 4, 2]);
    const r = polyline([[0, 0, 1], [2, 0, 0]]);
    expect(gripEdit(r, grip(r, 'mid', 0), [1, -2])).toBe(true);
    expect(r.vertices[0].bulge).toBeCloseTo(2);
    near([r.vertices[0].location.x, r.vertices[1].location.x], [0, 2]);
  });

  it('a polyline arc segment dragged to the other side flips its bulge', () => {
    const r = polyline([[0, 0, 1], [2, 0, 0]]);
    expect(gripEdit(r, grip(r, 'mid', 0), [1, 1])).toBe(true);
    expect(r.vertices[0].bulge).toBeCloseTo(-1);
  });

  it('a polyline arc segment dragged onto its chord goes straight', () => {
    const r = polyline([[0, 0, 1], [2, 0, 0]]);
    expect(gripEdit(r, grip(r, 'mid', 0), [1, 0])).toBe(true);
    expect(r.vertices[0].bulge).toBe(0);
  });

  it('a spline point, a text, an insert and a point move', () => {
    const s = new Spline();
    s.fitPoints = [new XYZ(0, 0, 0), new XYZ(2, 0, 0)];
    expect(gripEdit(s, grip(s, 'fit', 1), [2, 5])).toBe(true);
    near([s.fitPoints[1].x, s.fitPoints[1].y], [2, 5]);
    const t = new TextEntity();
    t.insertPoint = new XYZ(1, 1, 0);
    t.alignmentPoint = new XYZ(1, 1, 0);
    expect(gripEdit(t, grip(t, 'insert'), [4, 5])).toBe(true);
    near([t.insertPoint.x, t.insertPoint.y], [4, 5]);
    const i = new Insert();
    expect(gripEdit(i, grip(i, 'insert'), [9, 9])).toBe(true);
    near([i.insertPoint.x, i.insertPoint.y], [9, 9]);
    const p = new Point();
    expect(gripEdit(p, grip(p, 'point'), [1, 2])).toBe(true);
    near([p.location.x, p.location.y], [1, 2]);
  });

  it('a text with a justification moves whole by either of its grips', () => {
    const t = new TextEntity();
    t.horizontalAlignment = TextHorizontalAlignment.Center;
    t.insertPoint = new XYZ(0, 0, 0);
    t.alignmentPoint = new XYZ(2, 0, 0);
    expect(gripEdit(t, grip(t, 'alignment'), [5, 1])).toBe(true);
    near([t.alignmentPoint.x, t.alignmentPoint.y, t.insertPoint.x, t.insertPoint.y], [5, 1, 3, 1]);
  });

  it('a 3D face has its corners, and one of three stays a triangle at its heights', () => {
    const face = new Face3D();
    setFaceCorners(face, [new XYZ(0, 0, 1), new XYZ(4, 0, 2), new XYZ(4, 3, 3)]);
    expect(entityGrips(face).map(({ kind, index, at }) => [kind, index, at])).toEqual([['vertex', 0, [0, 0]], ['vertex', 1, [4, 0]], ['vertex', 2, [4, 3]]]);
    expect(gripEdit(face, grip(face, 'vertex', 2), [6, 6])).toBe(true);
    expect(faceCorners(face).map(({ x, y, z }) => [x, y, z])).toEqual([[0, 0, 1], [4, 0, 2], [6, 6, 3]]);
    expect(gripEdit(face, { kind: 'vertex', index: 3, at: [6, 6] }, [1, 1])).toBe(false);
  });

  it('refuses an entity with no grips', () => {
    expect(gripEdit(new Hatch(), { kind: 'end', index: 0, at: [0, 0] }, [1, 1])).toBe(false);
  });
});
