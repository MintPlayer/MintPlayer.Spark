import { CadDictionary, CadDocument, fromRecords, Hatch, readDwg, readDxf, readKeyValues, STYLE_APP, toRecords, transformEntity, translation, writeDwg, writeDxf, type RecordObject } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { applyPlaneFill } from './styles';
import { drawingPattern, drawingPatterns, drawingPatternsCommand, familiesOfPlane, PATTERNS_RECORD, planePatternOf, redrawPlane, type DrawingPattern } from './style-patterns';
import { patternPlan, styleItems, type StyleDrawingData, type StyleItem, type StyleShapeData } from './styles-library';

// The patterns of the user's libraries a drawing uses (docs/mercator_library_update_PRD.md D19, S8): kept in its root dictionary,
// and drawn into every plane that names one.

const BY_LAYER = { color: true, lineType: true, lineWeight: true };
const at = (x: number, y: number, role: StyleShapeData['role']): StyleShapeData => ({ handle: '', layer: '3', draft: { kind: 'point', at: [x, y] }, role, byLayer: BY_LAYER });
const line = (x0: number, y0: number, x1: number, y1: number): StyleShapeData => ({ handle: '', layer: '3', draft: { kind: 'line', from: [x0, y0], to: [x1, y1] }, role: null, byLayer: BY_LAYER });

/** A tile of `width` by 2 with a line along its bottom, and half a line across it. */
function library(size: 'world' | 'print', width = 4): { data: StyleDrawingData; item: StyleItem } {
  const data: StyleDrawingData = {
    id: 'styles/1',
    name: 'Survey',
    version: '2',
    layers: [{ handle: '3', name: 'Brick', settings: new Map<string, string>([['kind', 'pattern'], ['size', size]]) }],
    shapes: [at(0, 0, 'hotspot'), at(width, 2, 'hotspot'), line(0, 0, width, 0), line(1, 0, 1, 1)],
  };
  return { data, item: styleItems(data)[0] };
}

const patternOf = (size: 'world' | 'print', width?: number): DrawingPattern => {
  const { data, item } = library(size, width);
  return drawingPattern(item, data, 'Survey$Brick');
};

const ROOT = '1E';
const root = (entries?: RecordObject): readonly [string, RecordObject] => [ROOT, entries ?? { $t: 'CadDictionary', name: 'Root' }];

function planeOf(pattern: DrawingPattern, printScale: number, scale = 1, angle = 0): Hatch {
  const hatch = new Hatch();
  const fill = { kind: 'pattern' as const, pattern: pattern.name, shading: 50 as const, patternScale: scale, patternAngle: angle, color: null, background: null, transparency: null };
  const tables = { pattern: (name: string, at: number, k: number, turn: number) => (name === pattern.name ? planePatternOf(pattern, at, k, turn) : null) };
  expect(applyPlaneFill(hatch, fill, printScale, tables)).toBe(true);
  return hatch;
}

const linesOf = (hatch: Hatch) => hatch.pattern.lines.map((own) => [own.angle, own.basePoint.x, own.basePoint.y, own.offset.x, own.offset.y, ...own.dashLengths]);

const expectLines = (hatch: Hatch, other: Hatch): void => {
  const [own, wanted] = [linesOf(hatch), linesOf(other)];
  expect(own.map((numbers) => numbers.length)).toEqual(wanted.map((numbers) => numbers.length));
  own.flat().forEach((value, i) => expect(value).toBeCloseTo(wanted.flat()[i], 9));
};

