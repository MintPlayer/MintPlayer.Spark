import { Color, Insert, isSurveyPoint, LwPolyline, pointMarksOf, Polyline3D, readKeyValues, replaceCommand, setSurveyPoint, SURVEY_APP, XYZ, type Entity, type ImportedPoint, type LineWeightType } from '@mintplayer/mercator-cad';
import { linksOf } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import type { CodeFeatureRow } from '../../codes/code-rows';
import { NO_USES } from '../styles/style-uses';
import { changeCodes, drawCodes, keptCodes, planCodes } from './draw-codes';
import { importPoints } from './import-points';
import type { ImportPointsViewResponse } from './import-points.protocol';
import type { CodesToDraw, SurveyCodesViewResponse } from './survey-codes.protocol';
import { MODEL_SPACE, surveyHost, type SurveyHost } from './survey-host.testing';

// Lines and symbols from the codes of survey points, in the worker (docs/mercator_surveying_PRD.md D15 to D18), on a real
// document.

const LABELS = { number: 'Point numbers', height: 'Point heights', code: 'Point codes' };

const row = (code: string, kind: CodeFeatureRow['kind'], more: Partial<CodeFeatureRow> = {}): CodeFeatureRow => ({
  code,
  name: code,
  kind,
  layer: null,
  color: null,
  lineWeight: null,
  lineStyle: null,
  symbol: null,
  symbolSize: null,
  ...more,
});

const ROWS: readonly CodeFeatureRow[] = [
  row('gb', 'Line', { layer: 'BUILDINGS', color: '#ff0000', lineWeight: 0.35 }),
  row('ml', 'Line', { layer: 'WALLS', color: '#123456' }),
  row('bo', 'Point', { layer: 'TREES', color: '#00ff00' }),
  row('unused', 'Line'),
];

const codes = (rows = ROWS, runs: readonly (number | null)[] = []): CodesToDraw => ({
  codes: {
    library: 'codelibraries/1',
    name: 'Office',
    writing: 'Glued',
    rows,
    words: [
      { word: 's', action: 'Start' },
      { word: 'e', action: 'End' },
      { word: 'c', action: 'Close' },
    ],
    runs,
  },
  uses: NO_USES,
});

/** Points 10 apart on the X axis, numbered from 1, with these codes. */
const survey = (text: string, from = 1): ImportedPoint[] => text.split(',').map((code, i) => ({ number: String(from + i), code: code.trim(), height: null, x: (from + i) * 10, y: (i % 2) * 5 }));

const importing = async (host: SurveyHost, points: readonly ImportedPoint[], draw: CodesToDraw | null = codes()) => {
  await importPoints(host, { type: 'importPoints', seq: 1, owner: MODEL_SPACE, points, existing: 'move', draw, current: [], pointLabels: LABELS });
  return host.posted.at(-1) as Extract<ImportPointsViewResponse, { type: 'pointsImported' }>;
};

const answer = <T extends SurveyCodesViewResponse['type']>(host: SurveyHost) => host.posted.at(-1) as Extract<SurveyCodesViewResponse, { type: T }>;
const request = (draw: readonly CodesToDraw[], all = false) => ({ seq: 2, owner: MODEL_SPACE, draw, all, current: [] });
const planned = async (host: SurveyHost, draw = codes(ROWS, [1]), all = false) => {
  await planCodes(host, { type: 'planCodes', ...request([draw], all) });
  return answer<'codesPlanned'>(host);
};
const redrawn = async (host: SurveyHost, draw = codes(ROWS, [1]), all = false) => {
  await drawCodes(host, { type: 'drawCodes', name: 'redraw', pointLabels: LABELS, ...request([draw], all) });
  return answer<'codesDrawn'>(host).done!;
};

const lines = (host: SurveyHost): LwPolyline[] => host.view.points.index.lines.all().map((line) => host.view.builder.entity(line.handle) as LwPolyline);
const told = (line: LwPolyline): string => `${line.layer!.name} ${line.vertices.map((vertex) => vertex.location.x).join('-')}${line.isClosed ? ' closed' : ''}`;
const pointAt = (host: SurveyHost, number: string): Insert => host.view.builder.entity(host.view.points.index.byNumber(number)[0].handle) as Insert;
const marksOf = (insert: Insert) => pointMarksOf(readKeyValues(insert, SURVEY_APP));

