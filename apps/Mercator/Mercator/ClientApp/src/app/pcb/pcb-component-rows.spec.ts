import type { EntityType, PersistentObject, PersistentObjectAttribute } from '@mintplayer/ng-spark/models';
import { describe, expect, it } from 'vitest';
import { gatesOf, packagesOf, padsTyped, pinPadsAttribute, pinPadsOf, PIN_PAD_TYPE, rowTypeResolver, sameMap, simulationAttribute, simulationOfItem, withPackage, type PackageRow } from './pcb-component-rows';

// A PcbComponent's lists as Spark sends them (docs/mercator_pcb_PRD.md §5.4 L7): nested objects, a reference column with its breadcrumb.

const column = (name: string, value: unknown, breadcrumb?: string): PersistentObjectAttribute =>
  ({ id: name, name, value, dataType: 'string', isArray: false, isRequired: false, isReadOnly: false, order: 0, rules: [], ...(breadcrumb === undefined ? {} : { breadcrumb }) }) as PersistentObjectAttribute;

const nested = (...attributes: PersistentObjectAttribute[]): PersistentObject => ({ id: '', name: 'Row', objectTypeId: 'row', attributes });

const list = (name: string, objects: PersistentObject[]): PersistentObjectAttribute =>
  ({ id: name, name, value: null, dataType: 'AsDetail', isArray: true, isRequired: false, isReadOnly: false, order: 0, rules: [], objects, asDetailType: `Mercator.Entities.${name}` }) as PersistentObjectAttribute;

const component: PersistentObject = {
  id: 'pcbcomponents/1',
  name: 'PcbComponent',
  objectTypeId: 'component',
  etag: 'A:1',
  attributes: [
    column('Name', 'LM358'),
    list('Gates', [nested(column('Name', 'A'), column('Symbol', 'Drawings/s1', 'Op-amp')), nested(column('Name', 'B'), column('Symbol', null))]),
    list('Footprints', [nested(column('Name', 'SOIC-8'), column('Footprint', 'Drawings/f1', 'SOIC-8_3.9x4.9mm'))]),
    list('PinPads', [nested(column('Package', 'SOIC-8'), column('Gate', 'A'), column('Pin', '1'), column('Pad', '1'))]),
  ],
};

const rowType: EntityType = {
  id: 'pinpad',
  name: 'PcbComponentPinPad',
  clrType: PIN_PAD_TYPE,
  attributes: ['Package', 'Gate', 'Pin', 'Pad'].map((name, order) => ({ id: name, name, dataType: 'string', isArray: false, isRequired: false, isReadOnly: false, order, rules: [] })),
} as unknown as EntityType;

describe('a component as the pins panel reads it', () => {
  it('reads the gates and packages with their parts by id and name, and a gate without a symbol', () => {
    expect(gatesOf(component)).toEqual([
      { name: 'A', symbol: 'Drawings/s1', symbolName: 'Op-amp' },
      { name: 'B', symbol: null, symbolName: null },
    ]);
    expect(packagesOf(component)).toEqual([{ name: 'SOIC-8', footprint: 'Drawings/f1', footprintName: 'SOIC-8_3.9x4.9mm' }]);
    expect(pinPadsOf(component)).toEqual([{ package: 'SOIC-8', gate: 'A', pin: '1', pad: '1' }]);
  });

  it('writes the map as the PinPads attribute alone, a nested object per row', () => {
    const map: PackageRow[] = [
      { package: 'SOIC-8', gate: 'A', pin: '1', pad: '1' },
      { package: 'SOIC-8', gate: 'A', pin: '2', pad: '2' },
    ];
    const attribute = pinPadsAttribute(component, map, rowType, () => undefined);
    expect(attribute.name).toBe('PinPads');
    expect(attribute.value).toBeNull();
    expect(attribute.isValueChanged).toBe(true);
    expect(attribute.objects?.map((row) => row.attributes.map((a) => [a.name, a.value]))).toEqual([
      [['Package', 'SOIC-8'], ['Gate', 'A'], ['Pin', '1'], ['Pad', '1']],
      [['Package', 'SOIC-8'], ['Gate', 'A'], ['Pin', '2'], ['Pad', '2']],
    ]);
  });

  it('compares maps whatever the order of their rows, and replaces one package keeping the others', () => {
    const a: PackageRow = { package: 'P', gate: '', pin: '1', pad: '1' };
    const b: PackageRow = { package: 'P', gate: '', pin: '2', pad: '2' };
    const other: PackageRow = { package: 'Q', gate: '', pin: '1', pad: '3' };
    expect(sameMap([a, b], [b, a])).toBe(true);
    expect(sameMap([a, b], [a])).toBe(false);
    expect(sameMap([a], [{ ...a, pad: '9' }])).toBe(false);
    expect(withPackage([a, other, b], 'P', [{ gate: '', pin: '1', pad: '4' }])).toEqual([other, { package: 'P', gate: '', pin: '1', pad: '4' }]);
  });

  it('finds a row type in its parent first, since the catalogue leaves row types out', () => {
    const parent = { id: 'component', name: 'PcbComponent', clrType: 'Mercator.Entities.PcbComponent', attributes: [], detailTypes: [rowType] } as unknown as EntityType;
    const other = { ...rowType, id: 'catalogue copy' } as EntityType;
    expect(rowTypeResolver(parent, [])(PIN_PAD_TYPE)).toBe(rowType);
    expect(rowTypeResolver(parent, [other])(PIN_PAD_TYPE)).toBe(rowType);
    expect(rowTypeResolver({ ...parent, detailTypes: undefined }, [other])(PIN_PAD_TYPE)).toBe(other);
    expect(rowTypeResolver(parent, [])('Mercator.Entities.Nothing')).toBeUndefined();
  });

  it('reads the pads typed for a pin: commas, spaces or semicolons, each once', () => {
    expect(padsTyped(' 4, 11 ;17  4 ')).toEqual(['4', '11', '17']);
    expect(padsTyped('')).toEqual([]);
  });
});

describe('a component’s simulation model', () => {
  const model = {
    kind: 8 as const,
    part: '',
    settings: [{ name: 'volt', value: '5' }],
    pins: [{ unit: 0, node: 'in', gate: 'A', pin: '3' }],
    text: { name: 'Mine', entry: 'mine', text: '.subckt mine in\n.ends' },
  };
  const having = (value: unknown): PersistentObject => ({ ...component, attributes: [...component.attributes, column('Simulation', value)] });

  it('is stored as the server checks it, and read back with the component it is of', () => {
    const attribute = simulationAttribute(having(null), model)!;
    expect(attribute.isValueChanged).toBe(true);
    expect(JSON.parse(attribute.value as string)).toEqual({ ...model, pins: [{ unit: 0, node: 'in', gate: 'A', number: '3' }] });
    const stored = having(attribute.value);
    expect(simulationOfItem(stored)).toEqual({ ...model, text: { ...model.text, libraryId: 'pcbcomponents/1' } });
    expect(simulationAttribute(stored, simulationOfItem(stored)!)).toBeNull();
  });

  it('is none without the attribute, without a value, and for a text that is no model', () => {
    expect([component, having(null), having(''), having('{')].map(simulationOfItem)).toEqual([undefined, undefined, undefined, undefined]);
  });
});
