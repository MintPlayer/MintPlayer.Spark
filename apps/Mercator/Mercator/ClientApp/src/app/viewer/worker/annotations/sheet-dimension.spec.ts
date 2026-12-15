import { overridesFromCad } from '@mintplayer/mercator-annotate';
import { dimensionOverridesOf, Dimension, MText, readDxf, writeDxf, type Command } from '@mintplayer/mercator-cad';
import { changeViewPlan } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import type { SurveyHost } from '../../points/survey-host.testing';
import { tableOptionsFromXData, TABLE_OPTIONS_KEY } from '@mintplayer/mercator-snap';
import { applyAnnotate, carrying, TABLE_ID } from './apply-annotate';
import { applyDimension } from './apply-dimensions';
import { draft, style as paperStyle500 } from './dimension-test-kit';
import { scanDimensions } from './dimension-scan';
import { copy, must, sheetContext, sheetRequest, sheetWithViews, type SheetKit } from './sheet-test-kit';
import { sheetContextsOf } from './sheet-context';
import { remapCopiedFollowers } from './copied-sheet';
import { viewFollowersInCommand } from './worker-glue';

// Dimensions on a sheet (sheets round): paper sizes, and a number that is the real length of what a view shows, or millimetres on bare paper.
// Invented sheets; the drawing is in metres. Nothing here is a real survey.

/** An aligned dimension of `length` paper units from (x, y), on the sheet. */
const at = (x: number, y: number, length: number) => {
  const base = draft(length) as unknown as Record<string, unknown>;
  const shift = (p: number[]) => [p[0] + x, p[1] + y, 0];
  return { ...base, firstPoint: shift([0, 0]), secondPoint: shift([length, 0]), definitionPoint: shift([length, 2]), textMiddlePoint: shift([length / 2, 2]) } as unknown as ReturnType<typeof draft>;
};

/** The style as a drawing in metres holds it: 2.5 mm of text is 0.0025 units, drawn at dimscale 500. */
const inMetres = { ...paperStyle500, dimtxt: 0.0025, dimasz: 0.0025, dimexo: 0.001, dimexe: 0.0015, dimgap: 0.001 };

async function made(kit: SheetKit, drafts: ReturnType<typeof draft>[]): Promise<void> {
  // The test host knows the model space only as a layout: the sheet is one too, so its shapes are found.
  if (!kit.host.view.layoutOwners.includes(kit.owner)) kit.host.view.layoutOwners.push(kit.owner);
  // The style of the drawing: sizes of paper at 1:500 (2.5 mm text), as the worker finds it.
  const context = { ...(await sheetContext(kit.host, kit.owner)), scale: 500, dimStyle: () => inMetres };
  await applyDimension(kit.host, sheetRequest('Dimension', kit.owner), { op: 'create', items: drafts.map((one) => ({ draft: one, style: null, association: null })) }, context);
}

const numbersOf = async (host: SurveyHost) =>
  (await scanDimensions(host)).map((found) => {
    const entity = found.copy.entity as Dimension;
    const texts = (entity.block?.entities ?? []).filter((shape): shape is MText => shape instanceof MText);
    return {
      factor: overridesFromCad(dimensionOverridesOf(entity, host.view.builder.entities([]).document)).dimlfac,
      text: texts.map((text) => text.value).join(' '),
      height: texts[0]?.height ?? 0,
    };
  });

