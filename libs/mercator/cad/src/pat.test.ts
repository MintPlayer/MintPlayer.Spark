import { describe, expect, it } from 'vitest';
import { arcSegments, hatchPatternOf, parsePat, tileFamilies, writePat, type PatPattern } from './index';

// styles PRD D3, D24, F11, M14, S2 (c): AutoCAD's hatch pattern file, `.pat`: `*NAME,description`, then one line family per
// line: `angle, x, y, dx, dy[, dash, gap, …]`. The files below are our own.

const own = `
; A pattern file of our own.
*STRIPES, Horizontal stripes
0, 0,0, 0,5

*CROSS, Crossed lines
0, 0,0, 0,10
90, 0,0, 0,10

*BRICK,Bricks
0, 0,0, 0,6
90, 0,0, 6,12, 6,-6
`;

describe('parsePat', () => {
  it('reads each pattern\'s name, description and line families', () => {
    const { patterns, errors } = parsePat(own);
    expect(errors).toEqual([]);
    expect(patterns.map((pattern) => pattern.name)).toEqual(['STRIPES', 'CROSS', 'BRICK']);
    expect(patterns[0].description).toBe('Horizontal stripes');
    expect(patterns[0].families).toEqual([{ angle: 0, x: 0, y: 0, dx: 0, dy: 5, dashes: [] }]);
    expect(patterns[1].families).toHaveLength(2);
    expect(patterns[2].families[1]).toEqual({ angle: 90, x: 0, y: 0, dx: 6, dy: 12, dashes: [6, -6] });
  });

  it('reads a name with no description, and a trailing comment on a family', () => {
    const { patterns, errors } = parsePat('*PLAIN\n45, 0,0, 0,3 ; diagonal\n');
    expect(errors).toEqual([]);
    expect(patterns[0]).toEqual({ name: 'PLAIN', description: '', families: [{ angle: 45, x: 0, y: 0, dx: 0, dy: 3, dashes: [] }] });
  });

  it('reads CRLF files, and numbers with exponents and signs', () => {
    const { patterns, errors } = parsePat('*E,e\r\n-30, 1e1,-2.5, +0.5,.25\r\n');
    expect(errors).toEqual([]);
    expect(patterns[0].families[0]).toEqual({ angle: -30, x: 10, y: -2.5, dx: 0.5, dy: 0.25, dashes: [] });
  });

  it('reports a family before any header, a family of fewer than five numbers, a number that is none, and a header with no family', () => {
    const { patterns, errors } = parsePat('0,0,0,0,5\n*A,a\n0,0,0,5\n*B,b\n0,0,0,0,x\n*C,c\n*D,d\n0,0,0,0,5\n');
    expect(patterns.map((pattern) => pattern.name)).toEqual(['D']);
    expect(errors).toEqual([
      { line: 1, code: 'noHeader' },
      { line: 3, code: 'tooFewNumbers' },
      { line: 5, code: 'badNumber' },
      { line: 6, code: 'noFamilies' },
    ]);
  });
});

describe('writePat', () => {
  it('writes what parsePat reads', () => {
    const { patterns } = parsePat(own);
    const again = parsePat(writePat(patterns));
    expect(again.errors).toEqual([]);
    expect(again.patterns).toEqual(patterns);
  });

  it('writes a header and one line per family', () => {
    const pattern: PatPattern = { name: 'S', description: 'stripes', families: [{ angle: 0, x: 0, y: 0, dx: 0, dy: 5, dashes: [] }, { angle: 90, x: 1, y: 2, dx: 3, dy: 4, dashes: [1, -2] }] };
    expect(writePat([pattern])).toBe('*S,stripes\n0,0,0,0,5\n90,1,2,3,4,1,-2\n');
  });
});

describe('a pattern as a hatch pattern', () => {
  it('maps each family to a hatch pattern line: the angle in radians, the base point, the offset and the dashes', () => {
    const { patterns } = parsePat(own);
    const hatch = hatchPatternOf(patterns[2]);
    expect(hatch.name).toBe('BRICK');
    expect(hatch.lines).toHaveLength(2);
    expect(hatch.lines[1].angle).toBeCloseTo(Math.PI / 2, 12);
    expect([hatch.lines[1].offset.x, hatch.lines[1].offset.y]).toEqual([6, 12]);
    expect(hatch.lines[1].dashLengths).toEqual([6, -6]);
  });
});

