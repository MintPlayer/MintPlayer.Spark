import type { Draft } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import {
  applyItems,
  itemReasonKey,
  lineTypePlan,
  patternPlan,
  patternPlanLines,
  planItem,
  staleItems,
  styleItems,
  symbolPlan,
  type StyleDrawingData,
  type StyleItem,
  type StyleShapeData,
  type TargetDefinition,
} from './styles-library';

// The items of a style drawing and what they become in a drawing that uses them (styles PRD D23, D24, D25).

const BY_LAYER = { color: true, lineType: true, lineWeight: true };
let counter = 0;
const shape = (layer: string, draft: Draft, role: StyleShapeData['role'] = null, byLayer = BY_LAYER): StyleShapeData => ({ handle: (++counter).toString(16), layer, draft, role, byLayer });
const hotspot = (layer: string, x: number, y: number) => shape(layer, { kind: 'point', at: [x, y] }, 'hotspot');
const snap = (layer: string, x: number, y: number) => shape(layer, { kind: 'point', at: [x, y] }, 'snap');
const line = (layer: string, x0: number, y0: number, x1: number, y1: number, byLayer = BY_LAYER) => shape(layer, { kind: 'line', from: [x0, y0], to: [x1, y1] }, null, byLayer);
const dot = (layer: string, x: number, y: number) => shape(layer, { kind: 'point', at: [x, y] });

const layer = (handle: string, name: string, settings: Record<string, string | number | boolean>) => ({ handle, name, settings: new Map(Object.entries(settings)) });

function drawing(layers: StyleDrawingData['layers'], shapes: StyleShapeData[], version = 'v1'): StyleDrawingData {
  return { id: 'styles/1', name: 'Survey', version, layers, shapes };
}

const itemOf = (data: StyleDrawingData, name: string): StyleItem => styleItems(data).find((item) => item.name === name)!;

describe('the items of a style drawing (D23)', () => {
  it('takes a layer with a kind as an item, named group$name, and leaves layer 0 and a layer without a kind out', () => {
    const data = drawing(
      [layer('1', '0', { kind: 'symbol' }), layer('2', 'Scratch', {}), layer('3', 'Manhole', { kind: 'symbol', size: 'world', display: 'printedMin', rotatable: true, north: true })],
      [hotspot('3', 0, 0), line('3', -1, 0, 1, 0)],
    );
    const items = styleItems(data);
    expect(items.map((item) => item.key)).toEqual(['Survey$Manhole']);
    expect(items[0]).toMatchObject({ group: 'Survey', name: 'Manhole', kind: 'symbol', size: 'world', display: 'printedMin', rotatable: true, north: true, invalid: null });
  });

  it('defaults to world size, as printed, not rotatable, not north', () => {
    const data = drawing([layer('3', 'Tree', { kind: 'symbol' })], [hotspot('3', 0, 0), line('3', 0, 0, 1, 0)]);
    expect(itemOf(data, 'Tree')).toMatchObject({ size: 'world', display: 'printed', rotatable: false, north: false });
  });

  it('ignores a kind it does not know', () => {
    expect(styleItems(drawing([layer('3', 'X', { kind: 'bogus' })], []))).toEqual([]);
  });

  it('collects hotspots and snap points apart from the shapes', () => {
    const data = drawing([layer('3', 'Pole', { kind: 'symbol' })], [hotspot('3', 1, 1), snap('3', 2, 1), snap('3', 1, 2), line('3', 0, 0, 1, 1), line('9', 5, 5, 6, 6)]);
    const item = itemOf(data, 'Pole');
    expect(item.hotspots).toEqual([[1, 1]]);
    expect(item.snapPoints).toEqual([[2, 1], [1, 2]]);
    expect(item.shapes).toHaveLength(1);
  });
});

