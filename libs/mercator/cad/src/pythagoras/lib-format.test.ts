import { describe, expect, it } from 'vitest';
import { parsePythagorasLib, pythagorasLineWeight, type PythagorasLineStyle, type PythagorasPattern, type PythagorasSymbol } from './lib-format';
import { circle, fill, gap, item, library, lineStyleBody, patternBody, segment, symbolBody, textBytes, vertex, type FamilySpec, type Units } from './lib-synthetic';

// The PYTHAGOR.LIB parser, on libraries written byte by byte with invented names (lib-synthetic.ts). How the items become
// a style drawing's seeds is tested in snap (pythagoras-lib.test.ts).

describe('PYTHAGOR.LIB reader', () => {
  it('reads a symbol: its flags, a polyline, a circle and a segment, with (y, x) pairs', () => {
    const parts: Units = {
      elements: [vertex(0, 0, 0, gap(10, [255, 0, 0])), vertex(1, 1, 0.5), vertex(1, 2, 1), circle(0.25), segment(0.1, 0.2, 0.3, 0.4)],
      units: 5,
    };
    const lib = parsePythagorasLib(library([item('Group', 'Tree', symbolBody(parts, { rotatable: true, north: true }))]));
    expect(lib.errors).toEqual([]);
    expect(lib.counts).toEqual({ symbol: 1, lineStyle: 0, pattern: 0, undecoded: 0 });
    const symbol = lib.items[0] as PythagorasSymbol;
    expect(symbol).toMatchObject({ kind: 'symbol', id: 32, group: 'Group', name: 'Tree', rotatable: true, north: true, sizeFlag: true });
    expect(symbol.bounds).toEqual({ minX: -1, minY: -2, maxX: 1, maxY: 2 });
    expect(symbol.shapes.map((s) => s.kind)).toEqual(['path', 'circle', 'segment']);
    expect(symbol.shapes[0]).toMatchObject({ kind: 'path', points: [[0, 0], [1, 0.5], [2, 1]], pen: { width: 10, color: 0xff0000 } });
    // The circle sits on the vertex before it.
    expect(symbol.shapes[1]).toMatchObject({ kind: 'circle', center: [2, 1], radius: 0.25, sweep: 0 });
  });

  it('reads a symbol\'s flags off: not rotatable, not scale dependent', () => {
    const parts: Units = { elements: [vertex(0, 0, 0), vertex(1, 0, 0.003)], units: 2 };
    const symbol = parsePythagorasLib(library([item('Group', 'Bar', symbolBody(parts, { rotatable: false, size: false }))])).items[0] as PythagorasSymbol;
    expect(symbol).toMatchObject({ rotatable: false, north: false, sizeFlag: false });
  });

  it('reads two symbols in a row, ids counting up, each ending where the next begins', () => {
    const a: Units = { elements: [vertex(0, 0, 0), vertex(1, 1, 1)], units: 2 };
    const b: Units = { elements: [circle(2)], units: 1 };
    const lib = parsePythagorasLib(library([item('Group', 'One', symbolBody(a)), item('Group', 'Two', symbolBody(b))]));
    expect(lib.errors).toEqual([]);
    expect(lib.items.map((i) => [i.id, i.name])).toEqual([[32, 'One'], [33, 'Two']]);
  });

  it('reads a filled area with its rings and the colour of the gap before it, and the texts after the elements', () => {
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
  });

  it('reads a line style: its period, its height and whether it is scale dependent (styles PRD D57)', () => {
    const parts: Units = { elements: [vertex(0, 0, 0, gap(40)), vertex(1, 0, 0.004)], units: 2 };
    const lib = parsePythagorasLib(
      library([], [item('Group', 'Fence', lineStyleBody(parts, 2, 0.15)), item('Group', 'Sewer', lineStyleBody(parts, 0.006, 0, 1, false))]),
    );
    expect(lib.errors).toEqual([]);
    const [fence, sewer] = lib.items as PythagorasLineStyle[];
    expect(fence).toMatchObject({ kind: 'lineStyle', id: 32, name: 'Fence', period: 2, height: 0.15, sizeFlag: true });
    expect(sewer).toMatchObject({ kind: 'lineStyle', id: 33, name: 'Sewer', period: 0.006, height: 0, sizeFlag: false });
    expect(sewer.shapes).toEqual([{ kind: 'path', points: [[0, 0], [0, 0.004]], pen: { width: 40, color: null } }]);
  });

  it('reports a line style of several lines, skips it and reads the next item', () => {
    const one: Units = { elements: [vertex(0, 0, 0), vertex(1, 0, 0.5)], units: 2 };
    const lib = parsePythagorasLib(
      library([], [item('Group', 'Double', lineStyleBody(one, 1, 0, 2)), item('Group', 'Plain', lineStyleBody(one, 1, 0))]),
    );
    expect(lib.counts).toEqual({ symbol: 0, lineStyle: 2, pattern: 0, undecoded: 1 });
    expect(lib.errors).toHaveLength(1);
    expect(lib.errors[0]).toMatchObject({ item: 'Group/Double' });
    expect(lib.errors[0].message).toContain('2 lines');
    expect(lib.items.map((i) => i.name)).toEqual(['Plain']);
  });

  it('reads a pattern\'s families: angle, origin, steps and path', () => {
    const families: FamilySpec[] = [
      { angle: 0, origin: [0.5, 0], steps: [0, 1, 2], path: [[0, 0], [0, 1.5]] },
      { angle: Math.PI / 2, origin: [0, 0.5], steps: [0, 2, 2], path: [[0, 0], [0, 1], [0, 2]] },
    ];
    const lib = parsePythagorasLib(library([], [], [item('Group', 'Stripes', patternBody(families))]));
    expect(lib.errors).toEqual([]);
    const pattern = lib.items[0] as PythagorasPattern;
    expect(pattern).toMatchObject({ kind: 'pattern', id: 32, name: 'Stripes' });
    expect(pattern.families).toEqual(families);
  });

  it('reads all three sections of one library, counting each kind', () => {
    const symbol: Units = { elements: [vertex(0, 0, 0), vertex(1, 1, 1)], units: 2 };
    const style: Units = { elements: [vertex(0, 0, 0), vertex(1, 0, 1)], units: 2 };
    const families: FamilySpec[] = [{ angle: 0, origin: [0, 0], steps: [0, 1, 1], path: [[0.5, 0], [0.5, 1]] }];
    const lib = parsePythagorasLib(
      library([item('Group', 'Sym', symbolBody(symbol))], [item('Group', 'Line', lineStyleBody(style, 1, 0))], [item('Group', 'Tile', patternBody(families))]),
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
    const bad = symbolBody({ elements: [vertex(0, 0, 0), vertex(1, 1, 1)], units: 2 });
    // Turn the first element's tag (82 header bytes and the 10 byte pre-gap in) into one that is not known.
    bad.out[92] = 9;
    const good: Units = { elements: [vertex(0, 0, 0), vertex(1, 2, 2)], units: 2 };
    const lib = parsePythagorasLib(library([item('Group', 'Broken', bad), item('Group', 'Fine', symbolBody(good))]));
    expect(lib.counts.undecoded).toBe(1);
    expect(lib.errors[0]).toMatchObject({ item: 'Group/Broken' });
    expect(lib.errors[0].message).toContain('tag 9');
    expect(lib.items.map((i) => i.name)).toEqual(['Fine']);
  });

  it('maps a pen width, hundredths of a millimetre, to the nearest of AutoCAD\'s weights (styles PRD D56)', () => {
    expect([0, 1, 10, 15, 25, 40, 255].map(pythagorasLineWeight)).toEqual([0, 0, 9, 15, 25, 40, 211]);
  });
});