// A tile (a rectangle repeated in X and Y) turned into families: each straight line of the tile is a family whose lines
// repeat across the tile, and whose dashes are the segment and the gap to the next copy of it.
describe('tileFamilies', () => {
  it('turns a horizontal bar of a tile into a dashed family', () => {
    const { families, skipped } = tileFamilies(10, 10, [{ from: [1, 2], to: [5, 2] }]);
    expect(skipped).toBe(0);
    expect(families).toHaveLength(1);
    const family = families[0];
    expect(family.angle).toBeCloseTo(0, 9);
    expect([family.x, family.y]).toEqual([1, 2]);
    expect(family.dx).toBeCloseTo(0, 9);
    expect(family.dy).toBeCloseTo(10, 9);
    expect(family.dashes[0]).toBeCloseTo(4, 9);
    expect(family.dashes[1]).toBeCloseTo(-6, 9);
  });

  it('keeps the tile\'s own spacing in a tile that is not square', () => {
    const { families } = tileFamilies(10, 5, [{ from: [0, 0], to: [10, 0] }, { from: [0, 0], to: [0, 2] }]);
    const horizontal = families[0];
    expect(horizontal.dy).toBeCloseTo(5, 9);
    expect(horizontal.dashes).toEqual([]);
    const vertical = families[1];
    expect(vertical.angle).toBeCloseTo(90, 9);
    expect(vertical.dy).toBeCloseTo(10, 9);
    expect(vertical.dashes[0]).toBeCloseTo(2, 9);
    expect(vertical.dashes[1]).toBeCloseTo(-3, 9);
  });

  it('turns a diagonal of a square tile into a family at 45 degrees, spaced across the tile', () => {
    const { families } = tileFamilies(10, 10, [{ from: [0, 0], to: [10, 10] }]);
    const family = families[0];
    expect(family.angle).toBeCloseTo(45, 9);
    expect(family.dy).toBeCloseTo(Math.SQRT1_2 * 10, 9);
    expect(family.dx).toBeCloseTo(Math.SQRT1_2 * 10, 9);
    expect(family.dashes).toEqual([]);
  });

  it('skips a line whose direction no copy of the tile repeats along, and counts it', () => {
    const { families, skipped } = tileFamilies(10, 10, [{ from: [0, 0], to: [10, 3.1415926] }, { from: [0, 0], to: [4, 0] }]);
    expect(skipped).toBe(1);
    expect(families).toHaveLength(1);
  });

  it('skips a segment of no length', () => {
    expect(tileFamilies(10, 10, [{ from: [3, 3], to: [3, 3] }])).toEqual({ families: [], skipped: 0 });
  });

  it('repeats on a lattice: a family of the result puts the segment at every copy of the tile', () => {
    // The family\'s lines through (i*10 + 1, j*10 + 2) for the bar (1,2)-(5,2): check the line rows it makes.
    const { families } = tileFamilies(10, 10, [{ from: [1, 2], to: [5, 2] }]);
    const family = families[0];
    const rows = new Set<number>();
    for (let k = -3; k <= 3; k++) rows.add(Math.round(family.y + k * family.dy));
    expect([...rows].sort((a, b) => a - b)).toEqual([-28, -18, -8, 2, 12, 22, 32]);
  });
});

describe('arcSegments', () => {
  it('writes an arc as chords whose sagitta is within the tolerance, from its start to its end', () => {
    const chords = arcSegments([0, 0], 10, 0, Math.PI / 2, 0.05);
    expect(chords.length).toBeGreaterThan(2);
    expect(chords[0].from[0]).toBeCloseTo(10, 9);
    expect(chords[0].from[1]).toBeCloseTo(0, 9);
    const last = chords[chords.length - 1];
    expect(last.to[0]).toBeCloseTo(0, 9);
    expect(last.to[1]).toBeCloseTo(10, 9);
    for (let i = 0; i < chords.length; i++) {
      const { from, to } = chords[i];
      if (i > 0) expect(from).toEqual(chords[i - 1].to);
      expect(Math.hypot(from[0], from[1])).toBeCloseTo(10, 9);
      const middle = Math.hypot((from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
      expect(10 - middle).toBeLessThanOrEqual(0.05 + 1e-9);
    }
  });

  it('runs an arc past 2 pi the short way round, counter-clockwise from start to end', () => {
    const chords = arcSegments([5, 5], 2, 3 * Math.PI / 2, Math.PI / 2, 0.01);
    expect(chords[0].from[0]).toBeCloseTo(5, 9);
    expect(chords[0].from[1]).toBeCloseTo(3, 9);
    const last = chords[chords.length - 1];
    expect(last.to[0]).toBeCloseTo(5, 9);
    expect(last.to[1]).toBeCloseTo(7, 9);
    // From 270 degrees counter-clockwise to 90: through 0 degrees, so x passes 7.
    expect(Math.max(...chords.map((chord) => chord.to[0]))).toBeGreaterThan(6.9);
  });
});
