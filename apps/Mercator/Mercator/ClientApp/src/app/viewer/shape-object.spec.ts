import type { PropertyKind, PropertyRow, PropertyValue } from '@mintplayer/mercator-snap';
import { isSparkClientRefusal, type EntityType, type PersistentObject, type SparkClientRefusal } from '@mintplayer/ng-spark/models';
import { describe, expect, it, vi } from 'vitest';
import layerModel from '../../../../App_Data/Model/MercatorLayer.json';
import shapeModel from '../../../../App_Data/Model/MercatorShape.json';
import { layerActions, rowChanges, shapeActions, type LayerRefusal, type ShapeContext } from './shape-object';

/**
 * The properties sidebar's client objects (docs/spark_client_objects_PRD.md, docs/mercator_PRD.md §5.55): the worker's
 * rows on a `MercatorShape`, and a committed field back as the row change. The types are the server's own models.
 */

const SHAPE = shapeModel.persistentObject as unknown as EntityType;
const LAYER = layerModel.persistentObject as unknown as EntityType;

const row = (key: string, kind: PropertyKind, value: PropertyValue | null, extra: Partial<PropertyRow> = {}): PropertyRow => ({
  key,
  section: 'general',
  kind,
  value,
  varies: false,
  readOnly: false,
  ...extra,
});

/** A LINE's rows as the worker answers them: ByLayer throughout, an angle in radians. */
const LINE_ROWS: readonly PropertyRow[] = [
  row('type', 'type', 'Line', { readOnly: true }),
  row('layer', 'layer', '0'),
  row('color', 'color', 256),
  row('linetype', 'linetype', 'ByLayer'),
  row('linetypeScale', 'number', 1),
  row('lineweight', 'lineweight', -1),
  row('transparency', 'transparency', -1),
  row('startX', 'number', 152000.123456789, { section: 'geometry' }),
  row('length', 'number', 10, { section: 'geometry', readOnly: true }),
  row('angle', 'angle', Math.PI / 2, { section: 'geometry' }),
];

function context(rows: readonly PropertyRow[] = LINE_ROWS, extra: Partial<ShapeContext> = {}): ShapeContext {
  return {
    rows,
    layers: ['0', 'Walls'],
    linetypes: ['ByLayer', 'ByBlock', 'Continuous', 'DASHED'],
    angleUnit: 'deg',
    edit: vi.fn(),
    addLayer: vi.fn(async () => null),
    ...extra,
  };
}

const attribute = (object: PersistentObject, name: string) => {
  const found = object.attributes.find((a) => a.name === name);
  if (found === undefined) throw new Error(`no attribute ${name}`);
  return found;
};

/** The object as the form posts it: every value, the given ones changed. */
function posted(object: PersistentObject, values: Readonly<Record<string, unknown>>): PersistentObject {
  return {
    ...object,
    attributes: object.attributes.map((a) => (a.name in values ? { ...a, value: values[a.name], isValueChanged: true } : a)),
  };
}

const load = (ctx: ShapeContext) => shapeActions.onLoad({ entityType: SHAPE, context: ctx }) as PersistentObject;

