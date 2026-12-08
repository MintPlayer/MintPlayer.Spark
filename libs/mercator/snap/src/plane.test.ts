import { Arc, Circle, Ellipse, Hatch, HatchArcEdge, HatchLineEdge, Line, LwPolyline, LwPolylineVertex, XY, XYZ, type Entity } from '@mintplayer/mercator-cad';
import { arcSegment, type Vec2 } from '@mintplayer/mercator-core';
import { describe, expect, it } from 'vitest';
import { CommandSession, type CommandHost } from './command-session';
import { DRAFTING_COMMANDS } from './drafting-commands';
import { chainLoop, followConnected, hatchFromDraft, nearestSource, planeSourceOf, wholeLoop, type PlaneDraft } from './plane';
import { loopArea, type PlaneSource } from './plane-region';
import type { MeasureContext } from './measure-tool';
import { SnapCellSet } from './cell-snaps';
import { SelectionSet } from './selection';
import { DEFAULT_PLANE_FILL } from './fill-patterns';

// The Plane command (styles PRD D7, D33): Pythagoras' polygon tool, the gestures and what they make.

const X = 150_000;
const Y = 170_000;
const at = (x: number, y: number): Vec2 => [X + x, Y + y];

const line = (id: string, x0: number, y0: number, x1: number, y1: number): PlaneSource => ({ id, segments: [{ a: at(x0, y0), b: at(x1, y1), bulge: 0 }], closed: false });
const poly = (id: string, ...points: [number, number][]): PlaneSource => ({
  id,
  segments: points.slice(1).map((p, i) => ({ a: at(...points[i]), b: at(...p), bulge: 0 })),
  closed: false,
});

describe('planeSourceOf', () => {
  it('turns lines, arcs, circles, closed polylines and ellipses into sources, and others into none', () => {
    const l = new Line();
    l.startPoint = new XYZ(X, Y, 0);
    l.endPoint = new XYZ(X + 3, Y, 0);
    expect(planeSourceOf(l, '1')).toMatchObject({ id: '1', closed: false });
    const c = new Circle();
    c.center = new XYZ(X, Y, 0);
    c.radius = 2;
    expect(planeSourceOf(c, '2')).toMatchObject({ closed: true });
    const a = new Arc();
    a.center = new XYZ(X, Y, 0);
    a.radius = 2;
    a.startAngle = 0;
    a.endAngle = Math.PI / 2;
    expect(planeSourceOf(a, '3')).toMatchObject({ closed: false });
    const p = new LwPolyline();
    p.vertices = [[0, 0], [4, 0], [4, 4]].map(([x, y]) => new LwPolylineVertex(new XY(X + x, Y + y)));
    p.isClosed = true;
    expect(planeSourceOf(p, '4')).toMatchObject({ closed: true });
    expect(planeSourceOf(p, '4')!.segments).toHaveLength(3);
    const e = new Ellipse();
    e.center = new XYZ(X, Y, 0);
    e.majorAxisEndPoint = new XYZ(4, 0, 0);
    e.radiusRatio = 0.5;
    e.startParameter = 0;
    e.endParameter = 2 * Math.PI;
    const ellipse = planeSourceOf(e, '5')!;
    expect(ellipse.closed).toBe(true);
    expect(Math.abs(loopArea(ellipse.segments))).toBeCloseTo(Math.PI * 4 * 2, 0);
    expect(planeSourceOf(new Hatch() as Entity, '6')).toBeNull();
  });
});

describe('chainLoop: lines picked one by one', () => {
  it('takes the piece of each line between the crossings, though the lines overshoot', () => {
    const picks = [
      { source: line('b', -2, 0, 12, 0), at: at(5, 0) },
      { source: line('r', 10, -2, 10, 8), at: at(10, 4) },
      { source: line('t', 12, 6, -2, 6), at: at(5, 6) },
      { source: line('l', 0, 8, 0, -2), at: at(0, 3) },
    ];
    const loop = chainLoop(picks)!;
    expect(loop.pieces.map((p) => p.source)).toEqual(['b', 'r', 't', 'l']);
    // Each piece starts where the one before ends.
    loop.pieces.forEach((piece, i) => {
      const next = loop.pieces[(i + 1) % loop.pieces.length];
      expect(piece.segment.b[0]).toBeCloseTo(next.segment.a[0], 9);
      expect(piece.segment.b[1]).toBeCloseTo(next.segment.a[1], 9);
    });
    expect(Math.abs(loopArea(loop.pieces.map((p) => p.segment)))).toBeCloseTo(60, 6);
  });

  it('closes a half disc from a line and an arc', () => {
    const arc: PlaneSource = { id: 'a', segments: [arcSegment(at(0, 0), 5, 0, Math.PI)], closed: false };
    const loop = chainLoop([
      { source: line('k', -8, 0, 8, 0), at: at(2, 0) },
      { source: arc, at: at(0, 5) },
    ])!;
    expect(loop.pieces.map((p) => p.source)).toEqual(['k', 'a']);
    expect(Math.abs(loopArea(loop.pieces.map((p) => p.segment)))).toBeCloseTo((Math.PI * 25) / 2, 6);
  });

  it('takes the stretch of a closed polyline the pick is on', () => {
    const square: PlaneSource = poly('s', [0, 0], [10, 0], [10, 10], [0, 10], [0, 0]);
    const closed = { ...square, closed: true };
    const loop = chainLoop([
      { source: closed, at: at(5, 0) },
      { source: line('c', -2, 4, 12, 4), at: at(1, 4) },
    ]);
    expect(loop).not.toBeNull();
    // The lower part of the square, under the line y = 4: 10 x 4.
    expect(Math.abs(loopArea(loop!.pieces.map((p) => p.segment)))).toBeCloseTo(40, 6);
  });

  it('answers null for lines that do not meet', () => {
    expect(chainLoop([{ source: line('a', 0, 0, 5, 0), at: at(2, 0) }, { source: line('b', 0, 5, 5, 5), at: at(2, 5) }, { source: line('c', 0, 9, 5, 9), at: at(2, 9) }])).toBeNull();
  });
});

