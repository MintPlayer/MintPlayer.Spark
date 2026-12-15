import { addEntitiesCommand, Dimension, LwPolyline, LwPolylineVertex, MText, referenceKey, replaceCommand, XY, XYZ, type Command } from '@mintplayer/mercator-cad';
import { dimscaleOf, tableOptionsFromXData, TABLE_OPTIONS_KEY } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { fakeContext } from '../../../../../../../../../libs/mercator/annotate/src/test-support';
import type { SurveyHost } from '../../points/survey-host.testing';
import { scaleChange } from '../../styles/scale-change';
import { boundaryOf } from './annotate-answers';
import { applyAnnotate, carrying, contextOf, LABEL_KEY, TABLE_ID } from './apply-annotate';
import { applyDimension, dimStyleOfDocument } from './apply-dimensions';
import { draft } from './dimension-test-kit';
import { scanDimensions } from './dimension-scan';
import { sheetContext, sheetRequest, sheetWithViews } from './sheet-test-kit';

// A change of the drawing's scale (annotation PRD D1: "When the drawing's scale changes, they change with it"). The model's dimensions,
// labels, legend and scale bar keep their size on paper, so they are twice as large in the drawing at twice the scale; a dimension on a
// sheet stays as it is; one undo takes back all of it. An invented drawing in metres; nothing here is a real survey.

const hex = (handle: number): string => handle.toString(16).toUpperCase();
const documentOf = (host: SurveyHost) => host.view.builder.entities([]).document;

/** A closed polyline of 20 by 15 in the model, as the user draws one. Returns its handle. */
async function boundary(host: SurveyHost, model: string): Promise<string> {
  const document = documentOf(host);
  const polyline = new LwPolyline();
  polyline.vertices = [[0, 0], [20, 0], [20, 15], [0, 15]].map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
  polyline.flags |= 1;
  const owner = document.blockRecords.entries().find((record) => hex(record.handle) === model)!;
  const made: Command = addEntitiesCommand('Draw', [polyline], owner, document.layers.get('0') ?? null, host.view.seed);
  host.placeNew(model, document, [polyline], made.operations);
  await host.applyEdit(made.operations, [model], 0);
  return hex(polyline.handle);
}

/** The text height of each dimension, by the layout it stands on. */
async function dimensionHeights(host: SurveyHost): Promise<Map<string, number>> {
  return new Map(
    (await scanDimensions(host)).map((found) => {
      const texts = ((found.copy.entity as Dimension).block?.entities ?? []).filter((shape): shape is MText => shape instanceof MText);
      return [referenceKey(found.copy.records[0][1]['owner']) ?? '', texts[0]?.height ?? 0];
    }),
  );
}

/** The labels by their key: height and place. */
async function labelsOf(host: SurveyHost): Promise<Map<string, { height: number; at: [number, number] }>> {
  return new Map(
    (await carrying(host, LABEL_KEY)).map(({ copy, values }) => {
      const text = copy.entity as MText;
      return [String(values.get(LABEL_KEY)), { height: text.height, at: [text.insertPoint.x, text.insertPoint.y] }];
    }),
  );
}

/** The height of the legend's title, inside the legend's block. */
const legendTitle = (host: SurveyHost): number =>
  documentOf(host)
    .blockRecords.entries()
    .filter((block) => block.name.startsWith('*U'))
    .flatMap((block) => block.entities)
    .filter((shape): shape is MText => shape instanceof MText && shape.value.includes('Legend'))[0]?.height ?? 0;

/** The scale the model's scale bar keeps in its options. */
async function barScale(host: SurveyHost): Promise<number | null> {
  for (const { values } of await carrying(host, TABLE_ID)) {
    const kept = tableOptionsFromXData(values.get(TABLE_OPTIONS_KEY) as string | undefined);
    if (kept?.kind === 'scaleBar') return kept.options.scale;
  }
  return null;
}