/** What a hand does to an entity, as a command of its own. */
const byHand = async (host: SurveyHost, handle: string, change: (entity: Entity) => void): Promise<void> => {
  const [{ records }] = await host.readShapes([{ handle, cell: null }], true);
  const entity = host.view.builder.detached(records)[0] as Entity;
  change(entity);
  await host.applyEdit(replaceCommand('hand', [{ records, entity }]).operations, [], 0);
};
const recode = (host: SurveyHost, number: string, code: string): Promise<void> =>
  byHand(host, host.view.points.index.byNumber(number)[0].handle, (entity) => {
    if (isSurveyPoint(entity)) setSurveyPoint(entity, { code });
  });

describe('an import with a code library', () => {
  it('draws the lines, each on its layer and linked to its points, as one command', async () => {
    const host = surveyHost();
    const done = await importing(host, survey('gbs, gb, gbc, mls, mle, bo, x9'));
    expect(done.drawn).toMatchObject({ added: 2, changed: 0, removed: 0, byHand: [], locked: [] });
    expect(host.applied).toHaveLength(1);
    expect(lines(host).map(told)).toEqual(['BUILDINGS 10-20-30 closed', 'WALLS 40-50']);

    const [building, wall] = lines(host);
    const points = host.view.points.index.all();
    expect([...linksOf(building)].map(([i, { node }]) => [i, node])).toEqual([0, 1, 2].map((i) => [i, `H${points[i].handle}`]));
    expect(building.lineWeight).toBe(35 as LineWeightType);
    // The layer got the code's colour, so the line has its layer's.
    expect(building.color.isByLayer).toBe(true);
    expect(building.layer!.color.equals(Color.fromIndex(1))).toBe(true);
    expect(wall.layer!.color.isTrueColor).toBe(true);
  });

  it('gives a point of a point code its layer and colour, and leaves one of a line where it would be', async () => {
    const host = surveyHost();
    await importing(host, survey('gbs, gbe, bo'));
    expect(['1', '3'].map((number) => pointAt(host, number).layer!.name)).toEqual(['0', 'TREES']);
  });

  it('has each point remember its survey and the code it was drawn with, but not a code the library lacks', async () => {
    const host = surveyHost();
    await importing(host, survey('gbs, gbe, bo, x9'));
    expect(['1', '2', '3', '4'].map((number) => marksOf(pointAt(host, number)))).toEqual([{ run: 1, drawn: 'gbs' }, { run: 1, drawn: 'gbe' }, { run: 1, drawn: 'bo' }, { run: 1 }]);
  });

  it('keeps the codes it used in the drawing, under the survey’s number', async () => {
    const host = surveyHost();
    await importing(host, survey('gbs, gbe, bo'));
    expect(keptCodes(host.view)).toMatchObject([{ library: 'codelibraries/1', name: 'Office', writing: 'Glued', runs: [1], rows: [{ code: 'gb' }, { code: 'bo' }] }]);
  });

  it('is taken back whole: lines, layers and kept codes go with the points', async () => {
    const host = surveyHost();
    await importing(host, survey('gbs, gbe, bo'));
    await host.applyEdit(host.applied[0].inverses, [], 0);
    expect(host.view.points.index.all()).toEqual([]);
    expect(host.view.points.index.lines.all()).toEqual([]);
    expect(keptCodes(host.view)).toEqual([]);
    expect(host.view.builder.entities([]).document.layers.entries().map((layer) => layer.name)).toEqual(['0']);
  });

  it('goes on with the rows a survey was drawn with, whatever the library says by then', async () => {
    const host = surveyHost();
    await importing(host, survey('gbs, gbe, bo'), codes([...ROWS, row('zz', 'Line')]));
    // The same list, grown: `gb` is on another layer now, and `bo` is gone.
    const grown = await importing(host, [...survey('gbs, gbe, bo'), ...survey('gbs, gbe', 4)], codes([row('gb', 'Line', { layer: 'ELSEWHERE' })]));
    expect(grown.drawn).toMatchObject({ added: 1, changed: 0, removed: 0 });
    expect(lines(host).map(told)).toEqual(['BUILDINGS 10-20', 'BUILDINGS 40-50']);
    expect(keptCodes(host.view)).toMatchObject([{ runs: [1], rows: [{ code: 'gb', layer: 'BUILDINGS' }, { code: 'bo' }] }]);
  });

  it('goes on with a line of the same list when it has grown, and starts afresh with another list', async () => {
    const host = surveyHost();
    await importing(host, survey('gbs, gb'));
    const again = await importing(host, survey('gbs, gb, gb, gbe'));
    expect(again).toMatchObject({ added: 2, same: ['1', '2'], drawn: { added: 0, changed: 1 } });
    expect(lines(host).map(told)).toEqual(['BUILDINGS 10-20-30-40']);
    await importing(host, survey('gb, gbe', 11));
    expect(lines(host).map(told)).toEqual(['BUILDINGS 10-20-30-40', 'BUILDINGS 110-120']);
    expect(marksOf(pointAt(host, '11')).run).toBe(2);
    expect(keptCodes(host.view).map((kept) => kept.runs)).toEqual([[1], [2]]);
  });

  it('draws nothing on a layer that can’t be edited, and says which', async () => {
    const host = surveyHost('BUILDINGS');
    const layer = host.view.builder.entities([]).document.layers.get('BUILDINGS')!;
    layer.flags = 4;
    const done = await importing(host, survey('gbs, gbe, mls, mle'));
    expect(done.drawn).toMatchObject({ added: 1, locked: ['BUILDINGS'] });
    expect(marksOf(pointAt(host, '1'))).toEqual({ run: 1 });
    layer.flags = 0;
    expect((await redrawn(host)).added).toBe(1);
  });

  it('only numbers the survey when no library is chosen', async () => {
    const host = surveyHost();
    expect((await importing(host, survey('gbs, gbe'), null)).drawn).toBeNull();
    expect(marksOf(pointAt(host, '1'))).toEqual({ run: 1 });
    expect(lines(host)).toEqual([]);
  });
});

