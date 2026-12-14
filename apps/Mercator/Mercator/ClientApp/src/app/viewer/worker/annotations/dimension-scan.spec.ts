import { addEntitiesCommand, DimensionAligned, dimensionAssociationOf, stubOf, XYZ, type Command } from '@mintplayer/mercator-cad';
import { OsnapType, type Association, type ShapeLookup } from '@mintplayer/mercator-annotate';
import { describe, expect, it } from 'vitest';
import { fakeContext } from '../../../../../../../../../libs/mercator/annotate/src/test-support';
import { MODEL_SPACE, surveyHost, type SurveyHost } from '../../points/survey-host.testing';
import { writeObject, type ShapeObjects } from './association-link';
import { FollowIndex, followPlans, scanDimensions, typedNumberPanel } from './dimension-scan';

// The dimensions of an invented drawing, found as the worker finds them, with the typed numbers and what they follow.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

const stubs: ShapeObjects = { object: (handle) => stubOf('Line', Number.parseInt(handle, 16)), handleOf: (object) => object.handle.toString(16).toUpperCase() };

async function dimension(host: SurveyHost, text: string, length: number, association: Association | null = null): Promise<string> {
  const document = host.view.builder.entities([]).document;
  const own = new DimensionAligned();
  own.firstPoint = new XYZ(0, 0, 0);
  own.secondPoint = new XYZ(length, 0, 0);
  own.definitionPoint = new XYZ(length, 2, 0);
  own.textMiddlePoint = new XYZ(length / 2, 2, 0);
  own.text = text;
  own.measurement = length;
  if (association !== null) writeObject(() => host.view.seed.take(), own, association, stubs);
  const owner = document.blockRecords.entries().find((record) => hex(record.handle) === MODEL_SPACE)!;
  const made: Command = addEntitiesCommand('Dimension', [own], owner, document.layers.get('0') ?? null, host.view.seed);
  host.placeNew(MODEL_SPACE, document, [own], made.operations);
  await host.applyEdit(made.operations, [MODEL_SPACE], 0);
  return hex(own.handle);
}

const ends = (shape: string): Association => ({
  transSpace: false,
  refs: [1, 2].map((end) => ({ osnap: OsnapType.Endpoint, shape, subPart: 0, parameter: end - 1, point: [0, 0, 0], end: (end - 1) as 0 | 1 })),
});

describe('the dimensions of a drawing, scanned', () => {
  it('finds each with its handle, its kind and what it follows, and reads the link from its own DIMASSOC record', async () => {
    const host = surveyHost();
    const handle = await dimension(host, '', 10, ends('5A'));
    const [found] = await scanDimensions(host);
    expect(found).toMatchObject({ handle, data: { kind: 'aligned', id: handle } });
    expect(found.association?.refs.filter((ref) => ref !== null)).toHaveLength(2);
    expect(dimensionAssociationOf(found.copy.entity as DimensionAligned)).not.toBeNull();
    expect(found.association?.refs[0]).toMatchObject({ shape: '5A', osnap: OsnapType.Endpoint, end: 0 });
  });

  it('lists the typed numbers that differ as rows with a mark, and not the ones within their rounding', async () => {
    const host = surveyHost();
    const off = await dimension(host, '14.00', 12.347);
    await dimension(host, '12.35', 12.347);
    await dimension(host, '', 5);
    const { rows, marks } = await typedNumberPanel(host, 1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: off, marked: true });
    expect(marks.map((mark) => mark.id)).toEqual([off]);
  });
});

describe('following', () => {
  const line = (x: number): ShapeLookup => ({ shape: (id) => (id === '5B' ? { kind: 'line', a: [0, 0], b: [x, 0] } : undefined) });

  it('names the cells to load and the dimensions that follow a shape, per cell', () => {
    const index = new FollowIndex();
    index.noteCell(0, [{ handle: 'D1', association: ends('5B') }]);
    index.noteCell(1, [{ handle: 'D2', association: ends('5C') }]);
    expect(index.cellsFor(['5B'])).toEqual([0]);
    expect(index.dependentsOf(['5C'])).toEqual(['D2']);
    index.note(1, 'D2', null);
    expect(index.dependentsOf(['5C'])).toEqual([]);
  });

  it('moves the dimension\'s point with its shape, and builds its block again', async () => {
    const host = surveyHost();
    const handle = await dimension(host, '', 10, ends('5B'));
    const found = await scanDimensions(host);
    const [plan] = followPlans(found, new Set(['5B']), line(20), fakeContext());
    expect(plan.handle).toBe(handle);
    expect(plan.dimension.secondPoint[0]).toBeCloseTo(20, 9);
    expect(plan.block.measurement).toBeCloseTo(20, 9);
    expect(plan.dissociate).toBe(false);
  });

  it('lets go of a dimension whose shape is gone', async () => {
    const host = surveyHost();
    await dimension(host, '', 10, ends('5B'));
    const [plan] = followPlans(await scanDimensions(host), new Set(['5B']), { shape: () => undefined }, fakeContext());
    expect(plan.dissociate).toBe(true);
  });
});
