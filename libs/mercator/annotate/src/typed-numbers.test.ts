import { dimensionData } from './dim-style';
import { marked, parseTypedNumber, typedNumbers, unsettledCount } from './typed-numbers';
import { linearData, paperStyle } from './test-support';

const dim = (text: string, length: number, extra: Parameters<typeof linearData>[0] = {}) =>
  linearData({ text, secondPoint: [length, 0, 0], style: paperStyle(1, { dimdec: 2 }), ...extra });

describe('parseTypedNumber', () => {
  it('reads a decimal comma and point, thousands and a unit', () => {
    expect(parseTypedNumber('12,35')).toMatchObject({ value: 12.35, decimals: 2, unit: '' });
    expect(parseTypedNumber('12.35')).toMatchObject({ value: 12.35, decimals: 2 });
    expect(parseTypedNumber('1.234,5')).toMatchObject({ value: 1234.5, decimals: 1 });
    expect(parseTypedNumber('1,234.50')).toMatchObject({ value: 1234.5, decimals: 2 });
    expect(parseTypedNumber('12.50 m')).toMatchObject({ value: 12.5, unit: 'm' });
    expect(parseTypedNumber('±12,5')).toMatchObject({ value: 12.5 });
    expect(parseTypedNumber('ca. 12')).toBeNull();
  });

  it('takes one mark with three digits as thousands unless it is the drawing\'s decimal mark', () => {
    expect(parseTypedNumber('1.234')?.value).toBe(1.234);
    expect(parseTypedNumber('1.234', ',')?.value).toBe(1234);
  });
});

describe('typedNumbers (D23)', () => {
  it('lists a typed number that differs, and says that 12.35 for 12.347 is within its rounding', () => {
    const list = typedNumbers([dim('12.35', 12.347), dim('14.00', 12.347), dim('<> ca', 5), dim('', 5), dim('words', 5)]);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ typed: 14, withinRounding: false, index: 1 });
    expect(list[0].difference).toBeCloseTo(1.653);
    expect(list[1]).toMatchObject({ typed: 12.35, withinRounding: true });
  });

  it('keeps a typed text with <> out of the list, and a settled number is not marked', () => {
    const list = typedNumbers([dim('<>', 10), dim('11', 10, { typedSettled: true }), dim('13', 10)]);
    expect(list.map((t) => t.typed)).toEqual([13, 11]);
    expect(marked(list).map((t) => t.typed)).toEqual([13]);
    expect(unsettledCount(list)).toBe(1);
  });

  it('puts those that differ first, the biggest difference at the top', () => {
    const list = typedNumbers([dim('10.00', 10), dim('12', 10), dim('20', 10)]);
    expect(list.map((t) => t.typed)).toEqual([20, 12, 10]);
  });

  it('compares in the typed number\'s unit', () => {
    // The drawing is in millimetres, the number typed in metres.
    const d = dim('12.35 m', 12347, { style: paperStyle(1, { dimpost: '' }) });
    const [t] = typedNumbers([d], { drawingUnitMeters: 0.001 });
    expect(t.measured).toBeCloseTo(12.347);
    expect(t.withinRounding).toBe(true);
    const e = dim('12.35 m', 12347, { style: paperStyle(1, { dimpost: 'mm' }) });
    expect(typedNumbers([e])[0].measured).toBeCloseTo(12.347);
  });

  it('reads an angle typed in degrees', () => {
    const a = dimensionData({ kind: 'angular3', text: '90°', angleVertex: [0, 0, 0], firstPoint: [1, 0, 0], secondPoint: [0, 1, 0], definitionPoint: [1, 1, 0] });
    const [t] = typedNumbers([a]);
    expect(t.measured).toBeCloseTo(90);
    expect(t.withinRounding).toBe(true);
  });
});

describe('a drawing in millimetres (D23, DIMLFAC)', () => {
  it('converts a typed length once: by the drawing unit, or by the style\'s DIMLFAC, never both', () => {
    // 12347 mm. Typed in metres, with no suffix in the style: the drawing's unit converts it.
    const plain = dim('12.35 m', 12347, { style: paperStyle(1, { dimdec: 0 }) });
    expect(typedNumbers([plain], { drawingUnitMeters: 0.001 })[0]).toMatchObject({ withinRounding: true });
    // The style gives metres from millimetres (DIMLFAC 0.001): the measured value is in metres already.
    const lfac = dim('12.35', 12347, { style: paperStyle(1, { dimdec: 3, dimlfac: 0.001 }) });
    const [t] = typedNumbers([lfac], { drawingUnitMeters: 0.001 });
    expect(t.measured).toBeCloseTo(12.347, 9);
    expect(t.withinRounding).toBe(true);
    // And a really different number still differs.
    expect(typedNumbers([dim('13.00', 12347, { style: paperStyle(1, { dimdec: 3, dimlfac: 0.001 }) })], { drawingUnitMeters: 0.001 })[0].withinRounding).toBe(false);
  });
});
