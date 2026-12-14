import { addEntitiesCommand, LwPolyline, LwPolylineVertex, XY } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { fakeContext, paperStyle } from '../../../../../../../../../libs/mercator/annotate/src/test-support';
import { AnnotatePageHost } from '../../dimensions/annotate-page-host';
import { MODEL_SPACE, surveyHost } from '../../points/survey-host.testing';
import type { ViewRequest } from '../../view.protocol';
import { answerAnnotate, annotateSnapshot } from './annotate-answers';
import type { AnnotateQuery } from './annotate.protocol';
import { applyAnnotate, contextOf } from './apply-annotate';
import { applyDimension } from './apply-dimensions';
import { scanDimensions } from './dimension-scan';

// The worker's answers to the page, and the page's host that keeps them for the commands. Invented drawing.

type Modify = Extract<ViewRequest, { type: 'modify' }>;
const request = (name: string): Modify => ({ type: 'modify', name, owner: MODEL_SPACE, entities: [], current: [] }) as unknown as Modify;
const hex = (handle: number): string => handle.toString(16).toUpperCase();

describe('what the page asks about annotation', () => {
  it('describes a dimension and a boundary with the options their labels were made with, and the page host answers the commands from it', async () => {
    const host = surveyHost();
    const document = host.view.builder.entities([]).document;
    const polyline = new LwPolyline();
    polyline.vertices = [[0, 0], [20, 0], [20, 15], [0, 15]].map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
    polyline.flags |= 1;
    const owner = document.blockRecords.entries().find((record) => hex(record.handle) === MODEL_SPACE)!;
    const drawn = addEntitiesCommand('Draw', [polyline], owner, document.layers.get('0'), host.view.seed);
    host.placeNew(MODEL_SPACE, document, [polyline], drawn.operations);
    await host.applyEdit(drawn.operations, [MODEL_SPACE], 0);
    const handle = hex(polyline.handle);

    const context = { ...contextOf(host, fakeContext(), null), scale: 500, dimStyle: () => paperStyle(500) };
    const options = { scale: 500, unitsPerMetre: 1, textHeightMm: 2.5, decimals: 3, decimalSeparator: '.', side: 'outside' as const, corners: true, lengths: true };
    await applyAnnotate(host, request('Labels'), { kind: 'label', op: { op: 'make', line: { key: handle, closed: true, vertices: [[0, 0], [20, 0], [20, 15], [0, 15]].map((at) => ({ at: at as [number, number] })) }, options } }, context);
    const draft = { kind: 'aligned', definitionPoint: [10, 2, 0], textMiddlePoint: [5, 2, 0], text: '', textRotation: 0, textUserDefined: false, attachment: 5, rotation: 0, extLineRotation: 0, firstPoint: [0, 0, 0], secondPoint: [10, 0, 0], angleVertex: [0, 0, 0], dimensionArc: [0, 0, 0], leaderLength: 0, featureLocation: [0, 0, 0], leaderEndpoint: [0, 0, 0], ordinateX: false, center: [0, 0, 0], flipArrow1: false, flipArrow2: false, measurement: 10, normal: [0, 0, 1] };
    await applyDimension(host, request('Dimension'), { op: 'create', items: [{ draft: draft as never, style: null, association: null }] }, context);
    const [dimension] = await scanDimensions(host);

    const page = new AnnotatePageHost(async (query: AnnotateQuery) => answerAnnotate(host, { type: 'annotate', seq: 1, query }), { shape: () => undefined });
    page.take(await annotateSnapshot(host));
    await page.prefetch([handle, dimension.handle]);

    expect(page.boundary({ handle, cell: null })?.vertices).toHaveLength(4);
    expect(page.labelOptions({ handle, cell: null })).toMatchObject({ scale: 500, decimals: 3 });
    expect(page.dimension({ handle: dimension.handle, cell: null })).toMatchObject({ kind: 'aligned' });
    expect(page.dimensionStyleOf({ handle: dimension.handle, cell: null })?.name).toBeDefined();
    expect(page.lastDimension()?.entity.handle).toBe(dimension.handle);
    expect(page.unitsPerMetre()).toBe(1);
    // What the page does not know is null, not a guess.
    expect(page.boundary({ handle: 'ZZ', cell: null })).toBeNull();
    expect(page.dimension({ handle: 'ZZ', cell: null })).toBeNull();
  });

  it('answers the typed numbers query with the rows and marks', async () => {
    const host = surveyHost();
    const answer = await answerAnnotate(host, { type: 'annotate', seq: 2, query: { kind: 'typedNumbers' } });
    expect(answer).toEqual({ kind: 'typedNumbers', rows: [], marks: [] });
  });
});
