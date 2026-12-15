import { Insert, Line, PartEncoder, XYZ, type Entity, type RecordObject } from '@mintplayer/mercator-cad';
import { hasPrintLineType, insertScale, itemIdOf, printScaleOf, settleLineTypeScale, sheetLineTypeFactor, styleItems, type AnnotationSpace } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { MODEL_SPACE, PAPER_SPACE, surveyHostWithSheet, type SurveyHost } from '../points/survey-host.testing';
import { lineStyle, libraryOf, line, symbol } from './library.testing';
import { modelPrintScaleOf } from './print-scale';
import { lineTypeAtPrintScale, retargetPrintSize } from './retarget';
import { updateStyles } from './update-styles';
import { sheetWithViews } from '../worker/annotations/sheet-test-kit';
import { paperMmPerUnitOf } from '../worker/sheet-scene';
import { scaleChange } from './scale-change';
import { applyStyleUses } from './styles-apply';
import { symbolModify } from './symbol-ops';
import type { LibraryUse } from './style-uses';

// Print spaces round (2026-12-15): a print-size symbol and line style is sized by the print scale of the space it goes into, the units of
// that space in one metre of paper: n for a drawing in metres, n x 1000 for one in millimetres, 1000 / mmPerUnit on a sheet. Every number
// is millimetres on paper, with a 0.01 mm tolerance. The page's own choice of the space is `printScaleOf(annotationSpace)`.

const UNITS_IN_A_METRE = { metres: 1, millimetres: 1000 } as const;
// $INSUNITS of a drawing in millimetres (the DXF's 4).
const MILLIMETRES = 4;
const pointLabels = { number: 'Number', height: 'Height', code: 'Code' };

const model = (host: SurveyHost): AnnotationSpace => ({ kind: 'model', scale: host.view.styles.scale, unitsPerMetre: host.view.styles.insUnits === MILLIMETRES ? UNITS_IN_A_METRE.millimetres : UNITS_IN_A_METRE.metres });
const sheet: AnnotationSpace = { kind: 'sheet', mmPerUnit: 1, viewScale: null };

function hostIn(insUnits: number): SurveyHost {
  const host = surveyHostWithSheet();
  host.view.styles.insUnits = insUnits;
  host.view.styles.scale = 500;
  return host;
}

const documentOf = (host: SurveyHost) => host.view.builder.entities([]).document;
const idOf = (use: LibraryUse, name: string): string => itemIdOf(use.drawing, styleItems(use.drawing).find((item) => item.name === name)!);

// A symbol 3 mm long on paper, a dash 5 mm long followed by a gap of 5 mm.
const library = () => libraryOf({}, { Pole: symbol([line(0, 0, 3, 0)], { size: 'print' }), Dash: lineStyle([line(0, 0, 5, 0)], { size: 'print' }) });

/** Places the symbol where the page would: its INSERT scale from the print scale of the space it goes into. */
async function place(host: SurveyHost, use: LibraryUse, owner: string, space: AnnotationSpace, at: readonly [number, number]): Promise<void> {
  const scale = insertScale({ size: 'print', printScale: printScaleOf(space) });
  await symbolModify(host, {
    name: 'Insert',
    owner,
    entities: [],
    op: { op: 'insert', item: idOf(use, 'Pole'), at: [at[0], at[1]], rotation: 0, scale },
    uses: { builtIn: [], library: [use] },
    scale: modelPrintScaleOf(host.view),
    pointLabels,
  });
}

async function insertsIn(host: SurveyHost, owner: string): Promise<Insert[]> {
  const handles = host.view.builder.placesOf(owner, null).map(({ handle }) => ({ handle, cell: null as number | null }));
  return (await host.readShapes(handles, false)).flatMap(({ entity }) => (entity instanceof Insert ? [entity] : []));
}

/** The length of the symbol's line, on the drawing: the block's 3 mm times the INSERT's scale. */
const lengthOf = (insert: Insert): number => {
  const [own] = insert.block!.entities as Line[];
  return Math.hypot(own.endPoint.x - own.startPoint.x, own.endPoint.y - own.startPoint.y) * insert.xScale;
};

