import { rotationAbout, transformEntity, translation, Dimension, type Entity } from '@mintplayer/mercator-cad';
import type { DimStyle } from '@mintplayer/mercator-annotate';
import type { DimensionDraft } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { fakeContext, paperStyle } from '../../../../../../../../../libs/mercator/annotate/src/test-support';
import { MODEL_SPACE, surveyHost, type SurveyHost } from '../../points/survey-host.testing';
import type { ViewRequest } from '../../view.protocol';
import { contextOf } from './apply-annotate';
import { applyDimension, type DimensionContext } from './apply-dimensions';
import { scanDimensions } from './dimension-scan';
import { dimensionPictures } from './transform-pictures';

// A dimension through a transform has its picture built again from its new points; a copy has a block of its own (annotation PRD D4, D28, D29).
// Invented drawing, the real builder.

type Modify = Extract<ViewRequest, { type: 'modify' }>;
const request = (name: string): Modify => ({ type: 'modify', name, owner: MODEL_SPACE, entities: [], current: [] }) as unknown as Modify;

const draft = (): DimensionDraft =>
  ({
    kind: 'aligned',
    definitionPoint: [10, 2, 0],
    textMiddlePoint: [5, 2, 0],
    text: '',
    textRotation: 0,
    textUserDefined: false,
    attachment: 5,
    rotation: 0,
    extLineRotation: 0,
    firstPoint: [0, 0, 0],
    secondPoint: [10, 0, 0],
    angleVertex: [0, 0, 0],
    dimensionArc: [0, 0, 0],
    leaderLength: 0,
    featureLocation: [0, 0, 0],
    leaderEndpoint: [0, 0, 0],
    ordinateX: false,
    center: [0, 0, 0],
    flipArrow1: false,
    flipArrow2: false,
    measurement: 10,
    normal: [0, 0, 1],
  }) as unknown as DimensionDraft;

const style: DimStyle = paperStyle(500);
const context = (host: SurveyHost): DimensionContext => ({ ...contextOf(host, fakeContext(), null), scale: 500, dimStyle: () => style });

async function made(host: SurveyHost) {
  await applyDimension(host, request('Dimension'), { op: 'create', items: [{ draft: draft(), style: null, association: null }] }, context(host));
  const [found] = await scanDimensions(host);
  return found;
}

const detached = (host: SurveyHost, records: [string, Record<string, unknown>][], fresh: boolean): Entity => {
  const handles = fresh ? new Map(records.map(([key]) => [key, host.view.seed.take()])) : undefined;
  return host.view.builder.detached(records as never, handles)[0] as Entity;
};

describe('the pictures of transformed dimensions', () => {
  it('gives a copy a block of its own, built from its new points, and leaves the original\'s block as it was', async () => {
    const host = surveyHost();
    const found = await made(host);
    const original = found.copy.entity as Dimension;
    const before = original.block!.entities.length;
    const copy = detached(host, found.copy.records as never, true) as Dimension;
    transformEntity(copy, rotationAbout([0, 0], Math.PI / 2));
    transformEntity(copy, translation(100, 0));
    const command = await dimensionPictures(host, request('Copy'), context(host), [{ before: detached(host, found.copy.records as never, false), entity: copy, fresh: true }]);
    expect(command.operations.length).toBeGreaterThan(0);
    expect(copy.block).not.toBeNull();
    expect(copy.block!.name).not.toBe(original.block!.name);
    expect(copy.block!.name.startsWith('*D')).toBe(true);
    expect(original.block!.entities.length).toBe(before);
  });

  it('builds the block of a dimension that only moved again, in the same block', async () => {
    const host = surveyHost();
    const found = await made(host);
    const moved = detached(host, found.copy.records as never, false) as Dimension;
    const name = moved.block!.name;
    transformEntity(moved, translation(0, 50));
    const command = await dimensionPictures(host, request('Move'), context(host), [{ before: detached(host, found.copy.records as never, false), entity: moved, fresh: false }]);
    expect(command.operations.length).toBeGreaterThan(0);
    expect(moved.block!.name).toBe(name);
  });
});