describe('validation, with a reason key (D23)', () => {
  const symbol = (shapes: StyleShapeData[]) => itemOf(drawing([layer('3', 'S', { kind: 'symbol' })], shapes), 'S').invalid;
  it('a symbol needs exactly one hotspot', () => {
    expect(symbol([line('3', 0, 0, 1, 0)])).toBe('noHotspot');
    expect(symbol([hotspot('3', 0, 0), hotspot('3', 1, 0), line('3', 0, 0, 1, 0)])).toBe('manyHotspots');
    expect(symbol([hotspot('3', 0, 0), line('3', 0, 0, 1, 0)])).toBeNull();
  });

  it('a symbol with a hotspot and nothing else is empty', () => {
    expect(symbol([hotspot('3', 0, 0)])).toBe('empty');
  });

  const lineStyle = (shapes: StyleShapeData[]) => itemOf(drawing([layer('3', 'L', { kind: 'lineStyle' })], shapes), 'L').invalid;
  it('a line style needs exactly two hotspots, apart', () => {
    expect(lineStyle([hotspot('3', 0, 0)])).toBe('lineHotspots');
    expect(lineStyle([hotspot('3', 0, 0), hotspot('3', 1, 0), hotspot('3', 2, 0)])).toBe('lineHotspots');
    expect(lineStyle([hotspot('3', 1, 1), hotspot('3', 1, 1)])).toBe('lineLength');
    expect(lineStyle([hotspot('3', 0, 0), hotspot('3', 10, 0), line('3', 0, 0, 4, 0)])).toBeNull();
  });

  it('a line style holds at most 12 elements', () => {
    const dashes = Array.from({ length: 7 }, (_, i) => line('3', i * 2, 0, i * 2 + 1, 0));
    expect(lineStyle([hotspot('3', 0, 0), hotspot('3', 14, 0), ...dashes])).toBe('lineElements');
  });

  const pattern = (shapes: StyleShapeData[]) => itemOf(drawing([layer('3', 'P', { kind: 'pattern' })], shapes), 'P').invalid;
  it('a pattern needs exactly two hotspots on opposite corners of a rectangle of non-zero size', () => {
    expect(pattern([hotspot('3', 0, 0)])).toBe('patternHotspots');
    expect(pattern([hotspot('3', 0, 0), hotspot('3', 10, 0)])).toBe('patternSize');
    expect(pattern([hotspot('3', 0, 0), hotspot('3', 0, 10)])).toBe('patternSize');
    expect(pattern([hotspot('3', 0, 0), hotspot('3', 10, 10), line('3', 0, 5, 10, 5)])).toBeNull();
    expect(pattern([hotspot('3', 10, 10), hotspot('3', 0, 0), line('3', 0, 5, 10, 5)])).toBeNull();
  });

  it('names a translation key for each reason', () => {
    expect(itemReasonKey('noHotspot')).toBe('styleItem.reason.noHotspot');
  });
});

describe('a symbol becomes a BLOCK (D24)', () => {
  const data = drawing(
    [layer('3', 'Manhole', { kind: 'symbol', size: 'print', rotatable: true })],
    [
      hotspot('3', 5, 5),
      snap('3', 6, 5),
      line('3', 4, 5, 6, 5),
      line('3', 5, 4, 5, 6, { color: false, lineType: true, lineWeight: true }),
    ],
  );

  it('takes the hotspot as base point, keeps the snap points as snap POINTs and leaves the hotspot out', () => {
    const plan = symbolPlan(itemOf(data, 'Manhole'), data);
    expect(plan).toMatchObject({ name: 'Survey$Manhole', base: [5, 5], snapPoints: [[6, 5]] });
    expect(plan.shapes.map((s) => s.draft.kind)).toEqual(['line', 'line']);
  });

  it('turns ByLayer colour, linetype and lineweight into ByBlock, and keeps what is set', () => {
    const plan = symbolPlan(itemOf(data, 'Manhole'), data);
    expect(plan.shapes[0].byBlock).toEqual({ color: true, lineType: true, lineWeight: true });
    expect(plan.shapes[1].byBlock).toEqual({ color: false, lineType: true, lineWeight: true });
  });

  it('carries its source on the BLOCK record (D25)', () => {
    const plan = symbolPlan(itemOf(data, 'Manhole'), data);
    expect(plan.data).toEqual({ source: 'styles/1', layer: '3', version: 'v1', kind: 'symbol', size: 'print', display: 'printed', rotatable: true, north: false });
  });
});

