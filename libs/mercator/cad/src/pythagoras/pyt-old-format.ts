// Reads the Pythagoras drawings of before version 15, whose files start with SFS_ADW0 (pyt-format.ts reads the newer ones).
// The format was found by saving drawings again in Pythagoras 2025, which writes the newer format, and comparing the two:
// docs/mercator_old_pythagoras_PRD.md says how, and on what. Versions 10.1 to 14 were seen. Every value is big-endian.
//
// CONTAINER. Pages of 8 KB. Page 0 holds the magic and, at 0x14, the program's version times ten (u16: 101 to 140). Page 2
// lists the streams' bytes by number: u32 size, u32 root page. A root page lists index pages, which list 2,048 data pages each.
// Stream 0 says what the others are: u16 1, u16 count, then per stream u16 number, u16 type, u16 id. Types: 0/0 the settings,
// 1/0 the symbols, 1/1 the line styles, 1/2 the patterns (not read), 2/n the objects, 4/n a picture's pixels (not read).
//
// VALUES. A string is a u16 length and its bytes, filled up to an even length; version 14 writes a u32 length and fills up
// nothing. A text is Windows-1252, or UTF-8 in version 14; a point's number is UTF-16 in version 13 alone. A colour is R G B,
// where black is "the layer's own"; before version 11 it is a u16 index into the program's 256 colours. A pen is u16 line
// style, the colour, u16 width, f32 scale. A size on paper is a u16, from version 13 an f64.
//
// OBJECTS (2/n). One after another: u32 sequence number, u16 how often others use it, u16 kind, then the kind's own fields,
// and a tail: u16 1 on the sheet layout, with a u16 for which sheet; u16 layer; 10 bytes (8 from version 11.1, 6 from 14);
// u32 id; u16 1 when there is a code; 4 bytes; the code. `readRecord` has the fields of each kind:
//   1 line, 2 point, 3 plane, 4 text, 5 user coordinate system, 6 arc, 7 circle, 8 polyline, 9 path, 10 picture,
//   12 text box, 13 surface model, 14 group. The numbers are those of the newer format, but for the first two, which
//   changed places, and the polyline, which is 16 there.
// A polyline says that it is a curve through its points (a u16 of 5), and not how the curve runs: `curveThrough` does.
// A surface model's length isn't known, so the reader looks for the next objects behind it.
//
// SETTINGS (0/0). The project's texts, the coordinate system, a u32 with a bit per sheet that is used and the u16 current
// sheet, the sheets, how the layers are shown, and 256 layer names. Nothing in it is marked, so it is read from front to back.
//
// DEFINITIONS (1/0, 1/1). u16 count, then per item u16 id, its group, its name and its body, which is that of the library
// (lib-format.ts) but for the elements' heads (`headOf`).

import { Reader, readElements, readLineStyle, symbolText, type ElementHeadOf } from './elements';
import { decodePytText } from './pyt-text';
import { bezier, withArcAngles, type PytColor, type PytLayer, type PytLineStyle, type PytObject, type PytPen, type PytProblem, type PytRun, type PytSheet, type PytSymbol, type PytVertex, type PythagorasDrawing } from './pyt-format';
import type { PythagorasText } from './shapes';

const MAGIC = 'SFS_ADW0';
const PAGE = 8192;

/** Thrown for bytes that are not what they should be; the reader of the objects goes on at the next object after it. */
class FormatError extends Error {}

/** Whether a file is an older Pythagoras drawing. */
export const isOldPythagorasDrawing = (bytes: Uint8Array): boolean => bytes.length >= MAGIC.length && String.fromCharCode(...bytes.subarray(0, MAGIC.length)) === MAGIC;

interface OldStream {
  readonly type: number;
  readonly id: number;
  /** Its bytes, put together from its pages. */
  read(): Uint8Array;
}

