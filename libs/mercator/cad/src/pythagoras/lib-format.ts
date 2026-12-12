
// Pythagoras' symbol library, PYTHAGOR.LIB: symbols, line styles and patterns of the Belgian surveying CAD (reverse
// engineered from one real library; the format is undocumented). Everything is big-endian. Read this way, that library's
// 1,178,196 bytes parse from the first item to the last without a byte over (docs/mercator_pythagoras_PRD.md F17).
//
//   file      "STI FT3P", u16 0x00f0, u32 0, then the sections, each a u16 item count and that many items: symbols (653 in
//             the library studied), line styles (39), patterns (21), and a fourth one, empty there.
//   item      u16 id (32, 33, ... per section), string group, string name, then the body. A string is a u32 length and
//             Latin-1 bytes. The body has no length: it is parsed to its end, and the next item starts there.
//   reals     IEEE 754 doubles. The largest one there is stands for "without end". A vertex of a path is stored (y, x); every
//             other pair is (x, y). This file gives all of them as (x, y).
//
//   symbol    u16 rotatable, u16 B (see PythagorasSymbol.sizeFlag), u32 north (1 = north oriented), 8 doubles (the
//             bounding box as 4 corners), 1 double (extent radius), u16 N (the number of drawing units), u16 T (the number of
//             texts), then the elements and the texts.
//   line      u16 flag, 2 doubles (0.5 and 0.5 with the flag), u16 M (the number of lines drawn side by side, 1 to 3), u16, u16
//             1, then M lines: u16 N, u32 0, 2 doubles (0.005 in two lines of one style, else 0: not understood), u16 S (1 =
//             scale dependent, see PythagorasLineStyle.sizeFlag), u16 (1 with S), a double (the period; without end for a
//             line that just runs on) and a double (the height), then its elements.
//   pattern   u16 1, u16, u16 F (families), u16 N (vertices); then F families, each as AutoCAD's `.pat` has them: the angle,
//             the origin (x, y) in the family's own turned frame, the shift and the spacing of the next line, and the dashes'
//             period (without end for a solid line); u16 m, then m elements: a move and a draw for each dash, along x.
//
//   elements  Each is a pen of 8 bytes, a tag byte and its data. The pen: 3 zero bytes, the width (0x0a = 10 and 0x01 are
//             common; 0.01 mm), a colour as 3 bytes R, G, B (0, 0, 0 means "the item's own"), and a zero.
//     0, 1    double y, double x, u16: a vertex. 0 lifts the pen (move to), 1 draws from the previous point. The u16 is 1 on
//             the horizontal parts of a line style: by the look of it, the parts that stretch.
//     2       double radius: a circle round the current point.
//     3       2 pairs (x, y): an arc round the current point, counter-clockwise from the first to the second. 390 of the 392
//             have both at the same distance from that point.
//     4       a filled area: u16 n, u16 11 (6 twice), then n entries of its one outline, each u16 1, u16 kind, and for kind
//             0 a corner: a pair, u16; for kind 1 an arc: three pairs, its centre, its start and its end, u16; for kind 2 a
//             whole circle: a pair, its centre, and its radius. It takes 1 + n of the N units, every other element 1.
//   text      a pair, where it sits; u16 2, u16 (1, 2 for four of them), u16 1, double size (on paper), a colour as 3 bytes,
//             u16 and u16 which point of it sits there (0 left, 1 centre; 0 bottom, 1 middle, as a text box's in a `.pyt`),
//             5 zero bytes, u8 1, double the height of its line, u16 1, u16 1, double angle, 3 zero bytes, then a u8 length
//             and that many characters.

import { LineWeightType } from '../generated/lineweight';
import { decodePytText } from './pyt-text';

/** AutoCAD's line weights, in hundredths of a millimetre: a DWG or DXF entity holds one of these. */
const LINE_WEIGHTS = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];

