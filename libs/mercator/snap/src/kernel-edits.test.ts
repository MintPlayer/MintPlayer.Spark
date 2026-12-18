import {
  Arc,
  AttributeEntity,
  Block,
  BlockRecord,
  Circle,
  DocumentLink,
  Insert,
  Layer,
  Line,
  LwPolyline,
  LwPolylineVertex,
  PcbPart,
  PcbShape,
  PcbZone,
  TextEntity,
  XY,
  XYZ,
  type Entity,
} from '@mintplayer/mercator-cad';
import { arcSegment, type Segment } from '@mintplayer/mercator-core';
import { describe, expect, it } from 'vitest';
import { entityPolyline } from './entity-polyline';
import { polylineEntities, runKernel } from './kernel-edits';

// The kernel's tools on entities (PRD §5.37, M5c): converted to polylines, run through S8's kernel, and made entities again.

const X = 150_000;
const Y = 170_000;
const layer = new Layer('Roads');

function line(x0: number, y0: number, x1: number, y1: number): Line {
  const l = new Line();
  l.startPoint = new XYZ(x0, y0, 0);
  l.endPoint = new XYZ(x1, y1, 0);
  l.layer = layer;
  l.lineTypeScale = 2.5;
  return l;
}

function circle(x: number, y: number, r: number): Circle {
  const c = new Circle();
  c.center = new XYZ(x, y, 0);
  c.radius = r;
  c.layer = layer;
  return c;
}

function arc(x: number, y: number, r: number, from: number, to: number): Arc {
  const a = new Arc();
  a.center = new XYZ(x, y, 0);
  a.radius = r;
  a.startAngle = from;
  a.endAngle = to;
  return a;
}

function lwpolyline(points: [number, number, number][], closed = false): LwPolyline {
  const p = new LwPolyline();
  p.vertices = points.map(([x, y, bulge]) => {
    const v = new LwPolylineVertex(new XY(x, y));
    v.bulge = bulge;
    return v;
  });
  p.isClosed = closed;
  p.layer = layer;
  return p;
}

const seg = (a: [number, number], b: [number, number]): Segment => ({ a, b, bulge: 0 });
const ends = (l: Entity) => {
  const line = l as Line;
  return [line.startPoint.x, line.startPoint.y, line.endPoint.x, line.endPoint.y].map((n) => Math.round(n * 1e6) / 1e6);
};

describe('entities as polylines', () => {
  it('a line, an arc, a circle and an LWPOLYLINE become polylines of the world, and nothing else does', () => {
    expect(entityPolyline(line(0, 0, 3, 4))).toEqual({ vertices: [[0, 0, 0], [3, 4, 0]], closed: false });
    const a = entityPolyline(arc(0, 0, 2, 0, Math.PI / 2))!;
    expect(a.closed).toBe(false);
    expect(a.vertices[0][2]).toBeCloseTo(Math.tan(Math.PI / 8), 12);
    const c = entityPolyline(circle(1, 2, 3))!;
    expect(c).toEqual({ vertices: [[4, 2, 1], [-2, 2, 1]], closed: true });
    expect(entityPolyline(lwpolyline([[0, 0, 0.5], [1, 0, 0]]))!.vertices).toEqual([[0, 0, 0.5], [1, 0, 0]]);
    expect(entityPolyline(new TextEntity())).toBeNull();
  });

  it('an arc over half a turn is two segments, and a normal along -Z mirrors the OCS', () => {
    expect(entityPolyline(arc(0, 0, 1, 0, (3 * Math.PI) / 2))!.vertices).toHaveLength(3);
    const flipped = lwpolyline([[1, 0, 0.5], [2, 0, 0]]);
    flipped.normal = new XYZ(0, 0, -1);
    expect(entityPolyline(flipped)!.vertices).toEqual([[-1, 0, -0.5], [-2, 0, 0]]);
  });

  it('results become entities like the original: a LINE, an ARC, a CIRCLE, else an LWPOLYLINE, with its layer and look', () => {
    const l = line(0, 0, 10, 0);
    const [kept] = polylineEntities(l, [{ vertices: [[0, 0, 0], [4, 0, 0]], closed: false }]);
    expect(kept).toBeInstanceOf(Line);
    expect(kept.layer).toBe(layer);
    expect(kept.lineTypeScale).toBe(2.5);
    expect(polylineEntities(l, [{ vertices: [[0, 0, 0], [4, 0, 0.3], [5, 5, 0]], closed: false }])[0]).toBeInstanceOf(LwPolyline);

    const [piece] = polylineEntities(arc(0, 0, 2, 0, Math.PI), [{ vertices: [[2, 0, Math.tan(Math.PI / 8)], [0, 2, 0]], closed: false }]);
    expect(piece).toBeInstanceOf(Arc);
    const a = piece as Arc;
    expect(a.radius).toBeCloseTo(2, 9);
    expect(a.startAngle).toBeCloseTo(0, 9);
    expect(a.endAngle).toBeCloseTo(Math.PI / 2, 9);

    const whole = polylineEntities(circle(0, 0, 1), [{ vertices: [[2, 0, 1], [-2, 0, 1]], closed: true }])[0];
    expect(whole).toBeInstanceOf(Circle);
    expect(whole).not.toBeInstanceOf(Arc);
    expect((whole as Circle).radius).toBeCloseTo(2, 9);

    const poly = lwpolyline([[0, 0, 0], [1, 0, 0]]);
    expect(polylineEntities(poly, [{ vertices: [[0, 0, 0], [0.5, 0, 0]], closed: false }])[0]).toBeInstanceOf(LwPolyline);
  });
});