describe('a line style becomes an LTYPE (D24)', () => {
  const style = (shapes: StyleShapeData[], settings: Record<string, string | number | boolean> = {}) => {
    const data = drawing([layer('3', 'Dash', { kind: 'lineStyle', ...settings })], [hotspot('3', 0, 0), hotspot('3', 10, 0), ...shapes]);
    return { data, item: itemOf(data, 'Dash') };
  };
  const sum = (elements: readonly number[]) => elements.reduce((total, e) => total + Math.abs(e), 0);

  it('makes dashes of the lines on the line between the hotspots, and gaps between them', () => {
    const { data, item } = style([line('3', 0, 0, 4, 0)]);
    const plan = lineTypePlan(item, data, 500);
    expect(plan.elements).toEqual([4, -6]);
    expect(plan.name).toBe('Survey$Dash');
    expect(plan.shape).toBeNull();
  });

  it('starts with a gap where the first dash starts late, and merges overlapping lines', () => {
    const { data, item } = style([line('3', 1, 0, 3, 0), line('3', 2, 0, 5, 0), line('3', 7, 0, 8, 0)]);
    expect(lineTypePlan(item, data, 500).elements).toEqual([-1, 4, -2, 1, -2]);
  });

  it('makes a dot of a POINT on the line, and the period always adds up to the length', () => {
    const { data, item } = style([line('3', 0, 0, 4, 0), dot('3', 7, 0)]);
    const plan = lineTypePlan(item, data, 500);
    expect(plan.elements).toEqual([4, -3, 0, -3]);
    expect(sum(plan.elements)).toBeCloseTo(plan.length, 12);
    expect(plan.length).toBe(10);
  });

  it('works along a slanted line between the hotspots', () => {
    const data = drawing([layer('3', 'Dash', { kind: 'lineStyle' })], [hotspot('3', 0, 0), hotspot('3', 6, 8), line('3', 0, 0, 3, 4)]);
    expect(lineTypePlan(itemOf(data, 'Dash'), data, 500).elements).toEqual([5, -5]);
  });

  it('puts what is off the line into the <name>$LT block of one period, along +X from the origin', () => {
    const data = drawing(
      [layer('3', 'Fence', { kind: 'lineStyle' })],
      [hotspot('3', 0, 5), hotspot('3', 0, 15), line('3', 0, 5, 0, 15), line('3', -1, 9, 1, 11)],
    );
    const plan = lineTypePlan(itemOf(data, 'Fence'), data, 500);
    expect(plan.elements).toEqual([10]);
    expect(plan.shape?.name).toBe('Survey$Fence$LT');
    expect(plan.data['shape']).toBe('Survey$Fence$LT');
    const cross = plan.shape!.shapes[0].draft;
    expect(cross.kind).toBe('line');
    if (cross.kind === 'line') {
      // (-1, 9) and (1, 11) relative to the first hotspot, turned from +Y onto +X.
      expect(cross.from[0]).toBeCloseTo(4);
      expect(cross.from[1]).toBeCloseTo(1);
      expect(cross.to[0]).toBeCloseTo(6);
      expect(cross.to[1]).toBeCloseTo(-1);
    }
  });

  it('writes a print-size line style at the drawing scale, with printScale on its record (mm on paper)', () => {
    const data = drawing([layer('3', 'Dash', { kind: 'lineStyle', size: 'print' })], [hotspot('3', 0, 0), hotspot('3', 10, 0), line('3', 0, 0, 4, 0)]);
    const plan = lineTypePlan(itemOf(data, 'Dash'), data, 500);
    expect(plan.elements).toEqual([2, -3]);
    expect(plan.length).toBe(5);
    expect(plan.data['printScale']).toBe(500);
  });

  it('keeps a real-world one as it is, with no printScale', () => {
    const { data, item } = style([line('3', 0, 0, 4, 0)]);
    expect(lineTypePlan(item, data, 500).data['printScale']).toBeUndefined();
  });
});