/**
 * The line weight of a pen width, in both of Pythagoras' formats: the width is a thickness on paper in hundredths of a
 * millimetre (the manual: 0.01 to 2.55 mm in steps of 0.01 mm, styles PRD D56), so the nearest of AutoCAD's weights. The
 * DWG export agrees: it draws a symbol's width 10 at 0.09 mm and 15 at 0.15 mm.
 */
export function pythagorasLineWeight(width: number): LineWeightType {
  let best = LINE_WEIGHTS[0];
  for (const w of LINE_WEIGHTS) if (Math.abs(w - width) < Math.abs(best - width)) best = w;
  return best as LineWeightType;
}

/** Where an item that could not be read is, and why. `offset` is a file offset. */
export interface PythagorasError {
  readonly offset: number;
  readonly item: string;
  readonly message: string;
}

/** A pen: the width byte (hundredths of a millimetre on paper, `pythagorasLineWeight`) and the colour as 0xRRGGBB, or null for "the item's". */
export interface PythagorasPen {
  readonly width: number;
  readonly color: number | null;
}

/** A coordinate pair, (x, y). */
export type PythagorasPoint = readonly [number, number];

/** A corner of a filled area: its place, and the bulge of the side that leaves it (a polyline's: 0 for a straight one). */
export type PythagorasCorner = readonly [number, number, number];

/** A text of a symbol. */
export interface PythagorasText {
  readonly kind: 'text';
  readonly text: string;
  /** Where the point of it that `across` and `down` name sits, as the DWG export places its MTEXT. */
  readonly at: PythagorasPoint;
  /** The height of its letters, in the symbol's unit. */
  readonly height: number;
  /** Its angle, in radians. */
  readonly angle: number;
  /** 0 left, 1 centre, 2 right. */
  readonly across: number;
  /** 0 bottom, 1 middle, 2 top. */
  readonly down: number;
  readonly color: number | null;
}

export type PythagorasShape =
  | { readonly kind: 'path'; readonly points: readonly PythagorasPoint[]; readonly pen: PythagorasPen }
  /** Counter-clockwise from `start` to `end`, in radians. */
  | { readonly kind: 'arc'; readonly center: PythagorasPoint; readonly radius: number; readonly start: number; readonly end: number; readonly pen: PythagorasPen }
  | { readonly kind: 'circle'; readonly center: PythagorasPoint; readonly radius: number; readonly pen: PythagorasPen }
  /** One closed outline: the last corner's side runs to the first. */
  | { readonly kind: 'fill'; readonly outline: readonly PythagorasCorner[]; readonly pen: PythagorasPen }
  | PythagorasText;

interface ItemBase {
  readonly id: number;
  readonly group: string;
  readonly name: string;
  readonly offset: number;
}

export interface PythagorasSymbol extends ItemBase {
  readonly kind: 'symbol';
  readonly shapes: readonly PythagorasShape[];
  /** The first header flag: the symbol can be rotated. */
  readonly rotatable: boolean;
  /** The third header flag (u32): north oriented. Seen on the north arrows only. */
  readonly north: boolean;
  /**
   * The second header flag, 1 on every symbol of the library studied: probably "scale dependent" (real size), as a line
   * style's (styles PRD D57). Without it the symbol is taken to be sized on paper, in metres on paper, as a line style.
   */
  readonly sizeFlag: boolean;
  readonly bounds: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number };
}

export interface PythagorasLineStyle extends ItemBase {
  readonly kind: 'lineStyle';
  /** The shapes of one segment, of all the lines drawn side by side. */
  readonly shapes: readonly PythagorasShape[];
  /**
   * The length of one segment: the second hotspot is at (period, 0). A style of which no line repeats has none of its own:
   * it gets one that shows it well.
   */
  readonly period: number;
  readonly height: number;
  /**
   * Scale dependent (real size, in metres). Without it the style is sized on paper, its lengths in metres on paper (styles
   * PRD D57). In the library studied the u16 after it is 1 exactly when this one is, meaning unknown.
   */
  readonly sizeFlag: boolean;
}