describe('TRIM and EXTEND', () => {
  it('trims the stretch of a line between two edges, which leaves two pieces: the first a LINE, as the original', () => {
    const l = line(X, Y, X + 10, Y);
    const edges = [seg([X + 3, Y - 1], [X + 3, Y + 1]), seg([X + 6, Y - 1], [X + 6, Y + 1])];
    const outcome = runKernel([l], { op: 'trim', pick: [X + 4.5, Y], edges });
    expect(outcome.replaced).toHaveLength(1);
    expect(outcome.replaced[0].pieces.map(ends)).toEqual([[X, Y, X + 3, Y], [X + 6, Y, X + 10, Y]]);
  });

  it('says there is nothing to trim when no edge cuts the picked stretch', () => {
    const outcome = runKernel([line(X, Y, X + 10, Y)], { op: 'trim', pick: [X + 4, Y], edges: [] });
    expect(outcome.said).toEqual(['trimNothing']);
    expect(outcome.replaced).toEqual([]);
  });

  it('trims a circle between two crossing edges to an ARC, counter-clockwise from the one kept', () => {
    const edges = [seg([X - 2, Y + 1], [X + 2, Y + 1]), seg([X - 2, Y - 1], [X + 2, Y - 1])];
    const outcome = runKernel([circle(X, Y, 2)], { op: 'trim', pick: [X + 2, Y], edges });
    const piece = outcome.replaced[0].pieces[0];
    expect(piece).toBeInstanceOf(Arc);
    const a = piece as Arc;
    // The right side is gone: what stays runs from the upper edge round the left to the lower one.
    expect(a.startAngle).toBeCloseTo(Math.PI / 6, 6);
    expect(a.endAngle).toBeCloseTo((11 * Math.PI) / 6, 6);
  });

  it('extends the end nearest the pick to the first boundary, and says when none is met', () => {
    const l = line(X, Y, X + 4, Y);
    const hit = runKernel([l], { op: 'extend', pick: [X + 3.9, Y], boundaries: [seg([X + 9, Y - 5], [X + 9, Y + 5])] });
    expect(hit.replaced[0].pieces.map(ends)).toEqual([[X, Y, X + 9, Y]]);
    const start = runKernel([l], { op: 'extend', pick: [X + 0.1, Y], boundaries: [seg([X - 3, Y - 5], [X - 3, Y + 5])] });
    expect(start.replaced[0].pieces.map(ends)).toEqual([[X - 3, Y, X + 4, Y]]);
    expect(runKernel([l], { op: 'extend', pick: [X + 3.9, Y], boundaries: [] }).said).toEqual(['extendNothing']);
    expect(runKernel([circle(X, Y, 1)], { op: 'extend', pick: [X + 1, Y], boundaries: [] }).said).toEqual(['extendClosed']);
  });

  it('extends an arc around its circle, still an ARC', () => {
    const a = arc(X, Y, 5, 0, Math.PI / 2);
    const outcome = runKernel([a], { op: 'extend', pick: [X, Y + 5], boundaries: [seg([X - 6, Y], [X + 6, Y])] });
    // The line y = Y meets the circle again at angle π.
    const piece = outcome.replaced[0].pieces[0] as Arc;
    expect(piece).toBeInstanceOf(Arc);
    expect(piece.startAngle).toBeCloseTo(0, 6);
    expect(piece.endAngle).toBeCloseTo(Math.PI, 6);
  });
});

