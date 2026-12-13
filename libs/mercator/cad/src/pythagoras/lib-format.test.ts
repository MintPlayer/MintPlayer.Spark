import { describe, expect, it } from 'vitest';
import { parsePythagorasLib, pythagorasLineWeight, type PythagorasLib, type PythagorasLineStyle, type PythagorasPattern, type PythagorasSymbol } from './lib-format';
import { arc, circle, draw, ENDLESS, fill, item, library, lineStyleBody, move, patternBody, symbolBody, type Element, type FamilySpec, type LineSpec, type TextSpec } from './lib-synthetic';
import type { PythagorasShape } from './shapes';

// The PYTHAGOR.LIB parser, on libraries written byte by byte with invented names (lib-synthetic.ts). How the items become
// a style drawing's seeds is tested in snap (pythagoras-lib.test.ts).

/** The one symbol of these elements and texts. */
const symbolOf = (elements: readonly Element[], texts: readonly TextSpec[] = []): { lib: PythagorasLib; shapes: readonly PythagorasShape[] } => {
  const lib = parsePythagorasLib(library([item('Group', 'One', symbolBody(elements, {}, texts))]));
  return { lib, shapes: (lib.items[0] as PythagorasSymbol).shapes };
};
const styleOf = (lines: readonly LineSpec[], size = true): PythagorasLineStyle => parsePythagorasLib(library([], [item('Group', 'Style', lineStyleBody(lines, size))])).items[0] as PythagorasLineStyle;
const familiesOf = (families: readonly FamilySpec[]): PythagorasPattern['families'] => (parsePythagorasLib(library([], [], [item('Group', 'Pattern', patternBody(families))])).items[0] as PythagorasPattern).families;
const black = { width: 0, color: null };