describe('a redraw', () => {
  it('does nothing when the codes are as they were', async () => {
    const host = surveyHost();
    await importing(host, survey('gbs, gbe, bo'));
    expect(await redrawn(host)).toMatchObject({ added: 0, changed: 0, removed: 0, same: 1, points: 0 });
    expect(host.applied).toHaveLength(1);
  });

  it('shows what it would do without doing it', async () => {
    const host = surveyHost();
    await importing(host, survey('gbs, gb, gbe, mls, mle'));
    await recode(host, '5', 'bo');
    await recode(host, '3', 'gbc');
    const { done, add, remove } = await planned(host);
    expect(done).toMatchObject({ added: 0, changed: 1, removed: 1, same: 0, points: 1 });
    expect(add.map(({ vertices, closed }) => [vertices.map(([x]) => x), closed])).toEqual([[[10, 20, 30], true]]);
    expect(remove.map(({ vertices }) => vertices.map(([x]) => x))).toEqual([[40, 50], [10, 20, 30]]);
    expect(host.applied).toHaveLength(1);
    expect(lines(host).map(told)).toEqual(['BUILDINGS 10-20-30', 'WALLS 40-50']);
  });

  it('changes a line in its place, takes away one whose codes went, and dresses the points', async () => {
    const host = surveyHost();
    await importing(host, survey('gbs, gb, gbe, mls, mle'));
    const [building] = lines(host).map((line) => line.handle);
    await recode(host, '5', 'bo');
    await recode(host, '3', 'gbc');
    await redrawn(host);
    expect(lines(host).map((line) => [line.handle, told(line)])).toEqual([[building, 'BUILDINGS 10-20-30 closed']]);
    expect(pointAt(host, '5').layer!.name).toBe('TREES');
    expect(marksOf(pointAt(host, '3')).drawn).toBe('gbc');
    expect(await redrawn(host)).toMatchObject({ added: 0, changed: 0, removed: 0, points: 0 });
  });

  it('makes a point plain again when its code is no point code any more', async () => {
    const host = surveyHost();
    await importing(host, survey('gbs, gbe, bo'));
    await recode(host, '3', 'x9');
    await redrawn(host);
    expect(pointAt(host, '3').layer!.name).toBe('0');
    expect(marksOf(pointAt(host, '3'))).toEqual({ run: 1 });
  });

  it('leaves a line alone that was changed by hand, unless it is told otherwise', async () => {
    const host = surveyHost();
    await importing(host, survey('gbs, gb, gbe'));
    const { handle } = lines(host)[0];
    await byHand(host, hex(handle), (entity) => {
      if (entity instanceof LwPolyline) entity.vertices = entity.vertices.slice(0, 2);
    });
    expect(await redrawn(host)).toMatchObject({ changed: 0, byHand: [{ handle: hex(handle), cell: null }] });
    expect(lines(host).map(told)).toEqual(['BUILDINGS 10-20']);
    await redrawn(host, codes(ROWS, [1]), true);
    expect(lines(host).map(told)).toEqual(['BUILDINGS 10-20-30']);
  });

  it('gives lines and points another look when the library has one now, and keeps the layer a hand gave a line', async () => {
    const host = surveyHost('OTHER');
    await importing(host, survey('gbs, gbe, mls, mle, bo'));
    const [building] = lines(host);
    await byHand(host, hex(building.handle), (entity) => (entity.layer = host.view.builder.entities([]).document.layers.get('OTHER')));
    const changed = ROWS.map((one) => (one.code === 'gb' ? one : { ...one, color: '#0000ff' }));
    expect(await redrawn(host, codes(changed, [1]))).toMatchObject({ added: 0, changed: 1, removed: 0, points: 1 });
    expect(lines(host).map((line) => [line.layer!.name, line.color.isByLayer])).toEqual([['OTHER', true], ['WALLS', false]]);
    expect(pointAt(host, '5').color.equals(Color.fromIndex(5))).toBe(true);
    expect(keptCodes(host.view)[0].rows.find((one) => one.code === 'bo')?.color).toBe('#0000ff');
  });

  it('draws the lines of points that were drawn without codes', async () => {
    const host = surveyHost();
    await importing(host, survey('gbs, gbe'), null);
    expect(await redrawn(host)).toMatchObject({ added: 1 });
    expect(lines(host).map(told)).toEqual(['BUILDINGS 10-20']);
  });

  it('answers the page when it fails, and leaves the drawing as it was', async () => {
    const host = surveyHost();
    await importing(host, survey('gbs, gbe'), null);
    const failing: SurveyHost = { ...host, placeNew: () => { throw new Error('no place'); } };
    await expect(drawCodes(failing, { type: 'drawCodes', name: 'redraw', pointLabels: LABELS, ...request([codes(ROWS, [1])]) })).rejects.toThrow('no place');
    expect(host.posted.at(-1)).toEqual({ type: 'codesDrawn', seq: 2, done: null });
    expect(host.view.builder.entities([]).document.layers.get('BUILDINGS')).toBeNull();
    expect((await redrawn(host)).added).toBe(1);
  });
});