describe('OFFSET', () => {
  it('copies a line to the side of the pick, at a distance or through it', () => {
    const l = line(X, Y, X + 10, Y);
    const up = runKernel([l], { op: 'offset', side: [X + 5, Y + 3], distance: 2 });
    expect(up.replaced).toEqual([]);
    expect(up.added.map(ends)).toEqual([[X, Y + 2, X + 10, Y + 2]]);
    expect(up.added[0].layer).toBe(layer);
    expect(runKernel([l], { op: 'offset', side: [X + 5, Y - 3], distance: 2 }).added.map(ends)).toEqual([[X, Y - 2, X + 10, Y - 2]]);
    expect(runKernel([l], { op: 'offset', side: [X + 5, Y + 1.5], distance: null }).added.map(ends)).toEqual([[X, Y + 1.5, X + 10, Y + 1.5]]);
  });

  it('offsets a circle in or out and stays a CIRCLE, and an offset that vanishes is said', () => {
    const c = circle(X, Y, 5);
    const inside = runKernel([c], { op: 'offset', side: [X, Y], distance: 2 }).added[0] as Circle;
    expect(inside).toBeInstanceOf(Circle);
    expect(inside.radius).toBeCloseTo(3, 6);
    expect((runKernel([c], { op: 'offset', side: [X + 9, Y], distance: 1 }).added[0] as Circle).radius).toBeCloseTo(6, 6);
    expect(runKernel([c], { op: 'offset', side: [X, Y], distance: 7 }).said).toEqual(['offsetNothing']);
  });

  it('offsets an arc to an ARC and a polyline to an LWPOLYLINE', () => {
    const outer = runKernel([arc(X, Y, 5, 0, Math.PI / 2)], { op: 'offset', side: [X + 6, Y + 6], distance: 1 }).added[0] as Arc;
    expect(outer).toBeInstanceOf(Arc);
    expect(outer.radius).toBeCloseTo(6, 6);
    const poly = lwpolyline([[X, Y, 0], [X + 10, Y, 0], [X + 10, Y + 10, 0]]);
    const added = runKernel([poly], { op: 'offset', side: [X + 2, Y + 2], distance: 1 }).added;
    expect(added).toHaveLength(1);
    expect(added[0]).toBeInstanceOf(LwPolyline);
  });
});

describe('FILLET', () => {
  it('rounds two lines: each trimmed to its tangent point, the arc added as an ARC', () => {
    const a = line(X, Y, X + 10, Y);
    const b = line(X + 10, Y, X + 10, Y + 10);
    const outcome = runKernel([a, b], { op: 'fillet', picks: [[X + 5, Y], [X + 10, Y + 5]], radius: 2 });
    expect(outcome.replaced.map((r) => ends(r.pieces[0]))).toEqual([[X, Y, X + 8, Y], [X + 10, Y + 2, X + 10, Y + 10]]);
    const added = outcome.added[0] as Arc;
    expect(added).toBeInstanceOf(Arc);
    expect(added.radius).toBeCloseTo(2, 6);
    expect(added.center.x).toBeCloseTo(X + 8, 6);
    expect(added.center.y).toBeCloseTo(Y + 2, 6);
  });

  it('radius 0 meets two lines at their corner and adds nothing', () => {
    const outcome = runKernel([line(X, Y, X + 4, Y), line(X + 6, Y - 3, X + 6, Y + 5)], { op: 'fillet', picks: [[X + 1, Y], [X + 6, Y + 3]], radius: 0 });
    expect(outcome.added).toEqual([]);
    expect(outcome.replaced.map((r) => ends(r.pieces[0]))).toEqual([[X, Y, X + 6, Y], [X + 6, Y, X + 6, Y + 5]]);
  });

  it("says the kernel's reasons: parallel lines, a radius too large; and refuses a circle by name", () => {
    expect(runKernel([line(X, Y, X + 4, Y), line(X, Y + 1, X + 4, Y + 1)], { op: 'fillet', picks: [[X + 1, Y], [X + 1, Y + 1]], radius: 1 }).said).toEqual(['filletParallel']);
    expect(runKernel([line(X, Y, X + 1, Y), line(X, Y, X, Y + 1)], { op: 'fillet', picks: [[X + 0.5, Y], [X, Y + 0.5]], radius: 5 }).said).toEqual(['filletTooLarge']);
    expect(runKernel([circle(X, Y, 1), line(X, Y, X + 4, Y)], { op: 'fillet', picks: [[X + 1, Y], [X + 2, Y]], radius: 1 }).refused).toEqual(['CIRCLE']);
  });
});