describe('shapeActions.onLoad', () => {
  it('shows each row on its attribute and hides the attributes without one', () => {
    const shape = load(context());
    expect(attribute(shape, 'Type').value).toBe('Line');
    expect(attribute(shape, 'Type').isReadOnly).toBe(true);
    expect(attribute(shape, 'Length').isReadOnly).toBe(true);
    expect(attribute(shape, 'Radius').showedOn).toBe('None');
    expect(attribute(shape, 'Contents').showedOn).toBe('None');
    // No float noise past the sixth decimal.
    expect(attribute(shape, 'StartX').value).toBe(152000.123457);
    expect(shape.breadcrumb).toBe('Line');
    expect(shape.isBulkEdit).toBe(false);
  });

  it('shows an angle in the readout unit', () => {
    expect(attribute(load(context()), 'Angle').value).toBe(90);
    expect(attribute(load(context(LINE_ROWS, { angleUnit: 'gon' })), 'Angle').value).toBe(100);
  });

  it('makes every field read-only while the drawing can not be edited (leftovers PRD D11), also the mode fields', () => {
    const shape = load(context(LINE_ROWS, { readOnly: true }));
    const shown = shape.attributes.filter((a) => a.showedOn !== 'None');
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.filter((a) => !a.isReadOnly).map((a) => a.name)).toEqual([]);
    expect(load(context()).attributes.some((a) => a.showedOn !== 'None' && !a.isReadOnly)).toBe(true);
  });

  it('shows a height of 0 as empty, and a typed height in the length unit (leftovers PRD D27)', () => {
    const rows = [
      ...LINE_ROWS,
      row('startHeight', 'number', 12.5, { section: 'geometry' }),
      row('endHeight', 'number', '', { section: 'geometry' }),
      row('slope', 'number', '', { section: 'geometry', readOnly: true }),
    ];
    const shape = load(context(rows));
    expect([attribute(shape, 'StartHeight').value, attribute(shape, 'EndHeight').value, attribute(shape, 'Slope').value]).toEqual([12.5, null, null]);
    expect([attribute(shape, 'StartHeight').isReadOnly, attribute(shape, 'Slope').isReadOnly]).toEqual([false, true]);
    // An empty field is "no height", sent as an empty value; a number goes out as typed.
    expect(rowChanges(posted(shape, { StartHeight: 3, EndHeight: null }), ['StartHeight', 'EndHeight'], () => rows, 'deg')).toEqual(
      new Map([['', [{ key: 'startHeight', value: 3 }, { key: 'endHeight', value: '' }]]]),
    );
  });

  it('shows a ByLayer property as its mode, without the field', () => {
    const shape = load(context());
    expect(attribute(shape, 'ColorMode').value).toBe('ByLayer');
    expect(attribute(shape, 'ColorIndex').showedOn).toBe('None');
    expect(attribute(shape, 'TrueColor').showedOn).toBe('None');
    expect(attribute(shape, 'LinetypeMode').value).toBe('ByLayer');
    expect(attribute(shape, 'Linetype').showedOn).toBe('None');
    expect(attribute(shape, 'LineweightMode').value).toBe('ByLayer');
    expect(attribute(shape, 'TransparencyMode').value).toBe('ByLayer');
  });

  it('shows a specific value as its mode and the field the mode shows', () => {
    const rows = LINE_ROWS.map((r) =>
      r.key === 'color' ? row('color', 'color', 3) : r.key === 'lineweight' ? row('lineweight', 'lineweight', 35) : r,
    );
    const shape = load(context(rows));
    expect(attribute(shape, 'ColorMode').value).toBe('Index');
    expect(attribute(shape, 'ColorIndex').showedOn).toBe('PersistentObject');
    expect(attribute(shape, 'ColorIndex').value).toBe(3);
    expect(attribute(shape, 'TrueColor').showedOn).toBe('None');
    expect(attribute(shape, 'LineweightMode').value).toBe('Value');
    expect(attribute(shape, 'Lineweight').value).toBe(0.35);
  });

  it('shows a property the shapes differ in as "Varies", with no mode and no field', () => {
    const rows = LINE_ROWS.map((r) => (r.key === 'color' ? row('color', 'color', null, { varies: true }) : r));
    const shape = load(context(rows));
    expect(attribute(shape, 'ColorMode').value).toBeNull();
    expect(attribute(shape, 'ColorMode').differsInBulkEditMode).toBe(true);
    expect(attribute(shape, 'ColorIndex').showedOn).toBe('None');
    expect(shape.isBulkEdit).toBe(true);
  });

  it('offers the drawing layers, and its linetypes but ByLayer and ByBlock, which are modes', () => {
    const rows = LINE_ROWS.map((r) => (r.key === 'linetype' ? row('linetype', 'linetype', 'DASHED') : r));
    const shape = load(context(rows));
    expect(attribute(shape, 'Layer').options?.map((o) => o.key)).toEqual(['0', 'Walls']);
    expect(attribute(shape, 'Layer').breadcrumb).toBe('0');
    expect(attribute(shape, 'Linetype').options?.map((o) => o.key)).toEqual(['Continuous', 'DASHED']);
    expect(attribute(shape, 'Linetype').breadcrumb).toBe('DASHED');
  });

  it('has no breadcrumb when the selection holds several types', () => {
    const rows = LINE_ROWS.map((r) => (r.key === 'type' ? row('type', 'type', null, { varies: true, readOnly: true }) : r));
    expect(load(context(rows)).breadcrumb).toBeUndefined();
  });

  it('says so when a row has no attribute in the model', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    load(context([...LINE_ROWS, row('wobble', 'number', 1)]));
    expect(error).toHaveBeenCalledWith(expect.stringContaining("'wobble'"));
    error.mockRestore();
  });
});

