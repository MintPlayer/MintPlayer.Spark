import { describe, expect, it } from 'vitest';
import { crsRefusal, crsUnknown, extentsOf, hexKey, mergeSkipped, pasteDelta } from './clipboard-paste';

/** D34, D10, docs/mercator_shortcuts_PRD.md §4.6: the pure parts of the worker's paste. */
describe('crsRefusal', () => {
  it('refuses two known CRSs that differ, whatever the case', () => {
    expect(crsRefusal('EPSG:31370', 'EPSG:3812')).toBe('crs');
    expect(crsRefusal('EPSG:31370', 'epsg:31370')).toBeNull();
  });

  it('lets a drawing with no CRS through, with a warning', () => {
    expect(crsRefusal('', 'EPSG:31370')).toBeNull();
    expect(crsRefusal('EPSG:31370', '')).toBeNull();
    expect(crsUnknown('', 'EPSG:31370')).toBe(true);
    expect(crsUnknown('EPSG:31370', 'EPSG:31370')).toBe(false);
  });
});

describe('pasteDelta', () => {
  it('moves by the page\'s offset, or not at all at the original coordinates', () => {
    expect(pasteDelta('offset', [2, 2])).toEqual([2, 2]);
    expect(pasteDelta('original', [2, 2])).toEqual([0, 0]);
  });
});

describe('mergeSkipped', () => {
  it('adds the counts of a type, in the order first met', () => {
    expect(mergeSkipped([{ typeName: 'RasterImage', n: 1 }], [{ typeName: 'Insert', n: 2 }, { typeName: 'RasterImage', n: 3 }], [])).toEqual([
      { typeName: 'RasterImage', n: 4 },
      { typeName: 'Insert', n: 2 },
    ]);
  });
});

describe('extentsOf', () => {
  it('is the union of the boxes, and null with none', () => {
    expect(extentsOf([[0, 0, 1, 1], null, [-2, 3, 0.5, 9]])).toEqual({ min: [-2, 0], max: [1, 9] });
    expect(extentsOf([null])).toBeNull();
    expect(extentsOf([])).toBeNull();
  });
});

describe('hexKey', () => {
  it('writes a handle as the records do', () => {
    expect(hexKey(255)).toBe('FF');
  });
});