/** The streams of a drawing and the version of the program that wrote it, times ten. */
function readContainer(bytes: Uint8Array): { version: number; streams: OldStream[] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pages = Math.ceil(bytes.length / PAGE);
  const u32 = (at: number): number => {
    if (at + 4 > bytes.length) throw new FormatError('the file is cut off');
    return view.getUint32(at);
  };
  const read = (n: number): Uint8Array => {
    const size = u32(2 * PAGE + n * 8);
    const root = u32(2 * PAGE + n * 8 + 4);
    if (Math.ceil(size / PAGE) > pages) throw new FormatError('a stream is larger than the file');
    const out = new Uint8Array(size);
    for (let page = 0; page * PAGE < size; page++) {
      const index = u32(root * PAGE + Math.floor(page / 2048) * 4);
      const data = index < pages ? u32(index * PAGE + (page % 2048) * 4) : pages;
      if (data >= pages) throw new FormatError('a stream misses a page');
      out.set(bytes.subarray(data * PAGE, data * PAGE + Math.min(PAGE, size - page * PAGE)), page * PAGE);
    }
    return out;
  };
  const version = bytes.length < 0x1a ? 0 : view.getUint16(0x14);
  const list = read(0);
  const entry = new DataView(list.buffer);
  const count = list.length < 4 ? 0 : entry.getUint16(2);
  if (4 + count * 6 > list.length) throw new FormatError(`the directory claims ${count} streams`);
  const streams = Array.from({ length: count }, (_, i): OldStream => {
    const at = 4 + i * 6;
    const n = entry.getUint16(at);
    return { type: entry.getUint16(at + 2), id: entry.getUint16(at + 4), read: () => read(n) };
  });
  return { version, streams };
}

/** Reads one stream's values in their order. What a version writes in another way is decided here. */
class Cursor {
  at = 0;
  private readonly view: DataView;

  constructor(
    readonly bytes: Uint8Array,
    readonly version: number,
  ) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  skip(count: number): void {
    this.take(count);
  }

  u8(): number {
    return this.view.getUint8(this.take(1));
  }

  u16(): number {
    return this.view.getUint16(this.take(2));
  }

  u32(): number {
    return this.view.getUint32(this.take(4));
  }

  f32(): number {
    return this.finite(this.view.getFloat32(this.take(4)));
  }

  f64(): number {
    return this.finite(this.view.getFloat64(this.take(8)));
  }

  /** A flag: 0 or 1. Anything else is not where a flag is. */
  flag(): boolean {
    const value = this.u16();
    if (value > 1) throw new FormatError(`a flag of ${value}`);
    return value === 1;
  }

  /** A string of a 16-bit length, filled up to an even one. */
  string(): string {
    const length = this.u16();
    const at = this.take(length + (length & 1));
    return this.latin(at, length);
  }

  /** A text: from version 14 a string of a 32-bit length, not filled up. */
  text(): string {
    if (this.version < 140) return this.string();
    const length = this.u32();
    return this.latin(this.take(length), length);
  }

  /** A point's number: in version 13 of two bytes a character. */
  number(): string {
    if (this.version < 130 || this.version >= 140) return this.text();
    const length = this.u16();
    let value = '';
    for (let i = 0; i < length; i++) value += String.fromCharCode(this.u16());
    return value;
  }

  /** A colour, black being the layer's own, as a newer file leaves it out. */
  color(): PytColor {
    const color = this.version < 110 ? indexed(this.u16()) : (this.u8() << 16) | this.u16();
    return color === 0 ? null : color;
  }

  pen(): PytPen {
    const lineStyle = this.u16();
    return { lineStyle: lineStyle === 0 ? null : lineStyle, color: this.color(), width: this.u16(), scale: this.f32() || 1 };
  }

  /** A size on paper: a double from version 13. */
  size(): number {
    return this.version < 130 ? this.u16() : this.f64();
  }

  private finite(value: number): number {
    if (!Number.isFinite(value)) throw new FormatError('not a number');
    return value;
  }

  private latin(at: number, length: number): string {
    let value = '';
    for (let i = 0; i < length; i++) value += String.fromCharCode(this.bytes[at + i]);
    return decodePytText(value);
  }

  private take(count: number): number {
    const at = this.at;
    if (at + count > this.bytes.length) throw new FormatError('past the end');
    this.at += count;
    return at;
  }
}

/**
 * The 256 colours before version 11, by index, six hexadecimal digits each: what Pythagoras 2025 makes of a point of each
 * colour when it saves a drawing of version 10.1 again. A higher number starts again at the first.
 */
