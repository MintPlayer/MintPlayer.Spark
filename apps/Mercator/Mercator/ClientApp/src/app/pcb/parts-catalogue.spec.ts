import type { PackComponent, PackIndexEntry } from '@mintplayer/mercator-pcb';
import { describe, expect, it } from 'vitest';
import { byKind, packageOf, packageRows, variantFor } from './parts-catalogue';
import { builtInRow, componentValues, componentVariants, ownRow, withVariant } from './parts-library';

// The package catalogue (docs/mercator_pcb_followups_PRD.md D30, D31, #904) and the copy of one variant (D14): the rows the unified view
// merges, in what order, and what a copy of a variant brings.

const footprint = (source: string, library: string, name: string, packageKey: string, landKind = '', variant = 'nominal'): PackIndexEntry =>
  ({ kind: 'footprint', source, library, name, description: '', keywords: '', packageKey, landKind, variant }) as PackIndexEntry;

const label = (key: string) => (key === 'chip:0805' ? '0805 (2012 metric)' : key === 'chip:01005' ? '01005 (0402 metric)' : key);

const rows = [
  builtInRow(footprint('librepcb', 'LibrePCB Base', 'RESC2012 (0805)_Density Level A (max protrusion)', 'chip:0805', 'resistor', 'density-a')),
  builtInRow(footprint('librepcb', 'LibrePCB Base', 'RESC2012 (0805)_Density Level B (median protrusion)', 'chip:0805', 'resistor', 'density-b')),
  builtInRow(footprint('kicad', 'Capacitor_SMD', 'C_0805_2012Metric', 'chip:0805', 'capacitor')),
  builtInRow(footprint('kicad', 'Resistor_SMD', 'R_0805_2012Metric_Pad1.20x1.40mm_HandSolder', 'chip:0805', 'resistor', 'hand-solder')),
  builtInRow(footprint('kicad', 'Resistor_SMD', 'R_0805_2012Metric', 'chip:0805', 'resistor')),
  builtInRow(footprint('kicad', 'Resistor_SMD', 'C_01005_0402Metric', 'chip:01005', 'capacitor')),
  builtInRow(footprint('kicad', 'Connector_JST', 'JST_SH_BM03B', '')),
  ownRow('footprint', { id: 'k1', name: 'My 0805', library: null }),
];

describe('the package catalogue', () => {
  it('merges the libraries into one row per package, and leaves what has no key alone', () => {
    const { packages, rest } = packageRows(rows, label);

    expect(packages.map((row) => [row.key, row.label, row.variants.length])).toEqual([
      ['chip:01005', '01005 (0402 metric)', 1],
      ['chip:0805', '0805 (2012 metric)', 5],
    ]);
    expect(rest.map((row) => row.name)).toEqual(['JST_SH_BM03B', 'My 0805']);
  });

  it('never merges the metric 0402 (imperial 01005) with the imperial 0402: their keys differ', () => {
    const merged = packageRows([builtInRow(footprint('kicad', 'C', 'C_01005_0402Metric', 'chip:01005')), builtInRow(footprint('kicad', 'C', 'C_0402_1005Metric', 'chip:0402'))], label);

    expect(merged.packages.map((row) => row.key)).toEqual(['chip:01005', 'chip:0402']);
  });

  it('offers KiCad first, then LibrePCB; within a source the kind, then the nominal before the density levels and the hand-solder pads', () => {
    const p0805 = packageRows(rows, label).packages.find((row) => row.key === 'chip:0805')!;

    expect(p0805.variants.map((row) => `${row.source}/${row.landKind}/${row.variant}`)).toEqual([
      'kicad/resistor/nominal',
      'kicad/resistor/hand-solder',
      'kicad/capacitor/nominal',
      'librepcb/resistor/density-b',
      'librepcb/resistor/density-a',
    ]);
    expect(p0805.preferred.name).toBe('R_0805_2012Metric');
  });

  it('opens with the land pattern of the kind the context asks for, else the preferred one', () => {
    const p0805 = packageRows(rows, label).packages.find((row) => row.key === 'chip:0805')!;

    expect(variantFor(p0805, 'capacitor').name).toBe('C_0805_2012Metric');
    expect(variantFor(p0805, 'led').name).toBe('R_0805_2012Metric');
    expect(variantFor(p0805, null).name).toBe('R_0805_2012Metric');
  });

  it('lists a row\'s land patterns by kind, in the kinds\' order', () => {
    const p0805 = packageRows(rows, label).packages.find((row) => row.key === 'chip:0805')!;

    expect(byKind(p0805).map((group) => [group.landKind, group.variants.length])).toEqual([
      ['resistor', 4],
      ['capacitor', 1],
    ]);
  });

  it('finds the row a footprint belongs to', () => {
    const { packages } = packageRows(rows, label);

    expect(packageOf(packages, rows[2]!)?.key).toBe('chip:0805');
    expect(packageOf(packages, rows[6]!)).toBeNull();
    expect(packageOf(packages, rows[7]!)).toBeNull();
  });

  it('is a view over the same rows: a variant is the index entry\'s own row', () => {
    const { packages } = packageRows(rows, label);

    expect(packages.find((row) => row.key === 'chip:0805')!.variants.every((variant) => rows.includes(variant))).toBe(true);
  });
});

describe('the copy of one variant (D14)', () => {
  const component = {
    name: 'LED',
    prefix: 'D',
    description: '',
    keywords: '',
    datasheet: '',
    gates: [{ name: 'A', symbol: 'L:LED' }],
    footprints: [
      { footprint: 'L:LED-THT-RED_Vertical', device: 'LED 5mm red, vertical', pinPads: [{ gate: 'A', pin: '1', pads: ['1'] }] },
      { footprint: 'L:LED-THT-GREEN_Vertical', device: 'LED 5mm green, vertical', pinPads: [{ gate: 'A', pin: '1', pads: ['1'] }] },
      { footprint: 'L:LED-0805', device: '', pinPads: [{ gate: 'A', pin: '1', pads: ['2'] }] },
    ],
    parameters: [],
  } as unknown as PackComponent;

  it('names each footprint choice by its device and land pattern', () => {
    expect(componentVariants(component).map((variant) => variant.label)).toEqual([
      'LED 5mm red, vertical · LED-THT-RED_Vertical',
      'LED 5mm green, vertical · LED-THT-GREEN_Vertical',
      'LED-0805',
    ]);
  });

  it('brings the chosen land pattern only: one package, its pin-to-pad rows alone', () => {
    const values = componentValues(withVariant(component, 1), 'L', 'librepcb/L:LED', new Map([['L:LED', 's'], ['L:LED-THT-GREEN_Vertical', 'f']]));

    expect(values['Footprints']).toEqual([{ Name: 'LED-THT-GREEN_Vertical', Footprint: 'f' }]);
    expect(values['PinPads']).toEqual([{ Package: 'LED-THT-GREEN_Vertical', Gate: 'A', Pin: '1', Pad: '1' }]);
  });

  it('keeps the whole component when the variant is not one of its choices', () => {
    expect(withVariant(component, 9)).toBe(component);
  });
});