const dashesOf = (host: SurveyHost, name: string): number[] => documentOf(host).lineTypes.get(name)!.segments.map(({ length }) => length);

describe('a print-size symbol of 3 mm at 1:500', () => {
  it('is 1,500 units in a drawing in millimetres', async () => {
    const host = hostIn(MILLIMETRES);
    await place(host, library(), MODEL_SPACE, model(host), [0, 0]);
    const [insert] = await insertsIn(host, MODEL_SPACE);
    expect(lengthOf(insert)).toBeCloseTo(1500, 6);
    // On the paper that is 3 mm: a millimetre of paper is 500 units at 1:500 in millimetres.
    expect(Math.abs(lengthOf(insert) / 500 - 3)).toBeLessThan(0.01);
  });

  it('is 1.5 units in a drawing in metres, as before', async () => {
    const host = hostIn(0);
    await place(host, library(), MODEL_SPACE, model(host), [0, 0]);
    const [insert] = await insertsIn(host, MODEL_SPACE);
    expect(insert.xScale).toBe(0.5);
    expect(lengthOf(insert)).toBeCloseTo(1.5, 9);
  });

  it('is 3 units on a sheet in millimetres, whatever the drawing is in', async () => {
    for (const insUnits of [0, MILLIMETRES]) {
      const host = hostIn(insUnits);
      await place(host, library(), PAPER_SPACE, sheet, [0, 0]);
      const [insert] = await insertsIn(host, PAPER_SPACE);
      expect(Math.abs(lengthOf(insert) - 3)).toBeLessThan(0.01);
    }
  });
});

describe('a print-size line style', () => {
  async function taken(host: SurveyHost, use: LibraryUse): Promise<void> {
    const { command } = applyStyleUses(host, 'Copy', { builtIn: [], library: [use] }, modelPrintScaleOf(host.view));
    await host.applyEdit(command.operations, [], 0);
  }

  it('has a dash of 2,500 units for 5 mm at 1:500 in a drawing in millimetres, and 2.5 in one in metres', async () => {
    const millimetres = hostIn(MILLIMETRES);
    await taken(millimetres, library());
    expect(dashesOf(millimetres, 'Survey$Dash')).toEqual([2500, -2500]);
    expect(Math.abs(dashesOf(millimetres, 'Survey$Dash')[0] / 500 - 5)).toBeLessThan(0.01);
    const metres = hostIn(0);
    await taken(metres, library());
    expect(dashesOf(metres, 'Survey$Dash')).toEqual([2.5, -2.5]);
  });

  it('is drawn 5 mm long on a sheet in millimetres: the line there has the linetype scale of the sheet over the model', async () => {
    const host = hostIn(MILLIMETRES);
    await taken(host, library());
    const own = new Line();
    own.lineType = documentOf(host).lineTypes.get('Survey$Dash')!;
    expect(hasPrintLineType(own)).toBe(true);
    const factor = sheetLineTypeFactor(printScaleOf(sheet), modelPrintScaleOf(host.view));
    expect(settleLineTypeScale(own, factor)).toBe(true);
    // The record's dash (2,500 units) times the line's own factor, in units of the sheet: 5 mm.
    expect(Math.abs(dashesOf(host, 'Survey$Dash')[0] * own.lineTypeScale - 5)).toBeLessThan(0.01);
  });

  it('pasted from a drawing in metres into one in millimetres, is written at the print scale of the drawing it goes into', async () => {
    const metres = hostIn(0);
    await taken(metres, library());
    const [, record] = [...metres.view.styleRecords].find(([, row]) => row.$t === 'LineType' && row['name'] === 'Survey$Dash')!;
    const appIds = metres.view.styles.appIds;
    // 1:500 in millimetres is 500,000 units in a metre of paper: the dash of 5 mm is 2,500 units there.
    const pasted = lineTypeAtPrintScale(record, 500 * UNITS_IN_A_METRE.millimetres, appIds);
    const lengths = (pasted['segments'] as RecordObject[]).map((segment) => segment['length']);
    expect(lengths).toEqual([2500, -2500]);
    expect(Math.abs((lengths[0] as number) / 500 - 5)).toBeLessThan(0.01);
    // Into a drawing at its own scale, and a style that is not print-size, it comes back as it was.
    expect(lineTypeAtPrintScale(record, 500, appIds)).toBe(record);
    const plain = { ...record, extendedData: [] } as RecordObject;
    expect(lineTypeAtPrintScale(plain, 500 * UNITS_IN_A_METRE.millimetres, appIds)).toBe(plain);
  });
});