const INDEXED =
  '000000ff0000ffff0000ff0000ffff0000ffff00ffffffff414141010101ff0101ffaaaabd0000bd7e7e8100008156566800006845454f00004f3535ff3f00ffbfaabd2e00bd8d7e811f00816056681900684e454f13004f3b35ff7f00ffd4aa' +
  'bd5e00bd9d7e814000816b566834006856454f27004f4235ffbf00ffeaaabd8d00bdad7e816000817656684e00685f454f3b004f4935ffff01ffffaabdbd00bdbd7e8181008181566868006868454f4f004f4f35bfff00eaffaa8dbd00adbd7e' +
  '6081007681564e68005f68453b4f00494f357fff00d4ffaa5ebd009dbd7e4081006b8156346800566845274f00424f353fff00bfffaa2ebd008dbd7e1f81006081561968004e6845134f003b4f3501ff01aaffaa00bd007ebd7e008100568156' +
  '006800456845004f00354f3500ff3faaffbf00bd2e7ebd8d00811f56816000681945684e004f13354f3b00ff7faaffd400bd5e7ebd9d00814056816b006834456856004f27354f4200ffbfaaffea00bd8d7ebdad00816056817600684e45685f' +
  '004f3b354f4901ffffaaffff00bdbd7ebdbd008181568181006868456868004f4f354f4f00bfffaaeaff008dbd7eadbd006081567681004e68455f68003b4f35494f007fffaad4ff005ebd7e9dbd004081566b8100346845566800274f35424f' +
  '003fffaabfff002ebd7e8dbd001f81566081001968454e6800134f353b4f0101ffaaaaff0000bd7e7ebd00008156568100006845456800004f35354f3f00ffbfaaff2e00bd8d7ebd1f00816056811900684e456813004f3b354f7f00ffd4aaff' +
  '5e00bd9d7ebd4000816b568134006856456827004f42354fbf00ffeaaaff8e00bdad7ebd6000817656814e00685f45683b004f49354fff01ffffaaffbd00bdbd7ebd8100818156816800686845684f004f4f354fff00bfffaaeabd008dbd7ead' +
  '81006081567668004e68455f4f003b4f3549ff007fffaad4bd005ebd7e9d81004081566b6800346845564f00274f3542ff003fffaabfbd002ebd7e8d81001f81566068001968454e4f00134f353b333333505050696969828282bfbfbfdfdfdf';
const indexed = (index: number): number => parseInt(INDEXED.substr((index & 0xff) * 6, 6), 16);

// ---- the objects ----

interface Tail {
  readonly id: number;
  readonly layer: number;
  readonly onSheet: boolean;
  readonly code: string | null;
}

/** What every object has after its own fields. */
function tailOf(c: Cursor): Tail {
  const onSheet = c.flag();
  if (onSheet) c.skip(2);
  const layer = c.u16();
  c.skip(c.version < 111 ? 10 : c.version < 140 ? 8 : 6);
  const id = c.u32();
  const coded = c.flag();
  c.skip(4);
  return { id, layer, onSheet, code: coded ? c.text() : null };
}

/** The old kinds that are counted and not read, as the group of the newer format that holds them. */
const PICTURE = 10;
const SURFACE = 13;

/** Takes an object that was read. A group is passed over; a picture or a surface model is counted. */
type Emit = (object: PytObject) => void;

/** A surface model is in the way: its length is not known. */
class SurfaceModel extends FormatError {}

