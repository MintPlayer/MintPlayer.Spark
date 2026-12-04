import type { PropertyKind, PropertyRow, PropertyValue, StyleKind } from '@mintplayer/mercator-snap';
import { type EntityType, type PersistentObject, type SparkClientRefusal } from '@mintplayer/ng-spark/models';
import { describe, expect, it, vi } from 'vitest';
import lineModel from '../../../../App_Data/Model/MercatorLineStyle.json';
import planeModel from '../../../../App_Data/Model/MercatorPlaneStyle.json';
import pointModel from '../../../../App_Data/Model/MercatorPointStyle.json';
import { mercatorStyleActions, STYLE_TYPES, styleActions, type StyleContext } from './style-objects';

/**
 * The Style dialog's tabs (docs/mercator_PRD.md §5.55, D70, D71, D79): a kind's rows on its style type, the plane's Fill
 * from its own rows and its Border from its boundary's, and a save that hands the changes to the dialog by target.
 */

const TYPES: Readonly<Record<StyleKind, EntityType>> = {
  point: pointModel.persistentObject as unknown as EntityType,
  line: lineModel.persistentObject as unknown as EntityType,
  plane: planeModel.persistentObject as unknown as EntityType,
};

const row = (key: string, kind: PropertyKind, value: PropertyValue | null, extra: Partial<PropertyRow> = {}): PropertyRow => ({
  key,
  section: 'general',
  kind,
  value,
  varies: false,
  readOnly: false,
  ...extra,
});

/** A style's rows, ByLayer throughout. */
const BY_LAYER: readonly PropertyRow[] = [
  row('layer', 'layer', '0'),
  row('color', 'color', 256),
  row('linetype', 'linetype', 'ByLayer'),
  row('linetypeScale', 'number', 1),
  row('lineweight', 'lineweight', -1),
  row('transparency', 'transparency', -1),
];

/** A solid hatch's own rows: an index colour, its pattern's scale and angle. */
const PLANE_ROWS: readonly PropertyRow[] = [
  row('layer', 'layer', '0'),
  row('color', 'color', 2),
  row('transparency', 'transparency', -1),
  row('patternScale', 'number', 1),
  row('patternAngle', 'angle', 0),
];

function context(kind: StyleKind, rows: readonly PropertyRow[], borderRows: readonly PropertyRow[] = []): StyleContext {
  return {
    kind,
    rows,
    borderRows,
    layers: ['0', 'Walls'],
    linetypes: ['ByLayer', 'ByBlock', 'Continuous', 'DASHED'],
    angleUnit: 'deg',
    addLayer: vi.fn(async () => null),
    collect: vi.fn(),
  };
}

const attribute = (object: PersistentObject, name: string) => {
  const found = object.attributes.find((a) => a.name === name);
  if (found === undefined) throw new Error(`no attribute ${name}`);
  return found;
};

function posted(object: PersistentObject, values: Readonly<Record<string, unknown>>): PersistentObject {
  return {
    ...object,
    attributes: object.attributes.map((a) => (a.name in values ? { ...a, value: values[a.name], isValueChanged: true } : a)),
  };
}

const load = (ctx: StyleContext) => styleActions.onLoad({ entityType: TYPES[ctx.kind], context: ctx }) as PersistentObject;
const save = (ctx: StyleContext, values: Readonly<Record<string, unknown>>) =>
  styleActions.onSave!({ entityType: TYPES[ctx.kind], context: ctx, object: posted(load(ctx), values), changed: Object.keys(values), isNew: false });

describe('the style types', () => {
  it('are one per kind, and every one of them, with the layer and linetype types, runs on the style actions', () => {
    expect(STYLE_TYPES).toEqual({ point: 'MercatorPointStyle', line: 'MercatorLineStyle', plane: 'MercatorPlaneStyle' });
    for (const kind of ['point', 'line', 'plane'] as const) {
      expect(TYPES[kind].name).toBe(STYLE_TYPES[kind]);
      expect(mercatorStyleActions[STYLE_TYPES[kind]]).toBe(styleActions);
    }
    expect(Object.keys(mercatorStyleActions)).toEqual(expect.arrayContaining(['MercatorLayer', 'MercatorLinetype']));
  });
});

describe('a line tab', () => {
  it('loads its rows as modes, with the layer and linetype candidates', () => {
    const line = load(context('line', BY_LAYER));
    expect(line.id).toBe('line');
    expect(attribute(line, 'ColorMode').value).toBe('ByLayer');
    expect(attribute(line, 'ColorIndex').showedOn).toBe('None');
    expect(attribute(line, 'LinetypeMode').value).toBe('ByLayer');
    expect(attribute(line, 'LinetypeScale').value).toBe(1);
    expect(attribute(line, 'Layer').options?.map((o) => o.key)).toEqual(['0', 'Walls']);
    expect(attribute(line, 'Linetype').options?.map((o) => o.key)).toEqual(['Continuous', 'DASHED']);
    expect(line.isBulkEdit).toBe(false);
  });

  it('hands its changes to the dialog under its kind, writing nothing itself', async () => {
    const ctx = context('line', BY_LAYER);
    expect(await save(ctx, { ColorMode: 'Index', ColorIndex: 1, LinetypeScale: 2 })).toBeUndefined();
    expect(ctx.collect).toHaveBeenCalledTimes(1);
    expect(ctx.collect).toHaveBeenCalledWith('line', [
      { key: 'color', value: 1 },
      { key: 'linetypeScale', value: 2 },
    ]);
  });

  it('refuses a mode without its value and hands nothing over', async () => {
    const ctx = context('line', BY_LAYER);
    const refused = (await save(ctx, { TransparencyMode: 'Value', Transparency: 95 })) as SparkClientRefusal;
    expect(refused.validationErrors[0].attributeName).toBe('Transparency');
    expect(refused.validationErrors[0].errorMessage).toEqual(expect.objectContaining({ en: 'Enter a percentage from 0 to 90.' }));
    expect(ctx.collect).not.toHaveBeenCalled();
  });
});

