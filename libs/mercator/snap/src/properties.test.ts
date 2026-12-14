import {
  Arc,
  Circle,
  Color,
  colorByBlock,
  colorByLayer,
  Insert,
  Layer,
  Line,
  LineType,
  LwPolyline,
  LwPolylineVertex,
  TextEntity,
  Transparency,
  XY,
  XYZ,
  type Entity,
} from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import {
  applyProperties,
  currentProperties,
  formatColor,
  formatLineWeight,
  generalChanges,
  inCurrentStyle,
  matchesQuery,
  nearestLineWeight,
  parseColor,
  parseLineWeight,
  quickSelectProperties,
  selectionProperties,
  type PropertyRow,
  type PropertyTables,
} from './properties';

// The properties panel's rows, their edits, and quick select's query (PRD §5.38, M6).

const layers = new Map(['0', 'Kadaster', 'Kader'].map((name) => [name, new Layer(name)]));
const tables: PropertyTables = {
  layer: (name) => layers.get(name) ?? null,
  lineType: (name) => (name === 'Continuous' || name === 'DASHED' ? new LineType(name) : null),
};

const line = (x0: number, y0: number, x1: number, y1: number, layer = '0'): Line => {
  const l = new Line();
  l.startPoint = new XYZ(x0, y0, 0);
  l.endPoint = new XYZ(x1, y1, 0);
  l.layer = layers.get(layer)!;
  return l;
};

const circle = (r: number): Circle => {
  const c = new Circle();
  c.radius = r;
  c.layer = layers.get('0')!;
  return c;
};

const row = (rows: PropertyRow[], key: string): PropertyRow => {
  const found = rows.find((r) => r.key === key);
  expect(found, key).toBeDefined();
  return found!;
};

