import { describe, expect, it } from 'vitest';
import { footprintFilterGlobs, footprintsFor, matchesFootprintFilters, padCount } from './footprint-filters';

// #901 (D15): KiCad's ki_fp_filters, hand-written globs and footprint names.
describe('footprint filters', () => {
  const fp = (library: string, name: string, pads: number) => ({ library, name, pads });

  it('splits the filters on spaces and keeps a quoted glob whole', () => {
    expect(footprintFilterGlobs('SOT?23* TO-92*')).toEqual(['SOT?23*', 'TO-92*']);
    expect(footprintFilterGlobs('"R 0603" C_*')).toEqual(['R 0603', 'C_*']);
    expect(footprintFilterGlobs('  ')).toEqual([]);
  });

  it('matches * as any run, ? as one character and ignores case', () => {
    expect(matchesFootprintFilters('SOT?23*', 'Package_TO_SOT_SMD', 'SOT-23-5')).toBe(true);
    expect(matchesFootprintFilters('sot?23*', 'Package_TO_SOT_SMD', 'SOT-23')).toBe(true);
    expect(matchesFootprintFilters('SOT?23', 'Package_TO_SOT_SMD', 'SOT-23-5')).toBe(false);
    expect(matchesFootprintFilters('R_*', 'Resistor_SMD', 'R_0603_1608Metric')).toBe(true);
    expect(matchesFootprintFilters('R_0603', 'Resistor_SMD', 'R_0603_1608Metric')).toBe(false);
  });

  it('takes a dot, bracket or plus in a glob literally', () => {
    expect(matchesFootprintFilters('TSSOP-8_4.4x3mm*', 'L', 'TSSOP-8_4.4x3mm_P0.65mm')).toBe(true);
    expect(matchesFootprintFilters('TSSOP-8_4x3mm*', 'L', 'TSSOP-8_4.4x3mm_P0.65mm')).toBe(false);
    expect(matchesFootprintFilters('C(1)+*', 'L', 'C(1)+x')).toBe(true);
  });

  it('matches "Library:name" when the glob has a colon', () => {
    expect(matchesFootprintFilters('Resistor_SMD:R_*', 'Resistor_SMD', 'R_0603')).toBe(true);
    expect(matchesFootprintFilters('Resistor_SMD:R_*', 'Capacitor_SMD', 'R_0603')).toBe(false);
  });

  it('offers the footprints that match and have the symbol\'s pin count, in order', () => {
    const all = [fp('A', 'SOT-23', 3), fp('A', 'SOT-23-5', 5), fp('B', 'SOT-223', 4), fp('B', 'SOT-23W', 3), fp('B', 'TO-92', 3)];
    expect(footprintsFor('SOT?23*', 3, all).map((f) => f.name)).toEqual(['SOT-23', 'SOT-23W']);
    expect(footprintsFor('SOT?23* TO-92', 3, all).map((f) => f.name)).toEqual(['SOT-23', 'SOT-23W', 'TO-92']);
    expect(footprintsFor('SOT?23*', 8, all)).toEqual([]);
  });

  it('offers nothing when the symbol has no filters', () => {
    expect(footprintsFor('', 3, [fp('A', 'SOT-23', 3)])).toEqual([]);
  });

  it('counts the distinct pad numbers, not the mounting holes without one', () => {
    expect(padCount([{ number: '1' }, { number: '2' }, { number: '2' }, { number: '' }])).toBe(2);
  });
});
