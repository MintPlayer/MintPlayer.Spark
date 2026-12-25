import {
  isSurveyPoint,
  JOBS_RECORD,
  LwPolyline,
  pointSourceOf,
  Polyline3D,
  readDxf,
  readKeyValues,
  rootRecord,
  SURVEY_APP,
  surveyPointOf,
  toRecords,
  type Entity,
  type ImportedPoint,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import type { JobCorrection } from '@mintplayer/mercator-formats';
import { followNodes } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { newDrawingBytes } from '../../repo-files-test-kit';
import { NO_USES } from '../styles/style-uses';
import { hexOf } from '../styles/styles-host';
import { documentInMemory, documentOfMemory, type DrawingInMemory } from './drawing-in-memory';
import { importPoints } from './import-points';
import { checkJobSwitch, keptJobs, switchJob, type JobSwitchHost } from './job-switch';
import type { JobPlace, JobPointMove, KeptJobs } from './job-switch.protocol';
import { codeLibrary, keptOf } from './survey-codes.testing';

// docs/mercator_field_scans_PRD.md D34 and S18: a switch of a job's corrections moves the points that stand where the job put them, with the
// coded lines on them, and keeps the corrections in the drawing, in one command. Switched off, the drawing is what it was, record for record.

const NAMES = { number: 'Point numbers', height: 'Point heights', code: 'Point codes' };
// The job's source (docs/mercator_field_notes_PRD.md D42): each point names it and its record, here its number times ten.
const SOURCE = '5'.repeat(32);
const point = (number: string, x: number, more: Partial<ImportedPoint> = {}): ImportedPoint => ({
  number,
  code: 'gb',
  height: 12.5,
  x,
  y: 170000.25,
  source: { source: SOURCE, record: Number(number) * 10 },
  ...more,
});
const correction: JobCorrection = { kind: 'instrumentHeight', station: 34, height: 1.623 };
const jobsWith = (on: boolean): KeptJobs => [{ source: SOURCE, corrections: [{ correction, on }], stations: on ? [{ record: 34, x: 150000, y: 170000, dx: 0, dy: 0, dz: 0.023, turn: 0 }] : [] }];

async function drawn(points: readonly ImportedPoint[]): Promise<{ host: JobSwitchHost & DrawingInMemory; model: string }> {
  const { host, model } = documentInMemory(readDxf(newDrawingBytes()).document);
  await importPoints(host, { type: 'importPoints', seq: 1, owner: model, points, existing: 'renumber', draw: { codes: keptOf(codeLibrary('Office', 'gb'), []), uses: NO_USES }, current: [], pointLabels: NAMES });
  // The worker moves what shares the points' nodes wherever it is (moveSharedNodes); here all of it is in the session's own layer.
  const moveNodes: JobSwitchHost['moveNodes'] = async (owner, moved, moves, along) => {
    const skip = new Set(moved.map(({ records }) => records[0][0]));
    const handles = host.view.builder.editEntities(owner).entities.map(([handle]) => handle).filter((handle) => !skip.has(handle));
    const others = (await host.readShapes(handles.map((handle) => ({ handle, cell: null })), false)).map(({ records }) => ({ records, entity: host.view.builder.detached(records)[0] as Entity }));
    const changed = followNodes([...moved.map(({ entity }) => entity), ...others.map(({ entity }) => entity)], moves);
    for (const other of others) {
      const now = changed.get(other.entity);
      if (now !== undefined) along.set(other.records[0][0], { ...other, entity: now });
    }
    return changed;
  };
  return { host: Object.assign(host, { moveNodes }), model };
}

/** The drawing's records without the one that keeps the corrections, and its entry: what the switch moves. */
function shapesOf(host: DrawingInMemory): Map<string, RecordObject> {
  const document = documentOfMemory(host);
  const records = toRecords(document).records;
  const root = hexOf(document.rootDictionary!.handle);
  const kept = rootRecord(records, root, JOBS_RECORD);
  records.delete(root);
  if (kept !== null) records.delete(kept[0]);
  return records;
}

const pointsOf = (host: DrawingInMemory) =>
  documentOfMemory(host)
    .modelSpace()!
    .entities.filter(isSurveyPoint)
    .map((insert) => ({
      ...surveyPointOf(insert),
      x: insert.insertPoint.x,
      y: insert.insertPoint.y,
      labels: insert.attributes.map(({ insertPoint: { x, y } }) => [x, y]),
      source: pointSourceOf(readKeyValues(insert, SURVEY_APP)),
    }));
const lineOf = (host: DrawingInMemory): Entity => documentOfMemory(host).modelSpace()!.entities.find((shape) => shape instanceof LwPolyline || shape instanceof Polyline3D)!;

describe('the switch of a job’s corrections (field scans PRD D34, S18)', () => {
  // Lambert coordinates, and moves of a few millimetres with all their digits: where a move by the difference would leave a last digit off.
  const from: JobPlace = { x: 150001.123456789, y: 170000.25, height: 12.5 };
  const to: JobPlace = { x: 150001.1281234567, y: 170000.2463219876, height: 12.523 };
  const moving = (a: JobPlace, b: JobPlace): JobPointMove[] => [{ record: 20, number: '2', from: a, to: b }];

  it('moves the point and the line on it, keeps the corrections, and gives the drawing back record for record when they are off', async () => {
    const { host, model } = await drawn([point('1', 150000, { code: 'gbs' }), point('2', from.x), point('3', 150002.5, { code: 'gbe' })]);
    const before = shapesOf(host);
    expect(lineOf(host)).toBeInstanceOf(LwPolyline);

    await switchJob(host, { type: 'switchJob', seq: 1, owner: model, name: 'jobCorrections', source: SOURCE, moves: moving(from, to), handMoved: false, jobs: jobsWith(true) });
    expect(host.posted.at(-1)).toEqual({ type: 'jobSwitched', seq: 1, refused: null, moved: 1 });
    const moved = pointsOf(host).find(({ number }) => number === '2')!;
    expect([moved.x, moved.y, moved.height]).toEqual([to.x, to.y, to.height]);
    // S27: the point keeps its link, by which its field data is read, wherever the switch puts it.
    expect(moved.source).toEqual({ source: SOURCE, record: 20 });
    // The height that differs makes the coded line 3D, as the drawer draws it, and its corner is the point's place.
    const line = lineOf(host) as Polyline3D;
    expect(line).toBeInstanceOf(Polyline3D);
    expect([line.vertices[1].location.x, line.vertices[1].location.y, line.vertices[1].location.z]).toEqual([to.x, to.y, to.height]);
    expect(keptJobs(host.view)).toEqual(jobsWith(true));
    // One command: one undo takes the switch back.
    expect(host.applied.at(-1)!.name).toBe('jobCorrections');

    await switchJob(host, { type: 'switchJob', seq: 2, owner: model, name: 'jobCorrections', source: SOURCE, moves: moving(to, from), handMoved: false, jobs: jobsWith(false) });
    expect(host.posted.at(-1)).toEqual({ type: 'jobSwitched', seq: 2, refused: null, moved: 1 });
    expect(JSON.stringify([...shapesOf(host)].sort(([a], [b]) => a.localeCompare(b)))).toBe(JSON.stringify([...before].sort(([a], [b]) => a.localeCompare(b))));
    expect(keptJobs(host.view)).toEqual(jobsWith(false));
    expect(pointsOf(host).find(({ number }) => number === '2')!.height).toBe(12.5);
  });

  it('names a point moved by hand since, moves it only when the user says so, and counts those it doesn’t find', async () => {
    const { host, model } = await drawn([point('1', 150000, { code: 'gbs' }), point('2', 150001.5), point('3', 150002.5, { code: 'gbe' })]);
    // Point 2 stands half a metre from where the job put it; point 9 isn't in the drawing.
    const moves: JobPointMove[] = [
      { record: 20, number: '2', from, to },
      { record: 90, number: '9', from: { x: 150010, y: 170010, height: null }, to: { x: 150010.01, y: 170010, height: null } },
    ];
    await checkJobSwitch(host, { type: 'checkJobSwitch', seq: 3, owner: model, source: SOURCE, moves });
    expect(host.posted.at(-1)).toEqual({ type: 'jobSwitchChecked', seq: 3, check: { here: 0, handMoved: ['2'], locked: [], absent: 1 } });

    await switchJob(host, { type: 'switchJob', seq: 4, owner: model, name: 'jobCorrections', source: SOURCE, moves, handMoved: false, jobs: jobsWith(true) });
    expect(host.posted.at(-1)).toEqual({ type: 'jobSwitched', seq: 4, refused: null, moved: 0 });
    expect(pointsOf(host).find(({ number }) => number === '2')!.x).toBe(150001.5);
    // The corrections are kept all the same: they are the drawing's state.
    expect(keptJobs(host.view)).toEqual(jobsWith(true));

    await switchJob(host, { type: 'switchJob', seq: 5, owner: model, name: 'jobCorrections', source: SOURCE, moves, handMoved: true, jobs: jobsWith(true) });
    expect(host.posted.at(-1)).toEqual({ type: 'jobSwitched', seq: 5, refused: null, moved: 1 });
    expect(pointsOf(host).find(({ number }) => number === '2')!.x).toBe(to.x);
  });

  it('finds a point by its record, whatever number the Upload gave it (D42)', async () => {
    const { host, model } = await drawn([point('2', 150000, { code: 'gbs', source: { source: SOURCE, record: 10 } }), point('2', from.x), point('3', 150002.5, { code: 'gbe' })]);
    const renumbered = pointsOf(host).find(({ x }) => x === from.x)!;
    expect(renumbered.number).not.toBe('2');
    await checkJobSwitch(host, { type: 'checkJobSwitch', seq: 6, owner: model, source: SOURCE, moves: moving(from, to) });
    expect(host.posted.at(-1)).toEqual({ type: 'jobSwitchChecked', seq: 6, check: { here: 1, handMoved: [], locked: [], absent: 0 } });
  });

  it('leaves a point of another source, or of none, where it is, though it stands where the job put its record (D43)', async () => {
    const { host, model } = await drawn([point('1', 150000, { code: 'gbs' }), point('2', from.x, { source: { source: '6'.repeat(32), record: 20 } }), point('3', 150002.5, { code: 'gbe' })]);
    await checkJobSwitch(host, { type: 'checkJobSwitch', seq: 7, owner: model, source: SOURCE, moves: moving(from, to) });
    expect(host.posted.at(-1)).toEqual({ type: 'jobSwitchChecked', seq: 7, check: { here: 0, handMoved: [], locked: [], absent: 1 } });
    const { host: bare, model: owner } = await drawn([point('2', from.x, { source: undefined })]);
    await checkJobSwitch(bare, { type: 'checkJobSwitch', seq: 8, owner, source: SOURCE, moves: moving(from, to) });
    expect(bare.posted.at(-1)).toEqual({ type: 'jobSwitchChecked', seq: 8, check: { here: 0, handMoved: [], locked: [], absent: 1 } });
  });
});