describe('PYTHAGOR.LIB reader', () => {
  it('reads a symbol: its flags, its bounds, and a path and a circle as (x, y)', () => {
    const elements = [move(0, 0), draw(0.5, 1, { width: 10, rgb: [255, 0, 0] }), draw(1, 2, { width: 10, rgb: [255, 0, 0] }), circle(0.25, { width: 15 })];
    const lib = parsePythagorasLib(library([item('Group', 'Tree', symbolBody(elements, { rotatable: true, north: true }))]));
    expect(lib.errors).toEqual([]);
    expect(lib.counts).toEqual({ symbol: 1, lineStyle: 0, pattern: 0, undecoded: 0 });
    const symbol = lib.items[0] as PythagorasSymbol;
    expect(symbol).toMatchObject({ kind: 'symbol', id: 32, group: 'Group', name: 'Tree', rotatable: true, north: true, sizeFlag: true });
    expect(symbol.bounds).toEqual({ minX: -1, minY: -2, maxX: 1, maxY: 2 });
    expect(symbol.shapes).toEqual([
      { kind: 'path', points: [[0, 0], [0.5, 1], [1, 2]], pen: { width: 10, color: 0xff0000 } },
      // The circle sits on the vertex before it.
      { kind: 'circle', center: [1, 2], radius: 0.25, pen: { width: 15, color: null } },
    ]);
  });

  it('reads a symbol\'s flags off: not rotatable, not scale dependent', () => {
    const symbol = parsePythagorasLib(library([item('Group', 'Bar', symbolBody([move(0, 0), draw(0.003, 0)], { rotatable: false, size: false }))])).items[0];
    expect(symbol).toMatchObject({ rotatable: false, north: false, sizeFlag: false });
  });

  it('starts a path anew where the pen changes', () => {
    const { shapes } = symbolOf([move(0, 0), draw(1, 0), draw(2, 0, { width: 20 })]);
    expect(shapes).toEqual([
      { kind: 'path', points: [[0, 0], [1, 0]], pen: black },
      { kind: 'path', points: [[1, 0], [2, 0]], pen: { width: 20, color: null } },
    ]);
  });

  it('reads an arc round the current point, counter-clockwise from its first place to its second', () => {
    const { shapes } = symbolOf([move(1, 1), arc([3, 1], [1, 3], { width: 10 }), move(0, 0), arc([0, 2], [0, 2])]);
    expect(shapes).toEqual([
      { kind: 'arc', center: [1, 1], radius: 2, start: 0, end: Math.PI / 2, pen: { width: 10, color: null } },
      // From a place to itself: the whole way round.
      { kind: 'circle', center: [0, 0], radius: 2, pen: black },
    ]);
  });

  it('reads a filled area: its corners as one outline, in the colour of its own pen', () => {
    const { lib, shapes } = symbolOf([move(0, 0), draw(1, 1), fill([[0, 0], [3, 0], [3, 2], [0, 0]], { width: 1, rgb: [0, 0, 255] }), move(5, 5), draw(6, 6)]);
    expect(lib.errors).toEqual([]);
    expect(shapes.map((s) => s.kind)).toEqual(['path', 'fill', 'path']);
    expect(shapes[1]).toEqual({ kind: 'fill', outline: [[0, 0, 0], [3, 0, 0], [3, 2, 0]], pen: { width: 1, color: 255 } });
  });

  it('reads the arcs of a filled area as bulges, also one walked against its turn, and a circle as two', () => {
    const half = Math.tan(Math.PI / 4);
    const disc = symbolOf([fill([[1, 0], { arc: [[0, 0], [1, 0], [-1, 0]] }, { arc: [[0, 0], [-1, 0], [1, 0]] }])]).shapes[0];
    expect(disc).toMatchObject({ kind: 'fill', outline: [[1, 0, expect.closeTo(half, 9)], [-1, 0, expect.closeTo(half, 9)]] });
    // From (0, 1) along the quarter circle back to (1, 0): the arc itself runs the other way.
    const bite = symbolOf([fill([[0, 0], [0, 1], { arc: [[0, 0], [1, 0], [0, 1]] }])]).shapes[0];
    expect(bite).toMatchObject({ outline: [[0, 0, 0], [0, 1, expect.closeTo(-Math.tan(Math.PI / 8), 9)], [1, 0, 0]] });
    const dot = symbolOf([fill([{ circle: [5, 1], radius: 2 }])]).shapes[0];
    expect(dot).toMatchObject({ outline: [[3, 1, 1], [7, 1, 1]] });
  });

  it('reads a symbol\'s texts: their place, height, angle, anchor and colour', () => {
    const { lib, shapes } = symbolOf(
      [move(0, 0), circle(1)],
      [
        { text: 'H', at: [0.5, -0.25], line: 2.14, rgb: [255, 0, 0] },
        { text: 'G\xe9o', at: [1, 1], line: 4.28, angle: Math.PI / 2, across: 0, down: 0 },
      ],
    );
    expect(lib.errors).toEqual([]);
    expect(shapes[1]).toEqual({ kind: 'text', text: 'H', at: [0.5, -0.25], height: expect.closeTo(1, 9), angle: 0, across: 1, down: 1, color: 0xff0000 });
    // Held at its bottom, its letters stand 0.445 of their height above its line: here, to the left.
    expect(shapes[2]).toEqual({ kind: 'text', text: 'Géo', at: [expect.closeTo(1 - 0.89, 9), expect.closeTo(1, 9)], height: expect.closeTo(2, 9), angle: Math.PI / 2, across: 0, down: 0, color: null });
  });

  it('reads two symbols in a row, ids counting up, each ending where the next begins', () => {
    const lib = parsePythagorasLib(library([item('Group', 'One', symbolBody([move(0, 0), draw(1, 1)], {}, [{ text: 'a', at: [0, 0], line: 1 }])), item('Group', 'Two', symbolBody([circle(2)]))]));
    expect(lib.errors).toEqual([]);
    expect(lib.items.map((i) => [i.id, i.name])).toEqual([[32, 'One'], [33, 'Two']]);
  });

  it('reads a line style: its period, its height and whether it is scale dependent (styles PRD D57)', () => {
    const elements = [move(0, 0), draw(0.004, 0, { width: 40 })];
    expect(styleOf([{ period: 2, height: 0.15, elements }])).toMatchObject({ kind: 'lineStyle', id: 32, period: 2, height: 0.15, sizeFlag: true });
    const sewer = styleOf([{ period: 0.006, elements }], false);
    expect(sewer).toMatchObject({ period: 0.006, height: 0, sizeFlag: false });
    expect(sewer.shapes).toEqual([{ kind: 'path', points: [[0, 0], [0.004, 0]], pen: { width: 40, color: null } }]);
  });

  it('reads the lines of a line style side by side: one that runs on fills the period of the one that repeats', () => {
    const style = styleOf([
      { period: ENDLESS, height: 0.001, elements: [draw(ENDLESS, 0)] },
      { period: 0.01, height: 0.002, elements: [move(0.005, 0), circle(0.0005), move(0.01, 0)] },
      { period: 0.005, elements: [move(0.001, 0.001), draw(0.002, 0.001)] },
    ], false);
    expect(style).toMatchObject({ period: 0.01, height: 0.002 });
    expect(style.shapes).toEqual([
      { kind: 'path', points: [[0, 0], [0.01, 0]], pen: black },
      { kind: 'circle', center: [0.005, 0], radius: 0.0005, pen: black },
      // Twice in the period of the whole.
      { kind: 'path', points: [[0.001, 0.001], [0.002, 0.001]], pen: black },
      { kind: 'path', points: [[expect.closeTo(0.006, 12), 0.001], [expect.closeTo(0.007, 12), 0.001]], pen: black },
    ]);
  });

  it('gives a line style that only runs on a period of its own', () => {
    const band = styleOf([{ period: ENDLESS, height: 0.3, elements: [fill([[0, 0.3], [0, -0.3], [ENDLESS, -0.3], [ENDLESS, 0.3], [0, 0.3]]), move(ENDLESS, 0.3), draw(0, 0.3)] }]);
    expect(band.period).toBe(3);
    expect(band.shapes).toEqual([
      { kind: 'fill', outline: [[0, 0.3, 0], [0, -0.3, 0], [3, -0.3, 0], [3, 0.3, 0]], pen: black },
      { kind: 'path', points: [[3, 0.3], [0, 0.3]], pen: black },
    ]);
    const run = [{ period: ENDLESS, elements: [draw(ENDLESS, 0)] }];
    expect([styleOf(run).period, styleOf(run, false).period]).toEqual([1, 0.01]);
  });

  it('reads a pattern\'s families as AutoCAD\'s: the origin turned back, the dashes as lengths', () => {
    const families = familiesOf([
      { angle: 0, origin: [0.5, 0.25], shift: [0.125, 1], period: ENDLESS, dashes: [[0, ENDLESS]] },
      // Along a line turned a quarter, (1, 2) is (-2, 1); its first dash starts 0.5 further on.
      { angle: Math.PI / 2, origin: [1, 2], shift: [0, 3], period: 4, dashes: [[0.5, 1.5], [2, 2.5]] },
    ]);
    expect(families).toEqual([
      { angle: 0, origin: [0.5, 0.25], shift: [0.125, 1], dashes: [] },
      { angle: Math.PI / 2, origin: [expect.closeTo(-2, 9), expect.closeTo(1.5, 9)], shift: [0, 3], dashes: [1, -0.5, 0.5, -2] },
    ]);
  });

  it('reads all the sections of one library, counting each kind', () => {
    const lib = parsePythagorasLib(
      library(
        [item('Group', 'Sym', symbolBody([move(0, 0), draw(1, 1)]))],
        [item('Group', 'Line', lineStyleBody([{ period: 1, elements: [move(0, 0), draw(1, 0)] }]))],
        [item('Group', 'Tile', patternBody([{ angle: 0, origin: [0, 0.5], shift: [0, 1], period: 1, dashes: [[0, 1]] }]))],
      ),
    );
    expect(lib.errors).toEqual([]);
    expect(lib.counts).toEqual({ symbol: 1, lineStyle: 1, pattern: 1, undecoded: 0 });
    expect(lib.items.map((i) => [i.kind, i.name])).toEqual([['symbol', 'Sym'], ['lineStyle', 'Line'], ['pattern', 'Tile']]);
  });

  it('reports a file that is not a Pythagoras library', () => {
    const lib = parsePythagorasLib(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]));
    expect(lib.items).toEqual([]);
    expect(lib.errors[0].message).toContain('STI FT3P');
  });

  it('reports an unknown element tag and goes on with the next item', () => {
    const bad = symbolBody([move(0, 0), draw(1, 1)]);
    // Turn the first element's tag (84 header bytes and the pen in) into one that is not known.
    bad.out[92] = 9;
    const lib = parsePythagorasLib(library([item('Group', 'Broken', bad), item('Group', 'Fine', symbolBody([move(0, 0), draw(2, 2)]))]));
    expect(lib.counts.undecoded).toBe(1);
    expect(lib.errors).toHaveLength(1);
    expect(lib.errors[0]).toMatchObject({ item: 'Group/Broken' });
    expect(lib.errors[0].message).toContain('tag 9');
    expect(lib.items.map((i) => i.name)).toEqual(['Fine']);
  });

  it('reports an item that does not end where the next one starts', () => {
    const long = symbolBody([move(0, 0), draw(1, 1)]).zeros(3);
    const lib = parsePythagorasLib(library([item('Group', 'Long', long), item('Group', 'Fine', symbolBody([circle(1)]))]));
    expect(lib.errors.map((e) => e.item)).toEqual(['Group/Long']);
    expect(lib.items.map((i) => i.name)).toEqual(['Fine']);
  });

  it('maps a pen width, hundredths of a millimetre, to the nearest of AutoCAD\'s weights (styles PRD D56)', () => {
    expect([0, 1, 10, 15, 25, 40, 255].map(pythagorasLineWeight)).toEqual([0, 0, 9, 15, 25, 40, 211]);
  });
});