describe('a pattern becomes a HATCH pattern (D24)', () => {
  const tile = (shapes: StyleShapeData[], settings: Record<string, string | number | boolean> = {}) => {
    const data = drawing([layer('3', 'Hatch', { kind: 'pattern', ...settings })], [hotspot('3', 2, 3), hotspot('3', 12, 13), ...shapes]);
    return { data, item: itemOf(data, 'Hatch') };
  };

  it('makes a family of a line across the tile: spacing from the tile', () => {
    const { data, item } = tile([line('3', 2, 8, 12, 8)]);
    const plan = patternPlan(item, data, 500);
    expect(plan.width).toBe(10);
    expect(plan.height).toBe(10);
    expect(plan.families).toHaveLength(1);
    const [family] = plan.families;
    expect(family.angle).toBeCloseTo(0);
    expect(family.origin).toEqual([0, 5]);
    expect(family.offset[0]).toBeCloseTo(0);
    expect(Math.abs(family.offset[1])).toBeCloseTo(10);
    expect(family.dashes).toEqual([]);
    expect(plan.approximate).toBe(false);
  });

  it('dashes a line shorter than the tile', () => {
    const { data, item } = tile([line('3', 2, 8, 6, 8)]);
    expect(patternPlan(item, data, 500).families[0].dashes).toEqual([4, -6]);
  });

  it('gives a plane its lines, scaled and turned as the Plane tab says (D34)', () => {
    const { data, item } = tile([line('3', 2, 8, 6, 8)]);
    const plan = patternPlan(item, data, 500);
    const [line0] = patternPlanLines(plan, 2, Math.PI / 2);
    expect(line0.angle).toBeCloseTo(Math.PI / 2);
    // The family's offset is along the line, then across it: turned with the line, it is a vector of the world.
    const across = plan.families[0].offset[1] * 2;
    expect(line0.offset.x).toBeCloseTo(-across);
    expect(line0.offset.y).toBeCloseTo(0);
    // The origin turns about the drawing's origin, with the pattern.
    expect(line0.basePoint.x).toBeCloseTo(-plan.families[0].origin[1] * 2);
    expect(line0.basePoint.y).toBeCloseTo(plan.families[0].origin[0] * 2);
    expect(line0.dashLengths).toEqual([8, -12]);
  });

  it('runs a vertical line along the tile’s height', () => {
    const { data, item } = tile([line('3', 5, 3, 5, 7)]);
    const [family] = patternPlan(item, data, 500).families;
    expect(family.angle).toBeCloseTo(Math.PI / 2);
    expect(family.dashes).toEqual([4, -6]);
    expect(Math.abs(family.offset[1])).toBeCloseTo(10);
  });

  it('makes a diagonal from corner to corner a continuous line at 45°, spaced by the tile’s area over its length', () => {
    const { data, item } = tile([line('3', 2, 3, 12, 13)]);
    const [family] = patternPlan(item, data, 500).families;
    expect(family.angle).toBeCloseTo(Math.PI / 4);
    expect(family.dashes).toEqual([]);
    expect(Math.hypot(family.offset[0], family.offset[1])).toBeCloseTo(10, 6);
    expect(family.offset[1]).toBeGreaterThan(0);
  });

  it('turns an arc into chords, as a pattern holds lines only, and says it approximated', () => {
    const arc = shape('3', { kind: 'arc', center: [2, 3], radius: 8, start: 0, end: Math.PI / 2 });
    const { data, item } = tile([arc]);
    const plan = patternPlan(item, data, 500);
    expect(plan.families.length).toBeGreaterThanOrEqual(6);
    expect(plan.chords).toBe(plan.families.length);
    expect(plan.approximate).toBe(true);
  });

  it('writes a print-size pattern at the drawing scale, with printScale', () => {
    const { data, item } = tile([line('3', 2, 8, 12, 8)], { size: 'print' });
    const plan = patternPlan(item, data, 500);
    expect(plan.width).toBe(5);
    expect(plan.data['printScale']).toBe(500);
  });
});

describe('planning an item', () => {
  it('plans each kind', () => {
    const data = drawing(
      [layer('1', 'S', { kind: 'symbol' }), layer('2', 'L', { kind: 'lineStyle' }), layer('3', 'P', { kind: 'pattern' })],
      [hotspot('1', 0, 0), line('1', 0, 0, 1, 0), hotspot('2', 0, 0), hotspot('2', 4, 0), line('2', 0, 0, 2, 0), hotspot('3', 0, 0), hotspot('3', 4, 4), line('3', 0, 2, 4, 2)],
    );
    expect(styleItems(data).map((item) => planItem(item, data, 500).kind)).toEqual(['symbol', 'lineStyle', 'pattern']);
  });

  it('refuses an item that is not valid', () => {
    const data = drawing([layer('1', 'S', { kind: 'symbol' })], [line('1', 0, 0, 1, 0)]);
    expect(() => planItem(itemOf(data, 'S'), data, 500)).toThrow(/noHotspot/);
  });
});

