import { BlockRecord, blockModelSpaceName, CadDocument, Layer, Line, XYZ, type Draft } from '@mintplayer/mercator-cad';
import { angleFromBearing, parseBearing } from '@mintplayer/mercator-core';
import { DrawContext } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { packSnaps, SnapCellSet } from './cell-snaps';
import { CommandSession, draftEnd, previewOutlines, type CommandHost, type CommandIo, type CommandRun } from './command-session';
import { DRAFTING_COMMANDS } from './drafting-commands';
import type { MeasureContext } from './measure-tool';
import { EntityGeometry } from './primitives';
import { SelectionSet } from './selection';

const X = 150_000;
const Y = 170_000;

// A cell with one line on layer 0, from (X, Y) to (X + 12, Y).
function context(): MeasureContext {
  const document = new CadDocument();
  const layer = new Layer('0');
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const line = new Line();
  line.startPoint = new XYZ(X, Y, 0);
  line.endPoint = new XYZ(X + 12, Y, 0);
  line.layer = layer;
  line.owner = model;
  model.entities.push(line);
  const snaps = new SnapCellSet();
  snaps.add(0, packSnaps(new EntityGeometry(new DrawContext(document), 'all'), [['1', line]]));
  return { radius: 0.1, snaps, drawn: [0] };
}

// The host: what the command drew, one entry per undoable command, and the undos it asked for.
function host() {
  const drawn: { name: string; drafts: readonly Draft[] }[] = [];
  let undos = 0;
  let changes = 0;
  const value: CommandHost = {
    draw: (name, drafts) => {
      drawn.push({ name, drafts });
    },
    modify: () => undefined,
    undo: () => {
      undos++;
      drawn.pop();
    },
    changed: () => {
      changes++;
    },
    last: null,
    selection: new SelectionSet(),
  };
  return { value, drawn, undos: () => undos, changes: () => changes };
}

const angle = (text: string) => {
  const bearing = parseBearing(text, 'gon');
  return bearing === null ? null : angleFromBearing(bearing);
};
// The command goes on in microtasks once it is answered.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const run = (id: string): CommandRun => DRAFTING_COMMANDS.find((command) => command.id === id)!.run;
const lines = (drawn: { drafts: readonly Draft[] }[]) => drawn.flatMap(({ drafts }) => drafts.map((draft) => (draft.kind === 'line' ? [draft.from, draft.to] : draft.kind)));

describe('a drafting command (D30, PRD §5.34)', () => {
  it('draws LINE segment by segment, picked and typed, each one undoable step, and closes', async () => {
    const { value, drawn } = host();
    const ctx = context();
    const session = new CommandSession('line', run('line'), value);
    await settle();
    expect(session.request?.prompt).toBe('firstPoint');
    expect(session.enter()).toBe(false);
    session.pick([0, 0], ctx);
    await settle();
    expect(session.request?.prompt).toBe('nextPoint');
    expect(session.request?.from).toEqual([0, 0]);
    session.hover([3, 4], ctx);
    expect(session.preview()).toEqual([{ kind: 'line', from: [0, 0], to: [3, 4] }]);
    session.pick([10, 0], ctx);
    await settle();
    expect(session.type('@0,5', angle)).toBe(true);
    await settle();
    // Close needs two segments; Undo one.
    expect(session.request?.options?.map((option) => option.key)).toEqual(['undo', 'close']);
    expect(session.type('nonsense', angle)).toBe(false);
    expect(session.type('c', angle)).toBe(true);
    await session.ended;
    expect(session.done).toBe(true);
    expect(session.request).toBeNull();
    expect(lines(drawn)).toEqual([
      [[0, 0], [10, 0]],
      [[10, 0], [10, 5]],
      [[10, 5], [0, 0]],
    ]);
  });

  it('takes the last segment back with Undo, and ends on Enter', async () => {
    const { value, drawn, undos } = host();
    const ctx = context();
    const session = new CommandSession('line', run('line'), value);
    await settle();
    for (const point of [[0, 0], [10, 0], [10, 10]] as const) {
      session.pick(point, ctx);
      await settle();
    }
    expect(session.type('U', angle)).toBe(true);
    await settle();
    expect(undos()).toBe(1);
    expect(session.request?.from).toEqual([10, 0]);
    expect(session.type('@5<100', angle)).toBe(true);
    await settle();
    expect(session.type('', angle)).toBe(true);
    await session.ended;
    expect(lines(drawn).length).toBe(2);
    expect(lines(drawn)[1][1][0]).toBeCloseTo(15, 9);
    expect(lines(drawn)[1][1][1]).toBeCloseTo(0, 9);
  });

  it('picks at the object snap within the aperture, and measures from the last point', async () => {
    const { value, drawn } = host();
    const ctx = context();
    const session = new CommandSession('line', run('line'), value);
    await settle();
    session.hover([X + 12.03, Y + 0.02], ctx);
    expect(session.cursor?.snap?.kind).toBe('endpoint');
    session.pick([X + 12.03, Y + 0.02], ctx);
    await settle();
    session.snapping = false;
    session.pick([X + 20.01, Y + 3], ctx);
    await settle();
    session.escape();
    await session.ended;
    expect(lines(drawn)).toEqual([[[X + 12, Y], [X + 20.01, Y + 3]]]);
  });

  it('ends quietly on Escape, and tells the host each change', async () => {
    const { value, drawn, changes } = host();
    const session = new CommandSession('line', run('line'), value);
    await settle();
    expect(changes()).toBe(1);
    session.escape();
    await session.ended;
    expect(session.done).toBe(true);
    expect(drawn).toEqual([]);
    expect(changes()).toBe(2);
    expect(session.type('1,1', angle)).toBe(false);
  });

  it('places POINTs until Enter', async () => {
    const { value, drawn } = host();
    const ctx = context();
    const session = new CommandSession('point', run('point'), value);
    await settle();
    session.pick([1, 2], ctx);
    await settle();
    expect(session.type('3,4', angle)).toBe(true);
    await settle();
    expect(session.enter()).toBe(true);
    await session.ended;
    expect(drawn.map(({ drafts }) => drafts)).toEqual([[{ kind: 'point', at: [1, 2] }], [{ kind: 'point', at: [3, 4] }]]);
  });

  it('rethrows a command\'s own error, and ends', async () => {
    const { value } = host();
    const session = new CommandSession('broken', async () => {
      throw new Error('broken');
    }, value);
    await expect(session.ended).rejects.toThrow('broken');
    expect(session.done).toBe(true);
  });
});

