import type { PackComponent, PackFile, PackIndexEntry } from '@mintplayer/mercator-pcb';
import { describe, expect, it } from 'vitest';
import {
  builtInRow,
  componentValues,
  copiesOf,
  fileOf,
  filterParts,
  groupParts,
  MINE,
  newerCopies,
  originStatus,
  overQuota,
  ownRow,
  packVersions,
  searchWords,
  sourceOfUpstream,
  splitRef,
  splitUpstream,
  upstreamOf,
  withFootprint,
  type PcbUsage,
} from './parts-library';

// The parts page's pure half (docs/mercator_pcb_PRD.md §5.4 L8): the rows, the search, the filter and the groups.

const entry = (kind: string, source: string, library: string, name: string, description = '', keywords = '', hash = ''): PackIndexEntry => ({
  kind,
  source,
  library,
  name,
  description,
  keywords,
  hash,
  packageKey: '',
  landKind: '',
  variant: '',
});

const rows = [
  builtInRow(entry('symbol', 'kicad', 'Device', 'R', 'Resistor', 'R res resistor')),
  builtInRow(entry('symbol', 'kicad', 'Device', 'C', 'Unpolarized capacitor', 'cap capacitor')),
  builtInRow(entry('symbol', 'kicad', 'Amplifier_Operational', 'LM358', 'Low-Power, Dual Operational Amplifiers', 'dual opamp')),
  builtInRow(entry('symbol', 'librepcb', 'LibrePCB Base', 'Resistor', 'A resistor (EU)', 'resistor')),
  builtInRow(entry('footprint', 'kicad', 'Resistor_SMD', 'R_0603_1608Metric', 'Resistor SMD 0603', 'resistor')),
  ownRow('symbol', { id: 'k1', name: 'My resistor', library: 'Passives', upstream: 'kicad/Device:R' }),
  ownRow('symbol', { id: 'k2', name: 'Logo', library: null }),
];