describe('a dimension on a sheet', () => {
  it('shows the real length of what a view shows, and millimetres on bare paper, with a text of paper size', async () => {
    const kit = sheetWithViews(1, 6);
    const sheet = (await sheetContextsOf(kit.host, kit.owner, false)).get(kit.owner)!;
    const k = sheet.views[0].modelPerPaperUnit;
    // 40 paper mm inside the plan view (frame 10..150 x 10..130); 40 mm on bare paper (below every frame).
    await made(kit, [at(20, 20, 40), at(20, 200, 40)]);
    const [inView, onPaper] = await numbersOf(kit.host);
    expect(inView.factor).toBeCloseTo(k, 12);
    expect(onPaper.factor).toBeCloseTo(1, 12);
    expect(Number.parseFloat(inView.text.replace(',', '.'))).toBeCloseTo(40 * k, 1);
    expect(Number.parseFloat(onPaper.text.replace(',', '.'))).toBeCloseTo(40, 1);
    // The text is a paper size, whatever the scale of the view.
    expect(inView.height).toBeCloseTo(onPaper.height, 9);
    expect(inView.height).toBeCloseTo(2.5, 6);
  });

  it('shows the new real length after the view\'s scale changed, and one undo takes back the view and the number', async () => {
    const kit = sheetWithViews(1, 6);
    await made(kit, [at(20, 20, 40)]);
    await applyAnnotate(kit.host, sheetRequest('Bar', kit.owner), { kind: 'table', op: { op: 'scaleBar', options: { at: [20, 5, 0], scale: 1, paperLengthMm: 40 }, followView: kit.handles[0] } }, await sheetContext(kit.host, kit.owner));
    const bar = () => kit.host.view.builder.entities([]).document.blockRecords.entries().filter((block) => block.name.startsWith('*U')).flatMap((block) => block.entities).filter((shape): shape is MText => shape instanceof MText).map((shape) => shape.value);
    expect(bar()).toContain('10 m');
    const before = (await numbersOf(kit.host))[0];
    const document = copy(kit.host.view.builder.entities([]).document);
    const change = must(changeViewPlan(document, 'A', kit.handles[0], { kind: 'scale', scale: 500 }));
    const whole: Command = await viewFollowersInCommand(kit.host as never, kit.owner, change);
    expect(whole.operations.length).toBeGreaterThan(change.operations.length);
    // One command, as the worker records it: one undo step.
    await kit.host.applyEdit(kit.host.recorded(whole).operations, [kit.owner], 0);
    const after = (await numbersOf(kit.host))[0];
    expect(after.factor).toBeCloseTo(before.factor! * 2, 9);
    expect(Number.parseFloat(after.text.replace(',', '.'))).toBeCloseTo(Number.parseFloat(before.text.replace(',', '.')) * 2, 1);
    // The bar of the view is made again, in the same command: 40 mm at 1:500 is 20 m.
    expect(bar()).toContain('20 m');
    // One step: the inverse takes the factor, the text and the bar back.
    kit.host.view.builder.apply(kit.host.applied.at(-1)!.inverses);
    const undone = (await numbersOf(kit.host))[0];
    expect(undone.factor).toBeCloseTo(before.factor!, 12);
    expect(undone.text).toBe(before.text);
    expect(bar()).toContain('10 m');
    expect(bar()).not.toContain('20 m');
  });

  it('keeps the factor through a DXF round trip, so the number AutoCAD shows is ours', async () => {
    const kit = sheetWithViews(1, 6);
    await made(kit, [at(20, 20, 40)]);
    const [one] = await numbersOf(kit.host);
    const document = copy(kit.host.view.builder.entities([]).document);
    const back = readDxf(writeDxf(document).data).document;
    const dimension = back.blockRecords
      .entries()
      .flatMap((block) => block.entities)
      .find((entity): entity is Dimension => entity instanceof Dimension)!;
    const own = overridesFromCad(dimensionOverridesOf(dimension, back));
    expect(own.dimlfac).toBeCloseTo(one.factor!, 9);
    const texts = (dimension.block?.entities ?? []).filter((shape): shape is MText => shape instanceof MText);
    expect(texts.map((text) => text.value).join(' ')).toBe(one.text);
  });

  it('on a copied sheet, the arrow and the bar follow the copy\'s views, and the dimension finds the copy\'s view by its points', async () => {
    const kit = sheetWithViews(1, 6, true);
    // The pasted copy still names the original's views, as the paste leaves it.
    for (const owner of [kit.owner, kit.ownerB]) kit.host.view.layoutOwners.push(owner);
    const ctxB = await sheetContext(kit.host, kit.ownerB);
    const world = new Map(await sheetContextsOf(kit.host, kit.ownerB, false));
    expect(world.get(kit.ownerB)!.views.map((view) => view.handle)).toEqual(kit.handlesB);
    await applyAnnotate(kit.host, sheetRequest('North', kit.ownerB), { kind: 'table', op: { op: 'north', options: { at: [20, 5, 0], sizeMm: 20, scale: 1 }, followView: kit.handles[0] } }, ctxB);
    const follows = async () => (await carrying(kit.host, TABLE_ID)).map(({ values }) => {
      const kept = tableOptionsFromXData(String(values.get(TABLE_OPTIONS_KEY)));
      return kept !== null && 'followView' in kept ? kept.followView : 'none';
    });
    expect(await follows()).toEqual([kit.handles[0]]);
    await remapCopiedFollowers(kit.host as never, sheetRequest('Copy', kit.ownerB), kit.owner, kit.ownerB);
    expect(await follows()).toEqual([kit.handlesB[0]]);
  });
});
