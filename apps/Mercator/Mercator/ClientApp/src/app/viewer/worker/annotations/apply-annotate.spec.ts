import { addEntitiesCommand, Insert, LwPolyline, LwPolylineVertex, MText, readKeyValues, replaceCommand, XY, XYZ, type Command } from '@mintplayer/mercator-cad';
import type { BoundaryLine } from '@mintplayer/mercator-annotate';
import { describe, expect, it } from 'vitest';
import { fakeContext } from '../../../../../../../../../libs/mercator/annotate/src/test-support';
import { MODEL_SPACE, surveyHost, type SurveyHost } from '../../points/survey-host.testing';
import { applyAnnotate, carrying, contextOf, labelOptionsOfLine, LABEL_KEY, TABLE_ID, type AnnotateContext } from './apply-annotate';
import type { ViewRequest } from '../../view.protocol';

// The labels and tables as one command each, on an invented drawing built as the worker builds one. Nothing here is a real survey.

type Modify = Extract<ViewRequest, { type: 'modify' }>;
const request = (name: string): Modify => ({ type: 'modify', name, owner: MODEL_SPACE, entities: [], current: [] }) as unknown as Modify;

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** A closed polyline of 20 by 15, drawn into the model space as the user would. Returns its handle. */
async function boundary(host: SurveyHost): Promise<string> {
  const document = host.view.builder.entities([]).document;
  const polyline = new LwPolyline();
  polyline.vertices = [[0, 0], [20, 0], [20, 15], [0, 15]].map(([x, y]) => {
    const vertex = new LwPolylineVertex(new XY(x, y));
    return vertex;
  });
  polyline.flags |= 1;
  const owner = document.blockRecords.entries().find((record) => hex(record.handle) === MODEL_SPACE)!;
  const made: Command = addEntitiesCommand('Draw', [polyline], owner, document.layers.get('0') ?? null, host.view.seed);
  host.placeNew(MODEL_SPACE, document, [polyline], made.operations);
  await host.applyEdit(made.operations, [MODEL_SPACE], 0);
  return hex(polyline.handle);
}

const line = (key: string): BoundaryLine => ({
  key,
  closed: true,
  vertices: [
    { at: [0, 0], name: 'A' },
    { at: [20, 0], name: 'B' },
    { at: [20, 15], name: 'C' },
    { at: [0, 15], name: 'D' },
  ],
});

const options = { scale: 500, unitsPerMetre: 1, textHeightMm: 2.5, decimals: 2, decimalSeparator: '.', side: 'outside' as const, corners: true, lengths: true };

/** What the drawing holds now that carries this key of Mercator's xdata. */
const holding = (host: SurveyHost, key: string) =>
  [...host.view.builder.entities([]).document.blockRecords.entries().flatMap((block) => block.entities)].filter((entity) => readKeyValues(entity, 'MERCATOR_ANNOT').has(key));

/** The shapes inside the blocks a table made: a table, a legend, a north arrow and a scale bar are one INSERT each. */
const inBlocks = (host: SurveyHost) =>
  host.view.builder.entities([]).document.blockRecords.entries().filter((block) => block.name.startsWith('*U')).flatMap((block) => block.entities);

const context = (host: SurveyHost, extra: Partial<AnnotateContext> = {}): AnnotateContext => ({ ...contextOf(host, fakeContext(), null), scale: 500, ...extra });

