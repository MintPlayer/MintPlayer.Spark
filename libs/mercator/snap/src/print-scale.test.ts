import { Hatch, Layer, Layout, Line, LineType, PlotFlags, PlotType, readKeyValues, STYLE_APP, writeKeyValues, XYZ, type Draft } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import type { AnnotationSpace } from './annotation-space';
import { paperSizeIn } from './annotation-space';
import { BUILT_IN_PATTERNS, DEFAULT_PLANE_FILL } from './fill-patterns';
import { hasPrintLineType, modelPrintScale, printScaleOf, settleLineTypeScale, sheetLineTypeFactor } from './print-scale';
import { applyPlaneFill } from './styles';
import { mmPerUnitOf } from './view-geometry';
import { insertScale, lineTypePlan, styleItems, type StyleDrawingData, type StyleShapeData } from './styles-library';

// Print spaces round (2026-12-15): a print-size symbol, hatch and line style is `printScale / 1000` units of its space per millimetre of
// paper, where the print scale is the units of the space in one metre of paper. Every number below starts from millimetres on paper.

// The drawing's units in one metre, as `$INSUNITS` gives them: metres 1, millimetres 1000.
const metres: AnnotationSpace = { kind: 'model', scale: 500, unitsPerMetre: 1 };
const millimetres: AnnotationSpace = { kind: 'model', scale: 500, unitsPerMetre: 1000 };
const sheetInMm: AnnotationSpace = { kind: 'sheet', mmPerUnit: 1, viewScale: null };
const sheetInMetres: AnnotationSpace = { kind: 'sheet', mmPerUnit: 1000, viewScale: null };

// Units of each space in one millimetre of paper, written out from the scale and the unit, not from the code under test.
const UNITS_PER_PAPER_MM = { metres: 0.5, millimetres: 500, sheetInMm: 1, sheetInMetres: 0.001 } as const;
const SPACES = [
  ['a drawing in metres', metres, UNITS_PER_PAPER_MM.metres],
  ['a drawing in millimetres', millimetres, UNITS_PER_PAPER_MM.millimetres],
  ['a sheet in millimetres', sheetInMm, UNITS_PER_PAPER_MM.sheetInMm],
  ['a sheet in metres', sheetInMetres, UNITS_PER_PAPER_MM.sheetInMetres],
] as const;

describe('the print scale of a space', () => {
  it('is n for a drawing in metres, n x 1000 for one in millimetres and 1000 / mmPerUnit on a sheet', () => {
    expect(printScaleOf(metres)).toBe(500);
    expect(printScaleOf(millimetres)).toBe(500_000);
    expect(printScaleOf(sheetInMm)).toBe(1000);
    expect(printScaleOf(sheetInMetres)).toBeCloseTo(1, 12);
    expect(modelPrintScale(500, 4)).toBeCloseTo(500_000, 6);
    expect(modelPrintScale(500, 0)).toBe(500);
  });

  it.each(SPACES)('gives %s the paper size the annotations have: printScale / 1000 units a millimetre', (_, space, perMm) => {
    expect(printScaleOf(space) / 1000).toBeCloseTo(perMm, 9);
    expect(paperSizeIn(space, 1)).toBeCloseTo(perMm, 9);
  });
});

describe('a print-size symbol', () => {
  // A symbol 3 mm long on paper: its block is in millimetres, the INSERT scales it.
  const choice = (space: AnnotationSpace) => ({ size: 'print' as const, printScale: printScaleOf(space) });
  const lengthOnPaper = (space: AnnotationSpace): number => (insertScale(choice(space)) * 3) / paperSizeIn(space, 1);

  it('of 3 mm at 1:500 is 1,500 units in a drawing in millimetres', () => {
    expect(insertScale(choice(millimetres))).toBeCloseTo(500, 9);
    expect(insertScale(choice(millimetres)) * 3).toBeCloseTo(1500, 9);
  });

  it('of 3 mm at 1:500 is 1.5 units in a drawing in metres, as it always was', () => {
    expect(insertScale(choice(metres))).toBe(0.5);
    expect(insertScale(choice(metres)) * 3).toBeCloseTo(1.5, 9);
  });

  it('of 3 mm is 3 units on a sheet in millimetres, whatever the drawing\'s scale', () => {
    expect(insertScale(choice(sheetInMm)) * 3).toBeCloseTo(3, 9);
  });

  it.each(SPACES)('is 3 mm on the paper in %s (within 0.01 mm)', (_, space) => {
    expect(Math.abs(lengthOnPaper(space) - 3)).toBeLessThan(0.01);
  });

  it('keeps the user\'s factor', () => {
    expect(insertScale(choice(millimetres), 2) * 3).toBeCloseTo(3000, 9);
    expect(insertScale({ size: 'world', printScale: 500_000 }, 2)).toBe(2);
  });
});

