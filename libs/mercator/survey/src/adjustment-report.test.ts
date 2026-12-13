import { describe, expect, it } from 'vitest';
import { adjust, type Adjustment, type PointPair } from './adjustment';
import { adjustmentReport, decimalFormat, type AdjustmentLabels } from './adjustment-report';
import { reportText } from './report';

const LABELS: AdjustmentLabels = {
  titleHelmertFreeScale: 'Helmert',
  titleHelmertFixedScale: 'Helmert, scale fixed',
  titleAffine: 'Affine',
  pointsUsed: 'Points used',
  pointsLeftOut: 'Points left out',
  redundancy: 'Redundancy',
  sigma0: 'Standard deviation of unit weight',
  tolerance: 'Tolerance',
  translationX: 'Translation x',
  translationY: 'Translation y',
  rotation: 'Rotation (gon)',
  scale: 'Scale',
  scaleX: 'Scale x',
  scaleY: 'Scale y',
  skew: 'Skew (gon)',
  mirrored: 'Mirrored',
  yes: 'yes',
  no: 'no',
  none: '-',
  residualsTitle: 'Residuals',
  columnNumber: 'Point',
  columnDx: 'dx',
  columnDy: 'dy',
  columnLength: 'Length',
  columnState: 'State',
  stateUsed: 'used',
  stateLeftOut: 'left out',
  stateOutside: 'outside',
  suggestion: (number) => `Leave out ${number} first.`,
};

const FORMAT = decimalFormat({ length: 3, scale: 6, angle: 4 }, 'gon');

const pair = (number: string, from: readonly [number, number], to: readonly [number, number], used = true): PointPair => ({ number, from, to, used });
// A move of (1000, 2000) with one point 5 cm out.
const PAIRS = [pair('A', [0, 0], [1000, 2000]), pair('B', [100, 0], [1100, 2000]), pair('C', [100, 80], [1100.05, 2080]), pair('D', [0, 80], [1000, 2080]), pair('E', [50, 40], [1050, 2040], false)];

function adjusted(model: Parameters<typeof adjust>[1], tolerance?: number): Adjustment {
  const result = adjust(PAIRS, model, { tolerance });
  if (!result.ok) throw new Error(result.reason);
  return result;
}

describe('the report of an adjustment (surveying PRD D22)', () => {
  it('writes the parameters and a residual per point, also for a point left out', () => {
    const report = adjustmentReport(adjusted({ kind: 'helmert', scale: 'free' }, 0.02), LABELS, { ...FORMAT, single: (value) => `${value.toFixed(3)} m` });
    expect(report.title).toBe('Helmert');
    const facts = new Map(report.facts);
    expect(facts.get('Points used')).toBe('4');
    expect(facts.get('Points left out')).toBe('1');
    expect(facts.get('Redundancy')).toBe('4');
    expect(facts.get('Tolerance')).toBe('0.020 m');
    expect(facts.get('Scale')).toMatch(/^1\.\d{6}$/u);
    expect(facts.has('Skew (gon)')).toBe(false);
    const rows = report.tables[0].rows;
    expect(rows.map((row) => row[0])).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(rows[4][4]).toBe('left out');
    expect(rows.find((row) => row[0] === 'C')?.[4]).toBe('outside');
    expect(report.remarks).toEqual(['Leave out C first.']);
  });

  it('adds what only an affine has', () => {
    const report = adjustmentReport(adjusted({ kind: 'affine' }), LABELS, FORMAT);
    const facts = new Map(report.facts);
    expect(report.title).toBe('Affine');
    expect([...facts.keys()]).toEqual(expect.arrayContaining(['Scale x', 'Scale y', 'Skew (gon)', 'Mirrored']));
    expect(facts.get('Mirrored')).toBe('no');
    expect(facts.has('Scale')).toBe(false);
    expect(facts.has('Tolerance')).toBe(false);
  });

  it('names a fixed scale, and has no sigma0 without redundancy', () => {
    expect(adjustmentReport(adjusted({ kind: 'helmert', scale: 1 }), LABELS, FORMAT).title).toBe('Helmert, scale fixed');
    const two = adjust([pair('A', [0, 0], [0, 0]), pair('B', [10, 0], [10, 0])], { kind: 'helmert', scale: 'free' });
    if (!two.ok) throw new Error(two.reason);
    expect(new Map(adjustmentReport(two, LABELS, FORMAT).facts).get('Standard deviation of unit weight')).toBe('-');
  });

  it('is the caller\'s writing of the numbers: decimals, unit and decimal sign', () => {
    const format = decimalFormat({ length: 2, scale: 5, angle: 2 }, 'degree', ',');
    expect(format.length(-1.2345)).toBe('−1,23');
    expect(format.length(-0.0001)).toBe('0,00');
    expect(format.scale(1.000034)).toBe('1,00003');
    expect(format.angle(Math.PI / 2)).toBe('90,00');
    expect(decimalFormat({ length: 1, scale: 1, angle: 4 }, 'gon').angle(Math.PI / 2)).toBe('100.0000');
    expect(decimalFormat({ length: 1, scale: 1, angle: 3 }, 'radian').angle(1)).toBe('1.000');
  });

  it('goes through the text writer', () => {
    const text = reportText(adjustmentReport(adjusted({ kind: 'helmert', scale: 'free' }, 0.02), LABELS, FORMAT));
    expect(text).toContain('Helmert\r\n=======');
    expect(text).toContain('Point');
    expect(text).toContain('Leave out C first.');
  });
});
