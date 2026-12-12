import { rotationAbout, scalingAbout, translation, type Draft } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { CommandSession, type CommandHost, type Modification } from './command-session';
import { gripCommand, type HotGrip } from './grip-commands';
import type { MeasureContext } from './measure-tool';
import { SelectionSet, type SelectedEntity } from './selection';
import { SnapCellSet } from './cell-snaps';

// The hot grip's modes (PRD §5.38): STRETCH, then Enter for MOVE, ROTATE, SCALE and MIRROR.

const where: MeasureContext = { radius: 0.1, snaps: new SnapCellSet(), drawn: [] };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const one: SelectedEntity = { handle: '1', cell: 4 };
const two: SelectedEntity = { handle: '2', cell: 4 };
const hot: HotGrip[] = [{ entity: one, at: [10, 10] }];

async function drive(steps: ((session: CommandSession) => unknown)[], grips: HotGrip[] = hot) {
  const modified: [string, SelectedEntity[], Modification][] = [];
  const said: string[] = [];
  const host: CommandHost = {
    draw: () => undefined,
    modify: (name, entities, change) => modified.push([name, [...entities], change]),
    undo: () => undefined,
    changed: () => undefined,
    last: null,
    selection: new SelectionSet(),
    say: (message) => said.push(message),
  };
  const session = new CommandSession('grip', gripCommand(grips, [one, two]), host);
  session.snapping = false;
  for (const step of steps) {
    await settle();
    step(session);
  }
  await session.ended;
  return { modified, said };
}

const pick = (x: number, y: number) => (s: CommandSession) => s.pick([x, y], where);
const enter = (s: CommandSession) => expect(s.enter()).toBe(true);
const type = (text: string) => (s: CommandSession) => expect(s.type(text, () => null)).toBe(true);