describe('labels on a boundary (D7), as one command', () => {
  it('makes the labels of a line with their keys, and keeps the options on the line', async () => {
    const host = surveyHost();
    const handle = await boundary(host);
    const before = host.applied.length;
    await applyAnnotate(host, request('Labels'), { kind: 'label', op: { op: 'make', line: line(handle), options } }, context(host));
    expect(host.applied.length).toBe(before + 1);
    const labels = holding(host, LABEL_KEY);
    // Four sides and four corners.
    expect(labels).toHaveLength(8);
    expect(labels.every((entity) => entity instanceof MText)).toBe(true);
    expect(new Set(labels.map((entity) => readKeyValues(entity, 'MERCATOR_ANNOT').get('labelOf')))).toEqual(new Set([handle]));
    expect(await labelOptionsOfLine(host, handle)).toMatchObject({ scale: 500, decimals: 2, side: 'outside' });
  });

  it('a refresh with the kept options gives the same labels, with no new ones', async () => {
    const host = surveyHost();
    const handle = await boundary(host);
    await applyAnnotate(host, request('Labels'), { kind: 'label', op: { op: 'make', line: line(handle), options } }, context(host));
    const kept = (await labelOptionsOfLine(host, handle))!;
    await applyAnnotate(host, request('Refresh'), { kind: 'label', op: { op: 'refresh', lines: [{ line: line(handle), options: kept }] } }, context(host));
    expect(holding(host, LABEL_KEY)).toHaveLength(8);
  });

  it('removes the labels of a side that is gone, and a remove takes them by key', async () => {
    const host = surveyHost();
    const handle = await boundary(host);
    await applyAnnotate(host, request('Labels'), { kind: 'label', op: { op: 'make', line: line(handle), options } }, context(host));
    const triangle: BoundaryLine = { key: handle, closed: true, vertices: line(handle).vertices.slice(0, 3) };
    await applyAnnotate(host, request('Refresh'), { kind: 'label', op: { op: 'refresh', lines: [{ line: triangle, options }] } }, context(host));
    expect(holding(host, LABEL_KEY)).toHaveLength(6);
    await applyAnnotate(host, request('Remove'), { kind: 'label', op: { op: 'remove', keys: [`${handle}:corner:0`] } }, context(host));
    expect(holding(host, LABEL_KEY)).toHaveLength(5);
  });

  it('undo takes back what one op made, with the registration of the application id', async () => {
    const host = surveyHost();
    const handle = await boundary(host);
    await applyAnnotate(host, request('Labels'), { kind: 'label', op: { op: 'make', line: line(handle), options } }, context(host));
    const command = host.applied.at(-1)!;
    host.view.builder.apply(command.inverses);
    expect(holding(host, LABEL_KEY)).toHaveLength(0);
  });
});