describe('parts library', () => {
  it('finds a part only when every word is in its name, description, keywords or library, ignoring case', () => {
    const names = (query: string) => filterParts(rows, 'symbol', 'all', searchWords(query)).map((row) => row.name);

    expect(names('')).toEqual(['R', 'C', 'LM358', 'Resistor', 'My resistor', 'Logo']);
    expect(names('RESISTOR')).toEqual(['R', 'Resistor', 'My resistor']);
    expect(names('resistor eu')).toEqual(['Resistor']);
    expect(names('  dual   amplifier_operational ')).toEqual(['LM358']);
    expect(names('passives')).toEqual(['My resistor']);
    expect(names('capacitor resistor')).toEqual([]);
  });

  it('keeps a tab to its kind and a source to its own parts', () => {
    expect(filterParts(rows, 'footprint', 'all', []).map((row) => row.name)).toEqual(['R_0603_1608Metric']);
    expect(filterParts(rows, 'symbol', 'librepcb', []).map((row) => row.name)).toEqual(['Resistor']);
    expect(filterParts(rows, 'symbol', 'mine', []).map((row) => row.name)).toEqual(['My resistor', 'Logo']);
    expect(filterParts(rows, 'component', 'all', [])).toEqual([]);
  });

  it("groups by library, the user's own first, and orders by name as a person counts", () => {
    const many = [...rows, builtInRow(entry('symbol', 'kicad', 'Device', 'R10')), builtInRow(entry('symbol', 'kicad', 'Device', 'R2'))];
    const groups = groupParts(filterParts(many, 'symbol', 'all', []));

    expect(groups.map((group) => group.key)).toEqual([`${MINE}/`, `${MINE}/Passives`, 'kicad/Amplifier_Operational', 'kicad/Device', 'librepcb/LibrePCB Base']);
    expect(groups.find((group) => group.key === 'kicad/Device')!.rows.map((row) => row.name)).toEqual(['C', 'R', 'R2', 'R10']);
  });

  it('names a built-in part as the server reads it, and splits a reference at its first colon', () => {
    expect(upstreamOf('librepcb', 'LibrePCB Base', 'Op-Amp: Dual')).toBe('librepcb/LibrePCB Base:Op-Amp: Dual');
    expect(splitRef('Device:R')).toEqual({ library: 'Device', name: 'R' });
    expect(splitRef('LibrePCB Base:Op-Amp: Dual')).toEqual({ library: 'LibrePCB Base', name: 'Op-Amp: Dual' });
    expect(splitRef('R')).toBeNull();
    expect(splitRef(':R')).toBeNull();
    expect(splitRef('Device:')).toBeNull();
  });

  it("finds a library's file within its source, and the user's copies by the part they copy", () => {
    const files = [
      { source: 'kicad', library: 'Device', path: 'kicad/Device.json.gz' },
      { source: 'librepcb', library: 'Device', path: 'librepcb/Device.json.gz' },
    ] as PackFile[];
    expect(fileOf(files, 'librepcb', 'Device')?.path).toBe('librepcb/Device.json.gz');
    expect(fileOf(files, 'kicad', 'Missing')).toBeUndefined();

    const copies = copiesOf([...rows, ownRow('component', { id: 'pcbcomponents/1', name: 'R', upstream: 'kicad/Device:R' })]);
    expect([...copies.symbols]).toEqual([['kicad/Device:R', 'k1']]);
    expect([...copies.footprints]).toEqual([]);
    expect([...copies.components]).toEqual([['kicad/Device:R', 'pcbcomponents/1']]);
  });

  it("makes a built-in component's values: its parts by the user's copies, a package per footprint, a pin-pad row per pad", () => {
    const network = {
      name: 'R_Network02',
      prefix: '',
      description: '2 resistor network',
      keywords: '',
      datasheet: '',
      gates: [
        { name: 'A', symbol: 'Device:R_Net' },
        { name: 'B', symbol: 'Device:R_Net' },
      ],
      footprints: [
        { footprint: 'Resistor_SMD:R_Array_2', pinPads: [{ gate: 'A', pin: '1', pads: ['1'] }, { gate: 'B', pin: '1', pads: ['2', '3'] }] },
        // A footprint of the same name in another library: its package takes " (2)".
        { footprint: 'Resistor_THT:R_Array_2', pinPads: [{ gate: 'A', pin: '1', pads: ['1'] }] },
      ],
      parameters: [{ name: 'Value', value: 'R_Network02' }],
    } as unknown as PackComponent;
    const ids = new Map([
      ['Device:R_Net', 'Drawings/s1'],
      ['Resistor_SMD:R_Array_2', 'Drawings/f1'],
      ['Resistor_THT:R_Array_2', 'Drawings/f2'],
    ]);

    expect(componentValues(network, 'Device', 'kicad/Device:R_Network02', ids)).toEqual({
      Name: 'R_Network02',
      Prefix: 'U',
      Library: 'Device',
      Description: '2 resistor network',
      Datasheet: null,
      Gates: [
        { Name: 'A', Symbol: 'Drawings/s1' },
        { Name: 'B', Symbol: 'Drawings/s1' },
      ],
      Footprints: [
        { Name: 'R_Array_2', Footprint: 'Drawings/f1' },
        { Name: 'R_Array_2 (2)', Footprint: 'Drawings/f2' },
      ],
      PinPads: [
        { Package: 'R_Array_2', Gate: 'A', Pin: '1', Pad: '1' },
        { Package: 'R_Array_2', Gate: 'B', Pin: '1', Pad: '2' },
        { Package: 'R_Array_2', Gate: 'B', Pin: '1', Pad: '3' },
        { Package: 'R_Array_2 (2)', Gate: 'A', Pin: '1', Pad: '1' },
      ],
      Parameters: [{ Name: 'Value', Value: 'R_Network02' }],
      Upstream: 'kicad/Device:R_Network02',
      UpstreamVersion: null,
    });
  });

  it('says when the packs have a newer version of a copy, never changing what it cannot compare (#903, D28)', () => {
    const v1 = 'a'.repeat(32);
    const v2 = 'b'.repeat(32);
    const packs = [builtInRow(entry('symbol', 'kicad', 'Device', 'R', '', '', v2)), builtInRow(entry('symbol', 'kicad', 'Device', 'C', '', '', v1))];
    const versions = packVersions(packs);
    const copy = (name: string, upstream: string, upstreamVersion: string | null) => ownRow('symbol', { id: name, name, upstream, upstreamVersion });

    const old = copy('My R', 'kicad/Device:R', v1);
    expect(originStatus(old, versions)).toBe('newer');
    expect(originStatus(copy('My C', 'kicad/Device:C', v1), versions)).toBe('current');
    // Copied before versions were stamped: nothing to compare. An origin the packs lost, and a part that is no copy, are told apart.
    expect(originStatus(copy('Old R', 'kicad/Device:R', null), versions)).toBe('unknown');
    expect(originStatus(copy('Gone', 'kicad/Device:Q', v1), versions)).toBe('missing');
    expect(originStatus(ownRow('symbol', { id: 'x', name: 'Own' }), versions)).toBe('none');
    // The kind is part of the key: a footprint named like the symbol is another part.
    expect(originStatus(ownRow('footprint', { id: 'f', name: 'R', upstream: 'kicad/Device:R', upstreamVersion: v1 }), versions)).toBe('missing');

    expect(newerCopies([old, copy('My C', 'kicad/Device:C', v1), copy('Old R', 'kicad/Device:R', null)], versions).map((row) => row.name)).toEqual(['My R']);
    expect(sourceOfUpstream('librepcb/LibrePCB Base:Op-Amp')).toBe('librepcb');
    expect(splitUpstream('librepcb/LibrePCB Base:Op-Amp: Dual')).toEqual({ source: 'librepcb', library: 'LibrePCB Base', name: 'Op-Amp: Dual' });
    expect(splitUpstream('drawing abc')).toBeNull();
  });

  it('refuses before anything is made what does not fit, naming the first kind short', () => {
    const usage: PcbUsage = { symbols: { count: 1998, max: 2000 }, footprints: { count: 2000, max: 2000 }, components: { count: 0, max: 2000 } };

    expect(overQuota(usage, { symbols: 2, footprints: 0, components: 1 })).toBeNull();
    expect(overQuota(usage, { symbols: 3, footprints: 0, components: 1 })).toEqual({ kind: 'symbols', room: 2, needed: 3 });
    expect(overQuota(usage, { symbols: 0, footprints: 1, components: 0 })).toEqual({ kind: 'footprints', room: 0, needed: 1 });
    // A count past its limit (a limit lowered since) leaves no room, never a negative one.
    expect(overQuota({ ...usage, components: { count: 2100, max: 2000 } }, { symbols: 0, footprints: 0, components: 1 })).toEqual({ kind: 'components', room: 0, needed: 1 });
  });
});