function readRecord(c: Cursor, emit: Emit, count: (group: number) => void): void {
  const seq = c.u32();
  c.skip(2);
  const kind = c.u16();
  switch (kind) {
    case 1: {
      const [fromPoint, toPoint] = [c.u32(), c.u32()];
      const [x1, y1, x2, y2] = [c.f64(), c.f64(), c.f64(), c.f64()];
      const pen = c.pen();
      c.skip(2);
      emit({ kind: 'line', seq, ...placed(tailOf(c)), x1, y1, x2, y2, fromPoint, toPoint, pen });
      return;
    }
    case 2: {
      const [x, y, z] = [c.f64(), c.f64(), c.f64()];
      const symbol = c.u16();
      const color = c.color();
      const [scaleX, scaleY] = symbol >= 32 ? [c.f32(), c.f32()] : [1, 1];
      const number = c.number();
      const angle = c.flag() ? c.f64() : 0;
      if (c.version >= 111) c.skip(4);
      const tail = tailOf(c);
      emit({ kind: 'point', seq, ...placed(tail), x, y, z: z === 0 ? null : z, number: number === '' ? null : number, code: tail.code, symbol, angle, scaleX, scaleY, color });
      return;
    }
    case 3: {
      const members = c.u16();
      c.skip(2);
      const color = c.color();
      const [x, y] = [c.f64(), c.f64()];
      c.skip(12);
      if (c.flag()) c.skip(8);
      if (c.flag()) c.skip(16);
      c.skip(4);
      c.color();
      const outlined = c.u16();
      c.skip(4);
      const tail = tailOf(c);
      const boundary = Array.from({ length: members }, () => c.u32());
      if (c.version >= 130) c.skip(2);
      const pen = { lineStyle: null, color, width: 10, scale: 1 };
      emit({ kind: 'plane', seq, ...placed(tail), x, y, area: 0, boundary, pen, outline: outlined !== 0 ? { ...pen, width: 5 } : null });
      return;
    }
    case 4: {
      c.skip(6);
      const size = c.size();
      const color = c.color();
      c.skip(10);
      const [x, y] = [c.f64(), c.f64()];
      let angle = 0;
      if (c.flag()) {
        angle = c.f64();
        c.skip(2);
      }
      c.skip(2);
      const tail = tailOf(c);
      emit({ kind: 'text', seq, ...placed(tail), x, y, text: c.text(), size, angle, color });
      return;
    }
    case 5: {
      const [from, to] = [c.u32(), c.u32()];
      const [x, y, x2, y2] = [c.f64(), c.f64(), c.f64(), c.f64()];
      const tail = tailOf(c);
      if (x2 !== x || y2 !== y) emit({ kind: 'system', seq, ...placed(tail), x, y, angle: Math.atan2(y2 - y, x2 - x), from, to });
      return;
    }
    case 6: {
      const pen = c.pen();
      const [x, y] = [c.f64(), c.f64()];
      const [from, to] = [c.u32(), c.u32()];
      const radius = c.f64();
      c.skip(2);
      emit({ kind: 'arc', seq, ...placed(tailOf(c)), x, y, radius, from, to, startAngle: null, endAngle: null, pen });
      return;
    }
    case 7: {
      const pen = c.pen();
      const [x, y] = [c.f64(), c.f64()];
      c.skip(8);
      const radius = Math.hypot(c.f64() - x, c.f64() - y);
      c.skip(8);
      const tail = tailOf(c);
      if (radius > 0) emit({ kind: 'circle', seq, ...placed(tail), x, y, radius, pen });
      return;
    }
    case 8: {
      const count = c.u16();
      const level = c.f64();
      const pen = c.pen();
      c.skip(32);
      const curved = c.u16() === CURVED;
      c.skip(2);
      const high = (c.u16() & 1) !== 0;
      const neighbour = (): Place | null => {
        const [x, y] = [c.f64(), c.f64()];
        return x === NO_PLACE || y === NO_PLACE ? null : { x, y };
      };
      const [before, after] = [neighbour(), neighbour()];
      if (c.version >= 140) c.skip(2);
      const tail = tailOf(c);
      const places = Array.from({ length: count }, () => [c.f64(), c.f64()] as const);
      const heights = high ? places.map(() => c.f64()) : [];
      const vertices = places.map(([x, y], i): PytVertex => ({ x, y, z: (high ? heights[i] : level) || null, curve: false }));
      if (count > 1) emit({ kind: 'polyline', seq, ...placed(tail), vertices: curved ? curveThrough(vertices, before, after) : vertices, pen });
      return;
    }
    case 9: {
      const count = c.u16();
      const [x, y] = [c.f64(), c.f64()];
      const length = 2 * c.f32();
      c.skip(8);
      const tail = tailOf(c);
      const members = Array.from({ length: count }, () => c.u32());
      emit({ kind: 'path', seq, ...placed(tail), x, y, length, members, pen: { lineStyle: null, color: null, width: 10, scale: 1 } });
      if (c.version < 110 && c.u16() !== 0) throw new SurfaceModel('a surface model');
      return;
    }
    case 10:
      readPicture(c);
      count(PICTURE);
      return;
    case 12:
      emit(readTextBox(c, seq));
      return;
    case 13:
      throw new SurfaceModel('a surface model');
    case 14:
      tailOf(c);
      count(14);
      return;
    default:
      throw new FormatError(`an object of kind ${kind}`);
  }
}