describe('the spacing of a print-size hatch', () => {
  // The first family of the first built-in pattern: its spacing is millimetres on paper.
  const [pattern] = BUILT_IN_PATTERNS;
  const family = pattern.families[0];
  const spacingOn = (space: AnnotationSpace): number => {
    const hatch = new Hatch();
    const fill = { ...DEFAULT_PLANE_FILL, kind: 'pattern' as const, pattern: pattern.name, patternScale: 1, patternAngle: 0 };
    expect(applyPlaneFill(hatch, fill, printScaleOf(space))).toBe(true);
    const [line] = hatch.pattern.lines;
    // The offset is a vector from one line to the next: across the line, the spacing.
    return Math.abs(-Math.sin(line.angle) * line.offset.x + Math.cos(line.angle) * line.offset.y);
  };

  it.each(SPACES)('is its millimetres on the paper in %s (within 0.01 mm)', (_, space, perMm) => {
    expect(Math.abs(spacingOn(space) / perMm - family.spacing)).toBeLessThan(0.01);
  });

  it('is 500 times the millimetres in a drawing in millimetres at 1:500, and as written in metres', () => {
    expect(spacingOn(millimetres)).toBeCloseTo(family.spacing * 500, 6);
    expect(spacingOn(metres)).toBeCloseTo((family.spacing * 500) / 1000, 9);
  });

  it('marks the hatch with the print scale it was written at', () => {
    const hatch = new Hatch();
    applyPlaneFill(hatch, { ...DEFAULT_PLANE_FILL, kind: 'pattern', pattern: pattern.name, patternScale: 1, patternAngle: 0 }, printScaleOf(millimetres));
    const marks = readKeyValues(hatch, STYLE_APP);
    expect(marks.get('printScale')).toBe(500_000);
    expect(marks.get('size')).toBe('print');
  });
});

describe('the dashes of a print-size line style', () => {
  const BY_LAYER = { color: true, lineType: true, lineWeight: true };
  const shape = (draft: Draft, role: StyleShapeData['role'] = null): StyleShapeData => ({ handle: Math.random().toString(16).slice(2), layer: '3', draft, role, byLayer: BY_LAYER });
  // A dash of 5 mm, then a gap of 5 mm, on paper.
  const data: StyleDrawingData = {
    id: 'styles/1',
    name: 'Survey',
    version: 'v1',
    layers: [{ handle: '3', name: 'Dash', settings: new Map<string, string | number | boolean>([['kind', 'lineStyle'], ['size', 'print']]) }],
    shapes: [
      shape({ kind: 'point', at: [0, 0] }, 'hotspot'),
      shape({ kind: 'point', at: [10, 0] }, 'hotspot'),
      shape({ kind: 'line', from: [0, 0], to: [5, 0] }),
    ],
  };
  const [item] = styleItems(data);

  it.each(SPACES)('is 5 mm on the paper in %s (within 0.01 mm)', (_, space, perMm) => {
    const plan = lineTypePlan(item, data, printScaleOf(space));
    expect(Math.abs(plan.elements[0] / perMm - 5)).toBeLessThan(0.01);
    expect(Math.abs(Math.abs(plan.elements[1]) / perMm - 5)).toBeLessThan(0.01);
    expect(plan.data['printScale']).toBe(printScaleOf(space));
  });

  it('is 2,500 units in a drawing in millimetres at 1:500', () => {
    expect(lineTypePlan(item, data, printScaleOf(millimetres)).elements).toEqual([2500, -2500]);
  });
});

