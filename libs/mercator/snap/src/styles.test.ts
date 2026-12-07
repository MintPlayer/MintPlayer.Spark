import { Arc, Circle, Color, Hatch, HatchBoundaryPath, HatchPatternLine, Layer, Line, LineType, Point, Solid, TextEntity, XY, XYZ, type Entity } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import type { PropertyTables } from './properties';
import { applyStyle, BORDER_KEYS, boundaryHandles, STYLE_KEYS, styleKindOf, styleOf, styleRows } from './styles';

// The style of an entity: its kind, what copy style takes, the dialog's rows and how a style is applied (PRD §5.54).

const layers = new Map(['0', 'Kadaster', 'Kader'].map((name) => [name, new Layer(name)]));
const tables: PropertyTables = {
  layer: (name) => layers.get(name) ?? null,
  lineType: (name) => (name === 'DASHED' ? new LineType(name) : null),
};

const line = (layer = '0'): Line => {
  const l = new Line();
  l.endPoint = new XYZ(1, 0, 0);
  l.layer = layers.get(layer)!;
  return l;
};

const patternHatch = (scale = 2): Hatch => {
  const h = new Hatch();
  h.isSolid = false;
  h.patternScale = scale;
  h.patternAngle = 0.5;
  const l = new HatchPatternLine();
  l.offset = new XY(0, 4);
  h.pattern.lines.push(l);
  return h;
};

const solidHatch = (): Hatch => {
  const h = new Hatch();
  h.isSolid = true;
  return h;
};

/** A hatch made from `boundary`'s entities (§5.55, #753 D10): associative unless said otherwise. */
const boundedHatch = (boundary: readonly Entity[][], associative = true): Hatch => {
  const h = solidHatch();
  h.isAssociative = associative;
  for (const entities of boundary) {
    const path = new HatchBoundaryPath();
    path.entities.push(...entities);
    h.paths.push(path);
  }
  return h;
};

const handled = <T extends Entity>(entity: T, handle: number): T => {
  entity.handle = handle;
  return entity;
};

const keys = (rows: { key: string }[]): string[] => rows.map((r) => r.key);

describe('styleKindOf', () => {
  it('names the kind of an entity, or null', () => {
    expect(styleKindOf(new Point())).toBe('point');
    expect(styleKindOf(line())).toBe('line');
    expect(styleKindOf(new Arc())).toBe('line');
    expect(styleKindOf(new Circle())).toBe('line');
    expect(styleKindOf(patternHatch())).toBe('plane');
    expect(styleKindOf(new Solid())).toBe('plane');
    expect(styleKindOf(new TextEntity())).toBeNull();
  });
});

describe('STYLE_KEYS', () => {
  it('lists what each kind shows', () => {
    expect(STYLE_KEYS.point).toEqual(['layer', 'color', 'transparency']);
    expect(STYLE_KEYS.line).toEqual(['layer', 'color', 'linetype', 'linetypeScale', 'lineweight', 'transparency']);
    expect(STYLE_KEYS.plane).toEqual(['layer', 'fill', 'pattern', 'shading', 'color', 'backgroundColor', 'transparency', 'patternScale', 'patternAngle']);
  });
});

describe('styleOf', () => {
  it('a line gives the matched set, layer included', () => {
    const changes = styleOf(line('Kadaster'));
    expect(changes.find((c) => c.key === 'layer')?.value).toBe('Kadaster');
    expect(changes.some((c) => c.key === 'linetype')).toBe(true);
    expect(changes.some((c) => c.key === 'patternScale')).toBe(false);
  });

  it('a pattern hatch adds its scale and angle, a solid one does not', () => {
    const changes = styleOf(patternHatch(2));
    expect(changes.find((c) => c.key === 'patternScale')?.value).toBe(2);
    expect(changes.find((c) => c.key === 'patternAngle')?.value).toBe(0.5);
    expect(styleOf(solidHatch()).some((c) => c.key === 'patternScale')).toBe(false);
  });
});