describe('shapeActions.onRefresh', () => {
  const refresh = (ctx: ShapeContext, values: Readonly<Record<string, unknown>>, triggeredBy: string) =>
    shapeActions.onRefresh!({ entityType: SHAPE, context: ctx, object: posted(load(ctx), values), triggeredBy }) as PersistentObject;

  it('shows the field a chosen mode needs, starting from the default when the shapes have none of their own', () => {
    const shape = refresh(context(), { ColorMode: 'Index' }, 'ColorMode');
    expect(attribute(shape, 'ColorMode').value).toBe('Index');
    expect(attribute(shape, 'ColorIndex').showedOn).toBe('PersistentObject');
    expect(attribute(shape, 'ColorIndex').value).toBe(7);
    expect(attribute(shape, 'TrueColor').showedOn).toBe('None');
  });

  it('starts a shown field from the value the shapes share', () => {
    const rows = LINE_ROWS.map((r) => (r.key === 'color' ? row('color', 'color', 1) : r));
    const shape = refresh(context(rows), { ColorMode: 'TrueColor' }, 'ColorMode');
    expect(attribute(shape, 'TrueColor').showedOn).toBe('PersistentObject');
    expect(attribute(shape, 'TrueColor').value).toBe('#ff0000');
    expect(attribute(shape, 'ColorIndex').showedOn).toBe('None');
  });

  it('keeps the posted values, and a chosen mode no longer varies', () => {
    const rows = LINE_ROWS.map((r) => (r.key === 'linetype' ? row('linetype', 'linetype', null, { varies: true }) : r));
    const shape = refresh(context(rows), { LinetypeMode: 'Value', LinetypeScale: 2 }, 'LinetypeMode');
    expect(attribute(shape, 'LinetypeMode').differsInBulkEditMode).toBe(false);
    expect(attribute(shape, 'Linetype').value).toBe('Continuous');
    expect(attribute(shape, 'LinetypeScale').value).toBe(2);
    expect(attribute(shape, 'Linetype').options?.map((o) => o.key)).toEqual(['Continuous', 'DASHED']);
  });
});

/** A solid hatch's rows as the worker answers them since #811 (D3): its properties rows and its fill rows. */
const PLANE_ROWS: readonly PropertyRow[] = [
  row('type', 'type', 'Hatch', { readOnly: true }),
  row('layer', 'layer', '0'),
  row('color', 'color', 2),
  row('transparency', 'transparency', -1),
  row('patternScale', 'number', 1, { section: 'geometry' }),
  row('patternAngle', 'angle', 0, { section: 'geometry' }),
  row('fill', 'text', 'solid', { section: 'geometry' }),
  row('pattern', 'text', 'SOLID', { section: 'geometry' }),
  row('shading', 'number', 100, { section: 'geometry' }),
  row('backgroundColor', 'color', -1, { section: 'geometry' }),
];

/** The planes' boundary entities' rows (the Border): ByLayer throughout. */
const BORDER_ROWS: readonly PropertyRow[] = [
  row('color', 'color', 256),
  row('linetype', 'linetype', 'ByLayer'),
  row('linetypeScale', 'number', 1),
  row('lineweight', 'lineweight', -1),
  row('transparency', 'transparency', -1),
];

