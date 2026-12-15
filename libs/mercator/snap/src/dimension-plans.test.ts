import { buildDimension, dimensionData, effectiveStyle, referencesFromPicks, OsnapType, type DimensionData, type ShapeGeometry } from '@mintplayer/mercator-annotate';
import { DimensionLinear, XYZ } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { fakeContext, planStyle } from './annotation-drive.testing';
import { cellsToLoad, planFollow, ReferenceIndex, referencedShapes, osnapOfSnap } from './dimension-follow';
import { DIMENSION_EDIT_ROWS, dimensionDataOf, dimensionGripChange, dimensionGripEdit, dimensionGrips, dimensionKindOf } from './dimension-edit';
import { sheetDimStyle } from './annotation-space';
import { applyDimensionChange, baselineDraft, baselineSpacingOf, continueDraft, linearDraft, paperDimStyle, paperMmOf, paperSizesOf, defaultPaperSizes, quickDimensions, storedOfPaperMm } from './dimension-plans';
import { applyTypedMode, typedNumberMarks, typedNumberRows, unsettledRows } from './typed-number-rows';

// The plans of dimensions (annotation PRD D1, D5, D6, D23, D28): paper sizes, changes, following shapes, typed numbers, and the
// dimension entity's grips and rows. Invented drawings in metres at 1:500.

const ctx = fakeContext();

const aligned = (first: [number, number], second: [number, number], at: [number, number], extra: Partial<DimensionData> = {}): DimensionData => {
  const draft = linearDraft('aligned', first, second, at, 0);
  return dimensionData({ ...draft, style: planStyle(), ...extra });
};

describe('sizes on paper (D1)', () => {
  it('draws 2.5 mm at 1:500 as 1.25 m, and reads the millimetres back', () => {
    const style = paperDimStyle(planStyle(), defaultPaperSizes, 500);
    expect(style.dimscale).toBe(500);
    expect(style.dimtxt * style.dimscale).toBeCloseTo(1.25, 12);
    expect(style.dimasz * style.dimscale).toBeCloseTo(1.25, 12);
    expect(paperSizesOf(style).textMm).toBeCloseTo(2.5, 9);
    expect(baselineSpacingOf(style)).toBeCloseTo(3.5, 12);
  });

  it('gives the text the same height on the page at another scale', () => {
    const at250 = paperDimStyle(planStyle(), defaultPaperSizes, 250);
    const result = buildDimension(dimensionData({ ...linearDraft('aligned', [0, 0], [10, 0], [5, 3], 0), style: at250 }), ctx);
    const text = result.entities.find((e) => e.kind === 'mtext');
    expect(text?.kind === 'mtext' ? text.height : 0).toBeCloseTo(0.625, 12);
  });
});

describe('the drafts', () => {
  it('a baseline steps out on the same side, a chain keeps the line', () => {
    const first = linearDraft('aligned', [0, 0], [10, 0], [10, -5], 0);
    const baseline = baselineDraft(first, [25, 0], 3.5);
    expect(baseline.firstPoint).toEqual([0, 0, 0]);
    // Below the points, so further below.
    expect(baseline.definitionPoint[1]).toBeCloseTo(-8.5, 9);
    const chain = continueDraft(first, [25, 0]);
    expect(chain.firstPoint).toEqual([10, 0, 0]);
    expect(chain.definitionPoint[1]).toBeCloseTo(-5, 9);
  });

  it('QDIM leaves arcs out and puts the lines outside an open line on its left', () => {
    const open = { key: 'a', closed: false, vertices: [{ at: [0, 0] as [number, number], bulge: 0.4 }, { at: [10, 0] as [number, number] }, { at: [10, 10] as [number, number] }] };
    const drafts = quickDimensions(open, 2);
    expect(drafts).toHaveLength(1);
    expect(drafts[0].secondPoint).toEqual([10, 10, 0]);
    expect(drafts[0].definitionPoint[0]).toBeCloseTo(8, 9);
  });
});