describe('selectionProperties (§5.38)', () => {
  it('one entity: its general rows and its geometry rows', () => {
    const rows = selectionProperties([line(0, 0, 3, 4, 'Kadaster')]);
    expect(row(rows, 'type')).toMatchObject({ section: 'general', value: 'LINE', varies: false, readOnly: true });
    expect(row(rows, 'layer')).toMatchObject({ value: 'Kadaster', varies: false, readOnly: false });
    expect(row(rows, 'color').value).toBe(colorByLayer.value);
    expect(row(rows, 'linetype').value).toBe('ByLayer');
    expect(row(rows, 'linetypeScale').value).toBe(1);
    expect(row(rows, 'thickness').value).toBe(0);
    expect(row(rows, 'startX')).toMatchObject({ section: 'geometry', value: 0, readOnly: false });
    expect(row(rows, 'endY').value).toBe(4);
    expect(row(rows, 'length')).toMatchObject({ value: 5, readOnly: true });
    expect(row(rows, 'angle')).toMatchObject({ kind: 'angle', readOnly: true });
    expect(row(rows, 'angle').value as number).toBeCloseTo(Math.atan2(4, 3));
  });

  it('several entities: a value they share, or varies', () => {
    const rows = selectionProperties([line(0, 0, 1, 0, 'Kadaster'), line(0, 0, 2, 0, 'Kadaster')]);
    expect(row(rows, 'layer')).toMatchObject({ value: 'Kadaster', varies: false });
    expect(row(rows, 'type').value).toBe('LINE');
    expect(row(rows, 'startX')).toMatchObject({ value: 0, varies: false });
    expect(row(rows, 'endX')).toMatchObject({ value: null, varies: true });
    expect(row(rows, 'length').varies).toBe(true);
    const mixed = selectionProperties([line(0, 0, 1, 0, 'Kadaster'), line(0, 0, 1, 0, 'Kader')]);
    expect(row(mixed, 'layer')).toMatchObject({ value: null, varies: true });
  });

  it('entities of several types: general rows only, the type varying', () => {
    const rows = selectionProperties([line(0, 0, 1, 0), circle(2)]);
    expect(row(rows, 'type')).toMatchObject({ value: null, varies: true });
    expect(rows.some((r) => r.section === 'geometry')).toBe(false);
    // Thickness is a row both have.
    expect(row(rows, 'thickness').value).toBe(0);
  });

  it('a circle: centre, radius, diameter, circumference and area', () => {
    const rows = selectionProperties([circle(2)]);
    expect(row(rows, 'radius').value).toBe(2);
    expect(row(rows, 'diameter')).toMatchObject({ value: 4, readOnly: false });
    expect(row(rows, 'circumference')).toMatchObject({ readOnly: true });
    expect(row(rows, 'area')).toMatchObject({ readOnly: true });
    expect(row(rows, 'area').value as number).toBeCloseTo(4 * Math.PI);
  });

  it('an arc has its angles, and is no circle', () => {
    const a = new Arc();
    a.layer = layers.get('0')!;
    const rows = selectionProperties([a]);
    expect(row(rows, 'type').value).toBe('ARC');
    expect(row(rows, 'startAngle').kind).toBe('angle');
    expect(row(rows, 'arcLength').readOnly).toBe(true);
    expect(rows.some((r) => r.key === 'diameter')).toBe(false);
  });

  it('a closed polyline: closed flag, length and area, with an arc segment counted', () => {
    const p = new LwPolyline();
    p.vertices = [[0, 0], [2, 0], [2, 2], [0, 2]].map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
    p.isClosed = true;
    const rows = selectionProperties([p]);
    expect(row(rows, 'closed')).toMatchObject({ value: true, kind: 'bool', readOnly: false });
    expect(row(rows, 'length').value).toBeCloseTo(8);
    expect(row(rows, 'area').value).toBeCloseTo(4);
    p.vertices[0].bulge = 1;
    // The first segment becomes a semicircle bulging out: the area grows by π/2.
    const arcs = selectionProperties([p]);
    expect(Math.abs(row(arcs, 'area').value as number)).toBeCloseTo(4 + Math.PI / 2, 5);
  });

  it('a text and an insert: their rows', () => {
    const t = new TextEntity();
    t.value = 'Perceel 12';
    t.height = 2.5;
    const rows = selectionProperties([t]);
    expect(row(rows, 'contents')).toMatchObject({ value: 'Perceel 12', kind: 'text', readOnly: false });
    expect(row(rows, 'height').value).toBe(2.5);
    expect(row(rows, 'justification').readOnly).toBe(true);
    const i = new Insert();
    i.xScale = 2;
    const insertRows = selectionProperties([i]);
    expect(row(insertRows, 'xScale').value).toBe(2);
    expect(row(insertRows, 'block').readOnly).toBe(true);
  });

  it('with nothing selected, the current layer, colour, linetype and lineweight, read only', () => {
    const rows = currentProperties({ currentLayerName: 'Kader', currentEntityColor: colorByBlock, currentLineTypeName: 'ByLayer', currentEntityLineWeight: -1 });
    expect(rows.map((r) => [r.key, r.value, r.readOnly])).toEqual([
      ['layer', 'Kader', true],
      ['color', 0, true],
      ['linetype', 'ByLayer', true],
      ['lineweight', -1, true],
    ]);
  });

  it("with a current style taken (#761 §4.4), the style's values over the header's", () => {
    const header = { currentLayerName: '0', currentEntityColor: colorByLayer, currentLineTypeName: 'ByLayer', currentEntityLineWeight: -1 };
    const rows = currentProperties(header, [
      { key: 'layer', value: 'Kader' },
      { key: 'color', value: Color.fromIndex(1).value },
      { key: 'thickness', value: 2 },
    ]);
    expect(rows.map((r) => [r.key, r.value])).toEqual([
      ['layer', 'Kader'],
      ['color', Color.fromIndex(1).value],
      ['linetype', 'ByLayer'],
      ['lineweight', -1],
    ]);
  });
});