const planeContext = (extra: Partial<ShapeContext> = {}): ShapeContext =>
  context(PLANE_ROWS, { planes: true, borderRows: BORDER_ROWS, editBorder: vi.fn(), ...extra });

const saveShape = (ctx: ShapeContext, values: Readonly<Record<string, unknown>>) =>
  shapeActions.onSave!({ entityType: SHAPE, context: ctx, object: posted(load(ctx), values), changed: Object.keys(values), isNew: false });

// #811 D3 (docs/mercator_style_editor_PRD.md): the Style dialog's Plane tab, Fill and Border, is part of the shape.
describe('a plane on the shape', () => {
  it('loads its Fill from its own rows and its Border from its boundary rows', () => {
    const plane = load(planeContext());
    expect(attribute(plane, 'FillFill').value).toBe('Solid');
    expect(attribute(plane, 'FillFill').showedOn).toBe('PersistentObject');
    expect(attribute(plane, 'FillPattern').value).toBe('Solid');
    expect(attribute(plane, 'FillBackgroundColor').value).toBeNull();
    expect(attribute(plane, 'ColorMode').value).toBe('Index');
    expect(attribute(plane, 'ColorIndex').value).toBe(2);
    expect(attribute(plane, 'PatternScale').value).toBe(1);
    expect(attribute(plane, 'BorderColorMode').value).toBe('ByLayer');
    expect(attribute(plane, 'BorderColorIndex').showedOn).toBe('None');
    expect(attribute(plane, 'BorderLinetypeMode').value).toBe('ByLayer');
    expect(attribute(plane, 'BorderLinetypeScale').value).toBe(1);
    expect(attribute(plane, 'BorderLinetypeMode').isReadOnly).toBe(false);
  });

  it('a line has neither Fill nor Border', () => {
    const line = load(context());
    for (const name of ['FillFill', 'FillPattern', 'FillShading', 'FillBackgroundColor', 'BorderColorMode', 'BorderLinetypeScale']) {
      expect(attribute(line, name).showedOn, name).toBe('None');
    }
  });

  it('is in bulk edit when its boundary rows differ', () => {
    const varying = BORDER_ROWS.map((r) => (r.key === 'color' ? row('color', 'color', null, { varies: true }) : r));
    expect(load(planeContext({ borderRows: varying })).isBulkEdit).toBe(true);
    expect(load(planeContext()).isBulkEdit).toBe(false);
  });

  it('sends the Fill as the shapes\' own change, and the Border to their boundary', async () => {
    const ctx = planeContext();
    expect(await saveShape(ctx, { FillFill: 'Pattern', PatternScale: 2, BorderColorMode: 'Index', BorderColorIndex: 3 })).toBeUndefined();
    expect(ctx.edit).toHaveBeenCalledWith({ key: 'fill', value: 'pattern' });
    expect(ctx.edit).toHaveBeenCalledWith({ key: 'patternScale', value: 2 });
    expect(ctx.editBorder).toHaveBeenCalledTimes(1);
    expect(ctx.editBorder).toHaveBeenCalledWith([{ key: 'color', value: 3 }]);
  });

  it('sends only the Border when only the Border changed', async () => {
    const ctx = planeContext();
    await saveShape(ctx, { BorderLineweightMode: 'Value', BorderLineweight: 0.5 });
    expect(ctx.edit).not.toHaveBeenCalled();
    expect(ctx.editBorder).toHaveBeenCalledWith([{ key: 'lineweight', value: 50 }]);
  });

  it('refuses a Border mode without its value under the Border field', async () => {
    const ctx = planeContext();
    const refused = (await saveShape(ctx, { BorderLineweightMode: 'Value', BorderLineweight: '' })) as SparkClientRefusal;
    expect(refused.validationErrors[0].attributeName).toBe('BorderLineweight');
    expect(ctx.editBorder).not.toHaveBeenCalled();
  });

  it('shows the Border field a chosen mode needs on refresh, with the linetype candidates', () => {
    const ctx = planeContext();
    const plane = shapeActions.onRefresh!({
      entityType: SHAPE,
      context: ctx,
      object: posted(load(ctx), { BorderLinetypeMode: 'Value' }),
      triggeredBy: 'BorderLinetypeMode',
    }) as PersistentObject;
    expect(attribute(plane, 'BorderLinetype').showedOn).toBe('PersistentObject');
    expect(attribute(plane, 'BorderLinetype').value).toBe('Continuous');
    expect(attribute(plane, 'BorderLinetype').options?.map((o) => o.key)).toEqual(['Continuous', 'DASHED']);
    expect(attribute(plane, 'ColorIndex').value).toBe(2);
  });

  it('without a border, shows the Border read-only and empty, and no mode field (#753 D10)', () => {
    const plane = load(planeContext({ borderRows: [] }));
    for (const name of ['BorderColorMode', 'BorderLinetypeMode', 'BorderLinetypeScale', 'BorderLineweightMode', 'BorderTransparencyMode']) {
      expect(attribute(plane, name).showedOn, name).toBe('PersistentObject');
      expect(attribute(plane, name).isReadOnly, name).toBe(true);
      expect(attribute(plane, name).value, name).toBeNull();
    }
    for (const name of ['BorderColorIndex', 'BorderTrueColor', 'BorderLinetype', 'BorderLineweight', 'BorderTransparency']) {
      expect(attribute(plane, name).showedOn, name).toBe('None');
    }
    // The Fill is still the shape's own.
    expect(attribute(plane, 'FillFill').isReadOnly).toBe(false);
  });

  it('offers the given patterns, a style drawing\'s among them (styles PRD D34)', () => {
    const label = { en: 'Survey – Brick', fr: 'Survey – Brick', nl: 'Survey – Brick' };
    const plane = load(planeContext({ patterns: [{ key: 'Solid', label: { en: 'Solid', fr: 'Plein', nl: 'Vol' } }, { key: 'Survey$Brick', label }] }));
    expect(attribute(plane, 'FillPattern').options?.map((o) => o.key)).toEqual(['Solid', 'Survey$Brick']);
  });
});