describe('PCB tracks (docs/mercator_pcb_PRD.md S1d)', () => {
  function track(net: number): LwPolyline {
    const p = new LwPolyline();
    p.vertices = [new LwPolylineVertex(new XY(X, Y)), new LwPolylineVertex(new XY(X + 5, Y)), new LwPolylineVertex(new XY(X + 10, Y))];
    p.constantWidth = 0.25;
    p.layer = layer;
    const shape = new PcbShape();
    shape.net = net;
    shape.locked = true;
    p.pcb = shape;
    return p;
  }

  it('a trimmed track keeps its net, its lock and its width in every piece, each with its own copy', () => {
    const t = track(7);
    const edges = [seg([X + 3, Y - 1], [X + 3, Y + 1]), seg([X + 6, Y - 1], [X + 6, Y + 1])];
    const pieces = runKernel([t], { op: 'trim', pick: [X + 4.5, Y], edges }).replaced[0].pieces;
    expect(pieces).toHaveLength(2);
    for (const piece of pieces) {
      expect(piece).toBeInstanceOf(LwPolyline);
      expect((piece as LwPolyline).constantWidth).toBe(0.25);
      expect(piece.pcb?.net).toBe(7);
      expect(piece.pcb?.locked).toBe(true);
      expect(piece.pcb).not.toBe(t.pcb);
    }
    expect(pieces[0].pcb).not.toBe(pieces[1].pcb);
  });

  it('a piece of a pour or of a placed part keeps the net but neither the zone nor the part', () => {
    const t = track(3);
    t.pcb!.zone = new PcbZone();
    t.pcb!.part = new PcbPart();
    const piece = runKernel([t], { op: 'break', first: [X + 4, Y], second: [X + 4, Y] }).replaced[0].pieces[0];
    expect(piece.pcb?.net).toBe(3);
    expect(piece.pcb?.zone).toBeNull();
    expect(piece.pcb?.part).toBeNull();
  });

  it('a shape with no PCB side, or one with no net and no lock, gives pieces with none', () => {
    const plain = line(X, Y, X + 10, Y);
    expect(runKernel([plain], { op: 'break', first: [X + 4, Y], second: [X + 4, Y] }).replaced[0].pieces[0].pcb).toBeNull();
    const bare = track(0);
    bare.pcb!.locked = false;
    expect(runKernel([bare], { op: 'break', first: [X + 4, Y], second: [X + 4, Y] }).replaced[0].pieces[0].pcb).toBeNull();
  });
});

describe('BREAK', () => {
  it('removes the stretch between two points of a line, or breaks it in two at one point', () => {
    const l = line(X, Y, X + 10, Y);
    expect(runKernel([l], { op: 'break', first: [X + 6, Y + 1], second: [X + 3, Y] }).replaced[0].pieces.map(ends)).toEqual([[X, Y, X + 3, Y], [X + 6, Y, X + 10, Y]]);
    expect(runKernel([l], { op: 'break', first: [X + 4, Y], second: [X + 4, Y] }).replaced[0].pieces.map(ends)).toEqual([[X, Y, X + 4, Y], [X + 4, Y, X + 10, Y]]);
    expect(runKernel([l], { op: 'break', first: [X, Y], second: [X, Y] }).said).toEqual(['breakNothing']);
    expect(runKernel([l], { op: 'break', first: [X + 8, Y], second: [X + 12, Y] }).replaced[0].pieces.map(ends)).toEqual([[X, Y, X + 8, Y]]);
  });

  it('a circle becomes the ARC that stays, counter-clockwise from the second point', () => {
    const outcome = runKernel([circle(X, Y, 2)], { op: 'break', first: [X + 2, Y], second: [X, Y + 2] });
    const piece = outcome.replaced[0].pieces[0] as Arc;
    expect(piece).toBeInstanceOf(Arc);
    expect(piece.startAngle).toBeCloseTo(Math.PI / 2, 6);
    expect(piece.endAngle).toBeCloseTo(0, 6);
    expect(runKernel([circle(X, Y, 2)], { op: 'break', first: [X + 2, Y], second: [X + 2, Y] }).said).toEqual(['breakTwoPoints']);
  });
});