describe('copy on use, and update from the library (D25)', () => {
  const data = (version: string) =>
    drawing([layer('3', 'Manhole', { kind: 'symbol' })], [hotspot('3', 0, 0), line('3', 0, 0, 1, 0)], version);
  const source = (version: string) => ({ source: 'styles/1', layer: '3', version });

  it('adds the item the drawing lacks, under the name group$name', () => {
    const d = data('v1');
    const result = applyItems([itemOf(d, 'Manhole')], d, [], 500);
    expect(result.names.get('Survey$Manhole')).toBe('Survey$Manhole');
    expect(result.add.map((plan) => plan.kind)).toEqual(['symbol']);
    expect(result.replace).toEqual([]);
  });

  it('adds nothing when the drawing has the item from the same source and version', () => {
    const d = data('v1');
    const target: TargetDefinition[] = [{ name: 'Survey$Manhole', source: source('v1') }];
    const result = applyItems([itemOf(d, 'Manhole')], d, target, 500);
    expect(result.add).toEqual([]);
    expect(result.names.get('Survey$Manhole')).toBe('Survey$Manhole');
  });

  it('never replaces an older copy by itself: it uses it', () => {
    const d = data('v2');
    const target: TargetDefinition[] = [{ name: 'Survey$Manhole', source: source('v1') }];
    const result = applyItems([itemOf(d, 'Manhole')], d, target, 500);
    expect(result.add).toEqual([]);
    expect(result.replace).toEqual([]);
    expect(result.names.get('Survey$Manhole')).toBe('Survey$Manhole');
  });

  it('gives a suffix to a name taken by a different definition', () => {
    const d = data('v1');
    const target: TargetDefinition[] = [{ name: 'Survey$Manhole', source: null }, { name: 'Survey$Manhole_2', source: { source: 'styles/9', layer: '1', version: 'x' } }];
    const result = applyItems([itemOf(d, 'Manhole')], d, target, 500);
    expect(result.names.get('Survey$Manhole')).toBe('Survey$Manhole_3');
    expect(result.add[0].kind === 'symbol' && result.add[0].block.name).toBe('Survey$Manhole_3');
  });

  it('finds the copies that are out of date, and updates one under its own name', () => {
    const d = data('v2');
    const target: TargetDefinition[] = [{ name: 'Survey$Manhole_2', source: source('v1') }, { name: 'Other', source: null }];
    const stale = staleItems(target, [d]);
    expect(stale).toEqual([{ name: 'Survey$Manhole_2', item: 'Survey$Manhole', kind: 'symbol' }]);
    const result = applyItems([itemOf(d, 'Manhole')], d, target, 500, 'update');
    expect(result.add).toEqual([]);
    expect(result.replace).toHaveLength(1);
    const plan = result.replace[0];
    expect(plan.kind === 'symbol' && plan.block.name).toBe('Survey$Manhole_2');
    expect(plan.kind === 'symbol' && plan.block.data['version']).toBe('v2');
  });

  it('a line style brings its shape block along, named after the line style’s final name', () => {
    const d = drawing([layer('3', 'Fence', { kind: 'lineStyle' })], [hotspot('3', 0, 0), hotspot('3', 10, 0), line('3', 0, 0, 10, 0), line('3', 5, -1, 5, 1)]);
    const target: TargetDefinition[] = [{ name: 'Survey$Fence', source: null }];
    const result = applyItems([itemOf(d, 'Fence')], d, target, 500);
    const plan = result.add[0];
    expect(plan.kind === 'lineStyle' && plan.lineType.name).toBe('Survey$Fence_2');
    expect(plan.kind === 'lineStyle' && plan.lineType.shape?.name).toBe('Survey$Fence_2$LT');
  });
});
