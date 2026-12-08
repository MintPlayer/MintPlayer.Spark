// Pythagoras' PYTHAGOR.LIB written byte by byte, for tests: libraries with invented names, in the format the header
// comment of lib-format.ts describes. Nothing here comes from a real library. The parser's tests (lib-format.test.ts) and
// the style drawing import's (snap's pythagoras-lib.test.ts) share it, exported as `pythagorasLibSynthetic`, as
// synthetic.ts is for the benches.

/** A big-endian byte writer. */
export class Bytes {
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
export const gap = (width = 0, rgb: readonly [number, number, number] = [0, 0, 0]): Bytes => new Bytes().zeros(5).u8(width, ...rgb, 0);

// Elements, in full: the last one of an item is cut short by 8 bytes by `body` (unless a text follows).
export const vertex = (tag: 0 | 1, y: number, x: number, after: Bytes = gap()): Bytes => new Bytes().u8(tag).f64(y).f64(x).add(after);
export const circle = (radius: number, sweep = 0): Bytes => new Bytes().u8(2).f64(radius).f64(sweep);
export const segment = (y1: number, x1: number, y2: number, x2: number): Bytes => new Bytes().u8(3).f64(y1).f64(x1).f64(y2).f64(x2).zeros(8);
export const fill = (rings: readonly (readonly (readonly [number, number])[])[], after: Bytes = gap()): Bytes => {
  const bytes = new Bytes().u8(4).u16(rings.length).u16(0x0b).u16(1).u16(0);
  rings.forEach((ring, index) => {
    if (index > 0) bytes.u8(0, 0, 0, 1, 0, 0);
    for (const [y, x] of ring) bytes.f64(y).f64(x);
  });
  return bytes.add(after);
};

/** One text, as a byte array: 58 bytes, a one byte length and the characters. */
export function textBytes(value: string, height: number, angle = 0): number[] {
  const bytes = new Bytes().zeros(8).u16(2).u16(1).u16(1).f64(height).add(gap()).zeros(15).f64(angle).zeros(3).u8(value.length);
  return [...bytes.out, ...[...value].map((c) => c.charCodeAt(0))];
}

export interface Units {
  readonly elements: readonly Bytes[];
  /** How many drawing units the elements make (a fill counts 1 + its points). */
  readonly units: number;
  readonly texts?: readonly number[][];
}

/** The element stream: the pre-gap, the elements and, unless texts follow, the last one cut short by 8 bytes. */
export function stream(parts: Units): Bytes {
  const bytes = new Bytes().add(gap());
  for (const element of parts.elements) bytes.add(element);
  if (parts.texts === undefined || parts.texts.length === 0) return new Bytes().add(bytes.out.slice(0, bytes.length - 8));
  parts.texts.forEach((t, index) => {
    if (index > 0) bytes.zeros(8);
    bytes.add(t);
  });
  return bytes;
}

export interface SymbolFlags {
  readonly rotatable?: boolean;
  readonly size?: boolean;
  readonly north?: boolean;
}

export function symbolBody(parts: Units, flags: SymbolFlags = {}): Bytes {
  const bytes = new Bytes().u16(flags.rotatable === false ? 0 : 1).u16(flags.size === false ? 0 : 1).u32(flags.north ? 1 : 0);
  // The bounding box as 4 corners (x, y), the extent radius and the number of units.
  for (const [x, y] of [[-1, -2], [-1, 2], [1, 2], [1, -2]]) bytes.f64(x).f64(y);
  bytes.f64(2.5).u16(parts.units);
  return bytes.add(stream(parts));
}

/** A line style; `size` is the scale-dependent flag (styles PRD D57), set by default. */
export function lineStyleBody(parts: Units, period: number, height: number, lines = 1, size = true): Bytes {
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

export interface FamilySpec {
  readonly angle: number;
  readonly origin: readonly [number, number];
  readonly steps: readonly [number, number, number];
  /** The vertices (y, x), the first one a move. */
  readonly path: readonly (readonly [number, number])[];
}

export function patternBody(families: readonly FamilySpec[]): Bytes {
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

export interface ItemSpec {
  readonly group: string;
  readonly name: string;
  readonly body: Bytes;
}

/** A whole library: the header, then a count and the items of each of the three sections (ids from 32 on). */
export function library(symbols: readonly ItemSpec[], lineStyles: readonly ItemSpec[] = [], patterns: readonly ItemSpec[] = []): Uint8Array {
  const bytes = new Bytes().u8(...[...'STI FT3P'].map((c) => c.charCodeAt(0))).u16(0x00f0).u32(0);
  for (const section of [symbols, lineStyles, patterns]) {
    bytes.u16(section.length);
    section.forEach((item, index) => bytes.u16(32 + index).str(item.group).str(item.name).add(item.body));
  }
  return new Uint8Array(bytes.out);
}

export const item = (group: string, name: string, body: Bytes): ItemSpec => ({ group, name, body });