/** The word of a polyline that is drawn as a curve through its points. */
const CURVED = 5;
/** What a curve has for a neighbour it doesn't have: the largest double. */
const NO_PLACE = Number.MAX_VALUE;
/** A smaller angle than this is none: two steps are in line, and a curve lies on its step. */
const IN_LINE = 4e-5;
/** The most a curve turns back at an open end, and the steepest it crosses the line between two points. */
const MOST = 0.3;

interface Place {
  readonly x: number;
  readonly y: number;
}

const direction = (from: Place, to: Place): number => Math.atan2(to.y - from.y, to.x - from.x);
/** The turn from one direction to another, in -PI..PI. */
const turned = (from: number, to: number): number => to - from - 2 * Math.PI * Math.round((to - from) / (2 * Math.PI));

/**
 * The curve through the points of a polyline, as Pythagoras 2025 writes it when it saves an older drawing again: 98% of 5,544
 * steps are the same to a millionth of their length (docs/mercator_old_pythagoras_PRD.md F7).
 *
 * - In a point the curve runs halfway between the directions of the two steps; beside two steps in line it runs on along them.
 * - At an open end it leaves as it comes in at the other side of that step, `MOST` at most. A curve that was cut from a longer
 *   one kept the points beyond its ends, `before` and `after`, and runs straight at those.
 * - A step's two controls lie halfway to where the lines along its two directions meet, and at most half the step away. Where
 *   the curve changes sides, each of its halves is such a piece, and they meet in the middle of the step.
 */
function curveThrough(points: readonly PytVertex[], before: Place | null, after: Place | null): PytVertex[] {
  const p = points.filter((v, i) => i === 0 || v.x !== points[i - 1].x || v.y !== points[i - 1].y);
  const steps = p.length - 1;
  if (steps < 1 || (steps < 2 && before === null && after === null)) return p;
  const along = Array.from({ length: steps }, (_, i) => direction(p[i], p[i + 1]));
  const closed = p[0].x === p[steps].x && p[0].y === p[steps].y;
  const turns = p.map((_, i) => (i > 0 && i < steps ? turned(along[i - 1], along[i]) : closed ? turned(along[steps - 1], along[0]) : null));
  const inLine = (i: number): boolean => Math.abs(turns[closed ? (i + steps) % steps : i] ?? Infinity) < IN_LINE;
  // The part of the turn in a point that the curve has made when it gets there.
  const made = turns.map((turn, i) => (turn === null ? null : inLine(i - 1) === inLine(i + 1) ? turn / 2 : inLine(i - 1) ? 0 : turn));
  const open = (other: number): number => Math.max(-MOST, Math.min(MOST, other));
  const out: PytVertex[] = [p[0]];
  for (let i = 0; i < steps; i++) {
    const [start, end] = [p[i], p[i + 1]];
    const [turn, mine] = [turns[i], made[i]];
    let leaving = i === 0 && before !== null ? turned(direction(before, start), along[0]) : turn === null || mine === null ? null : turn - mine;
    let arriving = i === steps - 1 && after !== null ? turned(along[i], direction(end, after)) : made[i + 1];
    leaving ??= open(arriving ?? 0);
    arriving ??= open(leaving);
    const [a, b] = [Math.abs(leaving), Math.abs(arriving)];
    if (a >= IN_LINE || b >= IN_LINE) {
      const bows = a >= IN_LINE && b >= IN_LINE && leaving > 0 === arriving > 0;
      const crossing = Math.min(MOST, a < IN_LINE ? MOST : Math.abs(turn ?? 2 * a) / 2, b < IN_LINE ? MOST : Math.abs(turns[i + 1] ?? 2 * b) / 2);
      const length = Math.hypot(end.x - start.x, end.y - start.y);
      const first = length * reach(a, bows ? b : crossing);
      const second = length * reach(b, bows ? a : crossing);
      const c1 = [start.x + first * Math.cos(along[i] - leaving), start.y + first * Math.sin(along[i] - leaving)] as const;
      const c2 = [end.x - second * Math.cos(along[i] + arriving), end.y - second * Math.sin(along[i] + arriving)] as const;
      for (const [x, y] of bezier([start.x, start.y], c1, c2, [end.x, end.y])) out.push({ x, y, z: null, curve: true });
    }
    out.push(end);
  }
  return out;
}

/** How far a control lies from its point, in steps: halfway to where the line at `angle` with the step meets the one at `other`. */
const reach = (angle: number, other: number): number => (angle + other >= Math.PI ? 0.5 : Math.min(0.5, (0.5 * Math.sin(other)) / Math.sin(angle + other)));