/** A family of parallel lines, as one line of an AutoCAD `.pat` file gives it, but for the angle: radians here. */
export interface PythagorasFamily {
  readonly angle: number;
  /** A point the first line goes through, where its dashes start. */
  readonly origin: PythagorasPoint;
  /** How far the next line lies along the family's lines, and across them. */
  readonly shift: PythagorasPoint;
  /** Its dashes (over 0) and gaps (under 0), starting with a dash; none for a solid line. */
  readonly dashes: readonly number[];
}

export interface PythagorasPattern extends ItemBase {
  readonly kind: 'pattern';
  readonly families: readonly PythagorasFamily[];
}

export type PythagorasItem = PythagorasSymbol | PythagorasLineStyle | PythagorasPattern;

export interface PythagorasLib {
  readonly items: readonly PythagorasItem[];
  readonly errors: readonly PythagorasError[];
  /** Items found per kind, including those whose body could not be read (`undecoded`). */
  readonly counts: { readonly symbol: number; readonly lineStyle: number; readonly pattern: number; readonly undecoded: number };
}

class Reader {
  private readonly view: DataView;

  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get length(): number {
    return this.bytes.length;
  }

  u8(p: number): number {
    if (p < 0 || p >= this.bytes.length) throw new RangeError('past the end');
    return this.bytes[p];
  }

  u16(p: number): number {
    return this.view.getUint16(p);
  }

  u32(p: number): number {
    return this.view.getUint32(p);
  }

  f64(p: number): number {
    return this.view.getFloat64(p);
  }

  /** The pair of doubles at p. */
  pair(p: number): PythagorasPoint {
    return [this.f64(p), this.f64(p + 8)];
  }

  /** The colour of the 3 bytes at p, or null for black: "the item's own". */
  color(p: number): number | null {
    const rgb = (this.u8(p) << 16) | (this.u8(p + 1) << 8) | this.u8(p + 2);
    return rgb === 0 ? null : rgb;
  }

  /** A string at p, or null when it is not a plausible one. */
  str(p: number): { value: string; end: number } | null {
    if (p + 4 > this.bytes.length) return null;
    const length = this.u32(p);
    if (length > 200 || p + 4 + length > this.bytes.length) return null;
    let value = '';
    for (let i = 0; i < length; i++) {
      const c = this.bytes[p + 4 + i];
      if (c < 0x20 || c === 0x7f) return null;
      value += String.fromCharCode(c);
    }
    return { value: decodePytText(value), end: p + 4 + length };
  }

  /** Whether an item header (id, group, name) with this id starts at p. */
  isItem(p: number, id: number): boolean {
    if (p < 0 || p + 2 > this.bytes.length || this.u16(p) !== id) return false;
    const group = this.str(p + 2);
    return group !== null && this.str(group.end) !== null;
  }
}

/** The bytes of a pen, and of an element's tag: an element's data starts after both. */
const PEN = 8;

/** The height of a text's letters is this part of its line's, and its baseline this part of the letters' height higher (F18). */
const LETTERS = 1 / 2.14;
const BASELINE = 0.445;

/** Beyond this a double is the largest there is: "without end". */
const ENDLESS = 1e300;

const samePen = (a: PythagorasPen, b: PythagorasPen): boolean => a.width === b.width && a.color === b.color;
/** Whether two places are one, to a millionth of their distance from the origin, which an endless coordinate has no use for. */
function samePoint(a: readonly number[], b: readonly number[]): boolean {
  const reach = Math.hypot(b[0], b[1]);
  return Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6 * (reach < ENDLESS ? Math.max(1, reach) : 1);
}

/** The bulge of a counter-clockwise arc round a centre: the tangent of a quarter of its turn. */
function bulgeOf(center: PythagorasPoint, from: PythagorasPoint, to: PythagorasPoint): number {
  const turn = Math.atan2(to[1] - center[1], to[0] - center[0]) - Math.atan2(from[1] - center[1], from[0] - center[0]);
  return Math.tan((turn > 0 ? turn : turn + 2 * Math.PI) / 4);
}