describe('styleRows', () => {
  it('groups the selection by kind, with only that kind rows and the others counted', () => {
    const rows = styleRows([line('Kadaster'), line('Kader'), new Point(), patternHatch(), new TextEntity()]);
    expect(rows.line?.count).toBe(2);
    expect(keys(rows.line!.rows)).toEqual(STYLE_KEYS.line);
    expect(rows.line!.rows.find((r) => r.key === 'layer')).toMatchObject({ varies: true, value: null });
    expect(rows.point?.count).toBe(1);
    expect(keys(rows.point!.rows)).toEqual(STYLE_KEYS.point);
    expect(rows.plane?.count).toBe(1);
    expect(keys(rows.plane!.rows)).toEqual(STYLE_KEYS.plane);
    expect(rows.others).toBe(1);
  });

  it('a kind without entities is absent', () => {
    const rows = styleRows([line()]);
    expect(rows.point).toBeUndefined();
    expect(rows.plane).toBeUndefined();
    expect(rows.border).toBeUndefined();
    expect(rows.others).toBe(0);
    expect(rows.borderless).toBe(0);
  });

  it('the planes border is the rows of their boundary entities, and the planes without one are counted', () => {
    const red = line();
    red.color = new Color(1);
    const blue = line();
    blue.color = new Color(5);
    const rows = styleRows([boundedHatch([[red]]), boundedHatch([], false), new Solid()], [red, blue]);
    expect(rows.border?.count).toBe(2);
    expect(keys(rows.border!.rows)).toEqual(BORDER_KEYS);
    expect(rows.border!.rows.find((r) => r.key === 'color')).toMatchObject({ varies: true });
    expect(rows.borderless).toBe(2);
  });
});

describe('boundaryHandles', () => {
  it('an associative hatch gives its boundary entities handles, each once, as the records write them', () => {
    const a = handled(line(), 0x2a);
    const b = handled(new Arc(), 0x1f0);
    expect(boundaryHandles(boundedHatch([[a, b], [a]]))).toEqual(['2A', '1F0']);
  });

  it('a hatch that is not associative, a solid and a line have no border', () => {
    expect(boundaryHandles(boundedHatch([[handled(line(), 0x2a)]], false))).toEqual([]);
    expect(boundaryHandles(boundedHatch([]))).toEqual([]);
    expect(boundaryHandles(new Solid())).toEqual([]);
    expect(boundaryHandles(line())).toEqual([]);
  });
});

describe('applyStyle', () => {
  it('applies the changes of the entity own kind, and says whether anything changed', () => {
    const l = line();
    expect(applyStyle(l, { line: [{ key: 'layer', value: 'Kader' }] }, tables)).toBe(true);
    expect(l.layer?.name).toBe('Kader');
    expect(applyStyle(l, { point: [{ key: 'layer', value: 'Kadaster' }] }, tables)).toBe(false);
    expect(l.layer?.name).toBe('Kader');
    expect(applyStyle(l, { line: [{ key: 'layer', value: 'Kader' }] }, tables)).toBe(false);
  });

  it('a pasted style takes what applies: a linetype onto a hatch, but no pattern scale onto a line', () => {
    const h = patternHatch(2);
    const changes = [
      { key: 'linetype', value: 'DASHED' },
      { key: 'patternScale', value: 4 },
    ];
    expect(applyStyle(h, { plane: changes }, tables)).toBe(true);
    expect(h.lineType?.name).toBe('DASHED');
    expect(h.patternScale).toBe(4);
    const l = line();
    expect(applyStyle(l, { line: changes }, tables)).toBe(true);
    expect(l.lineType?.name).toBe('DASHED');
  });

  it('an entity of no kind is left alone', () => {
    const t: Entity = new TextEntity();
    expect(applyStyle(t, { line: [{ key: 'layer', value: 'Kader' }] }, tables)).toBe(false);
  });

  it('a border entity takes the border changes, after its own kind changes; any other entity ignores them', () => {
    const l = line();
    const changes = { line: [{ key: 'layer', value: 'Kader' }], border: [{ key: 'linetype', value: 'DASHED' }] };
    expect(applyStyle(l, changes, tables, true)).toBe(true);
    expect(l.layer?.name).toBe('Kader');
    expect(l.lineType?.name).toBe('DASHED');
    const other = line();
    expect(applyStyle(other, { border: [{ key: 'linetype', value: 'DASHED' }] }, tables)).toBe(false);
    expect(other.lineType?.name).not.toBe('DASHED');
  });
});
