import { Color, Hatch, HatchPattern, Line, Solid, STYLE_APP, readKeyValues, type Entity } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { patternLines, type PlaneFill, type PlaneFillKind } from './fill-patterns';
import { applyProperties } from './properties';
import { applyPlaneFill, applyShapeChanges, applyStyle, DEFAULT_PRINT_SCALE, FILL_KEYS, fillOf, shapeRows, styleOf } from './styles';

// A plane's fill (styles PRD D34, D36): fill, pattern, shading, fill and background colour, transparency, scale, angle.
// Since #811 the Properties panel shows these rows (docs/mercator_style_editor_PRD.md D3).

const tables = { layer: () => null, lineType: () => null };
const fill: PlaneFill = { kind: 'pattern', pattern: 'DIAGONAL', shading: 50, patternScale: 1, patternAngle: 0, color: null, background: null, transparency: null };

function hatchWith(kind: PlaneFillKind, extra: Partial<PlaneFill> = {}): Hatch {
  const hatch = new Hatch();
  applyPlaneFill(hatch, { ...fill, kind, ...extra }, DEFAULT_PRINT_SCALE);
  return hatch;
}

const row = (entities: Entity[], key: string) => shapeRows(entities).find((r) => r.key === key);

describe('a plane\'s fill', () => {
  it('has the fill rows, beside its colour, transparency, scale and angle', () => {
    expect(FILL_KEYS).toEqual(['fill', 'pattern', 'shading', 'backgroundColor']);
    const keys = shapeRows([hatchWith('pattern')]).map((r) => r.key);
    for (const key of ['layer', 'color', 'transparency', 'patternScale', 'patternAngle', ...FILL_KEYS]) expect(keys).toContain(key);
  });

  it('reads each fill back: pattern, solid, shading (a solid with transparency 100 less), none', () => {
    expect(fillOf(hatchWith('pattern'))).toBe('pattern');
    expect(fillOf(hatchWith('solid'))).toBe('solid');
    expect(fillOf(hatchWith('none'))).toBe('none');
    const shaded = hatchWith('shading', { shading: 25 });
    expect(shaded.isSolid).toBe(true);
    expect(shaded.transparency.value).toBe(75);
    expect(fillOf(shaded)).toBe('shading');
    expect(row([shaded], 'shading')?.value).toBe(25);
    // 100 % is a solid fill.
    expect(fillOf(hatchWith('shading', { shading: 100 }))).toBe('solid');
    expect(hatchWith('shading', { shading: 12 }).transparency.value).toBe(88);
  });

  it('a pattern fill has the pattern\'s lines at the drawing\'s scale, and the print scale on the hatch', () => {
    const hatch = hatchWith('pattern', { pattern: 'CROSS', patternScale: 2 });
    expect(hatch.isSolid).toBe(false);
    expect(hatch.pattern.name).toBe('CROSS');
    expect(hatch.pattern.lines).toHaveLength(2);
    expect(hatch.patternScale).toBe(2);
    expect(readKeyValues(hatch, STYLE_APP).get('printScale')).toBe(DEFAULT_PRINT_SCALE);
  });

  it('a plane with no fill has a pattern with no lines and says so in its xdata', () => {
    const hatch = hatchWith('none');
    expect(hatch.isSolid).toBe(false);
    expect(hatch.pattern.lines).toHaveLength(0);
    expect(readKeyValues(hatch, STYLE_APP).get('fill')).toBe('none');
    // Any other fill takes the mark away.
    applyStyle(hatch, { plane: [{ key: 'fill', value: 'solid' }] }, tables);
    expect(readKeyValues(hatch, STYLE_APP).has('fill')).toBe(false);
  });

  it('changes the pattern, the scale and the angle by rebuilding the lines', () => {
    const hatch = hatchWith('pattern');
    expect(applyStyle(hatch, { plane: [{ key: 'pattern', value: 'HORIZONTAL' }, { key: 'patternScale', value: 3 }, { key: 'patternAngle', value: Math.PI / 2 }] }, tables)).toBe(true);
    expect(hatch.pattern.name).toBe('HORIZONTAL');
    expect(hatch.patternScale).toBe(3);
    expect(hatch.patternAngle).toBeCloseTo(Math.PI / 2, 9);
    const expected = patternLines('HORIZONTAL', DEFAULT_PRINT_SCALE, 3, Math.PI / 2)!;
    expect(hatch.pattern.lines[0].offset.x).toBeCloseTo(expected[0].offset.x, 9);
    expect(hatch.pattern.lines[0].offset.y).toBeCloseTo(expected[0].offset.y, 9);
  });

  it('rebuilds at the scale it is given, which the drawing\'s scale changing needs', () => {
    const hatch = hatchWith('pattern');
    applyStyle(hatch, { plane: [{ key: 'pattern', value: 'HORIZONTAL' }] }, tables, false, 1000);
    expect(readKeyValues(hatch, STYLE_APP).get('printScale')).toBe(1000);
    expect(hatch.pattern.lines[0].offset.y).toBeCloseTo(patternLines('HORIZONTAL', 1000, 1, 0)![0].offset.y, 9);
  });

  it('switching to shading sets the transparency, and switching back to a solid makes it opaque again', () => {
    const hatch = hatchWith('pattern');
    applyStyle(hatch, { plane: [{ key: 'fill', value: 'shading' }, { key: 'shading', value: 75 }] }, tables);
    expect(hatch.isSolid).toBe(true);
    expect(hatch.transparency.value).toBe(25);
    applyStyle(hatch, { plane: [{ key: 'fill', value: 'solid' }] }, tables);
    expect(hatch.transparency.value).toBe(0);
    expect(fillOf(hatch)).toBe('solid');
  });

  it('choosing a pattern or a shading level alone switches to that fill', () => {
    const solid = hatchWith('solid');
    applyStyle(solid, { plane: [{ key: 'pattern', value: 'BRICK' }] }, tables);
    expect(fillOf(solid)).toBe('pattern');
    const pattern = hatchWith('pattern');
    applyStyle(pattern, { plane: [{ key: 'shading', value: 50 }] }, tables);
    expect(fillOf(pattern)).toBe('shading');
  });

  it('refuses a pattern that is not built in, and keeps the hatch as it was', () => {
    const hatch = hatchWith('pattern');
    const before = hatch.pattern.name;
    expect(applyStyle(hatch, { plane: [{ key: 'pattern', value: 'ANSI31' }] }, tables)).toBe(false);
    expect(hatch.pattern.name).toBe(before);
  });

  it('takes a style drawing’s pattern that the tables give, drawn at the drawing’s scale (D34)', () => {
    const hatch = hatchWith('solid');
    const asked: number[][] = [];
    const withLibrary = {
      ...tables,
      pattern: (name: string, printScale: number, scale: number, angle: number) => {
        asked.push([printScale, scale, angle]);
        const lines = name === 'Survey$Brick' ? patternLines('CROSS', printScale, scale, angle) : null;
        return lines === null ? null : { lines, size: 'world' as const, display: 'printed' as const };
      },
    };
    const changed = applyStyle(hatch, { plane: [{ key: 'fill', value: 'pattern' }, { key: 'pattern', value: 'Survey$Brick' }] }, withLibrary, false, 200);
    expect(changed).toBe(true);
    expect(hatch.pattern.name).toBe('Survey$Brick');
    expect(hatch.pattern.lines).toHaveLength(2);
    expect(asked.at(-1)).toEqual([200, 1, 0]);
    // An unknown name is still refused.
    expect(applyStyle(hatch, { plane: [{ key: 'pattern', value: 'Survey$Unknown' }] }, withLibrary)).toBe(false);
    expect(hatch.pattern.name).toBe('Survey$Brick');
  });

  it('turns the lines of a pattern that is not built in by the old scale and angle rows', () => {
    const hatch = new Hatch();
    hatch.pattern = new HatchPattern('ANSI31');
    hatch.pattern.lines.push(...patternLines('HORIZONTAL', 1, 1, 0)!);
    hatch.patternScale = 1;
    const before = hatch.pattern.lines[0].offset.y;
    applyStyle(hatch, { plane: [{ key: 'patternScale', value: 2 }] }, tables);
    expect(hatch.pattern.name).toBe('ANSI31');
    expect(hatch.pattern.lines[0].offset.y).toBeCloseTo(before * 2, 9);
  });

  it('takes the background colour, none as -1, and the fill colour through the entity colour', () => {
    const hatch = hatchWith('solid');
    expect(row([hatch], 'backgroundColor')?.value).toBe(-1);
    applyStyle(hatch, { plane: [{ key: 'backgroundColor', value: 5 }, { key: 'color', value: 1 }] }, tables);
    expect(row([hatch], 'backgroundColor')?.value).toBe(5);
    // The model has no DXF 63: the colour is MERCATOR_STYLE xdata `background`, which the renderer reads (styles PRD D34).
    expect(readKeyValues(hatch, STYLE_APP).get('background')).toBe(5);
    expect(hatch.color.value).toBe(1);
    applyStyle(hatch, { plane: [{ key: 'backgroundColor', value: -1 }] }, tables);
    expect(row([hatch], 'backgroundColor')?.value).toBe(-1);
    expect(readKeyValues(hatch, STYLE_APP).has('background')).toBe(false);
  });

  it('shows a value that varies across planes, and gives a SOLID only the rows it has', () => {
    const a = hatchWith('pattern');
    const b = hatchWith('solid');
    expect(row([a, b], 'fill')).toMatchObject({ varies: true, value: null });
    const solid = new Solid();
    const keys = shapeRows([solid]).map((r) => r.key);
    expect(keys).not.toContain('fill');
  });

  it('applies a picked fill colour to a new hatch', () => {
    const hatch = hatchWith('solid', { color: 3, background: 7, transparency: 20 });
    expect(hatch.color.value).toBe(3);
    expect(hatch.transparency.value).toBe(20);
    expect(row([hatch], 'backgroundColor')?.value).toBe(7);
    expect(new Color(3).value).toBe(3);
  });
});

