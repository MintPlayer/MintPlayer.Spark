import { Hatch, HatchPatternLine, Layer, LineType, XY } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { applyProperties, selectionProperties, type PropertyRow, type PropertyTables } from './properties';

// A hatch's pattern rows (PRD §5.54): the lines are stored already scaled and rotated, so an edit moves each of them.

const tables: PropertyTables = {
  layer: (name) => new Layer(name),
  lineType: (name) => (name === 'DASHED' ? new LineType(name) : null),
};

const row = (rows: PropertyRow[], key: string): PropertyRow => {
  const found = rows.find((r) => r.key === key);
  expect(found, key).toBeDefined();
  return found!;
};

const patternHatch = (scale: number, angle: number): Hatch => {
  const h = new Hatch();
  h.isSolid = false;
  h.patternScale = scale;
  h.patternAngle = angle;
  const l = new HatchPatternLine();
  l.angle = 0.5;
  l.basePoint = new XY(2, 0);
  l.offset = new XY(0, 4);
  l.dashLengths = [1, -2];
  h.pattern.lines.push(l);
  return h;
};

describe('a hatch pattern rows (§5.54)', () => {
  it('a pattern hatch has patternScale and patternAngle; a solid one has neither', () => {
    const rows = selectionProperties([patternHatch(2, 0.25)]);
    expect(row(rows, 'patternScale')).toMatchObject({ section: 'geometry', kind: 'number', value: 2, readOnly: false });
    expect(row(rows, 'patternAngle')).toMatchObject({ kind: 'angle', value: 0.25 });
    const solid = new Hatch();
    solid.isSolid = true;
    expect(selectionProperties([solid]).some((r) => r.key === 'patternScale' || r.key === 'patternAngle')).toBe(false);
    expect(applyProperties(solid, [{ key: 'patternScale', value: 2 }], tables)).toEqual(['patternScale']);
  });

  it('a new scale multiplies each line by new/old', () => {
    const h = patternHatch(2, 0);
    expect(applyProperties(h, [{ key: 'patternScale', value: 6 }], tables)).toEqual([]);
    const l = h.pattern.lines[0];
    expect(h.patternScale).toBe(6);
    expect([l.basePoint.x, l.basePoint.y, l.offset.x, l.offset.y]).toEqual([6, 0, 0, 12]);
    expect(l.dashLengths).toEqual([3, -6]);
    expect(l.angle).toBe(0.5);
  });

  it('an old scale of 0 counts as 1', () => {
    const h = patternHatch(0, 0);
    applyProperties(h, [{ key: 'patternScale', value: 3 }], tables);
    expect(h.pattern.lines[0].offset.y).toBe(12);
  });

  it('a scale of 0 or less is refused', () => {
    const h = patternHatch(2, 0);
    expect(applyProperties(h, [{ key: 'patternScale', value: 0 }], tables)).toEqual(['patternScale']);
    expect(h.patternScale).toBe(2);
  });

  it('a new angle turns each line by the difference, with its base point and offset', () => {
    const h = patternHatch(1, 0.25);
    expect(applyProperties(h, [{ key: 'patternAngle', value: 0.25 + Math.PI / 2 }], tables)).toEqual([]);
    const l = h.pattern.lines[0];
    expect(h.patternAngle).toBeCloseTo(0.25 + Math.PI / 2);
    expect(l.angle).toBeCloseTo(0.5 + Math.PI / 2);
    expect(l.basePoint.x).toBeCloseTo(0);
    expect(l.basePoint.y).toBeCloseTo(2);
    expect(l.offset.x).toBeCloseTo(-4);
    expect(l.offset.y).toBeCloseTo(0);
    expect(l.dashLengths).toEqual([1, -2]);
  });
});