describe('inCurrentStyle (#761 §4.4)', () => {
  it("gives new entities the style's rows and puts them on its layer", () => {
    const l = new Line();
    const layer = inCurrentStyle(
      [l],
      [
        { key: 'layer', value: 'Kader' },
        { key: 'color', value: Color.fromIndex(1).value },
        { key: 'linetype', value: 'DASHED' },
        { key: 'lineweight', value: 50 },
      ],
      tables,
      layers.get('0')!,
    );
    expect(layer?.name).toBe('Kader');
    expect(l.color.index).toBe(1);
    expect(l.lineType?.name).toBe('DASHED');
    expect(l.lineWeight).toBe(50);
  });

  it("keeps the header's layer when the style has none or names one the drawing lacks, and leaves out a linetype it lacks", () => {
    const fallback = layers.get('Kadaster')!;
    expect(inCurrentStyle([new Line()], [], tables, fallback)).toBe(fallback);
    const l = new Line();
    expect(inCurrentStyle([l], [{ key: 'layer', value: 'Nergens' }, { key: 'linetype', value: 'Nope' }], tables, fallback)).toBe(fallback);
    expect(l.lineType).toBeNull();
  });
});

describe('applyProperties (§5.38)', () => {
  it('sets the general properties, the layer and the linetype through the document tables', () => {
    const l = line(0, 0, 1, 0);
    const refused = applyProperties(
      l,
      [
        { key: 'layer', value: 'Kader' },
        { key: 'color', value: Color.fromIndex(1).value },
        { key: 'linetype', value: 'DASHED' },
        { key: 'linetypeScale', value: 2 },
        { key: 'lineweight', value: 50 },
        { key: 'transparency', value: 30 },
        { key: 'thickness', value: 1.5 },
      ],
      tables,
    );
    expect(refused).toEqual([]);
    expect(l.layer?.name).toBe('Kader');
    expect(l.color.index).toBe(1);
    expect(l.lineType?.name).toBe('DASHED');
    expect(l.lineTypeScale).toBe(2);
    expect(l.lineWeight).toBe(50);
    expect(l.transparency.equals(Transparency.of(30))).toBe(true);
    expect(l.thickness).toBe(1.5);
  });

  it('ByLayer linetype clears it; a layer or linetype the drawing lacks is refused', () => {
    const l = line(0, 0, 1, 0);
    l.lineType = new LineType('DASHED');
    expect(applyProperties(l, [{ key: 'linetype', value: 'ByLayer' }], tables)).toEqual([]);
    expect(l.lineType).toBeNull();
    expect(applyProperties(l, [{ key: 'layer', value: 'Nergens' }, { key: 'linetype', value: 'Nope' }], tables)).toEqual(['layer', 'linetype']);
    expect(l.layer?.name).toBe('0');
  });

  it('refuses a read-only row, an unknown row and an invalid value, and applies the rest', () => {
    const l = line(0, 0, 3, 4);
    const refused = applyProperties(
      l,
      [
        { key: 'length', value: 10 },
        { key: 'nonsense', value: 1 },
        { key: 'linetypeScale', value: 0 },
        { key: 'transparency', value: 95 },
        { key: 'endX', value: 6 },
      ],
      tables,
    );
    expect(refused).toEqual(['length', 'nonsense', 'linetypeScale', 'transparency']);
    expect(l.endPoint.x).toBe(6);
    expect(l.lineTypeScale).toBe(1);
  });

  it("sets a circle's radius by its diameter, and refuses its area, which is calculated (leftovers PRD D9)", () => {
    const c = circle(1);
    applyProperties(c, [{ key: 'diameter', value: 10 }], tables);
    expect(c.radius).toBe(5);
    expect(applyProperties(c, [{ key: 'area', value: Math.PI * 9 }], tables)).toEqual(['area']);
    expect(c.radius).toBe(5);
    expect(applyProperties(c, [{ key: 'diameter', value: 0 }], tables)).toEqual(['diameter']);
    expect(c.radius).toBe(5);
  });

  it('sets a text, a polyline flag and an insert scale', () => {
    const t = new TextEntity();
    applyProperties(t, [{ key: 'contents', value: 'Nieuw' }, { key: 'height', value: 4 }, { key: 'rotation', value: 1 }], tables);
    expect([t.value, t.height, t.rotation]).toEqual(['Nieuw', 4, 1]);
    const p = new LwPolyline();
    applyProperties(p, [{ key: 'closed', value: true }, { key: 'globalWidth', value: 0.5 }], tables);
    expect([p.isClosed, p.constantWidth]).toEqual([true, 0.5]);
    const i = new Insert();
    applyProperties(i, [{ key: 'yScale', value: 3 }], tables);
    expect(i.yScale).toBe(3);
  });
});

