
// Pythagoras' symbol library, PYTHAGOR.LIB: symbols, line styles and patterns of the Belgian surveying CAD (reverse
// engineered from one real library; the format is undocumented). Everything is big-endian.
//
//   file      "STI FT3P", u16 0x00f0, u32 0, then three sections, each a u16 item count and that many items:
//             symbols (653 in the library studied), line styles (39), patterns (21). Nothing follows the last item.
//   item      u16 id (32, 33, ... per section), string group, string name, then the body. A string is a u32 length and
//             Latin-1 bytes. The body has no length: it is parsed to its end, and the next item starts there.
//   reals     IEEE 754 doubles. A coordinate pair is stored (y, x): the first value is the one across the drawing's
//             x axis (a line style's period runs along the SECOND value). The bounding box in a symbol's header is (x, y).
//
//   symbol    u16 rotatable, u16 B (see PythagorasSymbol.sizeFlag), u32 north (1 = north oriented), 8 doubles (the
//             bounding box as 4 corners), 1 double (extent radius), u16 N (the number of drawing units), then the
//             element stream (below). 82 header bytes; the stream starts with its first 10-byte attribute gap.
//   line      u16 flag, 2 doubles, u16 M (the number of lines of the style, 1 to 3), u32 1, u16 N, 20 zero bytes, u16 S
//             (1 = scale dependent, see PythagorasLineStyle.sizeFlag), u16 (1 with S), a double (the period: where the
//             second hotspot is) and a double (the height), 8 zero bytes: 74 bytes, then the element stream of the one
//             line. Only M = 1 is decoded; styles of 2 or 3 lines are reported as errors.
//   pattern   u16 1, u16 0, u16 F (families), u16 N (vertices); then F families, each: 3 doubles (angle in radians,
//             origin y, origin x), 3 doubles (a shift, the tile's second and first side, see PythagorasPattern), u16 m (its
//             vertices), 8 reserved bytes, then m vertices written as in an element stream, and a closing u16.
//
//   elements  Each element starts with a tag byte. After tag 0, 1 and 4 come 10 attribute bytes (the "gap"), after tag 2 and 3
//             8 bytes (a double, always 0 so far). The gap is 5 zero bytes, the pen width (0x0a = 10 and 0x01 are common; 0.01 mm),
//             a colour as 3 bytes R, G, B (0, 0, 0 means "the item's own"), and a zero. A gap sets the pen of what FOLLOWS it.
//             The last element of an item is cut short by 8 bytes (its gap keeps only 2), unless text follows.
//     0, 1    u8 tag, double y, double x: a polyline vertex. 0 lifts the pen (move to), 1 draws from the previous point.
//     2       u8 tag, double radius, double sweep: a circle round the previous vertex. The sweep was 0 in the circles seen
//             and non-zero in a few; those are not understood (arcs?).
//     3       u8 tag, 4 doubles (y1, x1, y2, x2): a loose line segment.
//     4       a filled area: u8 tag, u16 R (rings), u16 0x000b, u16 1, u16 0, then points of 16 bytes (y, x). A 6-byte
//             separator 00 00 00 01 00 xx starts every ring after the first; R is the number of rings. The colour is the gap
//             BEFORE it (red = ff 00 00). The last ring ends where the next gap starts, or where the unit count N is used up
//             (a polygon counts 1 + its points toward N, every other element 1).
//   text      After the last element, texts follow with no tag: 8 bytes, u16 2, u16 1, u16 1, double height, 10 attribute
//             bytes, ..., double angle, 3 bytes, then a u8 length and that many characters: 58 bytes + 1 + length. Another
//             8 bytes and the next text come after it, and none after the last.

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

/** A coordinate pair as the file stores it: (y, x). */
export type PythagorasPoint = readonly [number, number];

export type PythagorasShape =
  | { readonly kind: 'path'; readonly points: readonly PythagorasPoint[]; readonly pen: PythagorasPen }
  | { readonly kind: 'segment'; readonly from: PythagorasPoint; readonly to: PythagorasPoint; readonly pen: PythagorasPen }
  | { readonly kind: 'circle'; readonly center: PythagorasPoint; readonly radius: number; readonly sweep: number; readonly pen: PythagorasPen }
  | { readonly kind: 'fill'; readonly rings: readonly (readonly PythagorasPoint[])[]; readonly pen: PythagorasPen }
  | { readonly kind: 'text'; readonly text: string; readonly height: number; readonly angle: number };

interface ItemBase {
  readonly id: number;
  readonly group: string;
  readonly name: string;
  readonly offset: number;
  readonly shapes: readonly PythagorasShape[];
}

