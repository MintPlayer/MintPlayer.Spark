import { describe, expect, it } from 'vitest';
import { fillPlaceholders, parameterLookup, partParameters, partValue, placeholderNames } from './pcb-placeholders';

// #887 (D13): a placeholder without a value prints nothing; a list of names takes the first with a value.
describe('placeholders', () => {
  const component = (parameters: [string, string][], name = 'LED red') => ({ name, parameters: parameters.map(([n, value]) => ({ name: n, value })) });

  it('lists the names of a fallback chain', () => {
    expect(placeholderNames('MPN or DEVICE')).toEqual(['MPN', 'DEVICE']);
    expect(placeholderNames('MPN')).toEqual(['MPN']);
  });

  it('fills a known field, and prints nothing for an unknown or empty one', () => {
    const lookup = parameterLookup([{ name: 'MPN', value: 'LTST-C190' }, { name: 'Empty', value: '' }]);
    expect(fillPlaceholders('{mpn}', lookup)).toBe('LTST-C190');
    expect(fillPlaceholders('{Unknown}', lookup)).toBe('');
    expect(fillPlaceholders('{Empty}', lookup)).toBe('');
    expect(fillPlaceholders('a {Unknown} b', lookup)).toBe('a  b');
  });

  it('takes the first name with a value', () => {
    const lookup = parameterLookup([{ name: 'DEVICE', value: 'Red LED' }]);
    expect(fillPlaceholders('{MPN or DEVICE}', lookup)).toBe('Red LED');
    expect(fillPlaceholders('{DEVICE or MPN}', parameterLookup([{ name: 'MPN', value: 'X' }, { name: 'DEVICE', value: 'Y' }]))).toBe('Y');
  });

  it('gives a part its own parameter before the component\'s', () => {
    const lookup = parameterLookup([{ name: 'Value', value: '10k' }], [{ name: 'Value', value: '1k' }]);
    expect(lookup('value')).toBe('10k');
  });

  it('gives a part the fields of its component, and its own in their place', () => {
    const fields = partParameters([{ name: 'mpn', value: 'RC0603' }, { name: 'Note', value: '' }], component([['MPN', 'RC'], ['LCSC', 'C98220'], ['Note', 'hand-soldered']]));
    expect(fields).toEqual([
      { name: 'mpn', value: 'RC0603' },
      { name: 'Note', value: 'hand-soldered' },
      { name: 'LCSC', value: 'C98220' },
    ]);
    expect(partParameters([{ name: 'MPN', value: 'X' }], undefined)).toEqual([{ name: 'MPN', value: 'X' }]);
  });

  describe('the BOM comment (partValue)', () => {
    it('is the value', () => {
      expect(partValue([], component([['Value', '100n'], ['MPN', 'X7R']]))).toBe('100n');
    });

    it('is the value of the part itself rather than the component\'s', () => {
      expect(partValue([{ name: 'Value', value: '4k7' }], component([['Value', '1k']]))).toBe('4k7');
    });

    it('is the MPN when the value is empty, or a placeholder with nothing behind it', () => {
      expect(partValue([], component([['Value', ''], ['MPN', 'LTST-C190']]))).toBe('LTST-C190');
      expect(partValue([], component([['Value', '{Foo}'], ['MPN', 'LTST-C190']]))).toBe('LTST-C190');
    });

    it('is the component\'s name when there is neither, and never a literal {MPN}', () => {
      expect(partValue([], component([['Value', '{MPN}']]))).toBe('LED red');
      expect(partValue([], component([]))).toBe('LED red');
    });

    it('fills LibrePCB\'s {MPN or DEVICE} with the MPN, else the component\'s name', () => {
      expect(partValue([], component([['Value', '{MPN or DEVICE}'], ['MPN', 'LTST-C190']]))).toBe('LTST-C190');
      expect(partValue([], component([['Value', '{MPN or DEVICE}']]))).toBe('LED red');
    });
  });
});
