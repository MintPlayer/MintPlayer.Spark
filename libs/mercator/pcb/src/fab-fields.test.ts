import { describe, expect, it } from 'vitest';
import { partFields } from './fab-fields';

// What a parts list says of a part, under the names its library gave (docs/mercator_pcb_quality_PRD.md §4.7 Q-D35).
const fields = (parameters: Record<string, string>, component = 'R', value = '10k') => partFields({ parameters, component, value });

describe('the fields of a part', () => {
  it.each([
    ['KiCad and JLCPCB', { MPN: 'RC0603FR-0710KL', Manufacturer: 'YAGEO', 'LCSC Part #': 'C98220' }, { mpn: 'RC0603FR-0710KL', manufacturer: 'YAGEO', lcsc: 'C98220', supplier: 'LCSC', supplierNumber: 'C98220' }],
    ['EAGLE', { MF: 'YAGEO', MPN: 'RC0603FR-0710KL', OC_FARNELL: '9238603' }, { mpn: 'RC0603FR-0710KL', manufacturer: 'YAGEO', lcsc: '', supplier: 'Farnell', supplierNumber: '9238603' }],
    ['EasyEDA', { 'Manufacturer Part': 'RC0603FR-0710KL', Supplier: 'LCSC', 'Supplier Part': 'C98220' }, { mpn: 'RC0603FR-0710KL', manufacturer: '', lcsc: 'C98220', supplier: 'LCSC', supplierNumber: 'C98220' }],
    ['names in any case, with spaces around', { ' mpn ': ' X ', ' lcsc ': 'C1 ' }, { mpn: 'X', manufacturer: '', lcsc: 'C1', supplier: 'LCSC', supplierNumber: 'C1' }],
  ])('are found under the names of %s', (_, parameters, expected) => {
    expect(fields(parameters as unknown as Record<string, string>)).toMatchObject(expected);
  });

  it('are empty when the library never filled them in', () => {
    expect(fields({ MPN: 'unknown', MF: '', OC_FARNELL: 'UNKNOWN' })).toEqual({ mpn: '', manufacturer: '', description: 'R 10k', lcsc: '', supplier: '', supplierNumber: '' });
  });

  it('name a European shop before LCSC, and LCSC\'s number is still there for JLCPCB', () => {
    expect(fields({ LCSC: 'C98220', Mouser: '603-RC0603FR-0710KL' })).toMatchObject({ lcsc: 'C98220', supplier: 'Mouser', supplierNumber: '603-RC0603FR-0710KL' });
  });

  it('describe the part by its description, else by its component and value, once when they are the same', () => {
    expect(fields({ Description: 'Thick film resistor' }).description).toBe('Thick film resistor');
    expect(fields({}).description).toBe('R 10k');
    expect(fields({}, 'LM358', 'LM358').description).toBe('LM358');
    expect(fields({}, 'LM358', '').description).toBe('LM358');
  });
});
