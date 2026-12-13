import { draftEntity, LwPolyline, newEntitiesCommand, type Entity } from '@mintplayer/mercator-cad';
import type { DividedCorner } from '@mintplayer/mercator-snap';
import { ringMeasure } from '@mintplayer/mercator-survey';
import { describe, expect, it } from 'vitest';
import { importPoints } from '../points/import-points';
import { MODEL_SPACE, surveyHost, type SurveyHost } from '../points/survey-host.testing';
import { hexOf } from '../styles/styles-host';
import { divideParcel, readParcels } from './parcels-worker';
import type { ParcelsViewResponse } from './parcels.protocol';

// Reading parcels and dividing one in the worker (docs/mercator_surveying_PRD.md D23, D24), on a real document and the edit path
// the worker uses. Invented coordinates.

const LABELS = { number: 'Point numbers', height: 'Point heights', code: 'Point codes' };

type Corner = readonly [number, number];

/** Puts a shape on layer 0 of model space, as the worker's add path does; gives its handle. */
async function draw(host: SurveyHost, draft: Parameters<typeof draftEntity>[0]): Promise<string> {
  const { document } = host.view.builder.entities([]);
  const entity = draftEntity(draft) as Entity;
  entity.handle = host.view.seed.take();
  entity.owner = document.blockRecords.entries()[0];
  entity.layer = document.layers.entries()[0];
  await host.applyEdit(newEntitiesCommand('draw', [entity]).operations, [], 0);
  return hexOf(entity.handle);
}

const square = (host: SurveyHost, [x, y]: Corner, size: number, closed = true): Promise<string> =>
  draw(host, { kind: 'polyline', vertices: [[x, y, 0], [x + size, y, 0], [x + size, y + size, 0], [x, y + size, 0]], closed });

const survey = async (host: SurveyHost, points: readonly Corner[]): Promise<void> =>
  importPoints(host, {
    type: 'importPoints',
    seq: 1,
    owner: MODEL_SPACE,
    points: points.map(([x, y], i) => ({ number: String(i + 1), code: '', height: null, x, y })),
    existing: 'move',
    draw: null,
    current: [],
    pointLabels: LABELS,
  });

const read = async (host: SurveyHost, handles: readonly string[]) => {
  await readParcels(host, { type: 'readParcels', seq: 3, entities: handles.map((handle) => ({ handle, cell: null })) });
  return host.posted.at(-1) as Extract<ParcelsViewResponse, { type: 'parcelsRead' }>;
};

const corner = (x: number, y: number, from: Corner | null = null): DividedCorner => ({ x, y, bulge: 0, from });

describe('readParcels', () => {
  it('reads closed polylines, and says what it left out and why', async () => {
    const host = surveyHost();
    const parcel = await square(host, [0, 0], 10);
    const open = await square(host, [20, 0], 10, false);
    const circle = await draw(host, { kind: 'circle', center: [50, 50], radius: 3 });
    const answer = await read(host, [parcel, open, circle]);
    expect(answer.parcels!.map((one) => one.handle)).toEqual([parcel]);
    expect(answer.leftOut).toEqual({ open: 1, circles: 1, other: 0 });
    expect(answer.parcels![0].corners).toHaveLength(4);
  });

  it('says nothing of the survey points selected along with a parcel', async () => {
    const host = surveyHost();
    await survey(host, [[0, 0], [10, 0]]);
    const parcel = await square(host, [0, 0], 10);
    const points = host.view.points.index.all().map((point) => point.handle);
    expect(points).toHaveLength(2);
    expect((await read(host, [...points, parcel])).leftOut).toEqual({ open: 0, circles: 0, other: 0 });
  });

  it('names a corner after the survey point on it, else with letters that continue over the parcels', async () => {
    const host = surveyHost();
    await survey(host, [[0, 0], [10, 0]]);
    const first = await square(host, [0, 0], 10);
    const second = await square(host, [10, 0], 10);
    // Selected the other way round: they stay in the order they were drawn.
    const answer = await read(host, [second, first]);
    expect(answer.parcels!.map((one) => one.handle)).toEqual([first, second]);
    // The corner both parcels share has one name.
    expect(answer.parcels!.map((one) => one.corners.map((c) => c.name))).toEqual([
      ['1', '2', 'a', 'b'],
      ['2', 'c', 'd', 'a'],
    ]);
  });
});

describe('divideParcel', () => {
  const rings = [
    [corner(0, 0, [0, 0]), corner(10, 0, [10, 0]), corner(10, 4), corner(0, 4)],
    [corner(0, 4), corner(10, 4), corner(10, 10, [10, 10]), corner(0, 10, [0, 10])],
  ];
  const request = (handle: string) => ({ name: 'divide', owner: MODEL_SPACE, entities: [{ handle, cell: null }] });
  const polylines = (host: SurveyHost): LwPolyline[] =>
    host.applied
      .at(-1)!
      .operations.flatMap((operation) => (operation.op === 'put' ? [host.view.builder.entity(operation.handle)] : []))
      .filter((entity): entity is LwPolyline => entity instanceof LwPolyline);

  it('makes one closed polyline of each ring in one step; the first keeps the handle and the areas add up', async () => {
    const host = surveyHost();
    const handle = await square(host, [0, 0], 10);
    await divideParcel(host, request(handle), { kind: 'divide', rings });
    expect(host.applied).toHaveLength(1);
    const shapes = polylines(host);
    expect(shapes.map((shape) => hexOf(shape.handle))[0]).toBe(handle);
    expect(shapes).toHaveLength(2);
    expect(shapes.every((shape) => shape.isClosed && shape.layer === shapes[0].layer)).toBe(true);
    const areas = shapes.map((shape) => ringMeasure(shape.vertices.map((v) => ({ x: v.location.x, y: v.location.y, bulge: v.bulge }))).area);
    expect(areas.reduce((sum, area) => sum + area, 0)).toBeCloseTo(100, 9);
    expect(areas[0]).toBeCloseTo(40, 9);
  });

  it('is taken back whole by one undo', async () => {
    const host = surveyHost();
    const handle = await square(host, [0, 0], 10);
    await divideParcel(host, request(handle), { kind: 'divide', rings });
    const command = host.applied.at(-1)!;
    const made = polylines(host).map((shape) => hexOf(shape.handle));
    host.view.builder.apply(command.inverses);
    expect(made.slice(1).map((h) => host.view.builder.entity(h))).toEqual([null]);
    const back = host.view.builder.entity(handle) as LwPolyline;
    expect(back.vertices.map((v) => [v.location.x, v.location.y])).toEqual([[0, 0], [10, 0], [10, 10], [0, 10]]);
  });

  it('refuses a shape that is not a closed polyline, and changes nothing', async () => {
    const host = surveyHost();
    const open = await square(host, [0, 0], 10, false);
    await divideParcel(host, request(open), { kind: 'divide', rings });
    expect(host.applied).toHaveLength(0);
  });
});