describe('the linetype scale of a line on a sheet (group 48)', () => {
  const printLineType = (): LineType => {
    const lineType = new LineType('Survey$Dash');
    writeKeyValues(lineType, STYLE_APP, { size: 'print', printScale: 500_000 });
    return lineType;
  };
  const lineOf = (lineType: LineType | null): Line => {
    const line = new Line();
    line.startPoint = new XYZ(0, 0, 0);
    line.endPoint = new XYZ(10, 0, 0);
    line.lineType = lineType;
    return line;
  };

  it('is the sheet\'s print scale over the model\'s, so the dash is its millimetres on the paper', () => {
    const factor = sheetLineTypeFactor(printScaleOf(sheetInMm), printScaleOf(millimetres));
    expect(factor).toBeCloseTo(0.002, 12);
    // The record is written at the model's print scale: 5 mm are 2,500 units. On the sheet they are 2,500 x factor units = 5 mm.
    expect(Math.abs(2500 * factor - 5)).toBeLessThan(0.01);
  });

  it('is set on a print-size line, and left at 1 for another', () => {
    const own = lineOf(printLineType());
    expect(hasPrintLineType(own)).toBe(true);
    expect(settleLineTypeScale(own, 0.002)).toBe(true);
    expect(own.lineTypeScale).toBeCloseTo(0.002, 12);
    const plain = lineOf(new LineType('DASHED'));
    expect(settleLineTypeScale(plain, 0.002)).toBe(false);
    expect(plain.lineTypeScale).toBe(1);
  });

  it('follows a line style its layer gives, and goes back to 1 when the line takes a world-size one', () => {
    const layer = new Layer('Fence');
    layer.lineType = printLineType();
    const byLayer = lineOf(null);
    byLayer.layer = layer;
    expect(settleLineTypeScale(byLayer, 0.002)).toBe(true);
    byLayer.lineType = new LineType('DASHED');
    expect(settleLineTypeScale(byLayer, 0.002, 0.002)).toBe(true);
    expect(byLayer.lineTypeScale).toBe(1);
  });

  it('is set again when the scale changes, from the old factor to the new one, and leaves a scale the user chose', () => {
    const own = lineOf(printLineType());
    settleLineTypeScale(own, 0.002);
    // 1:500 to 1:1000: the model's print scale doubles, so the factor halves.
    expect(settleLineTypeScale(own, 0.001, 0.002)).toBe(true);
    expect(own.lineTypeScale).toBeCloseTo(0.001, 12);
    own.lineTypeScale = 7;
    expect(settleLineTypeScale(own, 0.0005, 0.001)).toBe(false);
    expect(own.lineTypeScale).toBe(7);
  });
});

// A sheet drawn in metres, as the real A0 files have it: page setup "layout" with a custom scale of 1 mm per 0.001 unit and the flag
// "use the standard scale" off. `sheetOf` reads it, so its millimetres per unit are 1000.
describe('a sheet in metres, read from the file', () => {
  it('has a print scale of 1 and a 3 mm symbol of 0.003 units', () => {
    const layout = new Layout();
    layout.name = 'Blad';
    layout.paperWidth = 1189;
    layout.paperHeight = 841;
    layout.plotType = PlotType.LayoutInformation;
    layout.scaledFit = 16;
    layout.flags &= ~PlotFlags.UseStandardScale;
    layout.numeratorScale = 1;
    layout.denominatorScale = 0.001;
    expect(mmPerUnitOf(layout)).toBeCloseTo(1000, 9);
    const space: AnnotationSpace = { kind: 'sheet', mmPerUnit: mmPerUnitOf(layout), viewScale: null };
    expect(printScaleOf(space)).toBeCloseTo(1, 12);
    expect(insertScale({ size: 'print', printScale: printScaleOf(space) }) * 3).toBeCloseTo(0.003, 12);
  });
});

