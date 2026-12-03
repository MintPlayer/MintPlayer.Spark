import { coordinateRows, crsKnown, crsName, secondCoordinates, secondCrsChoices } from './coordinates';
import { ETRS89 } from './transforms';

describe('the coordinate readout (PRD §5.25)', () => {
  it('offers the other Belgian Lambert first, then ETRS89, and nothing outside the packs', () => {
    expect(secondCrsChoices('EPSG:31370')).toEqual(['EPSG:3812', ETRS89]);
    expect(secondCrsChoices('EPSG:3812')).toEqual(['EPSG:31370', ETRS89]);
    expect(secondCrsChoices('EPSG:28992')).toEqual([]);
  });

  it('names the CRSs it knows, and shows the others by their code, unverified (D6)', () => {
    expect(crsName('EPSG:31370')).toBe('Lambert 72');
    expect(crsName('EPSG:3812')).toBe('Lambert 2008');
    expect(crsName(ETRS89)).toBe('ETRS89');
    expect(crsName('EPSG:28992')).toBe('EPSG:28992');
    expect(crsKnown('EPSG:31370')).toBe(true);
    expect(crsKnown('EPSG:28992')).toBe(false);
  });

  it('gives projected coordinates in metres to 3 decimals, geographic ones in DMS to 0.0001", paper ones bare', () => {
    expect(coordinateRows('EPSG:31370', [150000.0126, 170000.5])).toEqual([
      { label: 'X', value: '150000.013 m' },
      { label: 'Y', value: '170000.500 m' },
    ]);
    expect(coordinateRows(ETRS89, [4.359215833333, 50.797815])).toEqual([
      { label: 'φ', value: '50°47\'52.1340" N' },
      { label: 'λ', value: '4°21\'33.1770" E' },
    ]);
    expect(coordinateRows(null, [210.25, -0.0001])).toEqual([
      { label: 'X', value: '210.250' },
      { label: 'Y', value: '0.000' },
    ]);
    // Where a projection has no answer.
    expect(coordinateRows('EPSG:3812', [Number.NaN, Number.POSITIVE_INFINITY])).toEqual([
      { label: 'X', value: '–' },
      { label: 'Y', value: '–' },
    ]);
    expect(coordinateRows(ETRS89, [Number.NaN, Number.NaN])).toEqual([
      { label: 'φ', value: '–' },
      { label: 'λ', value: '–' },
    ]);
  });

  it('gives the point in the second CRS, approximate across BD72 until the grid loads', () => {
    // Lambert 2008's origin is (649328, 665262) at 50°47'52.134" N, 4°21'33.177" E (EPSG).
    const geographic = secondCoordinates('EPSG:3812', ETRS89, [649328, 665262]);
    expect(geographic).toEqual({ rows: coordinateRows(ETRS89, [4.359215833333, 50.797815]), approximate: false });
    const lambert = secondCoordinates('EPSG:31370', 'EPSG:3812', [150000, 170000]);
    expect(lambert.approximate).toBe(true);
    expect(lambert.rows.map((row) => row.label)).toEqual(['X', 'Y']);
  });
});
