import { OsnapType, type Association, type DimStyle } from '@mintplayer/mercator-annotate';
import { addEntitiesCommand, Line, referenceKey, XYZ, type RecordObject } from '@mintplayer/mercator-cad';
import type { DimensionDraft } from '@mintplayer/mercator-snap';
import { fakeContext, paperStyle } from '../../../../../../../../../libs/mercator/annotate/src/test-support';
import { MODEL_SPACE, type SurveyHost } from '../../points/survey-host.testing';
import type { ViewRequest } from '../../view.protocol';
import { contextOf } from './apply-annotate';
import { applyDimension, type DimensionContext } from './apply-dimensions';
import { scanDimensions } from './dimension-scan';

// What the specs of the dimensions' links and styles share: an invented drawing with a line and an aligned dimension on it.

type Modify = Extract<ViewRequest, { type: 'modify' }>;
export const request = (name: string, handles: string[] = [], model: string = MODEL_SPACE): Modify => ({ type: 'modify', name, owner: model, entities: handles.map((handle) => ({ handle, cell: null })), current: [] }) as unknown as Modify;
export const hex = (handle: number): string => handle.toString(16).toUpperCase();
export const style: DimStyle = paperStyle(500);
export const context = (host: SurveyHost, extra: Partial<DimensionContext> = {}): DimensionContext => ({ ...contextOf(host, fakeContext(), null), scale: 500, dimStyle: () => style, ...extra });

export const draft = (length: number): DimensionDraft =>
  ({
    kind: 'aligned',
    definitionPoint: [length, 2, 0],
    textMiddlePoint: [length / 2, 2, 0],
    text: '',
    textRotation: 0,
    textUserDefined: false,
    attachment: 5,
    rotation: 0,
    extLineRotation: 0,
    firstPoint: [0, 0, 0],
    secondPoint: [length, 0, 0],
    angleVertex: [0, 0, 0],
    dimensionArc: [0, 0, 0],
    leaderLength: 0,
    featureLocation: [0, 0, 0],
    leaderEndpoint: [0, 0, 0],
    ordinateX: false,
    center: [0, 0, 0],
    flipArrow1: false,
    flipArrow2: false,
    measurement: length,
    normal: [0, 0, 1],
  }) as unknown as DimensionDraft;

export async function drawLine(host: SurveyHost, length = 10, model: string = MODEL_SPACE): Promise<string> {
  const document = host.view.builder.entities([]).document;
  const line = new Line();
  line.endPoint = new XYZ(length, 0, 0);
  const owner = document.blockRecords.entries().find((record) => hex(record.handle) === model)!;
  const made = addEntitiesCommand('Line', [line], owner, document.layers.get('0'), host.view.seed);
  host.placeNew(model, document, [line], made.operations);
  await host.applyEdit(made.operations, [model], 0);
  return hex(line.handle);
}

export const ends = (shape: string, length = 10): Association => ({
  transSpace: false,
  refs: [0, 1].map((end) => ({ osnap: OsnapType.Endpoint, shape, subPart: 0, parameter: end, point: [end * length, 0, 0] as [number, number, number], end: end as 0 | 1 })),
});

/** A line with a dimension that follows both its ends. */
export async function linked(host: SurveyHost) {
  const line = await drawLine(host);
  await applyDimension(host, request('Dimension'), { op: 'create', items: [{ draft: draft(10), style: null, association: ends(line) }] }, context(host));
  const [found] = await scanDimensions(host);
  return { line, found };
}

export const reactorsOf = (host: SurveyHost, handle: string): string[] => {
  const list = host.view.builder.record(handle)?.['reactors'];
  return Array.isArray(list) ? list.map((reactor) => referenceKey(reactor) ?? '') : [];
};
export const recordsOfDimension = (found: { copy: { records: [string, RecordObject][] } }) => new Map(found.copy.records);
