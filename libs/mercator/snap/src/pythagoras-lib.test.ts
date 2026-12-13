import { describe, expect, it } from 'vitest';
import { pythagorasLibSynthetic } from '@mintplayer/mercator-cad';
import { importPythagorasLib } from './pythagoras-lib';

// A PYTHAGOR.LIB as seeds of a style drawing, on libraries written byte by byte with invented names (cad's
// lib-synthetic.ts). The parser itself is tested in cad (lib-format.test.ts).

const { arc, circle, draw, ENDLESS, fill, item, library, lineStyleBody, move, patternBody, symbolBody } = pythagorasLibSynthetic;
type FamilySpec = pythagorasLibSynthetic.FamilySpec;

const patternOf = (families: readonly FamilySpec[]) => importPythagorasLib(library([], [], [item('Group', 'Stripes', patternBody(families))]));

describe('PYTHAGOR.LIB as style items', () => {
  it('maps a symbol onto a seed: a hotspot at the origin, its shapes, the group on the seed', () => {
    const elements = [move(0, 0), draw(0.5, 1), draw(1, 2), circle(0.25), move(0, 0), arc([1, 0], [0, 1])];
    const result = importPythagorasLib(library([item('Group', 'Tree', symbolBody(elements, { rotatable: true, north: true }))]));
    expect(result.problems).toEqual([]);
    expect(result.seeds).toHaveLength(1);
    const seed = result.seeds[0];
    expect(seed).toMatchObject({ name: 'Tree', group: 'Group', kind: 'symbol', size: 'world', rotatable: true, north: true });
    expect(seed.shapes[0]).toEqual({ draft: { kind: 'point', at: [0, 0] }, role: 'hotspot' });
    expect(seed.shapes.slice(1).map((s) => s.draft)).toEqual([
      { kind: 'polyline', vertices: [[0, 0, 0], [0.5, 1, 0], [1, 2, 0]], closed: false },
      { kind: 'circle', center: [1, 2], radius: 0.25 },
      { kind: 'arc', center: [0, 0], radius: 1, start: 0, end: Math.PI / 2 },
    ]);
  });

  it('gives each line its pen width as its own weight, the nearest of AutoCAD\'s (styles PRD D56)', () => {
    const result = importPythagorasLib(library([item('Group', 'Well', symbolBody([move(0, 0), draw(0.5, 1, { width: 10 }), circle(0.25, { width: 25 })]))]));
    expect(result.seeds[0].shapes.map((s) => [s.draft.kind, s.weight])).toEqual([
      ['point', undefined],
      ['line', 9],
      ['circle', 25],
    ]);
  });

  it('turns the flags off into a print-size symbol that cannot rotate, in millimetres', () => {
    // Sized on paper: metres on paper in the file, millimetres in a print-size item (styles PRD D57).
    const elements = [move(0, 0), draw(0.003, 0), circle(0.001), move(0, 0), arc([0.002, 0], [0, 0.002]), fill([[0, 0], { circle: [0.001, 0], radius: 0.001 }])];
    const result = importPythagorasLib(library([item('Group', 'Bar', symbolBody(elements, { rotatable: false, size: false }, [{ text: 'a', at: [0.002, 0.001], line: 0.00214 }]))]));
    expect(result.seeds[0]).toMatchObject({ size: 'print', rotatable: false, north: false });
    expect(result.seeds[0].shapes.slice(1).map((s) => s.draft)).toEqual([
      { kind: 'line', from: [0, 0], to: [3, 0] },
      { kind: 'circle', center: [3, 0], radius: 1 },
      { kind: 'arc', center: [0, 0], radius: 2, start: 0, end: Math.PI / 2 },
      { kind: 'fill', rings: [[[0, 0, 0], [0, 0, 1], [2, 0, 1]]] },
      { kind: 'text', text: 'a', at: [2, 1], height: expect.closeTo(1, 9), angle: 0, across: 1, down: 1 },
    ]);
  });

  it('keeps a filled area and a text, each in its own colour; nothing is dropped (#802)', () => {
    const elements = [move(0, 0), draw(1, 1), fill([[0, 0], [1, 0], [1, 1]], { width: 1, rgb: [0, 0, 255] })];
    const result = importPythagorasLib(library([item('Group', 'Park', symbolBody(elements, {}, [{ text: 'P', at: [0.5, 0.5], line: 1, rgb: [255, 0, 0] }, { text: ' ', at: [0, 0], line: 1 }]))]));
    expect(result).toMatchObject({ dropped: 0, refused: [] });
    expect(result.seeds[0].shapes.slice(2)).toEqual([
      { draft: { kind: 'fill', rings: [[[0, 0, 0], [1, 0, 0], [1, 1, 0]]] }, role: null, color: 0x0000ff },
      { draft: { kind: 'text', text: 'P', at: [0.5, 0.5], height: expect.closeTo(1 / 2.14, 9), angle: 0, across: 1, down: 1 }, role: null, color: 0xff0000 },
    ]);
  });

  it('makes a symbol of a text alone, and refuses one with nothing to draw', () => {
    const result = importPythagorasLib(library([item('Group', 'Label', symbolBody([], {}, [{ text: 'Only', at: [0, 0], line: 1 }])), item('Group', 'Void', symbolBody([move(0, 0)]))]));
    expect(result.seeds.map((s) => s.name)).toEqual(['Label']);
    expect(result.refused).toEqual([{ name: 'Group/Void', reason: 'noTile' }]);
  });

  it('reads a line style: the period is the second hotspot and a dash is a line along x', () => {
    const result = importPythagorasLib(library([], [item('Group', 'Dashed', lineStyleBody([{ period: 1, elements: [move(0, 0), draw(0.5, 0)] }]))]));
    expect(result.seeds[0]).toMatchObject({ kind: 'lineStyle', group: 'Group', name: 'Dashed', size: 'world' });
    expect(result.seeds[0].shapes.map((s) => [s.role, s.draft])).toEqual([
      ['hotspot', { kind: 'point', at: [0, 0] }],
      ['hotspot', { kind: 'point', at: [1, 0] }],
      [null, { kind: 'line', from: [0, 0], to: [0.5, 0] }],
    ]);
  });

  it('makes a line style that is not scale dependent print-size, its metres on paper as millimetres (styles PRD D57)', () => {
    // A 6 mm period on paper, its dash drawn with a 0.40 mm pen.
    const result = importPythagorasLib(library([], [item('Group', 'Sewer', lineStyleBody([{ period: 0.006, elements: [move(0, 0), draw(0.004, 0, { width: 40 })] }], false))]));
    expect(result.seeds[0]).toMatchObject({ kind: 'lineStyle', name: 'Sewer', size: 'print' });
    expect(result.seeds[0].shapes.map((s) => [s.draft, s.weight])).toEqual([
      [{ kind: 'point', at: [0, 0] }, undefined],
      [{ kind: 'point', at: [6, 0] }, undefined],
      [{ kind: 'line', from: [0, 0], to: [4, 0] }, 40],
    ]);
  });

  it('makes one item of a line style of several lines (#802)', () => {
    const body = lineStyleBody([{ period: ENDLESS, elements: [draw(ENDLESS, 0)] }, { period: 2, elements: [move(1, 0.5), draw(1, -0.5), move(2, 0)] }]);
    const result = importPythagorasLib(library([], [item('Group', 'Fence', body)]));
    expect(result.seeds[0].shapes.map((s) => s.draft)).toEqual([
      { kind: 'point', at: [0, 0] },
      { kind: 'point', at: [2, 0] },
      { kind: 'line', from: [0, 0], to: [2, 0] },
      { kind: 'line', from: [1, 0.5], to: [1, -0.5] },
    ]);
  });

  it('refuses a line style without a period', () => {
    const result = importPythagorasLib(library([], [item('Group', 'Flat', lineStyleBody([{ period: 0, elements: [move(0, 0), draw(0.5, 0)] }]))]));
    expect(result.seeds).toEqual([]);
    expect(result.refused).toEqual([{ name: 'Group/Flat', reason: 'noLength' }]);
  });

  it('reads a pattern as a .pat file\'s: a tile of its families\' lines between two corner hotspots', () => {
    const result = patternOf([{ angle: 0, origin: [0, 0.5], shift: [0, 1], period: 2, dashes: [[0, 1.5]] }]);
    const seed = result.seeds[0];
    expect(seed).toMatchObject({ kind: 'pattern', group: 'Group', name: 'Stripes', size: 'world' });
    expect(seed.shapes.map((s) => s.draft)).toEqual([
      { kind: 'point', at: [0, 0] },
      { kind: 'point', at: [2, 1] },
      { kind: 'line', from: [0, 0.5], to: [1.5, 0.5] },
    ]);
  });

  it('gives a slanted solid hatching the tile it repeats at, whatever its first family\'s period (#802, F17)', () => {
    const { seeds } = patternOf([{ angle: Math.PI / 4, origin: [0, 0], shift: [0, 1], period: ENDLESS, dashes: [[0, ENDLESS]] }]);
    const corner = seeds[0].shapes[1].draft;
    expect(corner).toEqual({ kind: 'point', at: [expect.closeTo(Math.SQRT2, 6), expect.closeTo(Math.SQRT2, 6)] });
    for (const { draft } of seeds[0].shapes.slice(2)) {
      expect(draft).toMatchObject({ kind: 'line' });
      if (draft.kind === 'line') expect(draft.to[1] - draft.from[1]).toBeCloseTo(draft.to[0] - draft.from[0], 9);
    }
  });

  it('refuses a pattern without a tile', () => {
    expect(patternOf([{ angle: 0, origin: [0, 0], shift: [0, 0], period: 1, dashes: [[0, 0.5]] }])).toMatchObject({ seeds: [], refused: [{ name: 'Group/Stripes', reason: 'noTile' }] });
  });

  it('reads all three sections of one library, counting each kind', () => {
    const result = importPythagorasLib(
      library(
        [item('Group', 'Sym', symbolBody([move(0, 0), draw(1, 1)]))],
        [item('Group', 'Line', lineStyleBody([{ period: 1, elements: [move(0, 0), draw(1, 0)] }]))],
        [item('Group', 'Tile', patternBody([{ angle: 0, origin: [0, 0.5], shift: [0, 1], period: 1, dashes: [[0, 0.5]] }]))],
      ),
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