describe('changes of one dimension', () => {
  const d = aligned([0, 0], [10, 0], [10, 3]);

  it('moves the text and puts it back', () => {
    const moved = applyDimensionChange(d, { kind: 'moveText', at: [2, 8], rotation: 0.5 });
    expect(moved).toMatchObject({ textUserDefined: true, textMiddlePoint: [2, 8, 0], textRotation: 0.5 });
    const back = applyDimensionChange(moved, { kind: 'resetText' });
    expect(back.textUserDefined).toBe(false);
    expect(back.textRotation).toBe(0);
    expect(applyDimensionChange(d, { kind: 'resetText' })).toBe(d);
  });

  it('types a text and takes the measured value back, which also forgets a settled flag', () => {
    const typed = applyDimensionChange({ ...d, typedSettled: true }, { kind: 'text', text: '12,35' });
    expect(typed.text).toBe('12,35');
    const measured = applyDimensionChange(typed, { kind: 'measured' });
    expect(measured.text).toBe('');
    expect(measured.typedSettled).toBeUndefined();
  });

  it('flips one arrow or both, and moves the line with its text', () => {
    expect(applyDimensionChange(d, { kind: 'flipArrows', which: 1 })).toMatchObject({ flipArrow1: true, flipArrow2: false });
    expect(applyDimensionChange(d, { kind: 'flipArrows', which: 'both' })).toMatchObject({ flipArrow1: true, flipArrow2: true });
    const line = applyDimensionChange(d, { kind: 'moveLine', at: [4, 6] });
    expect(line.definitionPoint[1]).toBeCloseTo(6, 9);
    expect(line.textMiddlePoint[1]).toBeCloseTo(d.textMiddlePoint[1] + 3, 9);
  });

  it('measures again after a point moves', () => {
    const longer = applyDimensionChange(d, { kind: 'movePoint', slot: 'secondPoint', at: [20, 0] });
    expect(longer.measurement).toBeCloseTo(20, 9);
  });
});

describe('a dimension follows its shapes (D6)', () => {
  // Two lines, 0,0 to 10,0 and 10,0 to 10,8, and an aligned dimension from the first one\'s start to the second one\'s end.
  const shapes: Record<string, ShapeGeometry> = { a: { kind: 'line', a: [0, 0], b: [10, 0] }, b: { kind: 'line', a: [10, 0], b: [10, 8] } };
  const lookup = { shape: (id: string) => shapes[id] };
  const association = referencesFromPicks(
    [
      { point: [0, 0, 0], osnap: OsnapType.Endpoint, shape: 'a' },
      { point: [10, 8, 0], osnap: OsnapType.Endpoint, shape: 'b' },
    ],
    lookup,
  );
  const d = aligned([0, 0], [10, 8], [3, -3]);

  it('finds the dimensions that refer to a changed shape, in memory and in cells not loaded', () => {
    const index = new ReferenceIndex();
    index.set('d1', association);
    index.set('d2', referencesFromPicks([{ point: [0, 0, 0], osnap: OsnapType.Endpoint, shape: 'zz' }], lookup));
    expect(referencedShapes(association).sort()).toEqual(['a', 'b']);
    expect(index.dependents(['b']).sort()).toEqual(['d1']);
    expect(index.dependents(['q'])).toEqual([]);
    index.remove('d1');
    expect(index.dependents(['a', 'b'])).toEqual([]);
    // Cells hold their own summary in memory; only the cells that name a changed shape are loaded.
    expect(cellsToLoad([{ cell: 0, shapes: new Set(['a']) }, { cell: 1, shapes: new Set(['x']) }, { cell: 2, shapes: new Set(['b', 'y']) }], ['b'])).toEqual([2]);
  });

  it('moves the points, builds the block again, and says what it keeps of the look', () => {
    shapes['b'] = { kind: 'line', a: [10, 0], b: [10, 12] };
    const stored = buildDimension(d, ctx).entities;
    const [plan] = planFollow([{ handle: 'd1', dimension: d, association, stored }], new Set(['b']), lookup, ctx);
    expect(plan.handle).toBe('d1');
    expect(plan.dimension.secondPoint).toEqual([10, 12, 0]);
    expect(plan.dimension.measurement).toBeCloseTo(Math.hypot(10, 12), 9);
    expect(plan.block.entities.length).toBeGreaterThan(0);
    expect(plan.dissociate).toBe(false);
    expect(plan.association.refs[1]?.point).toEqual([10, 12, 0]);
    // The block came from the dimension's own style, so nothing about it looks different.
    expect(plan.looksDifferent).toBe(false);
    shapes['b'] = { kind: 'line', a: [10, 0], b: [10, 8] };
  });

  it('leaves out a dimension that none of the changed shapes touch, and dissociates one whose shapes are gone', () => {
    expect(planFollow([{ handle: 'd1', dimension: d, association }], new Set(['other']), lookup, ctx)).toEqual([]);
    const gone = { shape: () => undefined };
    const [plan] = planFollow([{ handle: 'd1', dimension: d, association }], new Set(['a', 'b']), gone, ctx);
    expect(plan.broken).toEqual([0, 1]);
    expect(plan.dissociate).toBe(true);
  });

  it('turns a snap kind into the osnap type that is stored', () => {
    expect(osnapOfSnap('endpoint')).toBe(OsnapType.Endpoint);
    expect(osnapOfSnap('center')).toBe(OsnapType.Center);
    expect(osnapOfSnap('extension')).toBe(OsnapType.None);
  });
});

