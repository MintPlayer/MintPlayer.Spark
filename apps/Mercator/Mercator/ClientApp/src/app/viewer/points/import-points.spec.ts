import { Insert, pointQualityOf, readKeyValues, SURVEY_APP, type ExistingPoints, type ImportedPoint } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { checkPoints, importPoints } from './import-points';
import type { ImportPointsViewResponse } from './import-points.protocol';
import { MODEL_SPACE, surveyHost, type SurveyHost } from './survey-host.testing';

// The worker's side of an import of survey points (docs/mercator_surveying_PRD.md D8, D12, D30), on a real document.

type Imported = Extract<ImportPointsViewResponse, { type: 'pointsImported' }>;

const point = (number: string, x: number, more: Partial<ImportedPoint> = {}): ImportedPoint => ({ number, code: '', height: null, x, y: 0, ...more });

async function imported(host: SurveyHost, points: readonly ImportedPoint[], existing: ExistingPoints = 'renumber'): Promise<Imported> {
  await importPoints(host, {
    type: 'importPoints',
    seq: 7,
    owner: MODEL_SPACE,
    points,
    existing,
    draw: null,
    current: [],
    pointLabels: { number: 'Point numbers', height: 'Point heights', code: 'Point codes' },
  });
  return host.posted.at(-1) as Imported;
}
const held = (host: SurveyHost): string[] => host.view.points.index.all().map((one) => `${one.number}@${one.x}${one.code === '' ? '' : ` ${one.code}`}${one.height === null ? '' : ` ${one.height}`}`);