describe('generalChanges, for MATCHPROP (§5.38)', () => {
  it('reads the source general properties as changes that apply to a destination', () => {
    const source = line(0, 0, 1, 0, 'Kader');
    source.color = Color.fromIndex(3);
    source.lineWeight = 25;
    source.lineTypeScale = 4;
    const destination = circle(1);
    expect(applyProperties(destination, generalChanges(source), tables)).toEqual([]);
    expect(destination.layer?.name).toBe('Kader');
    expect(destination.color.index).toBe(3);
    expect(destination.lineWeight).toBe(25);
    expect(destination.lineTypeScale).toBe(4);
  });

  it('leaves thickness out for a source without one, and the geometry out always', () => {
    const keys = generalChanges(new TextEntity()).map((c) => c.key);
    expect(keys).not.toContain('startX');
    expect(keys).toContain('layer');
  });
});

describe('quick select (§5.38)', () => {
  const at = (entity: Entity, query: Parameters<typeof matchesQuery>[1]) => matchesQuery(entity, query);

  it('matches the type, or any type for Multiple', () => {
    expect(at(line(0, 0, 1, 0), { type: 'LINE', property: null, operator: 'equals', value: '' })).toBe(true);
    expect(at(circle(1), { type: 'LINE', property: null, operator: 'equals', value: '' })).toBe(false);
    expect(at(circle(1), { type: null, property: null, operator: 'equals', value: '' })).toBe(true);
  });

  it('compares a text property, case-insensitive, with a wildcard', () => {
    const l = line(0, 0, 1, 0, 'Kadaster');
    expect(at(l, { type: null, property: 'layer', operator: 'equals', value: 'kadaster' })).toBe(true);
    expect(at(l, { type: null, property: 'layer', operator: 'notEquals', value: 'Kadaster' })).toBe(false);
    expect(at(l, { type: null, property: 'layer', operator: 'wildcard', value: 'Kad*' })).toBe(true);
    expect(at(l, { type: null, property: 'layer', operator: 'wildcard', value: 'K?d?ster' })).toBe(true);
    expect(at(l, { type: null, property: 'layer', operator: 'wildcard', value: 'Kader*' })).toBe(false);
  });

  it('compares a number: equal, greater, less, a decimal comma accepted', () => {
    const c = circle(2.5);
    expect(at(c, { type: 'CIRCLE', property: 'radius', operator: 'equals', value: '2,5' })).toBe(true);
    expect(at(c, { type: 'CIRCLE', property: 'radius', operator: 'greater', value: '2' })).toBe(true);
    expect(at(c, { type: 'CIRCLE', property: 'radius', operator: 'less', value: '2' })).toBe(false);
    expect(at(c, { type: 'CIRCLE', property: 'radius', operator: 'notEquals', value: '2.5' })).toBe(false);
    expect(at(c, { type: 'CIRCLE', property: 'radius', operator: 'greater', value: 'veel' })).toBe(false);
  });

  it('compares a colour by its name, a lineweight by its millimetres, an angle by its degrees', () => {
    const l = line(0, 0, 0, 1);
    l.color = Color.fromIndex(1);
    l.lineWeight = 25;
    expect(at(l, { type: null, property: 'color', operator: 'equals', value: '1' })).toBe(true);
    expect(at(l, { type: null, property: 'color', operator: 'equals', value: 'ByLayer' })).toBe(false);
    expect(at(l, { type: null, property: 'lineweight', operator: 'equals', value: '0.25' })).toBe(true);
    expect(at(l, { type: null, property: 'lineweight', operator: 'greater', value: '0.18' })).toBe(true);
    expect(at(l, { type: 'LINE', property: 'angle', operator: 'equals', value: '90' })).toBe(true);
  });

  it('compares a flag', () => {
    const p = new LwPolyline();
    p.isClosed = true;
    expect(at(p, { type: 'LWPOLYLINE', property: 'closed', operator: 'equals', value: 'true' })).toBe(true);
    expect(at(p, { type: 'LWPOLYLINE', property: 'closed', operator: 'equals', value: 'no' })).toBe(false);
  });

  it('an entity without the property, or an unknown property, does not match', () => {
    expect(at(line(0, 0, 1, 0), { type: null, property: 'radius', operator: 'equals', value: '1' })).toBe(false);
    expect(at(line(0, 0, 1, 0), { type: null, property: 'nonsense', operator: 'equals', value: '1' })).toBe(false);
  });

  it('lists the properties a type offers: the general ones, and its own', () => {
    const general = quickSelectProperties(null).map((p) => p.key);
    expect(general).toEqual(expect.arrayContaining(['layer', 'color', 'linetype', 'linetypeScale', 'lineweight', 'transparency']));
    expect(general).not.toContain('radius');
    const forCircle = quickSelectProperties('CIRCLE').map((p) => p.key);
    expect(forCircle).toEqual(expect.arrayContaining(['layer', 'radius', 'area']));
    expect(quickSelectProperties('ARC').map((p) => p.key)).not.toContain('diameter');
  });
});

