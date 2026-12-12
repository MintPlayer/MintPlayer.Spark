import { describe, expect, it } from 'vitest';
import { parsePythagorasLib, pythagorasLibSynthetic, type PythagorasLineStyle, type PythagorasPattern, type PythagorasSymbol } from '@mintplayer/mercator-cad';
import { importPythagorasLib } from './pythagoras-lib';

// A PYTHAGOR.LIB as seeds of a style drawing, on libraries written byte by byte with invented names (cad's
// lib-synthetic.ts). The parser itself is tested in cad (lib-format.test.ts).

const { circle, fill, gap, item, library, lineStyleBody, patternBody, segment, symbolBody, textBytes, vertex } = pythagorasLibSynthetic;
type Units = pythagorasLibSynthetic.Units;
type FamilySpec = pythagorasLibSynthetic.FamilySpec;

describe('PYTHAGOR.LIB as style items', () => {
  it('maps a symbol onto a seed: a hotspot at the origin, x and y swapped, the group on the seed', () => {
    const parts: Units = { elements: [vertex(0, 0, 0), vertex(1, 1, 0.5), vertex(1, 2, 1), circle(0.25), segment(0.1, 0.2, 0.3, 0.4)], units: 5 };
    const result = importPythagorasLib(library([item('Group', 'Tree', symbolBody(parts, { rotatable: true, north: true }))]));
    expect(result.problems).toEqual([]);
    expect(result.seeds).toHaveLength(1);
    const seed = result.seeds[0];
    expect(seed).toMatchObject({ name: 'Tree', group: 'Group', kind: 'symbol', size: 'world', rotatable: true, north: true });
    expect(seed.shapes.filter((s) => s.role === 'hotspot')).toEqual([{ draft: { kind: 'point', at: [0, 0] }, role: 'hotspot' }]);
    expect(seed.shapes.slice(1).map((s) => s.draft)).toEqual([
      { kind: 'polyline', vertices: [[0, 0, 0], [0.5, 1, 0], [1, 2, 0]], closed: false },
      { kind: 'circle', center: [1, 2], radius: 0.25 },
      { kind: 'line', from: [0.2, 0.1], to: [0.4, 0.3] },
    ]);
  });

  it('gives each line its pen width as its own weight, the nearest of AutoCAD\'s (styles PRD D56)', () => {
    // The path's pen is the gap before its first drawn vertex, the circle's the gap before it.
    const parts: Units = { elements: [vertex(0, 0, 0, gap(10)), vertex(1, 1, 0.5, gap(25)), circle(0.25)], units: 3 };
    const result = importPythagorasLib(library([item('Group', 'Well', symbolBody(parts))]));
    expect(result.problems).toEqual([]);
    const shapes = result.seeds[0].shapes;
    expect(shapes[0]).toEqual({ draft: { kind: 'point', at: [0, 0] }, role: 'hotspot' });
    expect(shapes.slice(1).map((s) => [s.draft.kind, s.weight])).toEqual([
      ['line', 9],
      ['circle', 25],
    ]);
  });

  it('turns a path of two points into a line, and the flags off into a print-size symbol that cannot rotate', () => {
    // Sized on paper: metres on paper in the file, millimetres in a print-size item (styles PRD D57).
    const parts: Units = { elements: [vertex(0, 0, 0), vertex(1, 0, 0.003)], units: 2 };
    const result = importPythagorasLib(library([item('Group', 'Bar', symbolBody(parts, { rotatable: false, size: false }))]));
    expect(result.seeds[0]).toMatchObject({ size: 'print', rotatable: false, north: false });
    expect(result.seeds[0].shapes[1].draft).toEqual({ kind: 'line', from: [0, 0], to: [3, 0] });
  });

  it('keeps a filled area with its rings and colour as a seed fill, and drops the texts, counted', () => {
    const parts: Units = {
      elements: [vertex(0, 0, 0), vertex(1, 1, 1, gap(1, [0, 0, 255])), fill([[[0, 0], [0, 1], [1, 1]], [[0.2, 0.2]], [[0.4, 0.4], [0.5, 0.5]]]), vertex(0, 5, 5), vertex(1, 6, 6)],
      // 2 vertices, a fill of 6 points, 2 vertices
      units: 2 + (1 + 6) + 2,
      texts: [textBytes('Hi', 0.5, 1.5), textBytes('Ok', 0.25)],
    };
    const lib = parsePythagorasLib(library([item('Group', 'Park', symbolBody(parts))]));
    expect(lib.errors).toEqual([]);
    const shapes = (lib.items[0] as PythagorasSymbol).shapes;
    expect(shapes.map((s) => s.kind)).toEqual(['path', 'fill', 'path', 'text', 'text']);
    expect(shapes[1]).toMatchObject({ kind: 'fill', rings: [[[0, 0], [0, 1], [1, 1]], [[0.2, 0.2]], [[0.4, 0.4], [0.5, 0.5]]], pen: { width: 1, color: 255 } });
    expect(shapes[3]).toEqual({ kind: 'text', text: 'Hi', height: 0.5, angle: 1.5 });
    expect(shapes[4]).toEqual({ kind: 'text', text: 'Ok', height: 0.25, angle: 0 });
    const result = importPythagorasLib(library([item('Group', 'Park', symbolBody(parts))]));
    expect(result).toMatchObject({ dropped: 2, fills: 1, texts: 2 });
    // The hotspot, the two paths and the fill; a ring of fewer than 3 points encloses nothing and is left out.
    expect(result.seeds[0].shapes).toHaveLength(1 + 2 + 1);
    expect(result.seeds[0].shapes[2]).toEqual({ draft: { kind: 'fill', rings: [[[0, 0], [1, 0], [1, 1]]] }, role: null, color: 255 });
  });

  it('refuses a symbol with nothing to draw but a text', () => {
    const parts: Units = { elements: [], units: 0, texts: [textBytes('Only', 1)] };
    const result = importPythagorasLib(library([item('Group', 'Label', symbolBody(parts))]));
    expect(result.seeds).toEqual([]);
    expect(result.refused).toEqual([{ name: 'Group/Label', reason: 'noTile' }]);
    expect(result.texts).toBe(1);
  });

  it('reads a line style: the period is the second hotspot and a dash is a line along x', () => {
    const parts: Units = { elements: [vertex(0, 0, 0), vertex(1, 0, 0.5)], units: 2 };
    const lib = parsePythagorasLib(library([], [item('Group', 'Dashed', lineStyleBody(parts, 1, 0))]));
    expect(lib.errors).toEqual([]);
    const style = lib.items[0] as PythagorasLineStyle;
    expect(style).toMatchObject({ kind: 'lineStyle', name: 'Dashed', period: 1, height: 0, sizeFlag: true });
    const result = importPythagorasLib(library([], [item('Group', 'Dashed', lineStyleBody(parts, 1, 0))]));
    expect(result.seeds[0]).toMatchObject({ kind: 'lineStyle', group: 'Group', name: 'Dashed', size: 'world' });
    expect(result.seeds[0].shapes.map((s) => s.draft)).toEqual([
      { kind: 'point', at: [0, 0] },
      { kind: 'point', at: [1, 0] },
      { kind: 'line', from: [0, 0], to: [0.5, 0] },
    ]);
    expect(result.seeds[0].shapes.map((s) => s.role)).toEqual(['hotspot', 'hotspot', null]);
  });

  it('makes a line style that is not scale dependent print-size, its metres on paper as millimetres (styles PRD D57)', () => {
    // A sewer line as the library has them: a 6 mm period on paper, its dash drawn with a 0.40 mm pen.
    const parts: Units = { elements: [vertex(0, 0, 0, gap(40)), vertex(1, 0, 0.004)], units: 2 };
    const lib = parsePythagorasLib(library([], [item('Group', 'Sewer', lineStyleBody(parts, 0.006, 0, 1, false))]));
    expect((lib.items[0] as PythagorasLineStyle).sizeFlag).toBe(false);
    const result = importPythagorasLib(library([], [item('Group', 'Sewer', lineStyleBody(parts, 0.006, 0, 1, false))]));
    expect(result.seeds[0]).toMatchObject({ kind: 'lineStyle', name: 'Sewer', size: 'print' });
    expect(result.seeds[0].shapes.map((s) => [s.draft, s.weight])).toEqual([
      [{ kind: 'point', at: [0, 0] }, undefined],
      [{ kind: 'point', at: [6, 0] }, undefined],
      [{ kind: 'line', from: [0, 0], to: [4, 0] }, 40],
    ]);
  });

  it('refuses a line style without a period', () => {
    const parts: Units = { elements: [vertex(0, 0, 0), vertex(1, 0, 0.5)], units: 2 };
    const result = importPythagorasLib(library([], [item('Group', 'Flat', lineStyleBody(parts, 0, 0))]));
    expect(result.seeds).toEqual([]);
    expect(result.refused).toEqual([{ name: 'Group/Flat', reason: 'noLength' }]);
  });

  it('reads a pattern: a tile of the families\' lines between two corner hotspots', () => {
    const families: FamilySpec[] = [{ angle: 0, origin: [0.5, 0], steps: [0, 1, 2], path: [[0, 0], [0, 1.5]] }];
    const lib = parsePythagorasLib(library([], [], [item('Group', 'Stripes', patternBody(families))]));
    expect(lib.errors).toEqual([]);
    const pattern = lib.items[0] as PythagorasPattern;
    expect(pattern.families).toEqual([{ angle: 0, origin: [0.5, 0], steps: [0, 1, 2], path: [[0, 0], [0, 1.5]] }]);
    const result = importPythagorasLib(library([], [], [item('Group', 'Stripes', patternBody(families))]));
    const seed = result.seeds[0];
    expect(seed).toMatchObject({ kind: 'pattern', group: 'Group', size: 'world' });
    // Tile: 2 wide (steps[2]) and 1 high (steps[1]); the family's line runs along x at y = 0.5 and is cut at the tile.
    expect(seed.shapes.slice(0, 2).map((s) => s.draft)).toEqual([
      { kind: 'point', at: [0, 0] },
      { kind: 'point', at: [2, 1] },
    ]);
    const lines = seed.shapes.slice(2).map((s) => s.draft);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.kind).toBe('line');
      if (line.kind === 'line') {
        expect(line.from[1]).toBeCloseTo(0.5);
        expect(line.to[1]).toBeCloseTo(0.5);
        expect(Math.min(line.from[0], line.to[0])).toBeGreaterThanOrEqual(-1e-9);
        expect(Math.max(line.from[0], line.to[0])).toBeLessThanOrEqual(2 + 1e-9);
      }
    }
  });

  it('turns a family by its angle', () => {
    const families: FamilySpec[] = [{ angle: Math.PI / 2, origin: [0, 0.5], steps: [0, 2, 2], path: [[0, 0], [0, 1]] }];
    const seed = importPythagorasLib(library([], [], [item('Group', 'Upright', patternBody(families))])).seeds[0];
    const lines = seed.shapes.slice(2).map((s) => s.draft);
    const upright = lines.find((l) => l.kind === 'line' && Math.abs(l.from[0] - 0.5) < 1e-9 && Math.abs(l.to[0] - 0.5) < 1e-9 && Math.abs(l.to[1] - l.from[1]) > 0.9);
    expect(upright?.kind).toBe('line');
    if (upright?.kind === 'line') {
      expect(upright.from[1]).toBeCloseTo(0);
      expect(upright.to[1]).toBeCloseTo(1);
    }
  });

  it('refuses a pattern without a tile', () => {
    const families: FamilySpec[] = [{ angle: 0, origin: [0, 0], steps: [0, 0, 0], path: [[0, 0], [0, 1]] }];
    const result = importPythagorasLib(library([], [], [item('Group', 'Void', patternBody(families))]));
    expect(result.seeds).toEqual([]);
    expect(result.refused).toEqual([{ name: 'Group/Void', reason: 'noTile' }]);
  });

  it('reads all three sections of one library, counting each kind', () => {
    const symbol: Units = { elements: [vertex(0, 0, 0), vertex(1, 1, 1)], units: 2 };
    const style: Units = { elements: [vertex(0, 0, 0), vertex(1, 0, 1)], units: 2 };
    const families: FamilySpec[] = [{ angle: 0, origin: [0, 0], steps: [0, 1, 1], path: [[0.5, 0], [0.5, 1]] }];
    const result = importPythagorasLib(
      library([item('Group', 'Sym', symbolBody(symbol))], [item('Group', 'Line', lineStyleBody(style, 1, 0))], [item('Group', 'Tile', patternBody(families))]),
    );
    expect(result.problems).toEqual([]);
    expect(result.counts).toEqual({ symbol: 1, lineStyle: 1, pattern: 1, undecoded: 0 });
    expect(result.seeds.map((s) => [s.kind, s.group, s.name])).toEqual([['symbol', 'Group', 'Sym'], ['lineStyle', 'Group', 'Line'], ['pattern', 'Group', 'Tile']]);
  });

  it('makes no seeds of a file that is not a Pythagoras library, and reports it', () => {
    const result = importPythagorasLib(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]));
    expect(result.seeds).toEqual([]);
    expect(result.problems[0].message).toContain('STI FT3P');
    expect(importPythagorasLib(new Uint8Array(0)).seeds).toEqual([]);
  });
});