describe('shapeActions.onSave', () => {
  const save = saveShape;

  it('sends a mode and its field as one change of their row', async () => {
    const ctx = context();
    expect(await save(ctx, { ColorMode: 'Index', ColorIndex: 3 })).toBeUndefined();
    expect(ctx.edit).toHaveBeenCalledTimes(1);
    expect(ctx.edit).toHaveBeenCalledWith({ key: 'color', value: 3 });
  });

  it('sends a typed lineweight as the nearest supported one', async () => {
    const ctx = context();
    await save(ctx, { LineweightMode: 'Value', Lineweight: 0.32 });
    expect(ctx.edit).toHaveBeenCalledWith({ key: 'lineweight', value: 30 });
  });

  it('sends an angle in radians and a number as a number', async () => {
    const ctx = context();
    await save(ctx, { Angle: 45, StartX: '152001.5' });
    expect(ctx.edit).toHaveBeenCalledWith({ key: 'angle', value: expect.closeTo(Math.PI / 4, 12) });
    expect(ctx.edit).toHaveBeenCalledWith({ key: 'startX', value: 152001.5 });
  });

  it('refuses a mode whose field gives no value, under the field, and edits nothing', async () => {
    const ctx = context();
    const refused = (await save(ctx, { ColorMode: 'Index', ColorIndex: '' })) as SparkClientRefusal;
    expect(isSparkClientRefusal(refused)).toBe(true);
    expect(refused.validationErrors[0].attributeName).toBe('ColorIndex');
    expect(refused.validationErrors[0].errorMessage).toEqual(expect.objectContaining({ en: 'Choose a colour.' }));
    expect(ctx.edit).not.toHaveBeenCalled();
  });

  it('refuses an empty or non-numeric number under its own attribute', async () => {
    const ctx = context();
    for (const value of ['', 'twelve']) {
      const refused = (await save(ctx, { StartX: value })) as SparkClientRefusal;
      expect(refused.validationErrors[0].attributeName).toBe('StartX');
      expect(refused.validationErrors[0].errorMessage).toEqual(expect.objectContaining({ en: 'Enter a value.' }));
    }
    expect(ctx.edit).not.toHaveBeenCalled();
  });
});