describe('JOIN', () => {
  it('chains collinear lines into one LINE, whatever order and direction they come in', () => {
    const outcome = runKernel([line(X, Y, X + 3, Y), line(X + 8, Y, X + 5, Y), line(X + 3, Y, X + 5, Y)], { op: 'join' });
    expect(outcome.replaced).toHaveLength(3);
    expect(outcome.replaced[0].pieces.map(ends)).toEqual([[X, Y, X + 8, Y]]);
    expect(outcome.replaced[1].pieces).toEqual([]);
    expect(outcome.replaced[2].pieces).toEqual([]);
  });

  it('lines and arcs that meet become one LWPOLYLINE, closed when the ends meet; strays stay', () => {
    const outcome = runKernel([line(X, Y, X + 4, Y), line(X + 4, Y, X + 4, Y + 3), line(X + 4, Y + 3, X, Y), line(X + 50, Y, X + 60, Y)], { op: 'join' });
    const joined = outcome.replaced[0].pieces[0] as LwPolyline;
    expect(joined).toBeInstanceOf(LwPolyline);
    expect(joined.vertices).toHaveLength(3);
    expect(joined.isClosed).toBe(true);
    expect(outcome.replaced.map((r) => r.original).includes(outcome.replaced[0].original)).toBe(true);
    expect(outcome.replaced).toHaveLength(3);
  });

  it('two arcs of one circle join into one ARC, and nothing to chain is said', () => {
    const outcome = runKernel([arc(X, Y, 2, 0, 1), arc(X, Y, 2, 1, 2.5)], { op: 'join' });
    const piece = outcome.replaced[0].pieces[0] as Arc;
    expect(piece).toBeInstanceOf(Arc);
    expect(piece.startAngle).toBeCloseTo(0, 6);
    expect(piece.endAngle).toBeCloseTo(2.5, 6);
    expect(runKernel([line(X, Y, X + 1, Y), line(X + 5, Y, X + 6, Y)], { op: 'join' }).said).toEqual(['joinNothing']);
    expect(runKernel([line(X, Y, X + 1, Y), new TextEntity()], { op: 'join' }).refused).toEqual(['TEXT']);
  });
});

describe('UNION, SUBTRACT and INTERSECT (command UI PRD D38)', () => {
  const box = (x: number, y: number, w: number, h: number): LwPolyline =>
    lwpolyline([[X + x, Y + y, 0], [X + x + w, Y + y, 0], [X + x + w, Y + y + h, 0], [X + x, Y + y + h, 0]], true);

  it('make one shape in the place of the first, on its layer, and the others go', () => {
    const [first, second] = [box(0, 0, 10, 10), circle(X + 10, Y + 5, 2)];
    second.layer = new Layer('Other');
    const outcome = runKernel([first, second], { op: 'combine', how: 'union', tools: 0 });
    expect(outcome.replaced.map((r) => [r.original, r.pieces.length])).toEqual([[first, 1], [second, 0]]);
    const [made] = outcome.replaced[0].pieces as LwPolyline[];
    expect(made).toMatchObject({ isClosed: true, layer });
    // The tab is one arc: the box's four corners, and the two where the circle comes out.
    expect(made.vertices).toHaveLength(6);
    expect(made.vertices.filter((v) => v.bulge !== 0)).toHaveLength(1);
  });

  it('cut a hole as a new shape, and leave the shape around it alone', () => {
    const [plate, hole] = [box(0, 0, 10, 10), circle(X + 5, Y + 5, 2)];
    const outcome = runKernel([plate, hole], { op: 'combine', how: 'subtract', tools: 1 });
    expect(outcome.replaced.map((r) => [r.original, r.pieces.length])).toEqual([[hole, 0]]);
    expect(outcome.added).toHaveLength(1);
    expect(outcome.added[0]).toBeInstanceOf(Circle);
    expect(outcome.added[0]).toMatchObject({ radius: 2, layer });
  });

  it('split a shape in two: the first part takes its place', () => {
    const outcome = runKernel([box(0, 0, 10, 10), box(4, -1, 2, 12)], { op: 'combine', how: 'subtract', tools: 1 });
    expect(outcome.replaced[0].pieces).toHaveLength(2);
  });

  it('take a polyline that comes back to its start for closed', () => {
    const open = lwpolyline([[X, Y, 0], [X + 10, Y, 0], [X + 10, Y + 10, 0], [X, Y, 0]]);
    const outcome = runKernel([open, box(5, 0, 10, 2)], { op: 'combine', how: 'union', tools: 0 });
    expect(outcome.said).toEqual([]);
    expect((outcome.replaced[0].pieces[0] as LwPolyline).isClosed).toBe(true);
  });

  it('say why nothing changed', () => {
    const run = (how: 'union' | 'subtract' | 'intersect', tools: number, ...entities: Entity[]) => runKernel(entities, { op: 'combine', how, tools });
    for (const [outcome, said] of [
      [run('union', 0, box(0, 0, 1, 1), line(X, Y, X + 5, Y)), ['combineOpen']],
      [run('union', 0, box(0, 0, 1, 1), box(5, 5, 1, 1)), ['combineApart']],
      [run('intersect', 0, box(0, 0, 1, 1), box(5, 5, 1, 1)), ['combineNoCommon']],
      [run('subtract', 1, box(0, 0, 1, 1), box(-1, -1, 5, 5)), ['combineNothingLeft']],
      [run('subtract', 1, box(0, 0, 1, 1), box(5, 5, 1, 1)), ['combineApart']],
    ] as const) {
      expect(outcome).toMatchObject({ replaced: [], added: [], said });
    }
    expect(run('union', 0, box(0, 0, 1, 1), new TextEntity())).toMatchObject({ refused: ['TEXT'], replaced: [] });
  });
});