describe('what a command was given (PRD §5.56, D84)', () => {
  it('is nothing until its first answer, which Escape at a later prompt does not take back', async () => {
    const { value } = host();
    const ctx = context();
    const session = new CommandSession('line', run('line'), value);
    await settle();
    expect(session.given).toBe(false);
    session.hover([3, 4], ctx);
    expect(session.given).toBe(false);
    session.pick([0, 0], ctx);
    await settle();
    expect(session.given).toBe(true);
    session.escape();
    await session.ended;
  });

  it('is the selection a select prompt has so far, or the one it took from before', async () => {
    const select: CommandRun = async (io) => {
      await io.select({ prompt: 'selectObjects' });
      await io.point({ prompt: 'basePoint' });
    };
    const { value } = host();
    const waiting = new CommandSession('probe', select, value);
    await settle();
    expect(waiting.request?.kind).toBe('select');
    expect(waiting.given).toBe(false);
    value.selection.apply([{ handle: '1', cell: 0 }], 'replace');
    expect(waiting.given).toBe(true);
    waiting.escape();
    await waiting.ended;

    const other = host();
    other.value.selection.apply([{ handle: '1', cell: 0 }], 'replace');
    const taken = new CommandSession('probe', select, other.value);
    await settle();
    expect(taken.request?.kind).toBe('point');
    expect(taken.given).toBe(true);
    taken.escape();
    await taken.ended;
  });

  it('gives its shapes once the page has said what they are, both those selected before and those picked', async () => {
    // Annotation PRD D4: a label or table command reads a boundary right after its select; the answer had not come yet.
    const read: string[] = [];
    const select: CommandRun = async (io) => {
      const entities = await io.select({ prompt: 'selectObjects' });
      read.push(...entities.map((entity) => entity.handle));
      await io.point({ prompt: 'basePoint' });
    };
    for (const before of [true, false]) {
      read.length = 0;
      const { value } = host();
      let answer: () => void = () => undefined;
      const asked: string[][] = [];
      value.describe = (entities) => {
        asked.push(entities.map((entity) => entity.handle));
        return new Promise<void>((resolve) => (answer = resolve));
      };
      if (before) value.selection.apply([{ handle: '1', cell: 0 }], 'replace');
      const session = new CommandSession('probe', select, value);
      await settle();
      if (!before) {
        value.selection.apply([{ handle: '1', cell: 0 }], 'replace');
        session.enter();
        await settle();
      }
      expect(asked).toEqual([['1']]);
      expect(read).toEqual([]);
      answer();
      await settle();
      expect(read).toEqual(['1']);
      expect(session.request?.kind).toBe('point');
      session.escape();
      await session.ended;
    }
  });
});