// #811 D8: Paste style, Apply current properties and the panel's "all" form send a plane's fill as a properties change.
describe('a properties change on a plane', () => {
  it('applyProperties alone refuses the fill keys: why Paste style dropped a plane\'s fill', () => {
    const hatch = hatchWith('pattern');
    expect(applyProperties(hatch, [{ key: 'fill', value: 'solid' }], tables)).toEqual(['fill']);
    expect(fillOf(hatch)).toBe('pattern');
  });

  it('applies the fill a copied style carries', () => {
    const hatch = hatchWith('pattern');
    const copied = styleOf(hatchWith('shading', { shading: 25 }));
    expect(applyShapeChanges(hatch, copied, tables)).toBe(true);
    expect(fillOf(hatch)).toBe('shading');
    expect(hatch.transparency.value).toBe(75);
  });

  it('applies a background colour and a solid fill', () => {
    const hatch = hatchWith('pattern');
    expect(applyShapeChanges(hatch, [{ key: 'fill', value: 'solid' }, { key: 'backgroundColor', value: 5 }], tables)).toBe(true);
    expect(fillOf(hatch)).toBe('solid');
    expect(readKeyValues(hatch, STYLE_APP).get('background')).toBe(5);
  });

  it('a pattern change is drawn at the drawing\'s scale', () => {
    const hatch = hatchWith('solid');
    expect(applyShapeChanges(hatch, [{ key: 'pattern', value: 'CROSS' }], tables, 1000)).toBe(true);
    expect(hatch.pattern.name).toBe('CROSS');
    expect(readKeyValues(hatch, STYLE_APP).get('printScale')).toBe(1000);
  });

  it('a shape that is not a plane takes the rows it has and ignores the fill', () => {
    const line = new Line();
    expect(applyShapeChanges(line, [{ key: 'fill', value: 'solid' }], tables)).toBe(false);
    expect(applyShapeChanges(line, [{ key: 'fill', value: 'solid' }, { key: 'thickness', value: 2 }], tables)).toBe(true);
    expect(line.thickness).toBe(2);
  });

  it('a fill the plane already has changes nothing', () => {
    expect(applyShapeChanges(hatchWith('solid'), [{ key: 'fill', value: 'solid' }], tables)).toBe(false);
  });
});
