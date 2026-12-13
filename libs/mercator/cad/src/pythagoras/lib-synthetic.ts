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

  f64(...values: number[]): this {
    const view = new DataView(new ArrayBuffer(8));
    for (const value of values) {
      view.setFloat64(0, value);
      this.u8(...new Uint8Array(view.buffer));
    }
    return this;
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
}

/** A place, (x, y). */
export type Pair = readonly [number, number];

/** What the file writes for a length without end: the largest double there is. */
export const ENDLESS = Number.MAX_VALUE;

/** A pen: its width, and its colour R G B (black: the item's own). */
export interface Pen {
  readonly width?: number;
  readonly rgb?: readonly [number, number, number];
}

/** An element: the pen it starts with, its bytes from its tag on, and the drawing units it takes. */
export interface Element {
  readonly pen: Pen;
  readonly body: Bytes;
  readonly units: number;
}

const vertex = (tag: 0 | 1, x: number, y: number, pen: Pen): Element => ({ pen, units: 1, body: new Bytes().u8(tag).f64(y, x).u16(0) });
export const move = (x: number, y: number, pen: Pen = {}): Element => vertex(0, x, y, pen);
export const draw = (x: number, y: number, pen: Pen = {}): Element => vertex(1, x, y, pen);
/** A circle round the current point. */
export const circle = (radius: number, pen: Pen = {}): Element => ({ pen, units: 1, body: new Bytes().u8(2).f64(radius) });
/** An arc round the current point, counter-clockwise from one place to another. */
export const arc = (from: Pair, to: Pair, pen: Pen = {}): Element => ({ pen, units: 1, body: new Bytes().u8(3).f64(...from, ...to) });

/** An entry of a filled area's outline: a corner, an arc (its centre, start and end), or a whole circle. */
export type Entry = Pair | { readonly arc: readonly [Pair, Pair, Pair] } | { readonly circle: Pair; readonly radius: number };
export const fill = (entries: readonly Entry[], pen: Pen = {}): Element => {
  const body = new Bytes().u8(4).u16(entries.length).u16(0x0b);
  for (const entry of entries) {
    body.u16(1);
    if ('arc' in entry) body.u16(1).f64(...entry.arc.flat()).u16(0);
    else if ('circle' in entry) body.u16(2).f64(...entry.circle, entry.radius);
    else body.u16(0).f64(...entry).u16(0);
  }
  return { pen, body, units: 1 + entries.length };
};

const unitsOf = (elements: readonly Element[]): number => elements.reduce((sum, element) => sum + element.units, 0);

function elementBytes(elements: readonly Element[]): Bytes {
  const bytes = new Bytes();
  for (const { pen, body } of elements) bytes.zeros(3).u8(pen.width ?? 0, ...(pen.rgb ?? [0, 0, 0]), 0).add(body);
  return bytes;
}

/** A text: where it sits, the height of its line, its angle, the point of it that sits there (the centre), its colour. */
export interface TextSpec {
  readonly text: string;
  readonly at: Pair;
  readonly line: number;
  readonly angle?: number;
  readonly across?: number;
  readonly down?: number;
  readonly rgb?: readonly [number, number, number];
}

export interface SymbolFlags {
  readonly rotatable?: boolean;
  readonly size?: boolean;
  readonly north?: boolean;
}

export function symbolBody(elements: readonly Element[], flags: SymbolFlags = {}, texts: readonly TextSpec[] = []): Bytes {
  const bytes = new Bytes().u16(flags.rotatable === false ? 0 : 1).u16(flags.size === false ? 0 : 1).u32(flags.north ? 1 : 0);
  // The bounding box as 4 corners (x, y) and the extent radius.
  bytes.f64(-1, -2, -1, 2, 1, 2, 1, -2, 2.5).u16(unitsOf(elements)).u16(texts.length).add(elementBytes(elements));
  for (const t of texts) {
    bytes.f64(...t.at).u16(2).u16(1).u16(1).f64(9).u8(...(t.rgb ?? [0, 0, 0])).u16(t.across ?? 1).u16(t.down ?? 1).zeros(5).u8(1);
    bytes.f64(t.line).u16(1).u16(1).f64(t.angle ?? 0).zeros(3).u8(t.text.length, ...[...t.text].map((c) => c.charCodeAt(0)));
  }
  return bytes;
}

/** One of the lines a line style draws side by side. */
export interface LineSpec {
  readonly period: number;
  readonly height?: number;
  readonly elements: readonly Element[];
}

/** A line style; `size` is the scale-dependent flag (styles PRD D57), set by default. */
export function lineStyleBody(lines: readonly LineSpec[], size = true): Bytes {
  const bytes = new Bytes().u16(0).f64(0, 0).u16(lines.length).u16(0).u16(1);
  for (const line of lines) {
    bytes.u16(unitsOf(line.elements)).zeros(20).u16(size ? 1 : 0).u16(size ? 1 : 0);
    bytes.f64(line.period, line.height ?? 0).add(elementBytes(line.elements));
  }
  return bytes;
}

export interface FamilySpec {
  /** In radians. */
  readonly angle: number;
  /** In the family's own frame: along its lines, and across them. */
  readonly origin: Pair;
  readonly shift: Pair;
  readonly period: number;
  /** Where each dash starts and ends, along the line. */
  readonly dashes: readonly Pair[];
}

export function patternBody(families: readonly FamilySpec[]): Bytes {
  const bytes = new Bytes().u16(1).u16(0).u16(families.length).u16(families.reduce((sum, f) => sum + 2 * f.dashes.length, 0));
  for (const family of families) {
    const elements = family.dashes.flatMap(([from, to]) => [move(from, 0), draw(to, 0, { width: 10 })]);
    bytes.f64(family.angle, ...family.origin, ...family.shift, family.period).u16(elements.length).add(elementBytes(elements));
  }
  return bytes;
}

export interface ItemSpec {
  readonly group: string;
  readonly name: string;
  readonly body: Bytes;
}

/** A whole library: the header, then a count and the items of each section (ids from 32 on), the fourth one empty. */
export function library(symbols: readonly ItemSpec[], lineStyles: readonly ItemSpec[] = [], patterns: readonly ItemSpec[] = []): Uint8Array {
  const bytes = new Bytes().u8(...[...'STI FT3P'].map((c) => c.charCodeAt(0))).u16(0x00f0).u32(0);
  for (const section of [symbols, lineStyles, patterns, []]) {
    bytes.u16(section.length);
    section.forEach((item, index) => bytes.u16(32 + index).str(item.group).str(item.name).add(item.body));
  }
  return new Uint8Array(bytes.out);
}

export const item = (group: string, name: string, body: Bytes): ItemSpec => ({ group, name, body });
