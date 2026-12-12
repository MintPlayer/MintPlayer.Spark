import { describe, expect, it } from 'vitest';
import { BUILT_IN_PATTERNS, DEFAULT_PLANE_FILL, patternLines, SHADING_LEVELS } from './fill-patterns';

// The built-in fill patterns (styles PRD D36, D46): line families in millimetres on paper, written at the drawing's scale.

describe('the built-in patterns', () => {
  const family = (name: string) => BUILT_IN_PATTERNS.find((p) => p.name === name)!;

  it('has Pythagoras\' set (horizontal, +45, -45, cross, the bies variants) and the starter ones (D46)', () => {
    expect(BUILT_IN_PATTERNS.map((p) => p.name)).toEqual([
      'HORIZONTAL',
      'DIAGONAL',
      'DIAGONAL_BACK',
      'CROSS',
      'DIAGONAL_CROSS',
      'BIES',
      'BIES_DOUBLE',
      'BIES_OPEN',
      'BIES_DOUBLE_OPEN',
      'BRICK',
      'GRASS',
      'WATER',
      'CONCRETE',
    ]);
  });

  it('draws the cross as a horizontal and a vertical family, the diagonal cross as both diagonals', () => {
    expect(family('CROSS').families.map((f) => f.angle)).toEqual([0, Math.PI / 2]);
    expect(family('DIAGONAL_CROSS').families.map((f) => f.angle)).toEqual([Math.PI / 4, -Math.PI / 4]);
    expect(family('DIAGONAL').families).toHaveLength(1);
    expect(family('DIAGONAL_BACK').families[0].angle).toBe(-Math.PI / 4);
  });

  it('has the shading levels of Pythagoras', () => {
    expect(SHADING_LEVELS).toEqual([12, 25, 50, 75, 100]);
  });
});

describe('patternLines', () => {
  it('writes the spacing at the drawing\'s scale: millimetres on paper times scale / 1000', () => {
    const [line] = patternLines('HORIZONTAL', 500, 1, 0)!;
    const spacing = family('HORIZONTAL').families[0].spacing;
    expect(line.offset.y).toBeCloseTo((spacing * 500) / 1000, 9);
    expect(line.offset.x).toBeCloseTo(0, 9);
    expect(line.angle).toBe(0);
  });

  it('multiplies by the pattern scale and turns the lines by the pattern angle, offsets included', () => {
    const [line] = patternLines('HORIZONTAL', 500, 2, Math.PI / 2)!;
    const spacing = family('HORIZONTAL').families[0].spacing;
    expect(line.angle).toBeCloseTo(Math.PI / 2, 9);
    expect(line.offset.x).toBeCloseTo(-(spacing * 500 * 2) / 1000, 9);
    expect(line.offset.y).toBeCloseTo(0, 9);
  });

  it('scales the dashes, and keeps a dot (0) a dot', () => {
    const lines = patternLines('CONCRETE', 1000, 1, 0)!;
    expect(lines.some((l) => l.dashLengths.includes(0))).toBe(true);
    const brick = patternLines('BRICK', 1000, 1, 0)!;
    const joints = brick.find((l) => l.dashLengths.length > 0)!;
    expect(joints.dashLengths[0]).toBeCloseTo(family('BRICK').families.find((f) => f.dashes !== undefined)!.dashes![0], 9);
  });

  it('answers null for a name it does not have', () => {
    expect(patternLines('NOPE', 500, 1, 0)).toBeNull();
  });

  it('starts a new plane in a pattern, not a shading', () => {
    expect(DEFAULT_PLANE_FILL.kind).toBe('pattern');
  });
});

const family = (name: string) => BUILT_IN_PATTERNS.find((p) => p.name === name)!;
