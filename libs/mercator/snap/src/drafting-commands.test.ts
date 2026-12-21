import { BlockRecord, blockModelSpaceName, CadDocument, Layer, Line, XYZ, type Draft } from '@mintplayer/mercator-cad';
import { angleFromBearing, parseBearing } from '@mintplayer/mercator-core';
import { DrawContext } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { packSnaps, SnapCellSet } from './cell-snaps';
import { CommandSession, previewOutlines, type CommandHost, type DraftEnd } from './command-session';
import { DRAFTING_COMMANDS } from './drafting-commands';
import type { MeasureContext } from './measure-tool';
import { EntityGeometry } from './primitives';
import { SelectionSet } from './selection';

// The drawing tools (PRD §5.35), driven as the page drives them: picks, typed lines and Enter.

const X = 150_000;
const Y = 170_000;

// The right triangle (X, Y), (X + 4, Y), (X, Y + 3) as three lines, '1' along x, '2' along y, '3' the hypotenuse.
function context(): MeasureContext {
  const document = new CadDocument();
  const layer = new Layer('0');
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const pairs: [string, Line][] = [
    ['1', [X, Y, X + 4, Y]],
    ['2', [X, Y, X, Y + 3]],
    ['3', [X + 4, Y, X, Y + 3]],
  ].map(([id, [x0, y0, x1, y1]]) => {
    const line = new Line();
    line.startPoint = new XYZ(x0 as number, y0 as number, 0);
    line.endPoint = new XYZ(x1 as number, y1 as number, 0);
    line.layer = layer;
    line.owner = model;
    model.entities.push(line);
    return [id as string, line];
  });
  const snaps = new SnapCellSet();
  snaps.add(0, packSnaps(new EntityGeometry(new DrawContext(document), 'all'), pairs));
  return { radius: 0.1, snaps, drawn: [0] };
}

const angle = (text: string) => {
  const bearing = parseBearing(text, 'gon');
  return bearing === null ? null : angleFromBearing(bearing);
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const at = (x: number, y: number) => `${X + x},${Y + y}`;

/** Runs a command through its steps, each after the command has asked; what it drew, and said. */
async function drive(id: string, steps: ((session: CommandSession) => unknown)[], last: DraftEnd | null = null) {
  const drawn: Draft[][] = [];
  const said: string[] = [];
  const host: CommandHost = {
    draw: (_, drafts) => drawn.push([...drafts]),
    modify: () => undefined,
    undo: () => drawn.pop(),
    changed: () => undefined,
    last,
    selection: new SelectionSet(),
    say: (message) => said.push(message),
  };
  const command = DRAFTING_COMMANDS.find((c) => c.id === id);
  expect(command, id).toBeDefined();
  const session = new CommandSession(id, command!.run, host);
  for (const step of steps) {
    await settle();
    step(session);
  }
  await session.ended;
  return { drawn, said, last: host.last };
}

const type = (text: string) => (s: CommandSession) => expect(s.type(text, angle), text).toBe(true);

function expectNear(actual: readonly number[], expected: readonly number[], digits = 9): void {
  expect(actual.length).toBe(expected.length);
  actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i], digits));
}