describe('a plane tab', () => {
  it('loads its Fill from its own rows and its Border from its boundary rows', () => {
    const plane = load(context('plane', PLANE_ROWS, BY_LAYER));
    expect(attribute(plane, 'FillColorMode').value).toBe('Index');
    expect(attribute(plane, 'FillColorIndex').value).toBe(2);
    expect(attribute(plane, 'FillColorIndex').showedOn).toBe('PersistentObject');
    expect(attribute(plane, 'FillTransparencyMode').value).toBe('ByLayer');
    expect(attribute(plane, 'PatternScale').value).toBe(1);
    expect(attribute(plane, 'BorderColorMode').value).toBe('ByLayer');
    expect(attribute(plane, 'BorderColorIndex').showedOn).toBe('None');
    expect(attribute(plane, 'BorderLinetypeMode').value).toBe('ByLayer');
    expect(attribute(plane, 'BorderLinetypeScale').value).toBe(1);
    expect(attribute(plane, 'BorderLinetypeMode').isReadOnly).toBe(false);
  });

  it('is in bulk edit when its rows or its boundary rows differ', () => {
    const varying = BY_LAYER.map((r) => (r.key === 'color' ? row('color', 'color', null, { varies: true }) : r));
    expect(load(context('plane', PLANE_ROWS, varying)).isBulkEdit).toBe(true);
    expect(load(context('plane', PLANE_ROWS, BY_LAYER)).isBulkEdit).toBe(false);
  });

  it('hands the Fill to the plane and the Border to the border, in one save', async () => {
    const ctx = context('plane', PLANE_ROWS, BY_LAYER);
    await save(ctx, { FillColorIndex: 5, PatternScale: 2, BorderColorMode: 'Index', BorderColorIndex: 3 });
    expect(ctx.collect).toHaveBeenCalledTimes(2);
    expect(ctx.collect).toHaveBeenCalledWith('plane', [
      { key: 'patternScale', value: 2 },
      { key: 'color', value: 5 },
    ]);
    expect(ctx.collect).toHaveBeenCalledWith('border', [{ key: 'color', value: 3 }]);
  });

  it('hands only the border over when only the Border changed', async () => {
    const ctx = context('plane', PLANE_ROWS, BY_LAYER);
    await save(ctx, { BorderLineweightMode: 'Value', BorderLineweight: 0.5 });
    expect(ctx.collect).toHaveBeenCalledTimes(1);
    expect(ctx.collect).toHaveBeenCalledWith('border', [{ key: 'lineweight', value: 50 }]);
  });

  it('refuses a Border mode without its value under the Border field', async () => {
    const ctx = context('plane', PLANE_ROWS, BY_LAYER);
    const refused = (await save(ctx, { BorderLineweightMode: 'Value', BorderLineweight: '' })) as SparkClientRefusal;
    expect(refused.validationErrors[0].attributeName).toBe('BorderLineweight');
    expect(ctx.collect).not.toHaveBeenCalled();
  });

  it('shows the Border field a chosen mode needs on refresh, with the linetype candidates', () => {
    const ctx = context('plane', PLANE_ROWS, BY_LAYER);
    const plane = styleActions.onRefresh!({
      entityType: TYPES.plane,
      context: ctx,
      object: posted(load(ctx), { BorderLinetypeMode: 'Value' }),
      triggeredBy: 'BorderLinetypeMode',
    }) as PersistentObject;
    expect(attribute(plane, 'BorderLinetype').showedOn).toBe('PersistentObject');
    expect(attribute(plane, 'BorderLinetype').value).toBe('Continuous');
    expect(attribute(plane, 'BorderLinetype').options?.map((o) => o.key)).toEqual(['Continuous', 'DASHED']);
    expect(attribute(plane, 'FillColorIndex').value).toBe(2);
  });

  it('without a border, shows the Border read-only and empty, and no mode field (#753 D10)', () => {
    const plane = load(context('plane', PLANE_ROWS));
    for (const name of ['BorderColorMode', 'BorderLinetypeMode', 'BorderLinetypeScale', 'BorderLineweightMode', 'BorderTransparencyMode']) {
      expect(attribute(plane, name).showedOn, name).toBe('PersistentObject');
      expect(attribute(plane, name).isReadOnly, name).toBe(true);
      expect(attribute(plane, name).value, name).toBeNull();
    }
    for (const name of ['BorderColorIndex', 'BorderTrueColor', 'BorderLinetype', 'BorderLineweight', 'BorderTransparency']) {
      expect(attribute(plane, name).showedOn, name).toBe('None');
    }
    // The Fill is still its own.
    expect(attribute(plane, 'FillColorIndex').value).toBe(2);
    expect(attribute(plane, 'FillColorMode').isReadOnly).toBe(false);
  });
});

describe('a point tab', () => {
  it('has only the colour, transparency and layer of its rows', () => {
    const point = load(context('point', BY_LAYER));
    expect(point.attributes.map((a) => a.name)).toEqual(['Layer', 'ColorMode', 'ColorIndex', 'TrueColor', 'TransparencyMode', 'Transparency']);
    expect(attribute(point, 'ColorMode').value).toBe('ByLayer');
    expect(attribute(point, 'TransparencyMode').value).toBe('ByLayer');
  });
});