/** A filled area's outline from its `count` entries at `p`, and where they end. */
function readOutline(r: Reader, p: number, count: number): { outline: PythagorasCorner[]; end: number } {
  const corners: [number, number, number][] = [];
  const add = (at: PythagorasPoint): void => {
    if (corners.length === 0 || !samePoint(corners[corners.length - 1], at)) corners.push([at[0], at[1], 0]);
  };
  let at = p;
  for (let i = 0; i < count; i++) {
    const kind = r.u16(at + 2);
    if (kind === 0) {
      add(r.pair(at + 4));
      at += 22;
    } else if (kind === 1) {
      const [center, start, end] = [r.pair(at + 4), r.pair(at + 20), r.pair(at + 36)];
      const last = corners[corners.length - 1];
      // Walked against its turn, an arc is entered at its end.
      const back = last !== undefined && !samePoint(last, start) && samePoint(last, end);
      add(back ? end : start);
      corners[corners.length - 1][2] = back ? -bulgeOf(center, start, end) : bulgeOf(center, start, end);
      corners.push(back ? [start[0], start[1], 0] : [end[0], end[1], 0]);
      at += 54;
    } else if (kind === 2) {
      const [[x, y], radius] = [r.pair(at + 4), r.f64(at + 20)];
      corners.push([x - radius, y, 1], [x + radius, y, 1]);
      at += 28;
    } else {
      throw new RangeError(`unknown kind ${kind} in a filled area at ${at}`);
    }
  }
  // Closed by its last corner being the first again.
  if (corners.length > 1 && samePoint(corners[0], corners[corners.length - 1])) corners.pop();
  return { outline: corners, end: at };
}

/** Reads `units` drawing units from `start`, the first one's pen: the shapes they make, and where they end. */
function readElements(r: Reader, start: number, units: number): { shapes: PythagorasShape[]; end: number } {
  const shapes: PythagorasShape[] = [];
  let end = start;
  let here: PythagorasPoint = [0, 0];
  let path: { points: PythagorasPoint[]; pen: PythagorasPen } | null = null;
  for (let used = 0; used < units; used++) {
    const pen: PythagorasPen = { width: r.u8(end + 3), color: r.color(end + 4) };
    const tag = r.u8(end + PEN);
    const at = end + PEN + 1;
    if (tag === 0 || tag === 1) {
      const to: PythagorasPoint = [r.f64(at + 8), r.f64(at)];
      if (tag === 0) path = null;
      else if (path !== null && samePen(path.pen, pen)) path.points.push(to);
      else {
        path = { points: [here, to], pen };
        shapes.push({ kind: 'path', ...path });
      }
      here = to;
      end = at + 18;
      continue;
    }
    path = null;
    if (tag === 2) {
      shapes.push({ kind: 'circle', center: here, radius: r.f64(at), pen });
      end = at + 8;
    } else if (tag === 3) {
      const [from, to] = [r.pair(at), r.pair(at + 16)];
      const angle = (p: PythagorasPoint): number => Math.atan2(p[1] - here[1], p[0] - here[0]);
      const radius = Math.hypot(from[0] - here[0], from[1] - here[1]);
      if (samePoint(from, to)) shapes.push({ kind: 'circle', center: here, radius, pen });
      else shapes.push({ kind: 'arc', center: here, radius, start: angle(from), end: angle(to), pen });
      end = at + 32;
    } else if (tag === 4) {
      const count = r.u16(at);
      const made = readOutline(r, at + 4, count);
      shapes.push({ kind: 'fill', outline: made.outline, pen });
      end = made.end;
      used += count;
    } else {
      throw new RangeError(`unknown element tag ${tag} at ${end + PEN}`);
    }
  }
  return { shapes, end };
}

