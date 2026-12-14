// What a symbol library (lib-format.ts) and an older drawing (pyt-old-format.ts) have in common: big-endian values, and the
// elements their symbols and line styles are drawn with. lib-format.ts describes both.

import { decodePytText } from './pyt-text';
import { segmentOf, ShapeBuilder, type PythagorasFillEntry, type PythagorasPen, type PythagorasPoint, type PythagorasSegment, type PythagorasShape, type PythagorasStyleLine, type PythagorasText } from './shapes';

/** The big-endian values of a library or of an older drawing. Reading past the end throws a RangeError. */
export class Reader {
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

/** What an element starts with: its pen, its tag and the place of its data. */
export interface ElementHead {
  readonly pen: PythagorasPen;
  readonly tag: number;
  readonly at: number;
}

/** Reads the start of the element at `p`. It is what differs between the files: how the pen is written, and the tag after it. */
export type ElementHeadOf = (r: Reader, p: number) => ElementHead;

/** The height of a text's letters is this part of its line's, and its baseline this part of the letters' height higher (F18). */
const LETTERS = 1 / 2.14;
const BASELINE = 0.445;

/** A filled area's `count` entries at `p`, and where they end. */
function readEntries(r: Reader, p: number, count: number): { entries: PythagorasFillEntry[]; end: number } {
  const entries: PythagorasFillEntry[] = [];
  let at = p;
  for (let i = 0; i < count; i++) {
    const kind = r.u16(at + 2);
    if (kind === 0) {
      entries.push({ corner: r.pair(at + 4) });
      at += 22;
    } else if (kind === 1) {
      entries.push({ center: r.pair(at + 4), start: r.pair(at + 20), end: r.pair(at + 36) });
      at += 54;
    } else if (kind === 2) {
      entries.push({ center: r.pair(at + 4), radius: r.f64(at + 20) });
      at += 28;
    } else {
      throw new RangeError(`unknown kind ${kind} in a filled area at ${at}`);
    }
  }
  return { entries, end: at };
}

/** Reads `units` drawing units from `start`, the first one's pen: the shapes they make, and where they end. */
export function readElements(r: Reader, start: number, units: number, headOf: ElementHeadOf): { shapes: readonly PythagorasShape[]; end: number } {
  const builder = new ShapeBuilder();
  let end = start;
  for (let used = 0; used < units; used++) {
    const { pen, tag, at } = headOf(r, end);
    if (tag === 0 || tag === 1) {
      const to: PythagorasPoint = [r.f64(at + 8), r.f64(at)];
      if (tag === 0) builder.move(to);
      else builder.draw(to, pen);
      end = at + 18;
    } else if (tag === 2) {
      builder.circle(r.f64(at), pen);
      end = at + 8;
    } else if (tag === 3) {
      builder.arc(r.pair(at), r.pair(at + 16), pen);
      end = at + 32;
    } else if (tag === 4) {
      const count = r.u16(at);
      const read = readEntries(r, at + 4, count);
      builder.fill(read.entries, pen);
      end = read.end;
      used += count;
    } else {
      throw new RangeError(`unknown element tag ${tag} at ${end}`);
    }
  }
  return { shapes: builder.shapes, end };
}

/** A symbol's text, from the place it is held at and the height of its line. */
export function symbolText(text: string, [x, y]: PythagorasPoint, lineHeight: number, angle: number, across: number, down: number, color: number | null): PythagorasText {
  const height = lineHeight * LETTERS;
  // Held at its bottom, its place is its line's: its letters stand a little higher.
  const up = down === 0 ? BASELINE * height : 0;
  return { kind: 'text', text, at: [x - up * Math.sin(angle), y + up * Math.cos(angle)], height, angle, across, down, color };
}

/** Reads a symbol's `count` texts from `start`. */
export function readTexts(r: Reader, start: number, count: number): { texts: PythagorasText[]; end: number } {
  const texts: PythagorasText[] = [];
  let at = start;
  for (let i = 0; i < count; i++) {
    const length = r.u8(at + 66);
    let text = '';
    for (let c = 0; c < length; c++) text += String.fromCharCode(r.u8(at + 67 + c));
    texts.push(symbolText(decodePytText(text), r.pair(at), r.f64(at + 43), r.f64(at + 55), r.u16(at + 33), r.u16(at + 35), r.color(at + 30)));
    at += 67 + length;
  }
  return { texts, end: at };
}

/** Reads a line style's `count` lines from `start`, which it draws side by side, as the shapes of one segment. */
export function readLineStyle(r: Reader, start: number, count: number, headOf: ElementHeadOf): { segment: PythagorasSegment; end: number } {
  const lines: PythagorasStyleLine[] = [];
  let sizeFlag = false;
  let at = start;
  for (let left = count; left > 0; left--) {
    sizeFlag ||= r.u16(at + 22) !== 0;
    const read = readElements(r, at + 42, r.u16(at), headOf);
    lines.push({ period: r.f64(at + 26), height: r.f64(at + 34), shapes: read.shapes });
    at = read.end;
  }
  return { segment: segmentOf(lines, sizeFlag), end: at };
}
