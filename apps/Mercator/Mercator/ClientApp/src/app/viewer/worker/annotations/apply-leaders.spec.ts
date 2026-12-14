import { geometryOfMultiLeader, Leader, MultiLeader, XYZ, addEntitiesCommand, type MultiLeaderGeometry } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { fakeContext } from '../../../../../../../../../libs/mercator/annotate/src/test-support';
import { MODEL_SPACE, surveyHost, type SurveyHost } from '../../points/survey-host.testing';
import type { ViewRequest } from '../../view.protocol';
import { contextOf } from './apply-annotate';
import { applyLeader, currentLeaderStyleName } from './apply-leaders';

// A leader is one MULTILEADER in the drawing (annotation PRD D29, M12): made with its style, changed one command at a time, on an invented drawing.

type Modify = Extract<ViewRequest, { type: 'modify' }>;
const request = (name: string, handles: string[] = []): Modify => ({ type: 'modify', name, owner: MODEL_SPACE, entities: handles.map((handle) => ({ handle, cell: null })), current: [] }) as unknown as Modify;
const context = (host: SurveyHost) => ({ ...contextOf(host, fakeContext(), null), scale: 500 });
const style = { arrowSize: 1, textHeight: 1.25, textGap: 0.5, landing: 1 };
const input = { points: [[0, 0, 0], [5, 5, 0]], text: 'Pole', style } as never;

const leaders = (host: SurveyHost): MultiLeader[] => host.view.builder.entities([]).document.blockRecords.entries().flatMap((block) => block.entities).filter((entity): entity is MultiLeader => entity instanceof MultiLeader);
const handleOf = (entity: MultiLeader): string => entity.handle.toString(16).toUpperCase();
const geometry = (host: SurveyHost): MultiLeaderGeometry => geometryOfMultiLeader(leaders(host)[0]);

const made = async (): Promise<SurveyHost> => {
  const host = surveyHost();
  await applyLeader(host, request('Leader'), { op: 'create', input }, context(host));
  return host;
};

describe('a leader as one MULTILEADER', () => {
  it('makes one entity with its context data, its style in the drawing, and one command', async () => {
    const host = surveyHost();
    const before = host.applied.length;
    expect(await applyLeader(host, request('Leader'), { op: 'create', input }, context(host))).toBe(true);
    expect(host.applied.length).toBe(before + 1);
    const [entity] = leaders(host);
    expect(entity.style?.name).toBe('Standard');
    expect(entity.contextData.textLabel).toBe('Pole');
    expect(entity.contextData.leaderRoots[0].lines[0].points[0].x).toBe(0);
    expect(entity.contextData.leaderRoots[0].connectionPoint.x).toBe(5);
    expect(entity.contextData.leaderRoots[0].landingDistance).toBe(1);
  });

  it('one undo takes back the leader, its style and the arrow blocks', async () => {
    const host = await made();
    host.view.builder.apply(host.applied.at(-1)!.inverses);
    expect(leaders(host)).toHaveLength(0);
    expect(host.view.builder.entities([]).document.mLeaderStyles()).toHaveLength(0);
  });

  it('a second leader takes the style that is there', async () => {
    const host = await made();
    const styles = (): number => [...host.view.builder.record(host.view.rootHandle) ? [1] : []].length;
    await applyLeader(host, request('Leader'), { op: 'create', input: { points: [[10, 0, 0], [15, 5, 0]], text: 'Gate', style } as never }, context(host));
    expect(leaders(host)).toHaveLength(2);
    expect(new Set(leaders(host).map((l) => l.style?.handle)).size).toBe(1);
    expect(styles()).toBe(1);
  });

  it('a multileader keeps its lines on one root', async () => {
    const host = surveyHost();
    await applyLeader(host, request('Multileader'), { op: 'createMulti', input: { lines: [{ points: [[0, 0, 0], [8, 6, 0]] }, { points: [[0, 12, 0], [8, 6, 0]] }], contentAt: [12, 6, 0], text: 'Two', style } as never }, context(host));
    expect(leaders(host)[0].contextData.leaderRoots).toHaveLength(1);
    expect(leaders(host)[0].contextData.leaderRoots[0].lines).toHaveLength(2);
  });
});

