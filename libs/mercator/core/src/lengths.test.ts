import { describe, expect, it } from 'vitest';
import { parsePointEntry } from './commands';
import { coordinateRows } from './coordinates';
import { BELGIAN_LAMBERT_72 } from './crs';
import { measureReadout } from './measure';
import {
  BOARD_DECIMALS,
  BOARD_UNITS,
  drawingUnitOf,
  formatArea,
  formatDrawingArea,
  formatDrawingLength,
  formatLength,
  insUnitsOf,
  lengthFromUnit,
  lengthScaleOf,
  lengthToUnit,
  LENGTH_UNITS,
  METRIC_SCALE,
  parseDrawingArea,
  parseDrawingLength,
  parseLength,
} from './lengths';

describe('parseLength', () => {
  it('reads a plain number in the unit', () => {
    expect(parseLength('2', 'm')).toBe(2);
    expect(parseLength('500', 'mm')).toBeCloseTo(0.5, 12);
    expect(parseLength('1,5', 'km')).toBe(1500);
    expect(parseLength('10', 'ft')).toBeCloseTo(3.048, 12);
    expect(parseLength('1', 'mi')).toBeCloseTo(1609.344, 9);
  });

  it('lets a typed suffix win over the unit', () => {
    expect(parseLength('50mm', 'm')).toBeCloseTo(0.05, 12);
    expect(parseLength('0.5m', 'mm')).toBe(0.5);
    expect(parseLength('2 km', 'ft')).toBe(2000);
    expect(parseLength('3ft', 'mm')).toBeCloseTo(0.9144, 12);
    expect(parseLength('1mi', 'm')).toBeCloseTo(1609.344, 9);
    expect(parseLength('6"', 'm')).toBeCloseTo(0.1524, 12);
  });

  it('is null for anything else', () => {
    expect(parseLength('', 'm')).toBeNull();
    expect(parseLength('abc', 'm')).toBeNull();
    expect(parseLength('5 parsec', 'm')).toBeNull();
    expect(parseLength('1,2', 'm')).toBe(1.2);
  });
});

describe('a PCB design\'s mil (PCB PRD D10)', () => {
  it('reads and shows mil, which a mile never takes', () => {
    expect(parseDrawingLength('50mil', lengthScaleOf('mm', 4))).toBeCloseTo(1.27, 12);
    expect(parseDrawingLength('50', { unit: 'mil', metresPerDrawingUnit: 0.001 })).toBeCloseTo(1.27, 12);
    expect(parseLength('1mi', 'mm')).toBe(1609.344);
    expect(formatDrawingLength(1.27, { unit: 'mil', metresPerDrawingUnit: 0.001, decimals: BOARD_DECIMALS.mil })).toBe('50.0');
    expect(formatDrawingLength(1.27, { unit: 'mm', metresPerDrawingUnit: 0.001, decimals: BOARD_DECIMALS.mm })).toBe('1.270');
    expect(insUnitsOf('mil')).toBe(9);
    expect(LENGTH_UNITS).not.toContain('mil');
    expect(BOARD_UNITS).toEqual(['mm', 'mil', 'in']);
  });
});

describe('formatLength and formatArea', () => {
  it('shows a millimetre or finer in every unit', () => {
    expect(formatLength(152008.123, 'm')).toBe('152008.123');
    expect(formatLength(152008.123, 'mm')).toBe('152008123');
    expect(formatLength(152008.123, 'km')).toBe('152.008123');
    expect(formatLength(1, 'in')).toBe('39.37');
    expect(formatLength(1, 'ft')).toBe('3.281');
  });

  it('adds the unit on request', () => {
    expect(formatLength(2.5, 'm', { suffix: true })).toBe('2.500 m');
    expect(formatLength(0.0254, 'in', { decimals: 3 })).toBe('1.000');
  });

  it('shows areas in the unit squared', () => {
    expect(formatArea(2, 'm', { suffix: true })).toBe('2.000 m²');
    expect(formatArea(1, 'mm')).toBe('1000000');
    expect(formatArea(1e6, 'km')).toBe('1.000000');
  });
});

