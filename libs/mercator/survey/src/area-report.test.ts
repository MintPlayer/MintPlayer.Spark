import { describe, expect, it } from 'vitest';
import { areaReport, parcelSides, type AreaReportLabels, type AreaReportParcel } from './area-report';
import { reportText } from './report';

const LABELS: AreaReportLabels = {
  title: 'Areas',
  parcels: 'Parcels',
  corners: 'Corners',
  sides: 'Sides',
  corner: 'Corner',
  x: 'X',
  y: 'Y',
  from: 'From',
  to: 'To',
  length: 'Length',
  radius: 'Radius',
  arcLength: 'Arc length',
  area: 'Area',
  perimeter: 'Perimeter',
  total: 'Total',
};
const FORMAT = {
  coordinate: (v: number) => v.toFixed(3),
  length: (v: number) => v.toFixed(3),
  perimeter: (v: number) => `${v.toFixed(3)} m`,
  area: (v: number) => `${v.toFixed(0)} m²`,
};

// Invented, at Lambert size.
const X0 = 150000;
const Y0 = 170000;
const LOT_A: AreaReportParcel = {
  name: 'A',
  corners: [
    { name: 'P1', x: X0, y: Y0 },
    { name: 'P2', x: X0 + 10, y: Y0 },
    { name: 'P3', x: X0 + 10, y: Y0 + 10 },
    { name: 'P4', x: X0, y: Y0 + 10 },
  ],
};
// The top side is a semicircle.
const LOT_B: AreaReportParcel = {
  name: 'B',
  corners: [
    { name: 'Q1', x: X0 + 20, y: Y0 },
    { name: 'Q2', x: X0 + 30, y: Y0 },
    { name: 'Q3', x: X0 + 30, y: Y0 + 10, bulge: 1 },
    { name: 'Q4', x: X0 + 20, y: Y0 + 10 },
  ],
};

describe('the sides of a parcel', () => {
  it('gives straight sides a length only', () => {
    const sides = parcelSides(LOT_A);
    expect(sides.map((s) => [s.from, s.to, s.length])).toEqual([['P1', 'P2', 10], ['P2', 'P3', 10], ['P3', 'P4', 10], ['P4', 'P1', 10]].map(([f, t, l]) => [f, t, expect.closeTo(l as number, 9)]));
    expect(sides.every((s) => s.radius === null && s.arcLength === null)).toBe(true);
  });

  it('gives an arc its chord, radius and length along the arc', () => {
    const arc = parcelSides(LOT_B)[2];
    expect(arc.length).toBeCloseTo(10, 9);
    expect(arc.radius).toBeCloseTo(5, 9);
    expect(arc.arcLength).toBeCloseTo(5 * Math.PI, 9);
  });
});

describe('the area report (surveying PRD D23)', () => {
  it('lists corners, sides, area and perimeter per parcel, and the sum', () => {
    const report = areaReport([LOT_A, LOT_B], LABELS, FORMAT);
    expect(report.title).toBe('Areas');
    expect(report.facts).toEqual([
      ['Parcels', '2'],
      ['A: Area', '100 m²'],
      ['A: Perimeter', '40.000 m'],
      ['B: Area', '139 m²'],
      ['B: Perimeter', `${(30 + 5 * Math.PI).toFixed(3)} m`],
      ['Total: Area', '239 m²'],
    ]);
    expect(report.tables.map((t) => t.title)).toEqual(['A: Corners', 'A: Sides', 'B: Corners', 'B: Sides']);
    expect(report.tables[0].rows[1]).toEqual(['P2', '150010.000', '170000.000']);
    expect(report.tables[3].rows[2]).toEqual(['Q3', 'Q4', '10.000', '5.000', (5 * Math.PI).toFixed(3)]);
    expect(report.tables[3].rows[0]).toEqual(['Q1', 'Q2', '10.000', '', '']);
  });

  it('writes no sum for one parcel', () => {
    const report = areaReport([LOT_A], LABELS, FORMAT);
    expect(report.facts.some(([label]) => label.startsWith('Total'))).toBe(false);
  });

  it('is a report the text writer takes', () => {
    const text = reportText(areaReport([LOT_B], LABELS, FORMAT));
    expect(text).toContain('B: Corners');
    expect(text).toContain('Arc length');
  });

  it('takes its texts and its numbers from the caller', () => {
    const dutch: AreaReportLabels = { ...LABELS, area: 'Oppervlakte', total: 'Totaal' };
    const report = areaReport([LOT_A], dutch, { ...FORMAT, area: (v) => `${v.toFixed(0)} m²` });
    expect(report.facts[1]).toEqual(['A: Oppervlakte', '100 m²']);
  });
});