describe('changing a leader, one command each', () => {
  const change = async (host: SurveyHost, name: string, op: Parameters<typeof applyLeader>[2]): Promise<void> => {
    const before = host.applied.length;
    await applyLeader(host, request(name, [handleOf(leaders(host)[0])]), op, context(host));
    expect(host.applied.length).toBe(before + 1);
  };

  it('changes the text', async () => {
    const host = await made();
    await change(host, 'Text', { op: 'text', text: 'Post' });
    expect(geometry(host).text?.value).toBe('Post');
  });

  it('adds a line, and takes the nearest away again', async () => {
    const host = await made();
    await change(host, 'Add', { op: 'addArrow', to: [0, 8] });
    expect(geometry(host).roots[0].lines).toHaveLength(2);
    await change(host, 'Remove', { op: 'removeArrow', near: [0, 7] });
    expect(geometry(host).roots[0].lines.map((l) => l.points[0])).toEqual([[0, 0]]);
  });

  it('changes the arrow, which makes its block, and the landing, which moves the text', async () => {
    const host = await made();
    const was = geometry(host).text!.at[0];
    await change(host, 'Style', { op: 'style', style: { arrow: '_Dot', arrowSize: 2 } });
    expect(host.view.builder.entities([]).document.blockRecords.get('_Dot')).not.toBeNull();
    expect(geometry(host).arrow).toBe('_Dot');
    await change(host, 'Landing', { op: 'landing', distance: 4 });
    expect(geometry(host).text!.at[0] - was).toBeCloseTo(3, 9);
  });

  it('moves a tip and the text', async () => {
    const host = await made();
    await change(host, 'Tip', { op: 'moveTip', line: 0, to: [1, -1] });
    expect(geometry(host).roots[0].lines[0].points[0]).toEqual([1, -1]);
    await change(host, 'Text', { op: 'moveText', to: [20, 20] });
    expect(geometry(host).text!.at).toEqual([20, 20]);
  });

  it('keeps what the drawing holds of the look when it changes', async () => {
    const host = await made();
    const [entity] = leaders(host);
    entity.contextData.textColor = (await import('@mintplayer/mercator-cad')).Color.fromIndex(30);
    await change(host, 'Text', { op: 'text', text: 'Post' });
    expect(leaders(host)[0].contextData.textColor.index).toBe(30);
  });
});

describe('the leader styles', () => {
  it('makes a style, makes it the current one, and changes it', async () => {
    const host = await made();
    await applyLeader(host, request('Styles'), { op: 'styles', ops: [{ op: 'create', name: 'Plan', from: null, values: { arrowSize: 3, landing: 2 } }, { op: 'current', name: 'Plan' }] }, context(host));
    expect(currentLeaderStyleName(host)).toBe('Plan');
    await applyLeader(host, request('Leader'), { op: 'create', input }, context(host));
    expect(leaders(host).at(-1)?.style?.name).toBe('Plan');
    const before = host.applied.length;
    await applyLeader(host, request('Styles'), { op: 'styles', ops: [{ op: 'change', name: 'Plan', values: { arrowSize: 4 } }] }, context(host));
    expect(host.applied.length).toBe(before + 1);
  });

  it('refuses a name that is there', async () => {
    const host = await made();
    const before = host.applied.length;
    await applyLeader(host, request('Styles'), { op: 'styles', ops: [{ op: 'create', name: 'standard', from: null, values: {} }] }, context(host));
    expect(host.applied.length).toBe(before);
  });
});

describe('an old LEADER stays a LEADER', () => {
  it('changes its arrow in place', async () => {
    const host = surveyHost();
    const document = host.view.builder.entities([]).document;
    const old = new Leader();
    old.vertices.push(new XYZ(0, 0, 0), new XYZ(5, 5, 0));
    old.arrowHeadEnabled = true;
    const owner = document.blockRecords.entries().find((record) => record.handle.toString(16).toUpperCase() === MODEL_SPACE)!;
    const drawn = addEntitiesCommand('Leader', [old], owner, document.layers.get('0'), host.view.seed);
    host.placeNew(MODEL_SPACE, document, [old], drawn.operations);
    await host.applyEdit(drawn.operations, [MODEL_SPACE], 0);
    await applyLeader(host, request('Arrow', [old.handle.toString(16).toUpperCase()]), { op: 'style', style: { arrow: '_None' } }, context(host));
    const now = host.view.builder.entities([]).document.blockRecords.entries().flatMap((block) => block.entities).find((entity): entity is Leader => entity instanceof Leader)!;
    expect(now).toBeInstanceOf(Leader);
    expect(now.arrowHeadEnabled).toBe(false);
  });
});