describe('typed numbers (D23)', () => {
  const typedOne = (id: string, text: string, length: number, extra: Partial<DimensionData> = {}): DimensionData => aligned([0, 0], [length, 0], [length / 2, 3], { id, text, ...extra });
  const dims = [typedOne('a', '12.35', 12.347), typedOne('b', '15.00', 12), typedOne('c', '20', 20), typedOne('d', '9.5', 12, { typedSettled: true }), typedOne('e', '', 5)];

  it('lists the ones that differ first, the biggest at the top, and marks the ones nobody settled', () => {
    const rows = typedNumberRows(dims);
    expect(rows.map((r) => r.id)).toEqual(['b', 'd', 'a', 'c']);
    expect(rows[0]).toMatchObject({ differs: true, marked: true, settled: false });
    expect(rows[0].difference).toBeCloseTo(3, 9);
    // 12.35 for 12.347 is inside its own rounding; a settled one has no mark either.
    expect(rows.find((r) => r.id === 'a')).toMatchObject({ differs: false, marked: false });
    expect(rows.find((r) => r.id === 'd')).toMatchObject({ differs: true, marked: false, settled: true });
    expect(unsettledRows(rows)).toBe(1);
    expect(typedNumberMarks(rows)).toEqual([{ id: 'b', at: [6, 3], difference: expect.closeTo(3, 9) }]);
  });

  it('settles, unsettles and takes the measured length back, for one row or several', () => {
    const [b, , c] = dims;
    const settled = [b, c].map((d) => applyTypedMode(d, 'settle'));
    expect(settled.every((d) => d.typedSettled === true)).toBe(true);
    expect(unsettledRows(typedNumberRows(settled))).toBe(0);
    expect(applyTypedMode(settled[0], 'unsettle').typedSettled).toBeUndefined();
    const measured = applyTypedMode(b, 'measured');
    expect(measured.text).toBe('');
    expect(typedNumberRows([measured])).toEqual([]);
  });
});

describe('the dimension entity (D5, D23)', () => {
  const linear = (): DimensionLinear => {
    const e = new DimensionLinear();
    e.firstPoint = new XYZ(0, 0, 0);
    e.secondPoint = new XYZ(10, 0, 0);
    e.definitionPoint = new XYZ(10, 3, 0);
    e.textMiddlePoint = new XYZ(5, 3, 0);
    e.measurement = 10;
    return e;
  };

  it('has grips for the text, the line and both points, and each moves what it is', () => {
    const e = linear();
    expect(dimensionKindOf(e)).toBe('linear');
    const grips = dimensionGrips(e);
    expect(grips.map((g) => `${g.kind}${g.index}`)).toEqual(['insert0', 'mid0', 'point1', 'point2']);
    const [text, line, first, second] = grips;
    expect(dimensionGripChange(text, [1, 1])).toEqual({ kind: 'moveText', at: [1, 1] });
    expect(dimensionGripEdit(e, text, [2, 6])).toBe(true);
    expect(e.textMiddlePoint.x).toBe(2);
    expect(e.isTextUserDefinedLocation).toBe(true);
    expect(dimensionGripEdit(e, line, [10, 7])).toBe(true);
    expect(e.definitionPoint.y).toBeCloseTo(7, 9);
    expect(dimensionGripEdit(e, second, [20, 0])).toBe(true);
    expect(e.secondPoint.x).toBe(20);
    expect(e.measurement).toBeCloseTo(20, 9);
    expect(dimensionGripEdit(e, first, [0, 0])).toBe(false);
  });

  it('edits through its panel rows: typed text, the place of the text, flips', () => {
    const e = linear();
    const row = (key: string) => DIMENSION_EDIT_ROWS.find((r) => r.key === key)!;
    expect(row('dimensionText').set?.(e, '12,35', {} as never)).toBe(true);
    expect(e.text).toBe('12,35');
    expect(row('dimensionText').set?.(e, '<>', {} as never)).toBe(true);
    expect(e.text).toBe('');
    expect(row('dimensionTextX').set?.(e, 7, {} as never)).toBe(true);
    expect(e.textMiddlePoint.x).toBe(7);
    expect(e.isTextUserDefinedLocation).toBe(true);
    expect(row('dimensionTextMoved').set?.(e, false, {} as never)).toBe(true);
    expect(e.isTextUserDefinedLocation).toBe(false);
    expect(row('dimensionFlipFirst').set?.(e, true, {} as never)).toBe(true);
    expect(e.flipArrow1).toBe(true);
    expect(row('dimensionText').set?.(e, 5 as never, {} as never)).toBe(false);
  });

  it('reads its plain data, with the overrides the worker gives', () => {
    const e = linear();
    const data = dimensionDataOf(e, { overrides: [[1070, 40], [1040, 50]] });
    expect(data?.kind).toBe('linear');
    expect(data && effectiveStyle(data).dimscale).toBe(50);
  });
});