describe('rowChanges', () => {
  it('gives a boolean and a text row their own values', () => {
    const rows = [row('closed', 'bool', false), row('contents', 'text', 'Kitchen')];
    const object = posted(load(context(rows)), { Closed: true, Contents: 'Hall' });
    expect(rowChanges(object, ['Closed', 'Contents'], () => rows, 'deg')).toEqual(
      new Map([['', [{ key: 'closed', value: true }, { key: 'contents', value: 'Hall' }]]]),
    );
  });

  it('takes an empty number, height and comment as none, and shows no height as an empty field (surveying PRD D1)', () => {
    const rows = [row('comment', 'text', 'gb'), row('pointNumber', 'text', '12', { section: 'geometry' }), row('pointHeight', 'number', '', { section: 'geometry' })];
    const object = load(context(rows));
    expect(attribute(object, 'PointHeight').value).toBeNull();
    expect(attribute(object, 'PointNumber').value).toBe('12');
    const emptied = posted(object, { Comment: '', PointNumber: null, PointHeight: '' });
    expect(rowChanges(emptied, ['Comment', 'PointNumber', 'PointHeight'], () => rows, 'deg')).toEqual(
      new Map([['', [{ key: 'comment', value: '' }, { key: 'pointNumber', value: '' }, { key: 'pointHeight', value: '' }]]]),
    );
  });

  it('refuses an attribute whose row the shapes do not have', () => {
    const object = posted(load(context()), { Radius: 3 });
    const refused = rowChanges(object, ['Radius'], () => LINE_ROWS, 'deg') as SparkClientRefusal;
    expect(refused.validationErrors[0].attributeName).toBe('Radius');
  });
});

describe('the shape menu custom actions', () => {
  it('copy and paste the style through the context they run with', async () => {
    const copy = vi.fn();
    const paste = vi.fn();
    await shapeActions.customActions!['CopyStyle']({ entityType: SHAPE, context: { copy, paste }, object: null });
    expect(copy).toHaveBeenCalledTimes(1);
    expect(paste).not.toHaveBeenCalled();
    await shapeActions.customActions!['PasteStyle']({ entityType: SHAPE, context: { copy, paste }, object: null });
    expect(paste).toHaveBeenCalledTimes(1);
  });
});

describe('layerActions', () => {
  const saveLayer = (refusal: LayerRefusal | null, name: string) => {
    const addLayer = vi.fn(async () => refusal);
    const object = posted(layerActions.onNew!({ entityType: LAYER, context: { addLayer }, parent: null }) as PersistentObject, {
      Name: name,
    });
    return { addLayer, answer: layerActions.onSave!({ entityType: LAYER, context: { addLayer }, object, changed: ['Name'], isNew: true }) };
  };

  it('starts a new layer from the typed term', () => {
    const layer = layerActions.onNew!({ entityType: LAYER, context: { addLayer: vi.fn() }, parent: null, searchTerm: 'Walls' }) as PersistentObject;
    expect(attribute(layer, 'Name').value).toBe('Walls');
    expect(layer.breadcrumb).toBe('Walls');
    expect((layerActions.onLoad({ entityType: LAYER, context: { addLayer: vi.fn() } }) as PersistentObject).breadcrumb).toBe('');
  });

  it('adds the trimmed name to the drawing and answers with the layer', async () => {
    const { addLayer, answer } = saveLayer(null, '  Fence ');
    const layer = (await answer) as PersistentObject;
    expect(addLayer).toHaveBeenCalledWith('Fence');
    expect(layer.id).toBe('Fence');
    expect(layer.breadcrumb).toBe('Fence');
  });

  it('refuses under the name when the drawing refuses the layer', async () => {
    const refused = (await saveLayer('duplicate', 'Walls').answer) as SparkClientRefusal;
    expect(refused.validationErrors[0].attributeName).toBe('Name');
    expect(refused.validationErrors[0].errorMessage).toEqual(expect.objectContaining({ en: 'The drawing already has a layer with this name.' }));
  });
});