describe('a change of the scale with a symbol in the model and one on a sheet', () => {
  async function drawn(host: SurveyHost, owner: string, entity: Entity): Promise<void> {
    const handle = host.view.seed.take();
    entity.handle = handle;
    entity.layer = documentOf(host).layers.get('0')!;
    const operations = new PartEncoder().entity(entity, handle).map(([own, record]) => ({ op: 'put' as const, handle: own, record: { ...record, owner: { $h: owner } } as RecordObject }));
    host.placeNew(owner, documentOf(host), [entity], operations);
    await host.applyEdit(operations, [], 0);
  }

  async function setup(): Promise<{ host: SurveyHost }> {
    const host = hostIn(MILLIMETRES);
    const use = library();
    await place(host, use, MODEL_SPACE, model(host), [0, 0]);
    await place(host, use, PAPER_SPACE, sheet, [5, 5]);
    // A line on the sheet in the print-size line style, with the linetype scale that draws it at the sheet's size.
    const { command } = applyStyleUses(host, 'Copy', { builtIn: [], library: [use] }, modelPrintScaleOf(host.view));
    await host.applyEdit(command.operations, [], 0);
    const own = new Line();
    own.startPoint = new XYZ(0, 0, 0);
    own.endPoint = new XYZ(50, 0, 0);
    own.lineType = documentOf(host).lineTypes.get('Survey$Dash')!;
    own.lineTypeScale = sheetLineTypeFactor(printScaleOf(sheet), modelPrintScaleOf(host.view));
    await drawn(host, PAPER_SPACE, own);
    return { host };
  }

  const sheetLine = async (host: SurveyHost): Promise<Line> => {
    const handles = host.view.builder.placesOf(PAPER_SPACE, null).map(({ handle }) => ({ handle, cell: null as number | null }));
    return (await host.readShapes(handles, false)).map(({ entity }) => entity).find((entity): entity is Line => entity instanceof Line)!;
  };
  const state = async (host: SurveyHost) => ({
    model: (await insertsIn(host, MODEL_SPACE)).map(lengthOf),
    sheet: (await insertsIn(host, PAPER_SPACE)).map(lengthOf),
    dash: dashesOf(host, 'Survey$Dash'),
    factor: (await sheetLine(host)).lineTypeScale,
  });

  it('follows in the model only; the sheet stays as it was; one undo takes both back', async () => {
    const { host } = await setup();
    const before = await state(host);
    expect(before.model[0]).toBeCloseTo(1500, 6);
    expect(before.sheet[0]).toBeCloseTo(3, 9);
    expect(before.factor).toBeCloseTo(0.002, 12);

    await scaleChange(host, { name: 'Scale', scale: 1000 });
    const after = await state(host);
    // 3 mm at 1:1000 in millimetres: 3,000 units; on the sheet 3 mm are still 3 units.
    expect(after.model[0]).toBeCloseTo(3000, 6);
    expect(after.sheet[0]).toBeCloseTo(3, 9);
    // The dash was 5 mm at 1:500 and is 5 mm at 1:1000: 5,000 units, and the sheet's line has half its factor, so it is still 5 mm.
    expect(after.dash).toEqual([5000, -5000]);
    expect(after.factor).toBeCloseTo(0.001, 12);
    expect(Math.abs(after.dash[0] * after.factor - 5)).toBeLessThan(0.01);

    // One undo step: its inverses bring the symbol of the model, the dash and the sheet's factor back together.
    await host.applyEdit(host.view.history.last!.inverses, [], 0);
    const undone = await state(host);
    expect(undone.model[0]).toBeCloseTo(1500, 6);
    expect(undone.sheet[0]).toBeCloseTo(3, 9);
    expect(undone.dash).toEqual([2500, -2500]);
    expect(undone.factor).toBeCloseTo(0.002, 12);
  });
});

