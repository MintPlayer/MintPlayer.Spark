import { describe, expect, it } from 'vitest';
import { annotateOf, driveAnnotation } from './annotation-drive.testing';
import { defaultLeaderPaperSizes, LEADER_COMMANDS, type LeaderStyleAnswer, type LeaderStyleFormData } from './leader-commands';

// What the leader style form is given and what its answers make of it (annotation PRD D29, M12). Invented styles, at 1:500 in metres.

const run = LEADER_COMMANDS.find((c) => c.id === 'leaderStyle')!.run;
const answer = (extra: Partial<LeaderStyleAnswer> = {}): LeaderStyleAnswer => ({ sizes: { ...defaultLeaderPaperSizes, arrowMm: 4 }, arrow: '_Dot', spline: true, ...extra });
const host = {
  leaderStyles: () => [
    { name: 'Standard', style: {}, uses: null },
    { name: 'Plan', style: {}, uses: null },
  ],
  currentLeaderStyle: () => 'Plan',
};

describe('the leader style form', () => {
  it('is given the styles of the drawing and the current one', async () => {
    const { dialogs } = await driveAnnotation(run, [(s) => s.escape()], { host });
    const data = dialogs[0].data as LeaderStyleFormData;
    expect(data.styles).toEqual(['Standard', 'Plan']);
    expect(data.current).toBe('Plan');
    expect(data.scale).toBe(500);
  });

  it('new: makes the style from another one, and makes it current', async () => {
    const { modified } = await driveAnnotation(run, [(s) => s.submit(answer({ action: 'new', name: 'Cadastre', from: 'Plan' }))], { host });
    const op = annotateOf(modified[0].change);
    if (op.kind !== 'leader' || op.op.op !== 'styles') throw new Error('not a style change');
    expect(op.op.ops.map((o) => o.op)).toEqual(['create', 'current']);
    const [create] = op.op.ops;
    if (create.op !== 'create') throw new Error('not a new style');
    expect(create.name).toBe('Cadastre');
    expect(create.from).toBe('Plan');
    // 4 mm at 1:500 is 2 m.
    expect(create.values.arrowSize).toBeCloseTo(2, 12);
    expect(create.values.arrow).toBe('_Dot');
    expect(create.values.spline).toBe(true);
    expect(modified[0].entities).toHaveLength(0);
  });

  it('change: gives the named style these values, with no selection', async () => {
    const { modified, asked } = await driveAnnotation(run, [(s) => s.submit(answer({ action: 'change', name: 'Plan' }))], { host });
    const op = annotateOf(modified[0].change);
    if (op.kind !== 'leader' || op.op.op !== 'styles') throw new Error('not a style change');
    expect(op.op.ops).toHaveLength(1);
    expect(op.op.ops[0]).toMatchObject({ op: 'change', name: 'Plan' });
    expect(asked).not.toContain('selectLeaders');
  });

  it('current: names the style new leaders take', async () => {
    const { modified } = await driveAnnotation(run, [(s) => s.submit(answer({ action: 'current', name: 'Standard' }))], { host });
    const op = annotateOf(modified[0].change);
    if (op.kind !== 'leader' || op.op.op !== 'styles') throw new Error('not a style change');
    expect(op.op.ops).toEqual([{ op: 'current', name: 'Standard' }]);
  });

  it('a style action without a name does nothing', async () => {
    const { modified } = await driveAnnotation(run, [(s) => s.submit(answer({ action: 'new', name: '  ' }))], { host });
    expect(modified).toHaveLength(0);
  });
});
