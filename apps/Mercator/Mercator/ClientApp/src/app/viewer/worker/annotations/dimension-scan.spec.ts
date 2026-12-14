import { addEntitiesCommand, DimensionAligned, XYZ, type Command } from '@mintplayer/mercator-cad';
import { OsnapType, type Association, type ShapeLookup } from '@mintplayer/mercator-annotate';
import { describe, expect, it } from 'vitest';
import { fakeContext } from '../../../../../../../../../libs/mercator/annotate/src/test-support';
import { MODEL_SPACE, surveyHost, type SurveyHost } from '../../points/survey-host.testing';
import { readAssociation, writeAssociation } from './association-link';
import { FollowIndex, followPlans, scanDimensions, typedNumberPanel } from './dimension-scan';

// The dimensions of an invented drawing, found as the worker finds them, with the typed numbers and what they follow.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

async function dimension(host: SurveyHost, text: string, length: number, association: Association | null = null): Promise<string> {
  const document = host.view.builder.entities([]).document;
  const own = new DimensionAligned();
  own.firstPoint = new XYZ(0, 0, 0);
  own.secondPoint = new XYZ(length, 0, 0);
  own.definitionPoint = new XYZ(length, 2, 0);
  own.textMiddlePoint = new XYZ(length / 2, 2, 0);
  own.text = text;
  own.measurement = length;
  if (association !== null) writeAssociation(own, association);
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
  it('finds each with its handle, its kind and what it follows, and keeps the link in xdata until DimensionAssociation is there', async () => {
    const host = surveyHost();
    const handle = await dimension(host, '', 10, ends('S1'));
    const [found] = await scanDimensions(host);
    expect(found).toMatchObject({ handle, data: { kind: 'aligned', id: handle } });
    expect(found.association?.refs).toHaveLength(2);
    expect(readAssociation(found.copy.entity as DimensionAligned)).toEqual(found.association);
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
  const line = (x: number): ShapeLookup => ({ shape: (id) => (id === 'S1' ? { kind: 'line', a: [0, 0], b: [x, 0] } : undefined) });

  it('names the cells to load and the dimensions that follow a shape, per cell', () => {
    const index = new FollowIndex();
    index.noteCell(0, [{ handle: 'D1', association: ends('S1') }]);
    index.noteCell(1, [{ handle: 'D2', association: ends('S2') }]);
    expect(index.cellsFor(['S1'])).toEqual([0]);
    expect(index.dependentsOf(['S2'])).toEqual(['D2']);
    index.note(1, 'D2', null);
    expect(index.dependentsOf(['S2'])).toEqual([]);
  });

  it('moves the dimension\'s point with its shape, and builds its block again', async () => {
    const host = surveyHost();
    const handle = await dimension(host, '', 10, ends('S1'));
    const found = await scanDimensions(host);
    const [plan] = followPlans(found, new Set(['S1']), line(20), fakeContext());
    expect(plan.handle).toBe(handle);
    expect(plan.dimension.secondPoint[0]).toBeCloseTo(20, 9);
    expect(plan.block.measurement).toBeCloseTo(20, 9);
    expect(plan.dissociate).toBe(false);
  });

  it('lets go of a dimension whose shape is gone', async () => {
    const host = surveyHost();
    await dimension(host, '', 10, ends('S1'));
    const [plan] = followPlans(await scanDimensions(host), new Set(['S1']), { shape: () => undefined }, fakeContext());
    expect(plan.dissociate).toBe(true);
  });
});