describe('the requests beyond a point (PRD §5.35)', () => {
  // A session that asks `ask` four times, and what it was answered.
  async function answers(ask: (io: CommandIo) => Promise<unknown>, steps: ((session: CommandSession) => unknown)[]) {
    const { value } = host();
    const got: unknown[] = [];
    const session = new CommandSession('test', async (io) => {
      for (let i = 0; i < steps.length; i++) got.push(await ask(io));
    }, value);
    for (const step of steps) {
      await settle();
      step(session);
    }
    await session.ended;
    return got;
  }

  it('a distance from its base: picked, typed with a decimal comma, a point typed, or the default on Enter', async () => {
    const ctx = context();
    const got = await answers((io) => io.distance({ prompt: 'radius', from: [X, Y + 10], default: 2 }), [
      (s) => s.pick([X + 3, Y + 14], ctx),
      (s) => s.type('2,5', angle),
      (s) => s.type('@0,7', angle),
      (s) => s.type('', angle),
    ]);
    expect(got).toEqual([5, 2.5, 7, 2]);
  });

  it('an angle from its base: the direction picked, or a bearing typed in the readout\'s unit', async () => {
    const ctx = context();
    const got = (await answers((io) => io.angle({ prompt: 'angle', from: [X, Y + 10] }), [
      (s) => s.pick([X + 1, Y + 11], ctx),
      (s) => s.type('100', angle),
    ])) as number[];
    expect(got[0]).toBeCloseTo(Math.PI / 4, 12);
    expect(got[1]).toBeCloseTo(0, 12);
  });

  it('a count, typed only and within its bounds, and a choice of options with a default', async () => {
    const ctx = context();
    const counts = await answers((io) => io.count({ prompt: 'sides', default: 4, min: 3, max: 1024 }), [
      (s) => {
        s.pick([X, Y], ctx);
        expect(s.type('2', angle)).toBe(false);
        expect(s.type('x', angle)).toBe(false);
        expect(s.type('6', angle)).toBe(true);
      },
      (s) => s.enter(),
    ]);
    expect(counts).toEqual([6, 4]);
    const options = [
      { key: 'inscribed', alias: 'I' },
      { key: 'circumscribed', alias: 'C' },
    ];
    const choices = await answers((io) => io.choice({ prompt: 'polygonKind', options, default: 'inscribed' }), [
      (s) => s.type('c', angle),
      (s) => s.type('', angle),
    ]);
    expect(choices).toEqual(['circumscribed', 'inscribed']);
  });

  it('an object: the curve under the cursor, highlighted while hovered; a pick of nothing waits', async () => {
    const ctx = context();
    const got = await answers((io) => io.object({ prompt: 'selectLine' }), [
      (s) => {
        s.hover([X + 6, Y + 0.05], ctx);
        expect(s.highlight).toEqual({ kind: 'line', from: [X, Y], to: [X + 12, Y] });
        s.hover([X + 6, Y + 1], ctx);
        expect(s.highlight).toBeNull();
        s.pick([X + 6, Y + 1], ctx);
        expect(s.request?.prompt).toBe('selectLine');
        s.pick([X + 6, Y + 0.05], ctx);
      },
    ]);
    expect(got).toEqual([{ id: '1', curve: { kind: 'line', a: [X, Y], b: [X + 12, Y] }, point: [X + 6, Y], draft: { kind: 'line', from: [X, Y], to: [X + 12, Y] }, cell: 0, shift: false, double: false, shape: { closed: false, segments: [{ a: [X, Y], b: [X + 12, Y], bulge: 0 }] } }]);
  });

  it('keeps the last drawn end and direction for the next command, a clockwise arc\'s given by its command', async () => {
    const { value } = host();
    const ends: unknown[] = [];
    const session = new CommandSession('test', async (io) => {
      ends.push(io.last());
      io.draw('line', [{ kind: 'line', from: [0, 0], to: [0, 3] }]);
      ends.push(io.last());
      io.draw('arc', [{ kind: 'arc', center: [1, 0], radius: 1, start: 0, end: Math.PI }], { point: [2, 0], direction: [0, -1] });
      ends.push(io.last());
    }, value);
    await session.ended;
    expect(ends).toEqual([null, { point: [0, 3], direction: [0, 1] }, { point: [2, 0], direction: [0, -1] }]);
    expect(value.last).toEqual({ point: [2, 0], direction: [0, -1] });
    expect(draftEnd({ kind: 'arc', center: [0, 0], radius: 2, start: 0, end: Math.PI / 2 })).toEqual({ point: [expect.closeTo(0, 12), 2], direction: [-1, expect.closeTo(0, 12)] });
    expect(draftEnd({ kind: 'polyline', vertices: [[0, 0, 0], [4, 0, 1], [6, 0, 0]], closed: false })?.direction).toEqual([expect.closeTo(0, 12), 1]);
  });
});