/** Reads a symbol's `count` texts from `start`. */
function readTexts(r: Reader, start: number, count: number): { texts: PythagorasText[]; end: number } {
  const texts: PythagorasText[] = [];
  let at = start;
  for (let i = 0; i < count; i++) {
    const length = r.u8(at + 66);
    let text = '';
    for (let c = 0; c < length; c++) text += String.fromCharCode(r.u8(at + 67 + c));
    const [x, y] = r.pair(at);
    const height = r.f64(at + 43) * LETTERS;
    const angle = r.f64(at + 55);
    const down = r.u16(at + 35);
    // Held at its bottom, its place is its line's: its letters stand a little higher.
    const up = down === 0 ? BASELINE * height : 0;
    texts.push({ kind: 'text', text: decodePytText(text), at: [x - up * Math.sin(angle), y + up * Math.cos(angle)], height, angle, across: r.u16(at + 33), down, color: r.color(at + 30) });
    at += 67 + length;
  }
  return { texts, end: at };
}

/** A shape with its endless lengths brought back to `far`, and moved along x by `dx`. */
function placed(shape: PythagorasShape, far: number, dx: number): PythagorasShape {
  const x = (value: number): number => (value > ENDLESS ? far : value < -ENDLESS ? -far : value) + dx;
  switch (shape.kind) {
    case 'path':
      return { ...shape, points: shape.points.map((p) => [x(p[0]), p[1]] as const) };
    case 'fill':
      return { ...shape, outline: shape.outline.map((p) => [x(p[0]), p[1], p[2]] as const) };
    case 'arc':
    case 'circle':
      return { ...shape, center: [x(shape.center[0]), shape.center[1]] };
    case 'text':
      return { ...shape, at: [x(shape.at[0]), shape.at[1]] };
  }
}

/** Reads a line style's body: its lines, drawn side by side, as the shapes of one segment. */
function readLineStyle(r: Reader, body: number): Pick<PythagorasLineStyle, 'shapes' | 'period' | 'height' | 'sizeFlag'> & { end: number } {
  const lines: { period: number; shapes: PythagorasShape[] }[] = [];
  let height = 0;
  let sizeFlag = false;
  let at = body + 24;
  for (let left = r.u16(body + 18); left > 0; left--) {
    sizeFlag ||= r.u16(at + 22) !== 0;
    height = Math.max(height, r.f64(at + 34));
    const read = readElements(r, at + 42, r.u16(at));
    lines.push({ period: r.f64(at + 26), shapes: read.shapes });
    at = read.end;
  }
  const repeating = lines.filter((line) => line.period < ENDLESS).map((line) => line.period);
  // Ten times as long as it is high, and a metre, or a centimetre on paper, at least.
  const period = repeating.length > 0 ? Math.max(...repeating) : Math.max(10 * height, sizeFlag ? 1 : 0.01);
  const shapes = lines.flatMap((line) => {
    const times = line.period > 0 && line.period < ENDLESS ? Math.max(1, Math.round(period / line.period)) : 1;
    return Array.from({ length: times }, (_, i) => line.shapes.map((shape) => placed(shape, period, times === 1 ? 0 : i * line.period))).flat();
  });
  return { shapes, period, height, sizeFlag, end: at };
}

/** Reads a pattern's families. */
function readPattern(r: Reader, body: number): { families: PythagorasFamily[]; end: number } {
  const families: PythagorasFamily[] = [];
  let at = body + 8;
  for (let left = r.u16(body + 4); left > 0; left--) {
    const angle = r.f64(at);
    const [ox, oy] = r.pair(at + 8);
    const shift = r.pair(at + 24);
    const period = r.f64(at + 40);
    const read = readElements(r, at + 50, r.u16(at + 48));
    const drawn = read.shapes.flatMap((shape) => (shape.kind === 'path' ? shape.points.slice(1).map((to, i) => [shape.points[i][0], to[0]] as const) : []));
    const dashes: number[] = [];
    if (period < ENDLESS) {
      drawn.forEach(([from, to], i) => {
        const next = i + 1 < drawn.length ? drawn[i + 1][0] : drawn[0][0] + period;
        dashes.push(to - from);
        if (next - to > 0) dashes.push(to - next);
      });
    }
    // The file turns the origin with the family; its dashes may start further on.
    const x = ox + (dashes.length > 0 ? drawn[0][0] : 0);
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    families.push({ angle, origin: [x * cos - oy * sin, x * sin + oy * cos], shift, dashes });
    at = read.end;
  }
  return { families, end: at };
}

