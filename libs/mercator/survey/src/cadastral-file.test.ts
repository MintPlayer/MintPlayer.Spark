import { describe, expect, it } from 'vitest';
import { cadastralFile, cadastralMissing, CADASTRAL_SEPARATOR, type CadastralInput } from './cadastral-file';

// Invented names, numbers and coordinates.
const INPUT: CadastralInput = {
  author: 'Voorbeeld Landmeters BV',
  surveyorId: '9999',
  planDate: '2026-03-07',
  lotNumber: '2',
  coordinateSystem: 'lambert72',
  parcels: [
    {
      name: '123A',
      corners: [
        { name: 'P1', x: 150000.1234, y: 170000.5 },
        { name: 'P2', x: 150010, y: 170000.5 },
        { name: 'P3', x: 150010, y: 170012.25 },
      ],
    },
    {
      name: '123B',
      corners: [
        { name: 'P3', x: 150010, y: 170012.25 },
        { name: 'P4', x: 150000, y: 170012.25 },
        { name: 'P1', x: 150000.1234, y: 170000.5 },
      ],
    },
  ],
};

const text = (input: CadastralInput): string => {
  const result = cadastralFile(input);
  if (!result.ok) throw new Error(`missing: ${JSON.stringify(result.missing)}`);
  return result.text;
};

describe('the cadastral coordinate file (decree of 18 November 2013, art. 6 § 2)', () => {
  it('has a header, a line of nine "=" and a tab separated table', () => {
    const lines = text(INPUT).split('\r\n');
    expect(lines).toEqual([
      'Auteur: Voorbeeld Landmeters BV',
      'Landmeter-expert: 9999',
      'Datum: 07/03/2026',
      'Percelen: 123A, 123B',
      'Kavel: 2',
      'Coördinatenstelsel: Lambert 1972',
      '=========',
      'Perceel\tHoekpunt\tX\tY',
      '123A\tP1\t150000.123\t170000.500',
      '123A\tP2\t150010.000\t170000.500',
      '123A\tP3\t150010.000\t170012.250',
      '123B\tP3\t150010.000\t170012.250',
      '123B\tP4\t150000.000\t170012.250',
      '123B\tP1\t150000.123\t170000.500',
      '',
    ]);
    expect(CADASTRAL_SEPARATOR).toHaveLength(9);
  });

  it('leaves the lot out when the plan has none, and names Lambert 2008', () => {
    const out = text({ ...INPUT, lotNumber: undefined, coordinateSystem: 'lambert2008' });
    expect(out).not.toContain('Kavel');
    expect(out).toContain('Coördinatenstelsel: Lambert 2008');
  });

  it('writes the chosen parcels only, with the decimals asked for', () => {
    const result = cadastralFile({ ...INPUT, parcels: [INPUT.parcels[1]] }, { decimals: 2 });
    if (!result.ok) throw new Error('missing');
    expect(result.text).toContain('Percelen: 123B\r\n');
    expect(result.text).not.toContain('123A');
    expect(result.text).toContain('123B\tP4\t150000.00\t170012.25');
  });

  it('takes the words from the caller', () => {
    const labels = { author: 'Author', surveyor: 'Surveyor', date: 'Date', parcels: 'Parcels', lot: 'Lot', coordinateSystem: 'System', parcel: 'Parcel', corner: 'Corner', x: 'X', y: 'Y' };
    const result = cadastralFile(INPUT, { labels });
    if (!result.ok) throw new Error('missing');
    expect(result.text.startsWith('Author: Voorbeeld')).toBe(true);
    expect(result.text).toContain('Parcel\tCorner\tX\tY');
  });

  it('keeps a tab or a line break in a name out of the structure', () => {
    const out = text({ ...INPUT, author: 'Voorbeeld\tLandmeters\r\nBV' });
    expect(out.split('\r\n')[0]).toBe('Auteur: Voorbeeld Landmeters BV');
  });

  it('writes no negative zero', () => {
    const out = text({ ...INPUT, parcels: [{ name: 'Z', corners: [{ name: 'a', x: -0.0001, y: 0 }, { name: 'b', x: 1, y: 0 }, { name: 'c', x: 1, y: 1 }] }] });
    expect(out).toContain('Z\ta\t0.000\t0.000');
  });
});

describe('what is missing', () => {
  it('says which obligatory fields are empty instead of writing an incomplete file', () => {
    const result = cadastralFile({ parcels: [] });
    expect(result).toEqual({
      ok: false,
      missing: [{ field: 'author' }, { field: 'surveyorId' }, { field: 'planDate' }, { field: 'coordinateSystem' }, { field: 'parcels' }],
    });
  });

  it('treats blank text and impossible dates as missing', () => {
    const missing = cadastralMissing({ ...INPUT, author: '  ', surveyorId: '', planDate: '2026-02-30' });
    expect(missing).toEqual([{ field: 'author' }, { field: 'surveyorId' }, { field: 'planDate' }]);
    expect(cadastralMissing({ ...INPUT, planDate: '07/03/2026' })).toEqual([{ field: 'planDate' }]);
  });

  it('names the parcel whose corners are missing or unnamed', () => {
    const missing = cadastralMissing({
      ...INPUT,
      parcels: [
        { name: 'A', corners: [{ name: 'P1', x: 0, y: 0 }, { name: 'P2', x: 1, y: 0 }] },
        { name: 'B', corners: [{ name: '', x: 0, y: 0 }, { name: 'P2', x: Number.NaN, y: 0 }, { name: 'P3', x: 1, y: 1 }] },
      ],
    });
    expect(missing).toEqual([{ field: 'corners', parcel: 'A' }, { field: 'cornerName', parcel: 'B' }, { field: 'coordinates', parcel: 'B' }]);
  });

  it('is complete without a lot number', () => {
    expect(cadastralMissing({ ...INPUT, lotNumber: undefined })).toEqual([]);
  });
});