describe('colours and lineweights as typed', () => {
  it('parses a colour: ByLayer, ByBlock, an index, or #rrggbb; and formats it back', () => {
    expect(parseColor('ByLayer')).toBe(256);
    expect(parseColor('byblock')).toBe(0);
    expect(parseColor('5')).toBe(5);
    expect(parseColor('#ff8000')).toBe(Color.fromRgb(255, 128, 0).value);
    expect(parseColor('300')).toBeNull();
    expect(parseColor('rood')).toBeNull();
    expect(formatColor(256)).toBe('ByLayer');
    expect(formatColor(0)).toBe('ByBlock');
    expect(formatColor(5)).toBe('5');
    expect(formatColor(Color.fromRgb(255, 128, 0).value)).toBe('#ff8000');
  });

  it('parses a lineweight in millimetres, or ByLayer, ByBlock, Default; formats it back', () => {
    expect(parseLineWeight('0.25')).toBe(25);
    expect(parseLineWeight('0,3')).toBe(30);
    expect(parseLineWeight('ByLayer')).toBe(-1);
    expect(parseLineWeight('ByBlock')).toBe(-2);
    expect(parseLineWeight('Default')).toBe(-3);
    expect(parseLineWeight('-0.1')).toBeNull();
    expect(parseLineWeight('thick')).toBeNull();
    expect(formatLineWeight(25)).toBe('0.25');
    expect(formatLineWeight(-1)).toBe('ByLayer');
  });

  it('rounds a typed lineweight to the nearest supported one (§5.55, D74)', () => {
    expect(parseLineWeight('0.27')).toBe(25);
    expect(parseLineWeight('0.28')).toBe(30);
    expect(parseLineWeight('3')).toBe(211);
    expect(parseLineWeight('0')).toBe(0);
    // A tie goes to the thinner weight: 0.07 is as far from 0.05 as from 0.09.
    expect(nearestLineWeight(7)).toBe(5);
    expect(nearestLineWeight(53)).toBe(53);
  });

  it('stores a lineweight the drawing is given as the nearest supported one (D74)', () => {
    const l = line(0, 0, 1, 0);
    expect(applyProperties(l, [{ key: 'lineweight', value: 27 }], tables)).toEqual([]);
    expect(l.lineWeight).toBe(25);
    expect(applyProperties(l, [{ key: 'lineweight', value: -3 }], tables)).toEqual([]);
    expect(l.lineWeight).toBe(-3);
    expect(applyProperties(l, [{ key: 'lineweight', value: -4 }], tables)).toEqual(['lineweight']);
  });
});
