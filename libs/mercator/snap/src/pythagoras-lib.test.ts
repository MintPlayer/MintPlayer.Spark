import { describe, expect, it } from 'vitest';
import { parsePythagorasLib, type PythagorasLineStyle, type PythagorasPattern, type PythagorasSymbol } from '@mintplayer/mercator-cad';
import { importPythagorasLib } from './pythagoras-lib';

// Pythagoras' PYTHAGOR.LIB, on libraries written here byte by byte with invented names: the format as the header comment of
// pythagoras-lib.ts describes it. Nothing here comes from a real library.

/** A big-endian byte writer. */
class Bytes {
  readonly out: number[] = [];

  u8(...values: number[]): this {
    this.out.push(...values);
    return this;
  }

  u16(value: number): this {
    return this.u8((value >> 8) & 0xff, value & 0xff);
  }

  u32(value: number): this {
    return this.u16(Math.floor(value / 65536)).u16(value % 65536);
  }

  f64(value: number): this {
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, value);
    return this.u8(...new Uint8Array(view.buffer));
  }

  zeros(count: number): this {
    return this.u8(...new Array<number>(count).fill(0));
  }

  str(text: string): this {
    this.u32(text.length);
    return this.u8(...[...text].map((c) => c.charCodeAt(0)));
  }

  add(other: Bytes | readonly number[]): this {
    return this.u8(...(other instanceof Bytes ? other.out : other));
  }

  get length(): number {
    return this.out.length;
  }
}

/** The 10 attribute bytes: 5 zeros, the pen width, a colour R G B, a zero. */
const gap = (width = 0, rgb: readonly [number, number, number] = [0, 0, 0]): Bytes => new Bytes().zeros(5).u8(width, ...rgb, 0);

// Elements, in full: the last one of an item is cut short by 8 bytes by `body` (unless a text follows).
const vertex = (tag: 0 | 1, y: number, x: number, after: Bytes = gap()): Bytes => new Bytes().u8(tag).f64(y).f64(x).add(after);
const circle = (radius: number, sweep = 0): Bytes => new Bytes().u8(2).f64(radius).f64(sweep);
const segment = (y1: number, x1: number, y2: number, x2: number): Bytes => new Bytes().u8(3).f64(y1).f64(x1).f64(y2).f64(x2).zeros(8);
const fill = (rings: readonly (readonly (readonly [number, number])[])[], after: Bytes = gap()): Bytes => {
  const bytes = new Bytes().u8(4).u16(rings.length).u16(0x0b).u16(1).u16(0);
  rings.forEach((ring, index) => {
    if (index > 0) bytes.u8(0, 0, 0, 1, 0, 0);
    for (const [y, x] of ring) bytes.f64(y).f64(x);
  });
  return bytes.add(after);
};
/** One text, as a byte array: 58 bytes, a one byte length and the characters. */
function textBytes(value: string, height: number, angle = 0): number[] {
  const bytes = new Bytes().zeros(8).u16(2).u16(1).u16(1).f64(height).add(gap()).zeros(15).f64(angle).zeros(3).u8(value.length);
  return [...bytes.out, ...[...value].map((c) => c.charCodeAt(0))];
}

interface Units {
  readonly elements: readonly Bytes[];
  /** How many drawing units the elements make (a fill counts 1 + its points). */
  readonly units: number;
  readonly texts?: readonly number[][];
}

/** The element stream: the pre-gap, the elements and, unless texts follow, the last one cut short by 8 bytes. */
function stream(parts: Units): Bytes {
  const bytes = new Bytes().add(gap());
  for (const element of parts.elements) bytes.add(element);
  if (parts.texts === undefined || parts.texts.length === 0) return new Bytes().add(bytes.out.slice(0, bytes.length - 8));
  parts.texts.forEach((t, index) => {
    if (index > 0) bytes.zeros(8);
    bytes.add(t);
  });
  return bytes;
}

interface SymbolFlags {
  readonly rotatable?: boolean;
  readonly size?: boolean;
  readonly north?: boolean;
}