describe('the drawing unit', () => {
  it('reads $INSUNITS, with Unitless as assumed metres (D23)', () => {
    expect(drawingUnitOf(0)).toEqual({ metresPerUnit: 1, assumed: true, unit: 'm' });
    expect(drawingUnitOf(6)).toEqual({ metresPerUnit: 1, assumed: false, unit: 'm' });
    expect(drawingUnitOf(4)).toEqual({ metresPerUnit: 0.001, assumed: false, unit: 'mm' });
    expect(drawingUnitOf(2).metresPerUnit).toBe(0.3048);
    expect(drawingUnitOf(13)).toEqual({ metresPerUnit: 1e-6, assumed: false, unit: null });
  });

  it('names the $INSUNITS of every unit offered, and reads it back', () => {
    for (const unit of LENGTH_UNITS) expect(drawingUnitOf(insUnitsOf(unit)).unit).toBe(unit);
  });

  it('converts between the user unit and drawing units, typed and shown', () => {
    const mmInMetres = lengthScaleOf('mm', 6);
    expect(parseDrawingLength('500', mmInMetres)).toBeCloseTo(0.5, 12);
    expect(formatDrawingLength(0.5, mmInMetres)).toBe('500');
    const metresInMm = lengthScaleOf('m', 4);
    expect(parseDrawingLength('2', metresInMm)).toBe(2000);
    expect(formatDrawingLength(2000, metresInMm)).toBe('2.000');
    expect(parseDrawingLength('50mm', metresInMm)).toBeCloseTo(50, 9);
    expect(formatDrawingArea(1e6, metresInMm, { suffix: true })).toBe('1.000 m²');
    expect(lengthToUnit(0.5, mmInMetres)).toBeCloseTo(500, 9);
    expect(lengthFromUnit(500, mmInMetres)).toBeCloseTo(0.5, 12);
    expect(parseDrawingLength('3', METRIC_SCALE)).toBe(3);
  });

  it('shows the measuring readout and the coordinate strip in the length unit, areas squared', () => {
    const mm = lengthScaleOf('mm', 6);
    const rows = measureReadout({ kind: 'area', area: 2, perimeter: 6, points: 4 }, 'gon', mm);
    expect(rows).toEqual([
      { label: 'area', value: '2000000 mm²' },
      { label: 'perimeter', value: '6000 mm' },
    ]);
    expect(measureReadout({ kind: 'point', x: 2, y: 2 }, 'gon', lengthScaleOf('m', 4))[0].value).toBe('0.002 m');
    expect(coordinateRows(BELGIAN_LAMBERT_72.code, [152008.123, 1], lengthScaleOf('km', 6))[0].value).toBe('152.008123 km');
    expect(coordinateRows(null, [1, 2], mm)[0].value).toBe('1.000');
  });

  it('reads a typed point in the length unit, a suffix winning, in drawing units', () => {
    const scale = lengthScaleOf('mm', 6);
    const context = { last: [10, 10] as [number, number], cursor: null, angle: () => 0, length: (text: string) => parseDrawingLength(text, scale) };
    const near = (point: readonly number[] | null, x: number, y: number) => {
      expect(point![0]).toBeCloseTo(x, 9);
      expect(point![1]).toBeCloseTo(y, 9);
    };
    near(parsePointEntry('500,2000', context), 0.5, 2);
    near(parsePointEntry('@250,0.5m', context), 10.25, 10.5);
    near(parsePointEntry('1m<0', context), 1, 0);
  });
});

describe('parseDrawingArea (surveying PRD D23)', () => {
  it('reads a plain number in the unit squared, and a number with its own unit', () => {
    expect(parseDrawingArea('250', METRIC_SCALE)).toBe(250);
    expect(parseDrawingArea('250,5', METRIC_SCALE)).toBe(250.5);
    expect(parseDrawingArea('250 m²', METRIC_SCALE)).toBe(250);
    expect(parseDrawingArea('250m2', METRIC_SCALE)).toBe(250);
    expect(parseDrawingArea('0.5 km2', METRIC_SCALE)).toBeCloseTo(500_000, 6);
    // Feet: a plain number is square feet; a drawing in millimetres counts square millimetres.
    expect(parseDrawingArea('100', { unit: 'ft', metresPerDrawingUnit: 1 })).toBeCloseTo(9.290304, 9);
    expect(parseDrawingArea('1', { unit: 'm', metresPerDrawingUnit: 0.001 })).toBeCloseTo(1_000_000, 3);
  });

  it('refuses what is no area, and an area of nothing', () => {
    for (const text of ['', 'abc', '0', '-5', '12 m', '3;4']) expect(parseDrawingArea(text, METRIC_SCALE), text).toBeNull();
  });
});