describe('changeCodes', () => {
  const change = (host: SurveyHost, changes: Parameters<typeof changeCodes>[1]['changes']): Promise<void> => changeCodes(host, { type: 'changeCodes', name: 'codes', changes, pointLabels: LABELS });
  const handleOf = (host: SurveyHost, number: string): string => host.view.points.index.byNumber(number)[0].handle;

  it('gives each point its own new code, in one command', async () => {
    const host = surveyHost();
    await importing(host, survey('kvs, kve'));
    await change(host, [
      { handle: handleOf(host, '1'), code: 'gbs' },
      { handle: handleOf(host, '2'), code: 'gbe' },
    ]);
    expect(host.applied).toHaveLength(2);
    expect(host.view.points.index.all().map((point) => point.code)).toEqual(['gbs', 'gbe']);
    expect(await redrawn(host)).toMatchObject({ added: 1 });
  });

  it('remembers that a problem is none, beside what the point remembered already', async () => {
    const host = surveyHost();
    await importing(host, survey('gbs, gb'));
    await change(host, [{ handle: handleOf(host, '2'), checked: 'gb' }]);
    expect(marksOf(pointAt(host, '2'))).toEqual({ run: 1, drawn: 'gb', checked: 'gb' });
  });

  describe('the doubts of a point (survey upload PRD D11)', () => {
    const doubtful = async (): Promise<SurveyHost> => {
      const host = surveyHost();
      await importing(host, [{ ...survey('gbs')[0], doubts: ['station', 'code'] }, { ...survey('gb', 2)[0], doubts: ['kind'] }, survey('bo', 3)[0]], null);
      return host;
    };
    const doubtsOf = (host: SurveyHost) => host.view.points.index.all().map((point) => point.doubts);

    it('takes them all away from the points that were checked, in one step that undo and redo turn', async () => {
      const host = await doubtful();
      expect(doubtsOf(host)).toEqual([['station', 'code'], ['kind'], undefined]);
      const before = host.applied.length;
      await change(host, [{ handle: handleOf(host, '1'), doubts: [] }, { handle: handleOf(host, '2'), doubts: [] }]);
      expect(host.applied).toHaveLength(before + 1);
      expect(doubtsOf(host)).toEqual([undefined, undefined, undefined]);
      const step = host.applied[before];
      await host.applyEdit(step.inverses, [], 0);
      expect(doubtsOf(host)).toEqual([['station', 'code'], ['kind'], undefined]);
      await host.applyEdit(step.operations, [], 0);
      expect(doubtsOf(host)).toEqual([undefined, undefined, undefined]);
    });

    it('lose the one about the code with the new code, and keep the others', async () => {
      const host = await doubtful();
      await change(host, [{ handle: handleOf(host, '1'), code: 'ml', doubts: ['station'] }]);
      expect(host.view.points.index.byNumber('1')[0]).toMatchObject({ code: 'ml', doubts: ['station'] });
      // The other marks of the point are as they were.
      expect(marksOf(pointAt(host, '1')).doubts).toEqual(['station']);
    });
  });
});