describe('a lasso at a select prompt (lasso PRD D7, D20)', () => {
  // A loop around the line's whole length, and one that covers only its second half.
  const around: [number, number][] = [[X - 1, Y - 1], [X + 13, Y - 1], [X + 13, Y + 1], [X - 1, Y + 1]];
  const half: [number, number][] = [[X + 6, Y - 1], [X + 20, Y - 1], [X + 20, Y + 1], [X + 6, Y + 1]];

  function prompt(single: boolean) {
    const { value } = host();
    const session = new CommandSession('test', async (io) => {
      await io.select({ prompt: 'Select objects', single });
    }, value);
    return { session, selection: value.selection };
  }

  it('adds what a window lasso holds, and a crossing one takes what it touches', async () => {
    const ctx = context();
    const { session, selection } = prompt(false);
    await settle();
    expect(session.lasso(half, false, ctx, 'add')).toBe(true);
    expect(selection.size).toBe(0);
    expect(session.lasso(half, true, ctx, 'add')).toBe(true);
    expect([...selection.handles]).toEqual(['1']);
    expect(session.lasso(around, false, ctx, 'toggle')).toBe(true);
    expect(selection.size).toBe(0);
  });

  it('takes a finger polygon at a prompt: taps place vertices, one near the first closes it, and it adds (D4, D20)', async () => {
    const ctx = context();
    const { session, selection } = prompt(false);
    await settle();
    const keys = { touch: true, lasso: 1, select: 'add' as const };
    for (const vertex of around) session.pick(vertex, ctx, keys);
    expect(selection.vertices.length).toBe(4);
    expect(selection.size).toBe(0);
    session.pick([X - 0.5, Y - 1], ctx, keys);
    expect(selection.vertices.length).toBe(0);
    expect([...selection.handles]).toEqual(['1']);
    for (const vertex of half) session.pick(vertex, ctx, keys);
    expect(session.closeLasso(ctx, 'add')).toBe(true);
    expect([...selection.handles]).toEqual(['1']);
    expect(prompt(false).session.closeLasso(ctx, 'add')).toBe(false);
  });

  it('ignores a lasso at a single prompt, and at none', async () => {
    const ctx = context();
    const { session, selection } = prompt(true);
    await settle();
    expect(session.lasso(around, false, ctx, 'add')).toBe(true);
    expect(selection.size).toBe(0);
    expect(prompt(false).session.lasso(around, false, ctx, 'add')).toBe(false);
  });
});

describe('the preview\'s outlines (PRD §5.34)', () => {
  it('samples circles and arcs, keeps lines, and reaches past the view with rays', () => {
    const [circle] = previewOutlines([{ kind: 'circle', center: [0, 0], radius: 2 }], 100);
    expect(circle.length).toBe(65);
    expect(circle[0][0]).toBeCloseTo(2, 12);
    expect(circle[64][0]).toBeCloseTo(2, 12);
    const [arc] = previewOutlines([{ kind: 'arc', center: [0, 0], radius: 1, start: 0, end: Math.PI / 2 }], 100);
    expect(arc.length).toBe(17);
    expect(arc[16][0]).toBeCloseTo(0, 12);
    expect(arc[16][1]).toBeCloseTo(1, 12);
    expect(previewOutlines([{ kind: 'line', from: [0, 0], to: [1, 1] }], 100)).toEqual([[[0, 0], [1, 1]]]);
    const [ray] = previewOutlines([{ kind: 'ray', from: [5, 5], direction: [0, 2] }], 100);
    expect(ray).toEqual([[5, 5], [5, 105]]);
    const [xline] = previewOutlines([{ kind: 'xline', through: [0, 0], direction: [1, 0] }], 100);
    expect(xline).toEqual([[-100, 0], [100, 0]]);
    // A bulge of 1 is a half circle: sampled too.
    const [polyline] = previewOutlines([{ kind: 'polyline', vertices: [[0, 0, 1], [2, 0, 0]], closed: false }], 100);
    expect(polyline.length).toBe(33);
    expect(polyline[16][1]).toBeCloseTo(-1, 12);
  });
});