const placed = (tail: Tail): { id: number; layer: number; onSheet: boolean } => ({ id: tail.id, layer: tail.layer, onSheet: tail.onSheet });

/** Passes over a picture. */
function readPicture(c: Cursor): void {
  c.skip(42);
  if (c.u16() !== 0) {
    c.color();
    c.skip(2);
  }
  if (c.u16() !== 0) c.skip(4);
  c.skip(2);
  if (c.flag()) c.skip(8);
  tailOf(c);
  const external = c.u16() !== 0;
  c.string();
  if (!external) c.skip(6);
  for (let left = c.u16(); left > 0; left--) {
    c.skip(12);
    const shape = c.u16();
    if (shape === 2 || shape === 3) c.skip(4 * c.u16());
    else if (shape !== 1) throw new FormatError(`a cut-out of kind ${shape}`);
  }
}

const RUN_ITALIC = 1;
const RUN_BOLD = 2;
const RUN_UNDERLINED = 4;
const FONTS = 256;
/** The program's own font, which a newer drawing writes as no font. */
const VECTOR_FONT = 'Pythagoras vector font';

function readTextBox(c: Cursor, seq: number): PytObject {
  const [x, y, width, height] = [c.f64(), c.f64(), c.f64(), c.f64()];
  const [across, down] = [c.u16(), c.u16()];
  c.skip(4);
  if (c.flag()) c.skip(10);
  const tail = tailOf(c);
  c.skip(14);
  const fonts = Array.from({ length: FONTS }, () => (c.version < 140 ? c.string() : c.u16() === 2 ? '' : c.text()));
  const style = (): Omit<PytRun, 'text'> => {
    const font = fonts[c.u16()] ?? '';
    if (c.version < 140) c.skip(2);
    const size = c.size();
    const flags = c.u8();
    c.skip(1);
    c.color();
    return { font: font === '' || font === VECTOR_FONT ? null : font, size, bold: (flags & RUN_BOLD) !== 0, italic: (flags & RUN_ITALIC) !== 0, underlined: (flags & RUN_UNDERLINED) !== 0 };
  };
  const paragraph = (): void => {
    style();
    c.skip(10);
  };
  let ascent: number | null = null;
  const line = (): PytRun[] => {
    paragraph();
    c.skip(6);
    const up = c.f64();
    ascent ??= up;
    c.skip(16);
    const runs: PytRun[] = [];
    if (c.flag()) while (c.flag()) runs.push({ ...style(), text: c.text() });
    c.skip(8);
    return runs;
  };
  const lines = (): PytRun[] => {
    const runs: PytRun[] = [];
    for (let left = c.u32(); left > 0; left--) runs.push(...line());
    return runs.filter((run) => run.text !== '');
  };
  paragraph();
  const rows: PytRun[][][] = [];
  let cells = 1;
  if (c.version >= 120) {
    cells = c.u32();
    c.skip(18);
  }
  rows.push([lines()]);
  for (let i = 1; i < cells; i++) {
    const after = c.flag();
    c.skip(8);
    if (after) {
      // The text under a table: a row of its own.
      c.skip(8);
      rows.push([lines()]);
      continue;
    }
    c.skip(8);
    c.color();
    c.skip(2);
    c.color();
    c.skip(38);
    const row = c.u32();
    c.skip(2);
    const cell = lines();
    if (row < rows.length) rows[rows.length - 1].push(cell);
    else rows.push([cell]);
  }
  return { kind: 'textBox', seq, ...placed(tail), x, y, width, height, across, down, ascent: ascent ?? 0, rows };
}

/** How many objects in a row have to read well after bytes that did not, before they are taken for objects. */
const CHAIN = 3;

/** Whether `CHAIN` objects follow each other at `at`, or as many as there are to the stream's end. */
function objectsAt(bytes: Uint8Array, version: number, at: number): boolean {
  const c = new Cursor(bytes, version);
  c.at = at;
  try {
    for (let i = 0; i < CHAIN && c.at < bytes.length; i++) readRecord(c, () => undefined, () => undefined);
    return true;
  } catch {
    return false;
  }
}