describe('the hot grip (§5.38)', () => {
  it('STRETCH first: the point moves the grip by the displacement from the base point', async () => {
    const { modified, said } = await drive([
      (s) => {
        expect(s.request).toMatchObject({ kind: 'point', prompt: 'gripStretch', from: [10, 10], enter: true });
        s.pick([13, 14], where);
      },
    ]);
    expect(said).toEqual(['gripStretch']);
    expect(modified).toEqual([['stretch', [one], { kind: 'grip', grips: [{ handle: '1', at: [10, 10], to: [13, 14] }], copy: false }]]);
  });

  it('STRETCH with Alt held at the point detaches the vertex instead of moving its node (§5.42)', async () => {
    const { modified } = await drive([(s) => s.pick([13, 14], where, { alt: true })]);
    expect(modified).toEqual([['stretch', [one], { kind: 'grip', grips: [{ handle: '1', at: [10, 10], to: [13, 14], detach: true }], copy: false }]]);
  });

  it('STRETCH to a typed point has no Alt: the node moves', async () => {
    const { modified } = await drive([type('13,14')]);
    expect((modified[0][2] as unknown as { grips: { detach?: boolean }[] }).grips[0].detach).toBeUndefined();
  });

  it('several hot grips stretch together, by the same displacement', async () => {
    const both: HotGrip[] = [hot[0], { entity: two, at: [20, 10] }, { entity: one, at: [10, 20] }];
    const { modified } = await drive([pick(11, 12)], both);
    expect(modified).toHaveLength(1);
    expect(modified[0][1]).toEqual([one, two]);
    expect(modified[0][2]).toEqual({
      kind: 'grip',
      grips: [
        { handle: '1', at: [10, 10], to: [11, 12] },
        { handle: '2', at: [20, 10], to: [21, 12] },
        { handle: '1', at: [10, 20], to: [11, 22] },
      ],
      copy: false,
    });
  });

  it('STRETCH with Copy stretches copies, one for each point, until Enter', async () => {
    const { modified } = await drive([type('C'), pick(11, 10), pick(12, 10), enter]);
    expect(modified.map(([, , change]) => change)).toEqual([
      { kind: 'grip', grips: [{ handle: '1', at: [10, 10], to: [11, 10] }], copy: true },
      { kind: 'grip', grips: [{ handle: '1', at: [10, 10], to: [12, 10] }], copy: true },
    ]);
  });

  it('Enter cycles to MOVE, which moves the whole selection from the grip', async () => {
    const { modified, said } = await drive([enter, (s) => expect(s.request?.prompt).toBe('secondPointDisplacement'), pick(12, 15)]);
    expect(said).toEqual(['gripStretch', 'gripMove']);
    expect(modified).toEqual([['move', [one, two], { kind: 'transform', matrix: translation(2, 5), copy: false }]]);
  });

  it('MOVE with Copy places copies from the same base until Enter', async () => {
    const { modified } = await drive([enter, type('C'), pick(11, 10), pick(12, 10), enter]);
    expect(modified.map(([name, , change]) => [name, (change as { copy: boolean }).copy])).toEqual([
      ['copy', true],
      ['copy', true],
    ]);
  });

  it('then ROTATE about the grip, then SCALE about it, then MIRROR across a line from it', async () => {
    const rotated = await drive([enter, enter, (s) => expect(s.request).toMatchObject({ kind: 'angle', prompt: 'rotationAngle', from: [10, 10] }), pick(10, 12)]);
    expect(rotated.said).toEqual(['gripStretch', 'gripMove', 'gripRotate']);
    expect(rotated.modified).toEqual([['rotate', [one, two], { kind: 'transform', matrix: rotationAbout([10, 10], Math.PI / 2), copy: false }]]);
    const scaled = await drive([enter, enter, enter, (s) => expect(s.request?.prompt).toBe('scaleFactor'), pick(10, 14)]);
    expect(scaled.modified).toEqual([['scale', [one, two], { kind: 'transform', matrix: scalingAbout([10, 10], 4), copy: false }]]);
    const mirrored = await drive([enter, enter, enter, enter, (s) => expect(s.request?.prompt).toBe('mirrorSecond'), pick(10, 20), type('N')]);
    expect(mirrored.said).toContain('gripMirror');
    expect(mirrored.modified).toHaveLength(1);
    expect(mirrored.modified[0][0]).toBe('mirror');
  });

  it('a fifth Enter comes back to STRETCH', async () => {
    const { said } = await drive([enter, enter, enter, enter, enter, (s) => expect(s.request?.prompt).toBe('gripStretch'), type('X')]);
    expect(said).toEqual(['gripStretch', 'gripMove', 'gripRotate', 'gripScale', 'gripMirror', 'gripStretch']);
  });

  it('Base point changes the base of the mode, which stays', async () => {
    const { modified } = await drive([
      type('B'),
      (s) => {
        expect(s.request?.prompt).toBe('gripBase');
        s.pick([0, 0], where);
      },
      (s) => expect(s.request).toMatchObject({ prompt: 'gripStretch', from: [0, 0] }),
      pick(3, 4),
    ]);
    // The grip itself is still where it was: the displacement is from the new base.
    expect(modified[0][2]).toEqual({ kind: 'grip', grips: [{ handle: '1', at: [10, 10], to: [13, 14] }], copy: false });
  });

  it('eXit ends it with no change, and so does Escape', async () => {
    expect((await drive([type('X')])).modified).toEqual([]);
    const session = await (async () => {
      const modified: unknown[] = [];
      const host: CommandHost = { draw: () => undefined, modify: (...args) => modified.push(args), undo: () => undefined, changed: () => undefined, last: null, selection: new SelectionSet() };
      const s = new CommandSession('grip', gripCommand(hot, [one]), host);
      await settle();
      s.escape();
      await s.ended;
      return modified;
    })();
    expect(session).toEqual([]);
  });

  it('with no hot grip it does nothing', async () => {
    expect((await drive([], [])).modified).toEqual([]);
  });

  it('previews the stretch as a band from the base point', async () => {
    let preview: readonly Draft[] = [];
    await drive([
      (s) => {
        s.cursor = { point: [12, 12], snap: null, closes: false };
        preview = s.preview();
        s.escape();
      },
    ]);
    expect(preview).toEqual([{ kind: 'line', from: [10, 10], to: [12, 12] }]);
  });
});