describe('tables, north arrow, scale bar and legend (D8), as one command', () => {
  const rows = [
    { name: '1', x: 100.5, y: 200.25 },
    { name: '2', x: 110.5, y: 210.25 },
  ];
  const tableOptions = { columns: ['name', 'x', 'y'] as const, decimals: { x: 2, y: 2 }, order: 'input' as const, origin: [30, 0, 0] as [number, number, number], minRowHeight: 2, id: 't1' };

  it('makes a table of coordinates, and makes it again in place when a refresh finds other rows', async () => {
    const host = surveyHost();
    await applyAnnotate(host, request('Table'), { kind: 'table', op: { op: 'coordinates', rows, options: { ...tableOptions, columns: ['name', 'x', 'y'] }, source: { kind: 'points', handles: [] } } }, context(host));
    const first = holding(host, TABLE_ID);
    // One object: an INSERT of its own block, with the kept options on it.
    expect(first).toHaveLength(1);
    expect(first[0]).toBeInstanceOf(Insert);
    const shapes = inBlocks(host).length;
    expect(shapes).toBeGreaterThan(3);
    const sources = { rows: () => [...rows, { name: '3', x: 1, y: 2 }], legend: [], view: () => null };
    await applyAnnotate(host, request('Refresh'), { kind: 'table', op: { op: 'refresh', ids: [] } }, context(host, { sources }));
    const second = holding(host, TABLE_ID);
    // The same insert (a move by hand would stay), with more rows in its block, and none of the old shapes stacked under them.
    expect(second).toHaveLength(1);
    expect(second[0].handle).toBe(first[0].handle);
    expect(inBlocks(host).length).toBeGreaterThan(shapes);
  });

  it('makes a north arrow and a scale bar in a drawing in millimetres, the scale bar still saying metres', async () => {
    const host = surveyHost();
    host.view.styles.insUnits = 4;
    const ctx = context(host);
    await applyAnnotate(host, request('North'), { kind: 'table', op: { op: 'north', options: { at: [0, 0, 0], sizeMm: 20, scale: 500, unitsPerMetre: ctx.unitsPerMetre }, followView: null } }, ctx);
    await applyAnnotate(host, request('Bar'), { kind: 'table', op: { op: 'scaleBar', options: { at: [0, -5000, 0], scale: 500, unitsPerMetre: ctx.unitsPerMetre, paperLengthMm: 40 }, followView: null } }, ctx);
    expect(holding(host, TABLE_ID)).toHaveLength(2);
    const texts = inBlocks(host).filter((entity): entity is MText => entity instanceof MText).map((entity) => entity.value);
    expect(ctx.unitsPerMetre).toBe(1000);
    expect(texts).toContain('20 m');
    expect(texts).toContain('N');
  });

  // The scans that find a table or a label again look for the handle of the drawing's APPID record in a cell's lines. A new one held a
  // copy of the record by name instead, so after the drawing was opened again a scale bar no longer followed its view, and the check
  // before plotting no longer saw it (annotation PRD D39, found by hand in the browser).
  it('names the drawing’s own APPID record in the xdata of a table it makes, and of one it makes again', async () => {
    const host = surveyHost();
    const ctx = context(host);
    const registered = () => ({ $h: hex(host.view.builder.entities([]).document.appIds.get('MERCATOR_ANNOT')!.handle) });
    const appIds = async () => (await carrying(host, TABLE_ID)).map(({ copy }) => (copy.records[0][1]['extendedData'] as { appId: unknown }[]).map((data) => data.appId));
    await applyAnnotate(host, request('Bar'), { kind: 'table', op: { op: 'scaleBar', options: { at: [0, 0, 0], scale: 500, unitsPerMetre: ctx.unitsPerMetre, paperLengthMm: 40 }, followView: null } }, ctx);
    expect(await appIds()).toEqual([[registered()]]);
    await applyAnnotate(host, request('Bar'), { kind: 'table', op: { op: 'scaleBar', options: { at: [0, 0, 0], scale: 250, unitsPerMetre: ctx.unitsPerMetre, paperLengthMm: 40 }, followView: null } }, ctx);
    expect(await appIds()).toEqual([[registered()]]);
  });

  // The shapes of a table stand round zero in their block: a refresh made them at the place the table was first put, so after a
  // conversion to another coordinate system it was drawn hundreds of kilometres away (found 2026-12-15).
  it('keeps the place of a table on its insert, so a refresh leaves one that was moved where it is', async () => {
    const host = surveyHost();
    const far: [number, number, number] = [152_000, 213_000, 0];
    const op = { op: 'coordinates' as const, rows, options: { ...tableOptions, columns: ['name', 'x', 'y'] as ('name' | 'x' | 'y')[], origin: far }, source: { kind: 'points' as const, handles: [] } };
    await applyAnnotate(host, request('Table'), { kind: 'table', op }, context(host));
    const made = holding(host, TABLE_ID)[0] as Insert;
    expect([made.insertPoint.x, made.insertPoint.y]).toEqual([far[0], far[1]]);
    const near = () => inBlocks(host).filter((entity): entity is MText => entity instanceof MText).every((text) => Math.abs(text.insertPoint.x) < 1000 && Math.abs(text.insertPoint.y) < 1000);
    expect(near()).toBe(true);
    // What a move or a conversion does: the insert has another place, the kept options know nothing of it.
    const [{ copy }] = await carrying(host, TABLE_ID);
    (copy.entity as Insert).insertPoint = new XYZ(652_000, 713_000, 0);
    await host.applyEdit(replaceCommand('Move', [copy]).operations, [MODEL_SPACE], 0);
    const sources = { rows: () => [...rows, { name: '3', x: 1, y: 2 }], legend: [], view: () => null };
    await applyAnnotate(host, request('Refresh'), { kind: 'table', op: { op: 'refresh', ids: [] } }, context(host, { sources }));
    const after = holding(host, TABLE_ID)[0] as Insert;
    expect([after.insertPoint.x, after.insertPoint.y]).toEqual([652_000, 713_000]);
    expect(near()).toBe(true);
    // Placed again by the user, it goes to the new place.
    await applyAnnotate(host, request('Table'), { kind: 'table', op: { ...op, options: { ...op.options, origin: [5, 6, 0] } } }, context(host));
    const placed = holding(host, TABLE_ID) as Insert[];
    expect(placed).toHaveLength(1);
    expect([placed[0].insertPoint.x, placed[0].insertPoint.y]).toEqual([5, 6]);
  });

  // A copied sheet, or two sheets made from one template, left two tables on one block: making one again changed both (found 2026-12-15).
  it('gives a table whose block another table shows a block of its own when it is made again, and leaves the other as it was', async () => {
    const host = surveyHost();
    const ctx = context(host);
    const arrow = (view: string) => ({ kind: 'table' as const, op: { op: 'north' as const, options: { at: [0, 0, 0] as [number, number, number], sizeMm: 20, scale: 500, unitsPerMetre: 1, rotation: 0 }, followView: view } });
    await applyAnnotate(host, request('North'), arrow('A1'), ctx);
    await applyAnnotate(host, request('North'), arrow('B2'), ctx);
    const idOf = (entity: unknown): string => String(readKeyValues(entity as Insert, 'MERCATOR_ANNOT').get(TABLE_ID));
    const of = (view: string): Insert => (holding(host, TABLE_ID) as Insert[]).find((insert) => idOf(insert).endsWith(view))!;
    // What a copy of the sheet leaves: the second arrow shows the first one's block.
    const copies = await carrying(host, TABLE_ID);
    const second = copies.find(({ values }) => String(values.get(TABLE_ID)).endsWith('B2'))!.copy;
    (second.entity as Insert).block = of('A1').block;
    await host.applyEdit(replaceCommand('Copy', [second]).operations, [MODEL_SPACE], 0);
    expect(of('B2').block?.handle).toBe(of('A1').block?.handle);
    const shapesOfFirst = of('A1').block!.entities.map((entity) => entity.handle);
    // The view of the second turned: only the second is made again.
    const sources = { rows: () => undefined, legend: [], view: (id: string | null) => (id === 'B2' ? { scale: 500, north: 0.5 } : id === 'A1' ? { scale: 500, north: 0 } : null) };
    await applyAnnotate(host, request('Refresh'), { kind: 'table', op: { op: 'refresh', ids: [] } }, context(host, { sources }));
    expect(of('B2').block?.handle).not.toBe(of('A1').block?.handle);
    expect(of('A1').block!.entities.map((entity) => entity.handle)).toEqual(shapesOfFirst);
    expect(of('B2').block!.entities.length).toBeGreaterThan(0);
  });

  it('makes a legend, and a second one with the same id replaces the first', async () => {
    const host = surveyHost();
    const op = (title: string) => ({ kind: 'table' as const, op: { op: 'legend' as const, items: [{ kind: 'symbol' as const, name: 'Pole', ref: 'POLE' }], at: [0, 0] as [number, number], id: 'legend', textHeightMm: 2.5, title } });
    await applyAnnotate(host, request('Legend'), op('One'), context(host));
    const count = inBlocks(host).length;
    await applyAnnotate(host, request('Legend'), op('Two'), context(host));
    expect(holding(host, TABLE_ID)).toHaveLength(1);
    expect(inBlocks(host)).toHaveLength(count);
    expect(inBlocks(host).some((entity) => entity instanceof MText && entity.value === 'Two')).toBe(true);
  });
});