function symbolBody(parts: Units, flags: SymbolFlags = {}): Bytes {
  const bytes = new Bytes().u16(flags.rotatable === false ? 0 : 1).u16(flags.size === false ? 0 : 1).u32(flags.north ? 1 : 0);
  // The bounding box as 4 corners (x, y), the extent radius and the number of units.
  for (const [x, y] of [[-1, -2], [-1, 2], [1, 2], [1, -2]]) bytes.f64(x).f64(y);
  bytes.f64(2.5).u16(parts.units);
  return bytes.add(stream(parts));
}

function lineStyleBody(parts: Units, period: number, height: number, lines = 1, size = true): Bytes {
  const header = new Bytes().u16(0).f64(0).f64(0).u16(lines).u32(1).u16(parts.units).zeros(74 - 26);
  const patched = header.out.slice();
  // Scale dependent: the u16 at 46, and the u16 at 48 the library sets with it.
  if (size) patched[47] = patched[49] = 1;
  const view = new DataView(new ArrayBuffer(16));
  view.setFloat64(0, period);
  view.setFloat64(8, height);
  new Uint8Array(view.buffer).forEach((byte, index) => (patched[50 + index] = byte));
  return new Bytes().add(patched).add(stream(parts).out.slice(10));
}

interface FamilySpec {
  readonly angle: number;
  readonly origin: readonly [number, number];
  readonly steps: readonly [number, number, number];
  /** The vertices (y, x), the first one a move. */
  readonly path: readonly (readonly [number, number])[];
}

function patternBody(families: readonly FamilySpec[]): Bytes {
  const bytes = new Bytes().u16(1).u16(0).u16(families.length).u16(families.reduce((sum, f) => sum + f.path.length, 0));
  for (const family of families) {
    bytes.f64(family.angle).f64(family.origin[0]).f64(family.origin[1]);
    bytes.f64(family.steps[0]).f64(family.steps[1]).f64(family.steps[2]);
    bytes.u16(family.path.length).zeros(8);
    family.path.forEach(([y, x], index) => {
      bytes.add(vertex(index === 0 ? 0 : 1, y, x, new Bytes()));
      if (index < family.path.length - 1) bytes.add(gap());
    });
    bytes.u16(1);
  }
  return bytes;
}

interface ItemSpec {
  readonly group: string;
  readonly name: string;
  readonly body: Bytes;
}

/** A whole library: the header, then a count and the items of each of the three sections (ids from 32 on). */
function library(symbols: readonly ItemSpec[], lineStyles: readonly ItemSpec[] = [], patterns: readonly ItemSpec[] = []): Uint8Array {
  const bytes = new Bytes().u8(...[...'STI FT3P'].map((c) => c.charCodeAt(0))).u16(0x00f0).u32(0);
  for (const section of [symbols, lineStyles, patterns]) {
    bytes.u16(section.length);
    section.forEach((item, index) => bytes.u16(32 + index).str(item.group).str(item.name).add(item.body));
  }
  return new Uint8Array(bytes.out);
}

const item = (group: string, name: string, body: Bytes): ItemSpec => ({ group, name, body });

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

  it('reads two symbols in a row, ids counting up, each ending where the next begins', () => {
    const a: Units = { elements: [vertex(0, 0, 0), vertex(1, 1, 1)], units: 2 };
    const b: Units = { elements: [circle(2)], units: 1 };
    const lib = parsePythagorasLib(library([item('Group', 'One', symbolBody(a)), item('Group', 'Two', symbolBody(b))]));
    expect(lib.errors).toEqual([]);
    expect(lib.items.map((i) => [i.id, i.name])).toEqual([[32, 'One'], [33, 'Two']]);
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

  it('reports a file that is not a Pythagoras library', () => {
    const lib = parsePythagorasLib(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]));
    expect(lib.items).toEqual([]);
    expect(lib.errors[0].message).toContain('STI FT3P');
    expect(importPythagorasLib(new Uint8Array(0)).seeds).toEqual([]);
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
});