describe('the drawing tools (PRD §5.35)', () => {
  it('PLINE: lines and a tangent arc, then Close, one polyline', async () => {
    const { drawn } = await drive('polyline', [type(at(0, 0)), type(at(10, 0)), type('A'), type(at(10, 10)), type('L'), type(at(0, 10)), type('C')]);
    expect(drawn).toHaveLength(1);
    const polyline = drawn[0][0] as Extract<Draft, { kind: 'polyline' }>;
    expect(polyline.closed).toBe(true);
    expectNear(polyline.vertices.flat(), [X, Y, 0, X + 10, Y, 1, X + 10, Y + 10, 0, X, Y + 10, 0]);
  });

  it('PLINE: Escape keeps what was drawn, as AutoCAD does', async () => {
    const { drawn } = await drive('polyline', [type(at(0, 0)), type(at(1, 0)), type(at(1, 1)), (s) => s.escape()]);
    expect(drawn).toEqual([[{ kind: 'polyline', vertices: [[X, Y, 0], [X + 1, Y, 0], [X + 1, Y + 1, 0]], closed: false }]]);
  });

  it('RECTANG: two corners, the second typed relative', async () => {
    const { drawn } = await drive('rectangle', [type(at(0, 0)), type('@4,3')]);
    expect(drawn).toEqual([[{ kind: 'polyline', vertices: [[X, Y, 0], [X + 4, Y, 0], [X + 4, Y + 3, 0], [X, Y + 3, 0]], closed: true }]]);
  });

  it('FACE3D: four corners, or three and Enter; the same corner again is asked for once more', async () => {
    const four = await drive('face3d', [type(at(0, 0)), type(at(4, 0)), type(at(4, 3)), type(at(0, 3))]);
    expect(four.drawn).toEqual([[{ kind: 'face', corners: [[X, Y], [X + 4, Y], [X + 4, Y + 3], [X, Y + 3]] }]]);
    const three = await drive('face3d', [type(at(0, 0)), type(at(4, 0)), type(at(0, 0)), type(at(4, 3)), (s) => s.enter()]);
    expect(three.drawn).toEqual([[{ kind: 'face', corners: [[X, Y], [X + 4, Y], [X + 4, Y + 3]] }]]);
    const none = await drive('face3d', [type(at(0, 0)), type(at(4, 0)), (s) => s.escape()]);
    expect(none.drawn).toEqual([]);
  });

  it('POLYGON: Enter takes 4 sides and Inscribed, a vertex at the radius point', async () => {
    const { drawn } = await drive('polygon', [type(''), type(at(0, 0)), type(''), type(at(1, 0))]);
    const polygon = drawn[0][0] as Extract<Draft, { kind: 'polyline' }>;
    expectNear(polygon.vertices.flat(), [X + 1, Y, 0, X, Y + 1, 0, X - 1, Y, 0, X, Y - 1, 0]);
  });

  it('CIRCLE: centre and a radius typed with a decimal comma, or a diameter', async () => {
    const radius = await drive('circle', [type(at(0, 0)), type('2,5')]);
    expect(radius.drawn).toEqual([[{ kind: 'circle', center: [X, Y], radius: 2.5 }]]);
    const diameter = await drive('circle', [type(at(5, 5)), type('D'), type('4')]);
    expect(diameter.drawn).toEqual([[{ kind: 'circle', center: [X + 5, Y + 5], radius: 2 }]]);
  });

  it('CIRCLE 3P, and no circle through collinear points', async () => {
    const { drawn } = await drive('circle', [type('3P'), type(at(5, 0)), type(at(0, 5)), type(at(-5, 0))]);
    const circle = drawn[0][0] as Extract<Draft, { kind: 'circle' }>;
    expectNear([...circle.center, circle.radius], [X, Y, 5]);
    const none = await drive('circle3p', [type(at(0, 0)), type(at(1, 1)), type(at(2, 2))]);
    expect(none.drawn).toEqual([]);
    expect(none.said).toEqual(['noCircle']);
  });

  it('CIRCLE Ttr: two lines picked, then the radius; CIRCLETTT: the incircle of the triangle', async () => {
    const ctx = context();
    const ttr = await drive('circle', [type('T'), (s) => s.pick([X + 2, Y + 0.02], ctx), (s) => s.pick([X + 0.02, Y + 1.5], ctx), type('0,5')]);
    const circle = ttr.drawn[0][0] as Extract<Draft, { kind: 'circle' }>;
    expectNear([...circle.center, circle.radius], [X + 0.5, Y + 0.5, 0.5]);
    // The hypotenuse 3x + 4y = 12 picked just inside, at its middle.
    const ttt = await drive('circleTtt', [
      (s) => s.pick([X + 2, Y + 0.02], ctx),
      (s) => s.pick([X + 0.02, Y + 1.5], ctx),
      (s) => s.pick([X + 2 - 0.03, Y + 1.5 - 0.04], ctx),
    ]);
    const incircle = ttt.drawn[0][0] as Extract<Draft, { kind: 'circle' }>;
    expectNear([...incircle.center, incircle.radius], [X + 1, Y + 1, 1]);
  });

  it('ARC: three points clockwise, then Enter continues tangent from its end', async () => {
    const first = await drive('arc', [type(at(0, 0)), type(at(1, 1)), type(at(2, 0))]);
    const arc = first.drawn[0][0] as Extract<Draft, { kind: 'arc' }>;
    expectNear([...arc.center, arc.radius, arc.start, arc.end], [X + 1, Y, 1, 0, Math.PI]);
    // Drawn clockwise, it ends at (2, 0) heading down.
    expectNear([...first.last!.point, ...first.last!.direction], [X + 2, Y, 0, -1]);
    const next = await drive('arc', [type(''), type(at(4, 0))], first.last);
    const continued = next.drawn[0][0] as Extract<Draft, { kind: 'arc' }>;
    expectNear([...continued.center, continued.radius, continued.start, continued.end], [X + 3, Y, 1, Math.PI, 0]);
  });

  it('ARC start, centre, end and start, end, radius', async () => {
    const sce = await drive('arcSce', [type(at(1, 0)), type(at(0, 0)), type(at(0, 5))]);
    const a = sce.drawn[0][0] as Extract<Draft, { kind: 'arc' }>;
    expectNear([...a.center, a.radius, a.start, a.end], [X, Y, 1, 0, Math.PI / 2]);
    const ser = await drive('arcSer', [type(at(1, 0)), type(at(-1, 0)), type(String(Math.SQRT2))]);
    const b = ser.drawn[0][0] as Extract<Draft, { kind: 'arc' }>;
    expectNear([...b.center, b.radius], [X, Y - 1, Math.SQRT2]);
  });

  it('PARALLEL: a line picked, a through point, and a length typed along the parallel', async () => {
    const ctx = context();
    const { drawn } = await drive('parallel', [
      (s) => s.pick([X + 2, Y + 0.02], ctx),
      type(at(1, 2)),
      (s) => {
        s.hover([X + 10, Y + 7], ctx);
        expect(s.cursor?.point).toEqual([X + 10, Y + 2]);
        expect(s.type('5', angle)).toBe(true);
      },
    ]);
    expectNear((drawn[0][0] as Extract<Draft, { kind: 'line' }>).to, [X + 6, Y + 2]);
  });

  it('PERPENDICULAR: a line picked, a start, and the end held to the perpendicular, dropped onto the line', async () => {
    const ctx = context();
    const { drawn } = await drive('perpendicular', [(s) => s.pick([X + 2, Y + 0.02], ctx), type(at(3, 2)), (s) => s.pick([X + 3.4, Y + 0.03], ctx)]);
    expect(drawn).toEqual([[{ kind: 'line', from: [X + 3, Y + 2], to: [X + 3, Y] }]]);
  });

  it('BISECTOR and XLINE draw construction lines; XLINE until Enter', async () => {
    const bisector = await drive('bisector', [type(at(0, 0)), type(at(1, 0)), type(at(0, 1))]);
    const b = bisector.drawn[0][0] as Extract<Draft, { kind: 'xline' }>;
    expectNear([...b.through, ...b.direction], [X, Y, Math.SQRT1_2, Math.SQRT1_2]);
    const xline = await drive('xline', [type(at(0, 0)), type(at(1, 1)), type(at(0, 1)), type('')]);
    expect(xline.drawn.map((drafts) => drafts[0].kind)).toEqual(['xline', 'xline']);
  });

  it('LINE: Enter at its first prompt continues from the last end', async () => {
    const { drawn } = await drive('line', [type(''), type('@0,2'), type('')], { point: [X + 7, Y], direction: [1, 0] });
    expect(drawn).toEqual([[{ kind: 'line', from: [X + 7, Y], to: [X + 7, Y + 2] }]]);
  });

  it('ELLIPSE: the axis endpoints, then the distance to the other axis', async () => {
    const { drawn } = await drive('ellipse', [type(at(0, 0)), type(at(4, 0)), type('1')]);
    expect(drawn).toEqual([[{ kind: 'ellipse', center: [X + 2, Y], major: [2, 0], ratio: 0.5, start: 0, end: 2 * Math.PI }]]);
  });

  it('ELLIPSE: a distance longer than the first axis makes the other axis the major one', async () => {
    const { drawn } = await drive('ellipse', [type(at(0, 0)), type(at(2, 0)), type('3')]);
    const ellipse = drawn[0][0] as Extract<Draft, { kind: 'ellipse' }>;
    expectNear([...ellipse.center, ...ellipse.major, ellipse.ratio], [X + 1, Y, 0, 3, 1 / 3]);
  });

  it('ELLIPSE Center: the centre, the end of the half axis, the distance', async () => {
    const { drawn } = await drive('ellipse', [type('C'), type(at(5, 5)), type(at(5, 8)), type('1,5')]);
    const ellipse = drawn[0][0] as Extract<Draft, { kind: 'ellipse' }>;
    expectNear([...ellipse.center, ...ellipse.major, ellipse.ratio, ellipse.start, ellipse.end], [X + 5, Y + 5, 0, 3, 0.5, 0, 2 * Math.PI]);
  });

  it('ELLIPSE Arc: the start and end angles, counter-clockwise from the axis; a start after the end wraps', async () => {
    // A turn typed in gon: 0 is along +x, 100 is a quarter turn counter-clockwise.
    const quarter = await drive('ellipse', [type('A'), type(at(0, 0)), type(at(4, 0)), type('1'), type('0'), type('100')]);
    const arc = quarter.drawn[0][0] as Extract<Draft, { kind: 'ellipse' }>;
    expectNear([...arc.center, ...arc.major, arc.ratio, arc.start, arc.end], [X + 2, Y, 2, 0, 0.5, 0, Math.PI / 2]);
    const wrapped = await drive('ellipse', [type('A'), type(at(0, 0)), type(at(4, 0)), type('1'), type('100'), type('0')]);
    const around = wrapped.drawn[0][0] as Extract<Draft, { kind: 'ellipse' }>;
    expectNear([around.start, around.end], [Math.PI / 2, 2 * Math.PI]);
  });

  it('ELLIPSE Arc: an angle is the real one, so 45° on a flat ellipse is the parameter atan(2)', async () => {
    const { drawn } = await drive('ellipse', [type('A'), type(at(0, 0)), type(at(4, 0)), type('1'), type('0'), type('50')]);
    const arc = drawn[0][0] as Extract<Draft, { kind: 'ellipse' }>;
    expect(arc.end).toBeCloseTo(Math.atan2(1 / 0.5, 1), 9);
  });

  it('SPLINE: fit points until Enter, one spline', async () => {
    const { drawn } = await drive('spline', [type(at(0, 0)), type(at(2, 3)), type(at(5, 3)), type(at(7, 0)), type('')]);
    expect(drawn).toEqual([[{ kind: 'spline', fit: [[X, Y], [X + 2, Y + 3], [X + 5, Y + 3], [X + 7, Y]], closed: false }]]);
  });

  it('SPLINE: Undo takes the last point back, Close ends it closed', async () => {
    const undone = await drive('spline', [type(at(0, 0)), type(at(2, 3)), type(at(9, 9)), type('U'), type(at(5, 3)), type('')]);
    expect((undone.drawn[0][0] as Extract<Draft, { kind: 'spline' }>).fit).toEqual([[X, Y], [X + 2, Y + 3], [X + 5, Y + 3]]);
    const closed = await drive('spline', [type(at(0, 0)), type(at(2, 3)), type(at(5, 3)), type('C')]);
    expect(closed.drawn).toEqual([[{ kind: 'spline', fit: [[X, Y], [X + 2, Y + 3], [X + 5, Y + 3]], closed: true }]]);
  });

  it('SPLINE: one point and Enter draws nothing; so does Escape', async () => {
    expect((await drive('spline', [type(at(0, 0)), type('')])).drawn).toEqual([]);
    expect((await drive('spline', [type(at(0, 0)), type(at(1, 1)), (s) => s.escape()])).drawn).toEqual([]);
  });

  it('the preview draws an ellipse in 64 chords and a spline through its fit points', () => {
    const [ellipse] = previewOutlines([{ kind: 'ellipse', center: [1, 2], major: [4, 0], ratio: 0.5, start: 0, end: 2 * Math.PI }], 0);
    expect(ellipse).toHaveLength(65);
    const fit: [number, number][] = [[0, 0], [2, 3], [5, 3], [7, 0]];
    const [spline] = previewOutlines([{ kind: 'spline', fit, closed: false }], 0);
    expectNear(spline[0], fit[0]);
    expectNear(spline[spline.length - 1], fit[3]);
    expect(spline.length).toBeGreaterThan(30);
  });

  it('every command has a name unlike every other', () => {
    const names = DRAFTING_COMMANDS.flatMap((command) => [command.id, ...command.aliases].map((name) => name.toUpperCase()));
    expect(new Set(names).size).toBe(names.length);
  });
});