export interface PythagorasSymbol extends ItemBase {
  readonly kind: 'symbol';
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
  /** The length of one segment: the second hotspot is at (period, 0). */
  readonly period: number;
  readonly height: number;
  /**
   * The u16 at body + 46: scale dependent (real size, in metres). Without it the style is sized on paper, its lengths in
   * metres on paper (styles PRD D57). In the library studied the u16 at + 48 is 1 exactly when this one is, meaning unknown.
   */
  readonly sizeFlag: boolean;
}

export interface PythagorasFamily {
  readonly angle: number;
  readonly origin: PythagorasPoint;
  /** The three doubles after the origin: a shift and the two sides of the tile (second, then first). */
  readonly steps: readonly [number, number, number];
  /** The family's one dash or polyline, in the family's own frame. */
  readonly path: readonly PythagorasPoint[];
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

const ZERO_PEN: PythagorasPen = { width: 0, color: null };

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

/** The pen of the 10 attribute bytes that end at `end` (exclusive). */
function penBefore(r: Reader, end: number): PythagorasPen {
  const rgb = (r.u8(end - 4) << 16) | (r.u8(end - 3) << 8) | r.u8(end - 2);
  return { width: r.u8(end - 5), color: rgb === 0 ? null : rgb };
}

/** What parsing an element stream gave: its shapes, and where the item's body ends. */
interface Stream {
  readonly shapes: PythagorasShape[];
  readonly end: number;
}

interface Unit {
  readonly tag: number;
  readonly at: number;
}

/**
 * Reads the element stream of a symbol or line style from `start` (the first tag) until `units` drawing units are used up,
 * then the texts that may follow. `nextId` is the id the next item has, to tell the end of the body from a text.
 */
function readStream(r: Reader, start: number, units: number, isNext: (p: number) => boolean): Stream {
  const shapes: PythagorasShape[] = [];
  let at = start;
  let used = 0;
  let path: PythagorasPoint[] = [];
  let pathPen: PythagorasPen = ZERO_PEN;
  let here: PythagorasPoint = [0, 0];
  const flush = (): void => {
    if (path.length >= 2) shapes.push({ kind: 'path', points: path, pen: pathPen });
    path = [];
  };
  while (used < units) {
    const tag = r.u8(at);
    if (tag === 0 || tag === 1) {
      const point: PythagorasPoint = [r.f64(at + 1), r.f64(at + 9)];
      if (tag === 0) {
        flush();
        path = [point];
      } else {
        if (path.length === 0) path = [here];
        if (path.length === 1) pathPen = penBefore(r, at);
        path.push(point);
      }
      here = point;
      at += 27;
      used += 1;
    } else if (tag === 2) {
      flush();
      // The second double is cut off when the circle is the item's last element.
      const sweep = isNext(at + 9) ? 0 : r.f64(at + 9);
      shapes.push({ kind: 'circle', center: here, radius: r.f64(at + 1), sweep, pen: penBefore(r, at) });
      at += 17;
      used += 1;
    } else if (tag === 3) {
      flush();
      shapes.push({ kind: 'segment', from: [r.f64(at + 1), r.f64(at + 9)], to: [r.f64(at + 17), r.f64(at + 25)], pen: penBefore(r, at) });
      at += 41;
      used += 1;
    } else if (tag === 4) {
      flush();
      const rings = r.u16(at + 1);
      const pen = penBefore(r, at);
      let p = at + 9;
      let points = 0;
      let separators = 0;
      const all: PythagorasPoint[][] = [[]];
      const isSeparator = (q: number): boolean => q + 6 <= r.length && r.u32(q) === 1 && r.u8(q + 4) === 0;
      const plausibleGap = (q: number): boolean => {
        if (isNext(q + 2)) return true;
        if (q + 11 > r.length || r.u8(q + 9) !== 0) return false;
        for (let i = 0; i < 5; i++) if (r.u8(q + i) !== 0) return false;
        return r.u8(q + 10) <= 4;
      };
      for (let guard = 0; guard < 1_000_000; guard++) {
        all[all.length - 1].push([r.f64(p), r.f64(p + 8)]);
        p += 16;
        points++;
        if (isSeparator(p)) {
          p += 6;
          separators++;
          all.push([]);
          continue;
        }
        if (separators >= rings - 1 && (used + 1 + points >= units || plausibleGap(p))) break;
      }
      shapes.push({ kind: 'fill', rings: all.filter((ring) => ring.length > 0), pen });
      at = p + 10;
      used += 1 + points;
    } else {
      throw new RangeError(`unknown element tag ${tag} at ${at}`);
    }
  }
  flush();
  // The last element is cut short by 8 bytes unless texts follow.
  const cut = at - 8;
  if (isNext(cut)) return { shapes, end: cut };
  let q = at;
  for (let guard = 0; guard < 10_000; guard++) {
    const length = r.u8(q + 58);
    let text = '';
    for (let i = 0; i < length; i++) text += String.fromCharCode(r.u8(q + 59 + i));
    shapes.push({ kind: 'text', text: decodePytText(text), height: r.f64(q + 14), angle: r.f64(q + 47) });
    q += 59 + length;
    if (isNext(q)) return { shapes, end: q };
    q += 8;
  }
  throw new RangeError('text run does not end');
}

function readPattern(r: Reader, body: number, isNext: (p: number) => boolean): { families: PythagorasFamily[]; end: number } {
  const count = r.u16(body + 4);
  const families: PythagorasFamily[] = [];
  let p = body + 8;
  for (let k = 0; k < count; k++) {
    const angle = r.f64(p);
    const origin: PythagorasPoint = [r.f64(p + 8), r.f64(p + 16)];
    const steps: [number, number, number] = [r.f64(p + 24), r.f64(p + 32), r.f64(p + 40)];
    const vertices = r.u16(p + 48);
    p += 58;
    const path: PythagorasPoint[] = [];
    for (let v = 0; v < vertices; v++) {
      path.push([r.f64(p + 1), r.f64(p + 9)]);
      p += v === vertices - 1 ? 17 : 27;
    }
    p += 2;
    families.push({ angle, origin, steps, path });
  }
  if (!isNext(p)) throw new RangeError('pattern does not end at an item');
  return { families, end: p };
}

const KINDS = ['symbol', 'lineStyle', 'pattern'] as const;

/**
 * Parses a PYTHAGOR.LIB. Items it cannot read are reported in `errors` (the reader resynchronises on the next id) and
 * counted in `counts.undecoded`; they have no shapes.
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
      const id = r.u16(pos);
      const group = r.str(pos + 2);
      const name = group === null ? null : r.str(group.end);
      if (group === null || name === null) {
        errors.push({ offset: pos, item: `${kind} #${n}`, message: 'the item header is not readable' });
        return { items, errors, counts };
      }
      const label = `${group.value}/${name.value}`;
      const body = name.end;
      // The item after this one: the next id, or the next section's count and first id, or the end of the file.
      const isNext = (p: number): boolean => {
        if (n + 1 < remaining) return r.isItem(p, id + 1);
        // The later sections, which may be empty, and then the end of the file.
        let q = p;
        for (let later = section + 1; later < KINDS.length; later++) {
          if (q + 2 > r.length) return false;
          const count = r.u16(q);
          q += 2;
          if (count > 0) return r.isItem(q, 32);
        }
        return q === r.length;
      };
      counts[kind]++;
      try {
        let item: PythagorasItem;
        let end: number;
        const base = { id, group: group.value, name: name.value, offset: pos };
        if (kind === 'symbol') {
          const stream = readStream(r, body + 92, r.u16(body + 80), isNext);
          const f = (i: number): number => r.f64(body + 8 + i * 8);
          const xs = [f(0), f(2), f(4), f(6)];
          const ys = [f(1), f(3), f(5), f(7)];
          item = {
            ...base,
            kind,
            rotatable: r.u16(body) !== 0,
            sizeFlag: r.u16(body + 2) !== 0,
            north: r.u32(body + 4) !== 0,
            bounds: { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) },
            shapes: stream.shapes,
          };
          end = stream.end;
        } else if (kind === 'lineStyle') {
          const lines = r.u16(body + 18);
          if (lines !== 1) throw new RangeError(`a line style of ${lines} lines is not decoded`);
          const stream = readStream(r, body + 74, r.u16(body + 24), isNext);
          item = { ...base, kind, period: r.f64(body + 50), height: r.f64(body + 58), sizeFlag: r.u16(body + 46) !== 0, shapes: stream.shapes };
          end = stream.end;
        } else {
          const pattern = readPattern(r, body, isNext);
          item = { ...base, kind, families: pattern.families, shapes: [] };
          end = pattern.end;
        }
        items.push(item);
        pos = end;
      } catch (error) {
        counts.undecoded++;
        errors.push({ offset: pos, item: label, message: error instanceof Error ? error.message : String(error) });
        // Resynchronise: the next place where the next item (or section) starts.
        let p = body;
        while (p < r.length && !isNext(p)) p++;
        if (p >= r.length && !(n + 1 === remaining && section + 1 === KINDS.length)) {
          errors.push({ offset: body, item: label, message: 'no next item found: the rest of the file is not read' });
          return { items, errors, counts };
        }
        pos = p;
      }
    }
  }
  return { items, errors, counts };
}