describe('followConnected: a double-click on a line', () => {
  const a = line('a', 0, 0, 10, 0);
  const b = line('b', 10, 0, 10, 10);
  const c = poly('c', [10, 10], [5, 14], [0, 10]);
  const d = line('d', 0, 10, 0, 0);
  const stub = line('x', 10, 0, 14, -3);

  it('follows the lines connected to it up to a junction', () => {
    // At (10, 0) three lines meet: a, b and the stub.
    expect(followConnected([a, b, c, d, stub], b, at(10, 0)).map((s) => s.id)).toEqual(['b', 'c', 'd', 'a']);
  });

  it('stops at a junction', () => {
    expect(followConnected([a, b, c, d, stub], a, at(0, 0)).map((s) => s.id)).toEqual(['a']);
  });

  it('stops where the chain comes back to its start', () => {
    expect(followConnected([a, b, c, d], a, at(0, 0)).map((s) => s.id)).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('nearestSource and wholeLoop', () => {
  it('picks the source within the aperture, the nearest of them, or none', () => {
    const sources = [line('a', 0, 0, 10, 0), line('b', 0, 1, 10, 1)];
    expect(nearestSource(sources, at(5, 0.2), 0.5)?.source.id).toBe('a');
    expect(nearestSource(sources, at(5, 0.8), 0.5)?.source.id).toBe('b');
    expect(nearestSource(sources, at(5, 5), 0.5)).toBeNull();
  });

  it('makes a circle a plane at once, with a seed inside', () => {
    const circle: PlaneSource = { id: 'c', segments: [arcSegment(at(0, 0), 3, 0, Math.PI), arcSegment(at(0, 0), 3, Math.PI, Math.PI)], closed: true };
    const draft = wholeLoop(circle)!;
    expect(Math.abs(loopArea(draft.loops[0].pieces.map((p) => p.segment)))).toBeCloseTo(Math.PI * 9, 6);
    expect(draft.seeds).toHaveLength(1);
    expect(wholeLoop(line('a', 0, 0, 1, 1))).toBeNull();
  });
});

describe('hatchFromDraft', () => {
  const lines = ['a', 'b', 'c'].map((id) => Object.assign(new Line(), { handle: id.charCodeAt(0) }));
  const resolve = (id: string): Entity => lines[id.charCodeAt(0) - 97];

  it('makes an associative hatch whose path names the sources, with the fill', () => {
    const arc = arcSegment(at(0, 0), 5, 0, Math.PI);
    const draft: PlaneDraft = {
      loops: [
        {
          pieces: [
            { source: 'a', segment: arc },
            { source: 'b', segment: { a: arc.b, b: arc.a, bulge: 0 } },
          ],
        },
      ],
      seeds: [at(0, 2)],
    };
    const hatch = hatchFromDraft(draft, DEFAULT_PLANE_FILL, resolve);
    expect(hatch.isAssociative).toBe(true);
    expect(hatch.paths).toHaveLength(1);
    expect(hatch.paths[0].entities.map((e) => e.handle)).toEqual([97, 98]);
    expect(hatch.paths[0].edges[0]).toBeInstanceOf(HatchArcEdge);
    expect(hatch.paths[0].edges[1]).toBeInstanceOf(HatchLineEdge);
    expect(hatch.seedPoints.map((p) => [p.x, p.y])).toEqual([[X, Y + 2]]);
    // The first path is the outer one.
    expect(hatch.paths[0].flags & 1).toBe(1);
  });

  it('writes a clockwise arc as a mirrored edge, as the renderer and DXF read one', () => {
    const arc = arcSegment(at(0, 0), 5, Math.PI, -Math.PI);
    const hatch = hatchFromDraft({ loops: [{ pieces: [{ source: 'a', segment: arc }, { source: 'b', segment: { a: arc.b, b: arc.a, bulge: 0 } }] }], seeds: [at(0, -2)] }, DEFAULT_PLANE_FILL, resolve);
    const edge = hatch.paths[0].edges[0] as HatchArcEdge;
    expect(edge.counterClockWise).toBe(false);
    expect(edge.startAngle).toBeCloseTo(Math.PI, 9);
    expect(edge.endAngle).toBeCloseTo(0, 9);
  });
});

// The command, driven as the page drives it.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const context = (): MeasureContext => ({ radius: 0.3, snaps: new SnapCellSet(), drawn: [] });

async function drive(sources: readonly PlaneSource[], steps: ((session: CommandSession) => unknown)[]) {
  const made: PlaneDraft[] = [];
  const said: string[] = [];
  const host: CommandHost = {
    draw: () => undefined,
    modify: () => undefined,
    undo: () => undefined,
    changed: () => undefined,
    last: null,
    selection: new SelectionSet(),
    say: (message) => said.push(message),
    sourcesNear: () => sources,
    plane: (_, draft) => made.push(draft),
  };
  const command = DRAFTING_COMMANDS.find((c) => c.id === 'plane');
  expect(command).toBeDefined();
  const session = new CommandSession('plane', command!.run, host);
  for (const step of steps) {
    await settle();
    step(session);
  }
  await session.ended;
  return { made, said };
}

const click = (x: number, y: number, keys: Parameters<CommandSession['pick']>[2] = {}) => (s: CommandSession) => s.pick(at(x, y), context(), keys);

describe('the plane command', () => {
  const rectangle = [line('b', -2, 0, 12, 0), line('r', 10, -2, 10, 8), line('t', 12, 6, -2, 6), line('l', 0, 8, 0, -2)];

  it('picks four lines one by one and closes on the first', async () => {
    const { made } = await drive(rectangle, [click(5, 0), click(10, 4), click(5, 6), click(0, 3), click(5, 0)]);
    expect(made).toHaveLength(1);
    expect(made[0].loops[0].pieces.map((p) => p.source)).toEqual(['b', 'r', 't', 'l']);
  });

  it('closes on Enter too', async () => {
    const { made } = await drive(rectangle, [click(5, 0), click(10, 4), click(5, 6), click(0, 3), (s) => s.enter()]);
    expect(made).toHaveLength(1);
  });

  it('Backspace takes the last pick back', async () => {
    const { made } = await drive(rectangle, [click(5, 0), click(10, 4), click(5, 6), (s) => s.backspace(), click(5, 6), click(0, 3), click(5, 0)]);
    expect(made).toHaveLength(1);
    expect(made[0].loops[0].pieces).toHaveLength(4);
  });

  it('a double-click on a line follows the connected lines to the start', async () => {
    const square = [line('a', 0, 0, 10, 0), line('b', 10, 0, 10, 10), line('c', 10, 10, 0, 10), line('d', 0, 10, 0, 0)];
    const { made } = await drive(square, [click(5, 0), click(10, 5, { double: true })]);
    expect(made).toHaveLength(1);
    expect(made[0].loops[0].pieces.map((p) => p.source).sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('a click on a circle makes a plane at once', async () => {
    const circle: PlaneSource = { id: 'c', segments: [arcSegment(at(0, 0), 3, 0, Math.PI), arcSegment(at(0, 0), 3, Math.PI, Math.PI)], closed: true };
    const { made } = await drive([circle], [click(3, 0)]);
    expect(made).toHaveLength(1);
    expect(made[0].loops).toHaveLength(1);
  });

  it('a click inside an enclosed area finds its boundary, and Ctrl finds its islands', async () => {
    const outer: PlaneSource = { id: 'o', segments: [{ a: at(0, 0), b: at(20, 0), bulge: 0 }, { a: at(20, 0), b: at(20, 20), bulge: 0 }, { a: at(20, 20), b: at(0, 20), bulge: 0 }, { a: at(0, 20), b: at(0, 0), bulge: 0 }], closed: true };
    const hole: PlaneSource = { id: 'h', segments: [arcSegment(at(10, 10), 3, 0, Math.PI), arcSegment(at(10, 10), 3, Math.PI, Math.PI)], closed: true };
    const plain = await drive([outer, hole], [click(2, 2)]);
    expect(plain.made[0].loops).toHaveLength(1);
    const withIslands = await drive([outer, hole], [click(2, 2, { ctrl: true })]);
    expect(withIslands.made[0].loops).toHaveLength(2);
  });

  it('says so when the click is in no enclosed area', async () => {
    const { made, said } = await drive(rectangle, [click(30, 30), (s) => s.escape()]);
    expect(made).toHaveLength(0);
    expect(said).toContain('planeNoArea');
  });

  it('says so when the picked lines do not close', async () => {
    const { made, said } = await drive([line('a', 0, 0, 5, 0), line('b', 0, 5, 5, 5)], [click(2, 0), click(2, 5), (s) => s.enter(), (s) => s.escape()]);
    expect(made).toHaveLength(0);
    expect(said).toContain('planeOpen');
  });
});