async function drawing() {
  const kit = sheetWithViews(1, 6);
  const { host, owner: sheet } = kit;
  const model = host.view.layoutOwners[0];
  // The test host knows the model space only as a layout: the sheet is one too, so its shapes are found.
  if (!host.view.layoutOwners.includes(sheet)) host.view.layoutOwners.push(sheet);
  const scale = host.view.styles.scale;
  const inModel = contextOf(host, fakeContext(), null, model);
  // A dimension in the model and one on the sheet's bare paper, both of the drawing's current style.
  await applyDimension(host, sheetRequest('Dimension', model), { op: 'create', items: [{ draft: draft(10), style: null, association: null }] }, inModel);
  await applyDimension(host, sheetRequest('Dimension', sheet), { op: 'create', items: [{ draft: draft(40), style: null, association: null }] }, await sheetContext(host, sheet));
  // The labels of a parcel in the model, as the page asks for them: the line as the worker reads it.
  const parcel = await boundary(host, model);
  const line = (await boundaryOf(host, parcel))!;
  const options = { scale, unitsPerMetre: 1, textHeightMm: 2.5, decimals: 2, decimalSeparator: '.', side: 'outside' as const, corners: true, lengths: true };
  await applyAnnotate(host, sheetRequest('Labels', model), { kind: 'label', op: { op: 'make', line, options } }, inModel);
  // A legend and a scale bar in the model.
  await applyAnnotate(host, sheetRequest('Legend', model), { kind: 'table', op: { op: 'legend', items: [], at: [100, 0], id: 'legend', textHeightMm: 2.5, title: 'Legend' } }, inModel);
  await applyAnnotate(host, sheetRequest('Bar', model), { kind: 'table', op: { op: 'scaleBar', options: { at: [200, 0, 0], scale, paperLengthMm: 40 }, followView: null } }, inModel);
  return { host, model, sheet, scale };
}

/** Moves one label by hand (2 m to the right), as a drag does. Returns its key. */
async function moveOneLabel(host: SurveyHost): Promise<string> {
  const [found] = await carrying(host, LABEL_KEY);
  const text = found.copy.entity as MText;
  text.insertPoint = new XYZ(text.insertPoint.x + 2, text.insertPoint.y, 0);
  const made = replaceCommand('Move', [found.copy]);
  await host.applyEdit(made.operations, [], 0);
  return String(found.values.get(LABEL_KEY));
}

describe('a change of the drawing\'s scale (annotation PRD D1)', () => {
  it('keeps the model\'s dimensions, labels, legend and scale bar at their size on paper; a sheet\'s dimension stays; one undo takes back all', async () => {
    const { host, model, sheet, scale } = await drawing();
    const moved = await moveOneLabel(host);
    const style = () => dimStyleOfDocument(documentOf(host), null);
    const before = { dimscale: dimscaleOf(style()), dimensions: await dimensionHeights(host), labels: await labelsOf(host), legend: legendTitle(host), bar: await barScale(host) };
    expect(before.dimensions.get(model)).toBeGreaterThan(0);
    expect(before.labels.size).toBeGreaterThan(0);
    // The title is a little larger than the legend's 2.5 mm text.
    expect(before.legend).toBeGreaterThan((2.5 * scale) / 1000);
    expect(before.bar).toBe(scale);

    await scaleChange(host, { name: 'Scale', scale: scale * 2 });

    // The style's DIMSCALE follows, so the model's dimension text is twice as high in metres: the same millimetres on paper.
    expect(dimscaleOf(style())).toBeCloseTo(before.dimscale * 2, 12);
    // The page is told: its style dialog reads the styles from the snapshot, and a scale change is no edit request that would send it.
    const told = host.posted.filter((message) => message.type === 'annotateSnapshot').at(-1);
    expect(told?.type === 'annotateSnapshot' ? dimscaleOf(told.snapshot.dimStyles.find((one) => one.name === style().name)!.style) : null).toBeCloseTo(before.dimscale * 2, 12);
    const dimensions = await dimensionHeights(host);
    expect(dimensions.get(model)).toBeCloseTo(before.dimensions.get(model)! * 2, 9);
    // A dimension on a sheet is sized on the sheet's paper: it keeps its own DIMSCALE, and its height.
    expect(dimensions.get(sheet)).toBeCloseTo(before.dimensions.get(sheet)!, 9);
    // Every label twice as high; the one moved by hand keeps its place, the others go where the new size puts them.
    const labels = await labelsOf(host);
    expect([...labels.keys()].sort()).toEqual([...before.labels.keys()].sort());
    for (const [key, label] of labels) expect(label.height).toBeCloseTo(before.labels.get(key)!.height * 2, 9);
    expect(labels.get(moved)!.at).toEqual(before.labels.get(moved)!.at);
    expect(legendTitle(host)).toBeCloseTo(before.legend * 2, 9);
    expect(await barScale(host)).toBe(scale * 2);

    // One undo step, as the worker records it: the scale's own command and the remade annotations are one entry.
    await host.applyEdit(host.view.history.last!.inverses, [], 0);
    expect(dimscaleOf(style())).toBeCloseTo(before.dimscale, 12);
    const undone = await dimensionHeights(host);
    expect(undone.get(model)).toBeCloseTo(before.dimensions.get(model)!, 9);
    expect(undone.get(sheet)).toBeCloseTo(before.dimensions.get(sheet)!, 9);
    for (const [key, label] of await labelsOf(host)) expect(label.height).toBeCloseTo(before.labels.get(key)!.height, 9);
    expect(legendTitle(host)).toBeCloseTo(before.legend, 9);
    expect(await barScale(host)).toBe(scale);
  });
});