describe('withFootprint (D15, #901)', () => {
  it('gives a component that names no footprint the one picked, each pin on the pad of its number, per gate', () => {
    const component = {
      name: '4011',
      gates: [
        { name: 'A', symbol: 'CMOS:4011_A' },
        { name: 'E', symbol: 'CMOS:4011_E' },
      ],
      footprints: [],
    } as unknown as PackComponent;
    const symbols = new Map([
      ['CMOS:4011_A', { pins: [{ number: '1' }, { number: '2' }, { number: '3' }] }],
      // A power gate: a repeated number maps once, an unnumbered pin not at all.
      ['CMOS:4011_E', { pins: [{ number: '14' }, { number: '7' }, { number: '7' }, { number: '' }] }],
    ]);
    const fitted = withFootprint(component, 'Package_DIP:DIP-14_W7.62mm', symbols);
    expect(fitted.footprints).toEqual([
      {
        footprint: 'Package_DIP:DIP-14_W7.62mm',
        device: '',
        pinPads: [
          { gate: 'A', pin: '1', pads: ['1'] },
          { gate: 'A', pin: '2', pads: ['2'] },
          { gate: 'A', pin: '3', pads: ['3'] },
          { gate: 'E', pin: '14', pads: ['14'] },
          { gate: 'E', pin: '7', pads: ['7'] },
        ],
      },
    ]);
    expect(component.footprints).toEqual([]);
  });
});