function readObjects(stream: OldStream, version: number, objects: PytObject[], unread: Record<number, number>, problems: PytProblem[]): void {
  const bytes = stream.read();
  const c = new Cursor(bytes, version);
  const count = (group: number): void => {
    unread[group] = (unread[group] ?? 0) + 1;
  };
  while (c.at < bytes.length) {
    const start = c.at;
    try {
      readRecord(c, (object) => objects.push(object), count);
    } catch (error) {
      if (error instanceof SurfaceModel) count(SURFACE);
      else problems.push({ offset: -1, message: `stream ${stream.type}/${stream.id} at ${start}: ${error instanceof Error ? error.message : String(error)}; the bytes up to the next object are skipped` });
      // Up to version 10 everything is of an even length. A colour takes three bytes after that, so an object starts anywhere.
      const step = version < 110 ? 2 : 1;
      let at = start + step;
      while (at < bytes.length && !objectsAt(bytes, version, at)) at += step;
      c.at = at;
    }
  }
}

// ---- the settings and the definitions ----

const SHEETS = 32;
const LAYERS = 256;

function readSettings(bytes: Uint8Array, version: number): { sheets: PytSheet[]; currentSheet: number; layers: PytLayer[] } {
  const c = new Cursor(bytes, version);
  // The project's texts, then how the drawing lies in the country's coordinates: with the points that tell it, in both.
  c.skip(version < 140 ? 4 : 2);
  for (let i = 0; i < 9; i++) c.text();
  c.skip(52);
  const fitted = c.u16();
  c.skip(2 + 32 * (version < 120 ? 10 : fitted));
  c.skip(version < 120 ? 28 : version < 140 ? 30 : 32);
  const used = c.u32();
  const current = c.u16();
  const sheets: PytSheet[] = [];
  let currentSheet = 0;
  for (let i = 0; i < SHEETS; i++) {
    if (((used >>> i) & 1) === 0) continue;
    if (i === current) currentSheet = sheets.length;
    sheets.push(readSheet(c));
  }
  if (version < 110) c.skip(0x20a + (SHEETS * LAYERS) / 8);
  else {
    // The layers as they are shown now, and the ways of showing them that were kept under a name, with the nameless one first.
    c.skip(version < 120 ? 6 : version < 130 ? 18 : version < 140 ? 28 : 32);
    skipView(c);
    const kept = c.u16();
    if (kept > 0) for (let i = 0; i <= kept; i++) skipView(c);
    c.skip(2);
  }
  const layers: PytLayer[] = [];
  for (let index = 0; index < LAYERS; index++) {
    const name = c.text();
    if (name !== '') layers.push({ index, name });
  }
  return { sheets, currentSheet, layers };
}

/** One way of showing the layers: its name, the current layer, which layers each sheet shows, 256 bits a sheet, and a colour that may be left out. */
function skipView(c: Cursor): void {
  c.text();
  c.skip((c.version < 120 ? 0x1fe : c.version < 130 ? 0x200 : 0x202) + (SHEETS * LAYERS) / 8);
  c.skip(c.version < 120 ? 8 : c.version < 130 ? 12 : 14);
  if (c.flag()) c.skip(3);
  c.skip(c.version < 120 ? 6 : c.version < 130 ? 14 : 20);
}

function readSheet(c: Cursor): PytSheet {
  const name = c.text();
  const format = c.version < 130 ? '' : c.text();
  const [width, height] = [c.f64(), c.f64()];
  c.skip(32 + (c.version < 130 ? 2 : 4) + 16);
  c.skip(16 * c.u16());
  const printer = c.u16();
  if (printer === 1) c.skip(120);
  else for (let i = 0; i < 3; i++) c.text();
  const printing = c.u32();
  c.skip(printing + (c.version < 140 ? printing & 1 : 0));
  const [scale, rotation] = [c.f64(), c.f64()];
  c.skip(48);
  if (c.version >= 110) {
    // The name of the kept view of the layers it shows, then the windows on the drawing, as many as this mask has bits.
    c.text();
    for (let views = c.u16(); views !== 0; views &= views - 1) {
      c.skip(72 + (c.version < 130 ? 0 : c.version < 140 ? 2 : 4));
      if (c.u16() !== 0) c.skip(2);
      c.skip(c.version < 140 ? 2 : 4);
    }
    c.skip(c.version < 114 ? 2 : 4);
  }
  return { name, format, width, height, scale, rotation };
}