const KINDS = ['symbol', 'lineStyle', 'pattern'] as const;

/**
 * Reads a PYTHAGOR.LIB. An item whose body is not understood is reported in `errors` and the parser goes on at the next
 * item it recognises; nothing is thrown.
 */
export function parsePythagorasLib(bytes: Uint8Array): PythagorasLib {
  const errors: PythagorasError[] = [];
  const items: PythagorasItem[] = [];
  const counts = { symbol: 0, lineStyle: 0, pattern: 0, undecoded: 0 };
  const r = new Reader(bytes);
  const magic = String.fromCharCode(...bytes.subarray(0, 8));
  if (bytes.length < 0x12 || magic !== 'STI FT3P') {
    return { items, errors: [{ offset: 0, item: '', message: 'not a Pythagoras library (no STI FT3P header)' }], counts };
  }
  let pos = 0x0e;
  for (let section = 0; section < KINDS.length; section++) {
    const kind = KINDS[section];
    let remaining: number;
    try {
      remaining = r.u16(pos);
    } catch {
      errors.push({ offset: pos, item: kind, message: 'the section header is missing' });
      break;
    }
    pos += 2;
    for (let n = 0; n < remaining; n++) {
      const id = pos + 2 <= r.length ? r.u16(pos) : 0;
      const group = r.str(pos + 2);
      const name = group === null ? null : r.str(group.end);
      if (group === null || name === null) {
        errors.push({ offset: pos, item: `${kind} #${n}`, message: 'the item header is not readable' });
        return { items, errors, counts };
      }
      const body = name.end;
      // The item after this one: the next id, or the next section's count and first id, or the end of the file.
      const isNext = (p: number): boolean => {
        if (n + 1 < remaining) return r.isItem(p, id + 1);
        // The later sections, which may be empty, and then the end of the file or the empty fourth section.
        let q = p;
        for (let later = section + 1; later < KINDS.length; later++) {
          if (q + 2 > r.length) return false;
          const count = r.u16(q);
          q += 2;
          if (count > 0) return r.isItem(q, 32);
        }
        return q === r.length || (q + 2 === r.length && r.u16(q) === 0);
      };
      counts[kind]++;
      try {
        const base = { id, group: group.value, name: name.value, offset: pos };
        let item: PythagorasItem;
        let end: number;
        if (kind === 'symbol') {
          const drawn = readElements(r, body + 84, r.u16(body + 80));
          const written = readTexts(r, drawn.end, r.u16(body + 82));
          const corners = [0, 1, 2, 3].map((i) => r.pair(body + 8 + i * 16));
          const [xs, ys] = [corners.map((c) => c[0]), corners.map((c) => c[1])];
          item = {
            ...base,
            kind,
            rotatable: r.u16(body) !== 0,
            sizeFlag: r.u16(body + 2) !== 0,
            north: r.u32(body + 4) !== 0,
            bounds: { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) },
            shapes: [...drawn.shapes, ...written.texts],
          };
          end = written.end;
        } else if (kind === 'lineStyle') {
          const { end: after, ...style } = readLineStyle(r, body);
          item = { ...base, kind, ...style };
          end = after;
        } else {
          const { end: after, families } = readPattern(r, body);
          item = { ...base, kind, families };
          end = after;
        }
        if (!isNext(end)) throw new RangeError('the item does not end where the next one starts');
        items.push(item);
        pos = end;
      } catch (error) {
        counts.undecoded++;
        errors.push({ offset: pos, item: `${group.value}/${name.value}`, message: error instanceof Error ? error.message : String(error) });
        // Resynchronise: the next place where the next item (or section) starts.
        let p = body;
        while (p < r.length && !isNext(p)) p++;
        if (p >= r.length && !(n + 1 === remaining && section + 1 === KINDS.length)) {
          errors.push({ offset: body, item: `${group.value}/${name.value}`, message: 'no next item found: the rest of the file is not read' });
          return { items, errors, counts };
        }
        pos = p;
      }
    }
  }
  return { items, errors, counts };
}