describe('update from library, a symbol that goes from real size to print size', () => {
  it('takes the print scale of its own space in each copy: the model\'s in the model, the sheet\'s on a sheet', async () => {
    const host = hostIn(MILLIMETRES);
    const old = libraryOf({}, { Pole: symbol([line(0, 0, 3, 0)]) });
    // Placed at real size (an INSERT scale of 1) in the model and on the sheet.
    for (const owner of [MODEL_SPACE, PAPER_SPACE]) {
      await symbolModify(host, { name: 'Insert', owner, entities: [], op: { op: 'insert', item: idOf(old, 'Pole'), at: [0, 0], rotation: 0, scale: 1 }, uses: { builtIn: [], library: [old] }, scale: modelPrintScaleOf(host.view), pointLabels });
    }
    const now = libraryOf({ version: '3' }, { Pole: symbol([line(0, 0, 3, 0)], { size: 'print' }) });
    await updateStyles(host, { name: 'Update', updates: [{ copy: 'Survey$Pole', kind: 'symbol', drawing: now.drawing.id, layer: styleItems(now.drawing)[0].layer }], library: [now] });
    const [inModel] = await insertsIn(host, MODEL_SPACE);
    const [onSheet] = await insertsIn(host, PAPER_SPACE);
    // 3 mm on the paper in each: 1,500 units at 1:500 in millimetres, and 3 units on a sheet in millimetres.
    expect(Math.abs(lengthOf(inModel) / 500 - 3)).toBeLessThan(0.01);
    expect(Math.abs(lengthOf(onSheet) - 3)).toBeLessThan(0.01);
  });
});

describe('a print-size shape that goes into another space', () => {
  it('a symbol takes the print scale of the space it lands in, there and back', async () => {
    const host = hostIn(MILLIMETRES);
    await place(host, library(), MODEL_SPACE, model(host), [0, 0]);
    const [insert] = await insertsIn(host, MODEL_SPACE);
    const [modelP, sheetP] = [printScaleOf(model(host)), printScaleOf(sheet)];
    expect(retargetPrintSize(insert, modelP, sheetP, modelP)).toBe(true);
    expect(Math.abs(lengthOf(insert) - 3)).toBeLessThan(0.01);
    retargetPrintSize(insert, sheetP, modelP, modelP);
    expect(Math.abs(lengthOf(insert) / 500 - 3)).toBeLessThan(0.01);
  });

  it('a line with a print-size line style gets the linetype scale of the sheet, and 1 back in the model', async () => {
    const host = hostIn(MILLIMETRES);
    const use = library();
    const { command } = applyStyleUses(host, 'Copy', { builtIn: [], library: [use] }, modelPrintScaleOf(host.view));
    await host.applyEdit(command.operations, [], 0);
    const own = new Line();
    own.lineType = documentOf(host).lineTypes.get('Survey$Dash')!;
    const [modelP, sheetP] = [printScaleOf(model(host)), printScaleOf(sheet)];
    expect(retargetPrintSize(own, modelP, sheetP, modelP)).toBe(true);
    expect(Math.abs(2500 * own.lineTypeScale - 5)).toBeLessThan(0.01);
    expect(retargetPrintSize(own, sheetP, modelP, modelP)).toBe(true);
    expect(own.lineTypeScale).toBe(1);
  });

  it('leaves a shape that is not print-size as it is', () => {
    const own = new Line();
    expect(retargetPrintSize(own, 500_000, 1000, 500_000)).toBe(false);
    expect(own.lineTypeScale).toBe(1);
  });
});

// A sheet drawn in metres, as a file has it: its page setup plots 1 mm of paper per 0.001 unit.
describe('a sheet in metres, read from a file', () => {
  it('has a symbol of 3 mm that is 0.003 units long', () => {
    const { host, owner } = sheetWithViews(1000, 6);
    const mmPerUnit = paperMmPerUnitOf(documentOf(host), owner);
    expect(mmPerUnit).toBe(1000);
    const space: AnnotationSpace = { kind: 'sheet', mmPerUnit, viewScale: null };
    expect(insertScale({ size: 'print', printScale: printScaleOf(space) }) * 3).toBeCloseTo(0.003, 12);
  });
});