/** An element's pen: a zero, the width, and 1 with a colour after it when it has one of its own, which `colored` hears of; then its tag. */
const headOf =
  (version: number, colored?: () => void): ElementHeadOf =>
  (r, p) => {
    const width = r.u16(p + 2);
    if (r.u16(p + 4) === 0) return { pen: { width, color: null }, tag: r.u16(p + 6), at: p + 8 };
    colored?.();
    const color = version < 110 ? indexed(r.u16(p + 6)) || null : r.color(p + 6);
    const at = p + (version < 110 ? 8 : 9);
    return { pen: { width, color }, tag: r.u16(at), at: at + 2 };
  };

/** The items of a definitions stream: how many there are, then for each its id, its group, its name and its body, which `body` reads. */
function readItems(bytes: Uint8Array, version: number, body: (r: Reader, c: Cursor, item: { id: number; group: string; name: string }) => void): void {
  const r = new Reader(bytes);
  const c = new Cursor(bytes, version);
  for (let left = c.u16(); left > 0; left--) body(r, c, { id: c.u16(), group: c.text(), name: c.text() });
}

function readSymbols(bytes: Uint8Array, version: number): PytSymbol[] {
  const symbols: PytSymbol[] = [];
  readItems(bytes, version, (r, c, item) => {
    c.skip((version < 102 ? 4 : 6) + 64);
    const radius = c.f64();
    const units = c.u16();
    const written = c.u16();
    // It keeps its own colours when an element has one, as Pythagoras decides it when it makes a newer file of this one.
    let ownColors = false;
    const drawn = readElements(r, c.at, units, headOf(version, () => (ownColors = true)));
    c.at = drawn.end;
    const texts = Array.from({ length: written }, () => readSymbolText(c));
    symbols.push({ ...item, radius, ownColors, shapes: [...drawn.shapes, ...texts] });
  });
  return symbols;
}

/** A symbol's text, which the library writes a little differently (lib-format.ts). */
function readSymbolText(c: Cursor): PythagorasText {
  const at = [c.f64(), c.f64()] as const;
  c.skip(8);
  c.size();
  const color = c.color();
  const [across, down] = [c.u16(), c.u16()];
  c.skip(6);
  const height = c.f64();
  c.skip(4);
  const angle = c.f64();
  return symbolText(c.text(), at, height, angle, across, down, color);
}

function readLineStyles(bytes: Uint8Array, version: number): PytLineStyle[] {
  const styles: PytLineStyle[] = [];
  readItems(bytes, version, (r, c, item) => {
    c.skip(18);
    const { segment, end } = readLineStyle(r, c.at + 2, c.u16(), headOf(version));
    c.at = end;
    styles.push({ ...item, ...segment });
  });
  return styles;
}

/**
 * Reads an older Pythagoras drawing into what `parsePythagorasDrawing` makes of a newer one. It never throws on a bad
 * object: the bytes are skipped, and `problems` says where.
 */
export function parseOldPythagorasDrawing(bytes: Uint8Array): PythagorasDrawing {
  const problems: PytProblem[] = [];
  const objects: PytObject[] = [];
  const unread: Record<number, number> = {};
  let symbols: PytSymbol[] = [];
  let lineStyles: PytLineStyle[] = [];
  let settings: ReturnType<typeof readSettings> = { sheets: [], currentSheet: 0, layers: [] };
  const attempt = (what: string, read: () => void): void => {
    try {
      read();
    } catch (error) {
      problems.push({ offset: -1, message: `${what}: ${error instanceof Error ? error.message : String(error)}` });
    }
  };
  attempt('container', () => {
    if (!isOldPythagorasDrawing(bytes)) throw new FormatError(`not an older Pythagoras drawing (no ${MAGIC} header)`);
    const { version, streams } = readContainer(bytes);
    for (const stream of streams) {
      attempt(`stream ${stream.type}/${stream.id}`, () => {
        if (stream.type === 0 && stream.id === 0) settings = readSettings(stream.read(), version);
        else if (stream.type === 1 && stream.id === 0) symbols = readSymbols(stream.read(), version);
        else if (stream.type === 1 && stream.id === 1) lineStyles = readLineStyles(stream.read(), version);
        else if (stream.type === 2) readObjects(stream, version, objects, unread, problems);
      });
    }
  });
  return { rotation: settings.sheets[0]?.rotation ?? 0, ...settings, symbols, lineStyles, objects: withArcAngles(objects, problems), unread, problems };
}