describe('importPoints', () => {
  it('adds the points in the order of the file, as one command, and says where they are', async () => {
    const host = surveyHost();
    const done = await imported(host, [point('1', 10, { code: 'gb', height: 5.5 }), point('2', 20, { y: 3 })]);
    expect(done).toMatchObject({ seq: 7, refused: null, added: 2, moved: 0, renumbered: [], same: [], skipped: [], box: [10, 0, 20, 3] });
    expect(held(host)).toEqual(['1@10 gb 5.5', '2@20']);
    expect(host.applied).toHaveLength(1);
  });

  it('is taken back whole: the layers, the block and the application ids it added go too', async () => {
    const host = surveyHost();
    await imported(host, [point('1', 10, { quality: { fixed: true, horizontal: 0.01, vertical: 0.02 } })]);
    await host.applyEdit(host.applied[0].inverses, [], 0);
    expect(held(host)).toEqual([]);
    const { document } = host.view.builder.entities([]);
    expect(document.layers.entries().map((layer) => layer.name)).toEqual(['0']);
    expect(document.appIds.entries().map((app) => app.name)).toEqual(['ACAD']);
  });

  it('keeps how well a point was measured, under an application id of the drawing', async () => {
    const host = surveyHost();
    const quality = { fixed: false, horizontal: 0.012, vertical: null };
    await imported(host, [point('1', 10, { quality }), point('2', 20)]);
    expect(host.view.points.index.all().map((one) => one.quality)).toEqual([quality, undefined]);
    const insert = host.view.builder.entity(host.view.points.index.all()[0].handle) as Insert;
    expect(pointQualityOf(readKeyValues(insert, SURVEY_APP))).toEqual(quality);
    expect(host.view.builder.entities([]).document.appIds.entries().map((app) => app.name)).toContain(SURVEY_APP);
  });

  it('keeps that the surveyor found a problem to be none', async () => {
    const host = surveyHost();
    await imported(host, [point('1', 10, { code: 'gb', checked: true }), point('2', 20, { code: 'gb' })]);
    expect(host.view.points.index.all().map((one) => one.checked)).toEqual(['gb', undefined]);
  });

  it('marks a point with what the surveyor has to look at (survey upload PRD D11), and none for the others', async () => {
    const host = surveyHost();
    await imported(host, [point('1', 10, { doubts: ['station', 'code'] }), point('2', 20)]);
    expect(host.view.points.index.all().map((one) => one.doubts)).toEqual([['station', 'code'], undefined]);
    expect(host.view.builder.entities([]).document.appIds.entries().map((app) => app.name)).toContain(SURVEY_APP);
  });

  it('gives a point that moves the new doubts instead of the old ones, and none takes them away', async () => {
    const host = surveyHost();
    await imported(host, [point('1', 10, { doubts: ['station'] }), point('2', 20, { doubts: ['kind'] })]);
    await imported(host, [point('1', 11, { doubts: ['code'] }), point('2', 21)], 'move');
    expect(host.view.points.index.all().map((one) => one.doubts)).toEqual([['code'], undefined]);
    // Taken back, the first import's marks are there again.
    await host.applyEdit(host.applied[1].inverses, [], 0);
    expect(host.view.points.index.all().map((one) => one.doubts)).toEqual([['station'], ['kind']]);
  });

  it('registers nothing for points whose file says nothing of their quality or their codes', async () => {
    const host = surveyHost();
    await imported(host, [point('1', 10)]);
    expect(host.view.builder.entities([]).document.appIds.entries().map((app) => app.name)).not.toContain(SURVEY_APP);
  });

  it('gives a number that is taken another, and tells which', async () => {
    const host = surveyHost();
    await imported(host, [point('1', 10), point('2', 20)]);
    const done = await imported(host, [point('2', 99), point('1', 10), point('4', 40)]);
    expect(done).toMatchObject({ added: 2, renumbered: [['2', '3']], same: [expect.any(String)] });
    expect(held(host)).toEqual(['1@10', '2@20', '3@99', '4@40']);
  });

  it('moves the point of the drawing, with its height and code, and adds the others', async () => {
    const host = surveyHost();
    await imported(host, [point('1', 10, { code: 'gb', height: 5 }), point('2', 20)]);
    const done = await imported(host, [point('1', 11, { height: 6 }), point('3', 30)], 'move');
    expect(done).toMatchObject({ added: 1, moved: 1, skipped: [], box: [11, 0, 30, 0] });
    // The list has no codes: the point keeps its own.
    expect(held(host)).toEqual(['1@11 gb 6', '2@20', '3@30']);
    expect(host.applied).toHaveLength(2);
    await host.applyEdit(host.applied[1].inverses, [], 0);
    expect(held(host)).toEqual(['1@10 gb 5', '2@20']);
  });

  it('does nothing when every point is there already', async () => {
    const host = surveyHost();
    await imported(host, [point('1', 10)]);
    const done = await imported(host, [point('1', 10)]);
    expect(done).toMatchObject({ refused: null, added: 0, same: [expect.any(String)], box: null });
    expect(host.applied).toHaveLength(1);
  });

  it('adds nothing when no layer can be edited', async () => {
    const host = surveyHost();
    const layer = host.view.builder.entities([]).document.layers.get('0')!;
    layer.flags = 4;
    expect((await imported(host, [point('1', 10)])).refused).toBe('noEditLayer');
    expect(host.applied).toEqual([]);
  });

  it('answers the page when it fails, and fails on', async () => {
    const host = surveyHost();
    await expect(importPoints(host, { type: 'importPoints', seq: 3, owner: 'FFFF', points: [point('1', 1)], existing: 'skip', draw: null, current: [], pointLabels: { number: 'a', height: 'b', code: 'c' } })).rejects.toThrow();
    expect(host.posted.at(-1)).toMatchObject({ type: 'pointsImported', seq: 3, refused: 'failed' });
  });
});

describe('checkPoints', () => {
  it('names the numbers the drawing has', async () => {
    const host = surveyHost();
    await imported(host, [point('1', 10), point('2', 20)]);
    await checkPoints(host, { type: 'checkPoints', seq: 9, owner: MODEL_SPACE, points: [point('1', 10), point('2', 25), point('5', 1), point('5', 2)] });
    expect(host.posted.at(-1)).toEqual({ type: 'pointsChecked', seq: 9, conflicts: { drawn: ['2'], twice: ['5'], same: ['1'] } });
  });
});
