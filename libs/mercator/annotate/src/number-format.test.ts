import { defaultDimStyle, dimensionData, effectiveStyle, type DimStyle } from './dim-style';
import { dimensionText, dimensionTextParts, measure } from './measure';
import { applyPost, formatAngle, formatLength } from './number-format';
import { linearData, paperStyle } from './test-support';

const s = (extra: Partial<DimStyle> = {}): DimStyle => ({ ...defaultDimStyle, dimdec: 2, ...extra });

describe('formatLength', () => {
  it('rounds to the decimals and keeps trailing zeros unless the style suppresses them', () => {
    expect(formatLength(12.3456, s())).toBe('12.35');
    expect(formatLength(12.5, s())).toBe('12.50');
    expect(formatLength(12.5, s({ dimzin: 8 }))).toBe('12.5');
    expect(formatLength(12, s({ dimzin: 8 }))).toBe('12');
  });

  it('suppresses a leading zero, rounds to a step and applies the scale factor', () => {
    expect(formatLength(0.5, s({ dimzin: 4 }))).toBe('.50');
    expect(formatLength(12.34, s({ dimrnd: 0.5, dimdec: 1 }))).toBe('12.5');
    expect(formatLength(5, s({ dimlfac: 0.1, dimdec: 1 }))).toBe('0.5');
  });

  it('writes a decimal comma and never a negative zero', () => {
    expect(formatLength(1234.5, s({ dimdsep: ',' }))).toBe('1234,50');
    expect(formatLength(-0.001, s())).toBe('0.00');
  });

  it('writes architectural, fractional and scientific units', () => {
    expect(formatLength(75.5, s({ dimlunit: 4, dimdec: 2 }))).toBe(`6'-3-1/2"`);
    expect(formatLength(2.75, s({ dimlunit: 5, dimdec: 2 }))).toBe('2 3/4');
    expect(formatLength(1234, s({ dimlunit: 1, dimdec: 2 }))).toBe('1.23E+03');
  });
});

describe('formatAngle', () => {
  const a = (extra: Partial<DimStyle>) => s({ dimadec: 0, ...extra });
  it('writes degrees, degrees minutes seconds, gon and radians', () => {
    const rad = (Math.PI * 45.5) / 180;
    expect(formatAngle(rad, a({ dimadec: 1 }))).toBe('45.5°');
    expect(formatAngle(rad, a({ dimaunit: 1, dimadec: 2 }))).toBe('45°30\'00"');
    expect(formatAngle(Math.PI / 2, a({ dimaunit: 2, dimadec: 1 }))).toBe('100.0g');
    expect(formatAngle(1.5, a({ dimaunit: 3, dimadec: 3 }))).toBe('1.500r');
  });
});

describe('prefix, suffix and typed text', () => {
  it('puts the number where <> stands, or after the text', () => {
    expect(applyPost('12.00', 'm')).toBe('12.00m');
    expect(applyPost('12.00', '~<> m')).toBe('~12.00 m');
    expect(applyPost('12.00', '')).toBe('12.00');
  });

  it('measures a linear and an aligned dimension', () => {
    const lin = linearData({ firstPoint: [0, 0, 0], secondPoint: [3, 4, 0], rotation: 0 });
    expect(measure(lin)).toBeCloseTo(3);
    expect(measure({ ...lin, kind: 'aligned' })).toBeCloseTo(5);
  });

  it('keeps <> for the measured value and a typed text as typed', () => {
    const base = linearData({ style: paperStyle(1, { dimdec: 1, dimpost: '' }) });
    expect(dimensionText(base)).toBe('10.0');
    expect(dimensionText({ ...base, text: '<> ca' })).toBe('10.0 ca');
    expect(dimensionText({ ...base, text: '12,35' })).toBe('12,35');
    expect(dimensionText({ ...base, text: ' ' })).toBe('');
    expect(dimensionTextParts({ ...base, text: '<>' }).typed).toBe(true);
  });

  it('applies the dimension\'s own overrides over its style (DSTYLE)', () => {
    const d = linearData({
      style: paperStyle(1, { dimdec: 2 }),
      styleOverrides: [
        [1000, 'DSTYLE'],
        [1002, '{'],
        [1070, '271'],
        [1070, '0'],
        [1070, '278'],
        [1070, '44'],
        [1070, '3'],
        [1000, 'mm'],
        [1002, '}'],
      ],
    });
    const eff = effectiveStyle(d);
    expect(eff.dimdec).toBe(0);
    expect(eff.dimdsep).toBe(',');
    expect(eff.dimpost).toBe('mm');
    expect(dimensionText(d)).toBe('10mm');
  });

  it('builds tolerances, limits and a second unit plainly and says so', () => {
    const tol = linearData({ style: paperStyle(1, { dimtol: true, dimtp: 0.05, dimtm: 0.05, dimdec: 1, dimtdec: 2 }) });
    expect(dimensionTextParts(tol).text).toBe('10.0±0.05');
    expect(dimensionTextParts(tol).approximate).toBe(true);
    const alt = linearData({ style: paperStyle(1, { dimalt: true, dimaltf: 2, dimaltd: 1, dimdec: 1 }) });
    expect(dimensionTextParts(alt).text).toBe('10.0 [20.0]');
  });

  it('measures angular, radial, ordinate and arc dimensions', () => {
    const right = dimensionData({ kind: 'angular3', angleVertex: [0, 0, 0], firstPoint: [1, 0, 0], secondPoint: [0, 1, 0], definitionPoint: [1, 1, 0] });
    expect(measure(right)).toBeCloseTo(Math.PI / 2);
    expect(measure(dimensionData({ kind: 'radius', definitionPoint: [0, 0, 0], angleVertex: [3, 4, 0] }))).toBeCloseTo(5);
    expect(measure(dimensionData({ kind: 'ordinate', definitionPoint: [10, 10, 0], featureLocation: [14, 25, 0], ordinateX: true }))).toBeCloseTo(4);
    expect(measure(dimensionData({ kind: 'arc', center: [0, 0, 0], firstPoint: [2, 0, 0], secondPoint: [0, 2, 0] }))).toBeCloseTo(Math.PI);
  });
});