describe('the patterns a drawing keeps (D19)', () => {
  it('keeps a pattern with where it came from, in the item\'s own units', () => {
    expect(patternOf('print')).toMatchObject({ name: 'Survey$Brick', source: 'styles/1', layer: '3', version: '2', group: 'Survey', item: 'Brick', size: 'print', width: 4, height: 2 });
  });

  it('reads back what the command wrote, and says there is nothing to do for the same list', () => {
    const patterns = [patternOf('print')];
    const command = drawingPatternsCommand('Plane', [], root(), () => 0x50, patterns)!;
    const records = command.operations.flatMap((operation): [string, RecordObject][] => (operation.op === 'put' ? [[operation.handle, operation.record]] : []));
    expect(drawingPatterns(records, ROOT)).toEqual(patterns);
    const own = records.find(([handle]) => handle === ROOT)!;
    expect(drawingPatternsCommand('Plane', records, own, () => 0x51, patterns)).toBeNull();
  });

  it('keeps none in a drawing without the record, and leaves out what another program made unreadable', () => {
    expect(drawingPatterns([root() as [string, RecordObject]], ROOT)).toEqual([]);
    const broken = { ...patternOf('world'), families: [{ angle: 'north' }] } as unknown as DrawingPattern;
    const command = drawingPatternsCommand('Plane', [], root(), () => 0x50, [broken, patternOf('world')])!;
    const records = command.operations.flatMap((operation): [string, RecordObject][] => (operation.op === 'put' ? [[operation.handle, operation.record]] : []));
    expect(drawingPatterns(records, ROOT)).toEqual([patternOf('world')]);
  });

  it.each([
    ['DXF', (document: CadDocument) => readDxf(writeDxf(document).data).document],
    ['DWG', (document: CadDocument) => readDwg(writeDwg(document).data).document],
  ])('travels with a %s (S8)', (_, through) => {
    const document = new CadDocument();
    document.header.handleSeed = 0x100;
    document.rootDictionary = new CadDictionary();
    document.rootDictionary.handle = 0x50;
    const stored = toRecords(document);
    const patterns = [patternOf('print'), { ...patternOf('world', 3), name: 'Rue de l\'Église$Pavé' }];
    const command = drawingPatternsCommand('Plane', stored.records, ['50', stored.records.get('50')!], () => 0x60, patterns)!;
    for (const operation of command.operations) if (operation.op === 'put') stored.records.set(operation.handle, operation.record);
    const after = through(fromRecords(stored));
    expect(after.rootDictionary!.get(PATTERNS_RECORD)).not.toBeNull();
    expect(drawingPatterns(toRecords(after).records, after.rootDictionary!.handle.toString(16).toUpperCase())).toEqual(patterns);
  });
});

describe('the planes of a pattern (D19)', () => {
  it('a plane says whether its pattern is of print size, so that a new drawing scale finds it', () => {
    const marks = readKeyValues(planeOf(patternOf('print'), 500), STYLE_APP);
    expect([marks.get('size'), marks.get('display'), marks.get('printScale')]).toEqual(['print', 'printed', 500]);
    expect(readKeyValues(planeOf(patternOf('world'), 500), STYLE_APP).get('size')).toBe('world');
  });

  it('draws from what is kept as it does from the library', () => {
    const { item } = library('print');
    const kept = planePatternOf(patternOf('print'), 250, 1, 0).lines;
    const { families } = patternPlan(item, 250);
    expect(kept).toHaveLength(families.length);
    kept.forEach((own, i) => expect(own.dashLengths).toEqual(families[i].dashes));
  });

  it.each(['world', 'print'] as const)('gives a plane the new lines, with its own scale and angle (%s size)', (size) => {
    const [before, after] = [patternOf(size, 4), patternOf(size, 6)];
    const hatch = planeOf(before, 500, 2, 0.3);
    redrawPlane(hatch, after, before, 500);
    expectLines(hatch, planeOf(after, 500, 2, 0.3));
    expect([hatch.patternScale, hatch.patternAngle, hatch.pattern.name]).toEqual([2, 0.3, 'Survey$Brick']);
  });

  it('a plane that was moved took its pattern along, and keeps that place', () => {
    const [before, after] = [patternOf('world', 4), patternOf('world', 6)];
    const [hatch, wanted] = [planeOf(before, 500), planeOf(after, 500)];
    transformEntity(hatch, translation(1.25, 0.5));
    redrawPlane(hatch, after, before, 500);
    transformEntity(wanted, translation(1.25, 0.5));
    expectLines(hatch, wanted);
  });

  it('draws a print-size pattern at the scale the drawing has now', () => {
    const before = patternOf('print', 4);
    const hatch = planeOf(before, 500);
    redrawPlane(hatch, patternOf('print', 6), before, 1000);
    expectLines(hatch, planeOf(patternOf('print', 6), 1000));
    expect(readKeyValues(hatch, STYLE_APP).get('printScale')).toBe(1000);
  });

  it('reads the pattern back from a plane, whatever its scale and angle', () => {
    const pattern = patternOf('world');
    const families = familiesOfPlane(planeOf(pattern, 500, 2.5, 1.1));
    families.forEach((family, i) => {
      const own = pattern.families[i];
      expect(Math.cos(family.angle)).toBeCloseTo(Math.cos(own.angle), 9);
      [...family.origin, ...family.offset, ...family.dashes].forEach((value, n) => expect(value).toBeCloseTo([...own.origin, ...own.offset, ...own.dashes][n], 9));
    });
  });
});