describe('a style of another program (D1, found by hand 2026-12-15)', () => {
  // ISO-25 as AutoCAD writes it, in a drawing in metres at 1:500: its 2.5 are drawn as 2.5 m, which is 5 mm on paper.
  const iso = { ...planStyle(), dimscale: 1, dimtxt: 2.5, dimasz: 2.5, dimexo: 0.625, dimexe: 1.25, dimdli: 3.75, dimgap: 0.625 };

  it('reads its sizes as they are drawn at the drawing\'s scale, not as if its DIMSCALE were that scale', () => {
    expect(paperSizesOf(iso, 1, 500)).toMatchObject({ textMm: 5, arrowMm: 5, extOffsetMm: 1.25, baselineSpacingMm: 7.5 });
    expect(paperMmOf(2.5, iso, 1, 500)).toBeCloseTo(5, 12);
    // Without a scale: at its own DIMSCALE, as before.
    expect(paperMmOf(2.5, iso, 1)).toBeCloseTo(2500, 9);
    // DIMSCALE 0 is AutoCAD's "fit to the view": 1.
    expect(paperMmOf(2.5, { dimscale: 0 }, 1, 500)).toBeCloseTo(5, 12);
  });

  it('turns millimetres typed in the form back into its own units, and a style made here reads the same with or without the scale', () => {
    expect(storedOfPaperMm(5, iso, 1, 500)).toBeCloseTo(2.5, 12);
    expect(paperMmOf(storedOfPaperMm(3.5, iso, 1000, 250), iso, 1000, 250)).toBeCloseTo(3.5, 12);
    const made = paperDimStyle(planStyle(), defaultPaperSizes, 500);
    expect(paperSizesOf(made, 1, 500)).toEqual(paperSizesOf(made, 1));
    expect(storedOfPaperMm(2.5, made, 1, 500)).toBeCloseTo(made.dimtxt, 12);
  });

  it('keeps on a sheet the size it has in the drawing: 5 mm, where it was 2500 mm', () => {
    const sheet = sheetDimStyle(iso, 1, 1, 1, 500);
    expect(sheet.dimscale).toBe(1);
    expect(sheet.dimtxt).toBeCloseTo(5, 9);
    expect(sheet.dimasz).toBeCloseTo(5, 9);
    // A style made here: its 2.5 mm stay 2.5 mm.
    expect(sheetDimStyle(paperDimStyle(planStyle(), defaultPaperSizes, 500), 1, 1, 1, 500).dimtxt).toBeCloseTo(2.5, 9);
  });
});

describe('a drawing in millimetres (D1)', () => {
  it('draws 2.5 mm on paper at 1:500 as 1250 units, and reads the millimetres back', () => {
    const style = paperDimStyle(planStyle(), defaultPaperSizes, 500, 1000);
    expect(style.dimtxt * style.dimscale).toBeCloseTo(1250, 9);
    expect(style.dimasz * style.dimscale).toBeCloseTo(1250, 9);
    expect(paperSizesOf(style, 1000).textMm).toBeCloseTo(2.5, 9);
    expect(baselineSpacingOf(style)).toBeCloseTo(3500, 6);
    const text = buildDimension(dimensionData({ ...linearDraft('aligned', [0, 0], [10000, 0], [5000, 3000], 0), style }), ctx).entities.find((e) => e.kind === 'mtext');
    expect(text?.kind === 'mtext' ? text.height : 0).toBeCloseTo(1250, 9);
  });

  it('shows the measured length in metres through DIMLFAC and converts it once', () => {
    const style = paperDimStyle(planStyle({ dimlfac: 0.001, dimdec: 2 }), defaultPaperSizes, 500, 1000);
    const d = dimensionData({ ...linearDraft('aligned', [0, 0], [12347, 0], [6000, 3000], 0), style });
    const text = buildDimension(d, ctx).entities.find((e) => e.kind === 'mtext');
    expect(text?.kind === 'mtext' ? text.value : '').toBe('12.35');
  });
});
