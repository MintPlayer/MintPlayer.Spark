import { overridesFromCad, type BoundaryLine, type DimensionData } from '@mintplayer/mercator-annotate';
import { dimensionOverridesOf, Leader, LwPolyline, MultiLeader, referenceKey } from '@mintplayer/mercator-cad';
import { typedNumberMarks, unitsPerMetreOf, type DimensionDraft, type TableSources } from '@mintplayer/mercator-snap';
import type { StylesHost } from '../../styles/styles-host';
import type { ParcelRead } from '../../parcels/parcels.protocol';
import type { AnnotateAnswer, AnnotateDescription, AnnotateRequest, AnnotateSnapshot } from './annotate.protocol';
import { labelOptionsOfLine, locate } from './apply-annotate';
import { dimStyleOfDocument } from './apply-dimensions';
import { currentLeaderStyleName, leaderStylesOf } from './apply-leaders';
import { legendItemsOf } from './legend-items';
import { planDataOf } from './plan-data';
import { scanDimensions, typedNumberPanel } from './dimension-scan';

// The worker's answers to the page's questions about annotation (`annotate.protocol.ts`).

const draftOf = (data: DimensionData): DimensionDraft => {
  const { style: _style, styleOverrides: _overrides, resolveHandle: _resolve, storedBlock: _stored, id: _id, ...rest } = data;
  void [_style, _overrides, _resolve, _stored, _id];
  return rest;
};

/** The dimension styles and the unit: what a command may ask before any selection. */
export async function annotateSnapshot(host: StylesHost): Promise<AnnotateSnapshot> {
  const document = host.view.builder.entities([]).document;
  const dimensions = await scanDimensions(host);
  const last = dimensions.at(-1);
  // How many dimensions use each style, for the form that must not delete a style that is in use (D4, D28).
  const used = new Map<string, number>();
  for (const { copy } of dimensions) {
    const handle = referenceKey(copy.records[0][1]['style']);
    if (handle !== undefined) used.set(handle, (used.get(handle) ?? 0) + 1);
  }
  return {
    dimStyles: document.dimensionStyles.entries().map((style) => ({ name: style.name, style: dimStyleOfDocument(document, style.name), uses: used.get(style.handle.toString(16).toUpperCase()) ?? 0 })),
    currentDimStyle: document.header.currentDimensionStyleName || null,
    leaderStyles: leaderStylesOf(host),
    currentLeaderStyle: currentLeaderStyleName(host),
    unitsPerMetre: unitsPerMetreOf(host.view.styles.insUnits),
    legendItems: [],
    lastDimension: last === undefined ? null : { handle: last.handle, draft: draftOf(last.data) },
  };
}

/** A polyline as the boundary the labels follow: the vertices with the bulges, closed or not. Null for a shape that is none. */
export async function boundaryOf(host: StylesHost, handle: string): Promise<BoundaryLine | null> {
  const [found] = await host.readShapes(await locate(host, handle), false);
  const entity = found?.entity;
  if (!(entity instanceof LwPolyline)) return null;
  return { key: handle, closed: (entity.flags & 1) !== 0, vertices: entity.vertices.map((v) => ({ at: [v.location.x, v.location.y] as [number, number], bulge: v.bulge })) };
}

async function describe(host: StylesHost, handles: readonly string[]): Promise<AnnotateDescription> {
  const wanted = new Set(handles);
  const document = host.view.builder.entities([]).document;
  const dimensions = (await scanDimensions(host))
    .filter(({ handle }) => wanted.has(handle))
    .map(({ handle, data, copy }) => {
      const entity = copy.entity as unknown as Parameters<typeof dimensionOverridesOf>[0] & { style: { name: string } | null };
      const name = entity.style?.name ?? document.header.currentDimensionStyleName;
      return { handle, draft: draftOf(data), styleName: name, style: dimStyleOfDocument(document, name), overrides: overridesFromCad(dimensionOverridesOf(entity, document)) };
    });
  const boundaries: AnnotateDescription['boundaries'][number][] = [];
  for (const handle of handles) {
    const line = await boundaryOf(host, handle);
    if (line !== null) boundaries.push({ handle, line, labelOptions: await labelOptionsOfLine(host, handle) });
  }
  // The survey points among them, for the table of coordinates: their number, place, height and code, as the points' index has them.
  await host.view.points.read();
  const points = handles.flatMap((handle) => {
    const point = host.view.points.index.get(handle);
    return point === undefined ? [] : [{ handle, row: { name: point.number, x: point.x, y: point.y, ...(point.height === null ? {} : { z: point.height }), ...(point.code === '' ? {} : { code: point.code }) } }];
  });
  // The leaders among them: the entities are read where the shapes are (D29).
  const leaders: string[] = [];
  for (const handle of handles) {
    if (dimensions.some((d) => d.handle === handle) || boundaries.some((b) => b.handle === handle)) continue;
    const [read] = await host.readShapes(await locate(host, handle), false);
    if (read?.entity instanceof Leader || read?.entity instanceof MultiLeader) leaders.push(handle);
  }
  return { dimensions, boundaries, points, leaders };
}

/** Answers one question. `parcels` of a plan query are read by the parcels' own code; the worker passes what it read. */
export async function answerAnnotate(host: StylesHost, request: AnnotateRequest, parcels: readonly ParcelRead[] = [], sources: TableSources | null = null): Promise<AnnotateAnswer> {
  const { query } = request;
  if (query.kind === 'describe') return { kind: 'describe', description: await describe(host, query.handles) };
  if (query.kind === 'legend') return { kind: 'legend', items: await legendItemsOf(host) };
  if (query.kind === 'locate') return { kind: 'locate', entities: (await Promise.all(query.handles.map((handle) => locate(host, handle)))).flat() };
  const unitsPerMetre = unitsPerMetreOf(host.view.styles.insUnits);
  if (query.kind === 'typedNumbers') {
    const panel = await typedNumberPanel(host, 1 / unitsPerMetre);
    return { kind: 'typedNumbers', rows: panel.rows, marks: typedNumberMarks(panel.rows) };
  }
  return { kind: 'plan', data: await planDataOf(host, { parcels, coordinateSystem: query.coordinateSystem, sources, drawingUnitMeters: 1 / unitsPerMetre }) };
}