describe('EXPLODE', () => {
  it('an LWPOLYLINE becomes lines and arcs, the first piece first; other types are refused by name', () => {
    const poly = lwpolyline([[X, Y, 0], [X + 4, Y, 1], [X + 4, Y + 4, 0]]);
    const outcome = runKernel([poly, circle(X, Y, 1)], { op: 'explode' });
    expect(outcome.replaced).toHaveLength(1);
    const pieces = outcome.replaced[0].pieces;
    expect(pieces[0]).toBeInstanceOf(Line);
    expect(pieces[1]).toBeInstanceOf(Arc);
    expect(pieces[1].layer).toBe(layer);
    expect(outcome.refused).toEqual(['CIRCLE']);
  });

  it('an insert with a uniform scale becomes its block\'s entities through its similarity, and its attributes texts', () => {
    const record = new BlockRecord('B');
    record.begin = new Block(record);
    record.begin.basePoint = new XYZ(1, 0, 0);
    const insert = new Insert();
    insert.block = record;
    insert.insertPoint = new XYZ(X, Y, 0);
    insert.xScale = 2;
    insert.yScale = 2;
    insert.rotation = Math.PI / 2;
    const attribute = new AttributeEntity();
    attribute.value = 'No. 7';
    insert.attributes = [attribute];
    const outcome = runKernel([insert], { op: 'explode' }, () => [line(1, 0, 3, 0)]);
    const [moved, text] = outcome.replaced[0].pieces;
    // The base point goes to the insertion point; the block's x runs up the page, doubled.
    expect(ends(moved)).toEqual([X, Y, X, Y + 4]);
    expect(text).toBeInstanceOf(TextEntity);
    expect((text as TextEntity).value).toBe('No. 7');

    insert.yScale = 3;
    expect(runKernel([insert], { op: 'explode' }, () => []).refused).toEqual(['INSERT']);
    expect(runKernel([insert], { op: 'explode' }).refused).toEqual(['INSERT']);
  });

  it('leaves a reference whole and says why: its content is another document’s (PCB PRD §5.8 J5)', () => {
    const record = new BlockRecord();
    record.name = 'Board';
    record.link = Object.assign(new DocumentLink(), { sourceId: 'drawings/board', sourceName: 'Board' });
    const insert = new Insert();
    insert.block = record;
    const outcome = runKernel([insert], { op: 'explode' }, () => [line(1, 0, 3, 0)]);
    expect(outcome.replaced).toEqual([]);
    expect(outcome.refused).toEqual([]);
    expect(outcome.said).toEqual(['explodeReference']);
  });
});

describe('segments', () => {
  it('an arc segment as an edge is what the kernel takes', () => {
    expect(arcSegment([0, 0], 1, 0, Math.PI).bulge).toBeCloseTo(1, 12);
  });
});