const hex = (handle: number): string => handle.toString(16).toUpperCase();

describe('lines at the heights of their points (D32 of the leftovers PRD)', () => {
  const heightsOf = (heights: readonly (number | null)[]): ImportedPoint[] => survey('gbs, gb, gbe').map((point, i) => ({ ...point, height: heights[i] }));
  const lineOf = (host: SurveyHost): Entity => host.view.builder.entity(host.view.points.index.lines.all()[0].handle) as Entity;
  /** How the line stands in the drawing: its kind and the height of each corner. */
  const standing = (host: SurveyHost): [string, number[]] => {
    const line = lineOf(host);
    return line instanceof Polyline3D ? ['3D', line.vertices.map((v) => v.location.z)] : line instanceof LwPolyline ? ['flat', line.vertices.map(() => line.elevation)] : ['other', []];
  };
  const raise = (host: SurveyHost, number: string, height: number | null): Promise<void> =>
    byHand(host, host.view.points.index.byNumber(number)[0].handle, (entity) => {
      if (isSurveyPoint(entity)) setSurveyPoint(entity, { height });
    });

  it('draws a flat line at the height of its points when they are at one, and a 3D one when they are not', async () => {
    const level = surveyHost();
    await importing(level, heightsOf([5, 5, 5]));
    expect(standing(level)).toEqual(['flat', [5, 5, 5]]);
    const sloped = surveyHost();
    await importing(sloped, heightsOf([5, 6, 7]));
    expect(standing(sloped)).toEqual(['3D', [5, 6, 7]]);
    expect(host3D(sloped).vertices.every((v) => v.handle !== 0)).toBe(true);
    expect(linksOf(lineOf(sloped)).size).toBe(3);
  });

  it('takes a point without a height for 0', async () => {
    const host = surveyHost();
    await importing(host, heightsOf([4, null, 4]));
    expect(standing(host)).toEqual(['3D', [4, 0, 4]]);
  });

  it('changes the line it drew under the same handle when a height changes, from flat to 3D and back', async () => {
    const host = surveyHost();
    await importing(host, heightsOf([5, 5, 5]));
    const handle = host.view.points.index.lines.all()[0].handle;
    await raise(host, '2', 9);
    expect(await redrawn(host)).toMatchObject({ added: 0, changed: 1, removed: 0, byHand: [] });
    expect(host.view.points.index.lines.all().map((line) => line.handle)).toEqual([handle]);
    expect(standing(host)).toEqual(['3D', [5, 9, 5]]);
    // Its mark and its links went with it: the next redraw finds it as it should be.
    expect(await redrawn(host)).toMatchObject({ added: 0, changed: 0, removed: 0, same: 1 });
    await raise(host, '2', 5);
    expect(await redrawn(host)).toMatchObject({ added: 0, changed: 1, removed: 0 });
    expect(host.view.points.index.lines.all().map((line) => line.handle)).toEqual([handle]);
    expect(standing(host)).toEqual(['flat', [5, 5, 5]]);
    expect(await redrawn(host)).toMatchObject({ changed: 0, same: 1 });
  });

  it('leaves a 3D line alone that a hand changed', async () => {
    const host = surveyHost();
    await importing(host, heightsOf([5, 6, 7]));
    const { handle } = host.view.points.index.lines.all()[0];
    await byHand(host, handle, (entity) => {
      if (entity instanceof Polyline3D) entity.vertices[2].location = new XYZ(entity.vertices[2].location.x + 3, entity.vertices[2].location.y, 7);
    });
    await raise(host, '2', 9);
    expect(await redrawn(host)).toMatchObject({ changed: 0, byHand: [{ handle }] });
    expect(standing(host)).toEqual(['3D', [5, 6, 7]]);
  });

  const host3D = (host: SurveyHost): Polyline3D => lineOf(host) as Polyline3D;
});
