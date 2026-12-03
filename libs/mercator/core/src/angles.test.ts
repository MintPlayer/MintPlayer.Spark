import { angleFromBearing, bearingFromAngle, formatAngle, formatDms, fromRadians, parseAngle, parseBearing, toRadians } from './angles';

describe('angle units', () => {
  it('converts between degrees, gon and radians', () => {
    expect(toRadians(100, 'gon')).toBeCloseTo(Math.PI / 2, 15);
    expect(fromRadians(Math.PI, 'deg')).toBeCloseTo(180, 12);
    expect(fromRadians(toRadians(123.4567, 'gon'), 'gon')).toBeCloseTo(123.4567, 12);
  });

  it('turns model angles into bearings clockwise from north', () => {
    expect(bearingFromAngle(Math.PI / 2)).toBeCloseTo(0, 15); // north
    expect(bearingFromAngle(0)).toBeCloseTo(Math.PI / 2, 15); // east
    expect(bearingFromAngle(Math.PI)).toBeCloseTo((3 * Math.PI) / 2, 15); // west
    expect(angleFromBearing(bearingFromAngle(1.234))).toBeCloseTo(1.234, 15);
  });
});

describe('formatting', () => {
  it('writes DMS and carries a rounded 60 seconds', () => {
    expect(formatDms(50 + 40 / 60 + 46.461 / 3600, 3)).toBe(`50°40'46.461"`);
    expect(formatDms(10.999999999)).toBe(`11°00'00.00"`);
    expect(formatDms(-0.5, 0)).toBe(`-0°30'00"`);
  });

  it('labels each unit', () => {
    expect(formatAngle(Math.PI / 2, 'gon', 4)).toBe('100.0000g');
    expect(formatAngle(Math.PI / 4, 'deg', 2)).toBe('45.00°');
  });
});

describe('parsing', () => {
  it('reads plain numbers in the current unit and numbers with a unit', () => {
    expect(parseAngle('100', 'gon')).toBeCloseTo(Math.PI / 2, 15);
    expect(parseAngle('100,5', 'gon')).toBeCloseTo(toRadians(100.5, 'gon'), 15);
    expect(parseAngle('90°', 'gon')).toBeCloseTo(Math.PI / 2, 15);
    expect(parseAngle('100g', 'deg')).toBeCloseTo(Math.PI / 2, 15);
    expect(parseAngle('1.5rad', 'deg')).toBeCloseTo(1.5, 15);
  });

  it("reads degrees, minutes and seconds in several spellings", () => {
    const expected = toRadians(45 + 30 / 60 + 15.5 / 3600, 'deg');
    expect(parseAngle(`45°30'15.5"`, 'gon')).toBeCloseTo(expected, 14);
    expect(parseAngle('45d30m15.5s', 'gon')).toBeCloseTo(expected, 14);
    expect(parseAngle('45 30 15.5', 'gon')).toBeCloseTo(expected, 14);
    expect(parseAngle(`45°61'`, 'deg')).toBeNull();
    expect(parseAngle('north', 'deg')).toBeNull();
  });

  it('reads quadrant bearings', () => {
    expect(parseBearing(`N 45°30' E`, 'gon')).toBeCloseTo(toRadians(45.5, 'deg'), 14);
    expect(parseBearing('S12.5W', 'gon')).toBeCloseTo(toRadians(192.5, 'deg'), 14);
    expect(parseBearing('S10O', 'gon')).toBeCloseTo(toRadians(170, 'deg'), 14);
    expect(parseBearing('N10W', 'gon')).toBeCloseTo(toRadians(350, 'deg'), 14);
    expect(parseBearing('350', 'gon')).toBeCloseTo(toRadians(350, 'gon'), 14);
  });
});
