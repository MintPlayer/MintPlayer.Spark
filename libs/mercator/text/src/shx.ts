// Our own reader of compiled shape files (.shx), written from Autodesk's public description of the source format (.shp: the pen
// codes) and of the container. Autodesk's own font files are never shipped (main PRD D16).
//
// What was tested: "shapes 1.0" files (the 34 symbol files of the spike's corpus, and files built in the tests). Not tested on a real
// text font: unifont and bigfont (no sample exists in the corpus), which follow the public description of their container.
import { SINGLE_SPACING } from './metrics';
import type { Font, GlyphCommand, GlyphShape } from './types';

export class ShxError extends Error {}

/** One shape's byte codes, as the file has them. */
interface ShxShape {
  name: string;
  codes: number[];
}

export interface ShxFile {
  kind: 'shapes' | 'unifont' | 'bigfont';
  /** The font's own name, when the file has one. */
  name: string;
  /** The vector units above the baseline: a text height is this many units. */
  above: number;
  below: number;
  shapes: Map<number, ShxShape>;
}

const u16 = (b: Uint8Array, i: number): number => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8);
const u32 = (b: Uint8Array, i: number): number => u16(b, i) + u16(b, i + 2) * 65536;
const s8 = (v: number): number => (v > 127 ? v - 256 : v);

/** Reads the codes of one shape up to its end code, without running them. */
function readCodes(b: Uint8Array, start: number, end: number, wideSubshape: boolean): number[] {
  const codes: number[] = [];
  let i = start;
  const next = (): number => {
    if (i >= end) throw new ShxError('a shape is not terminated');
    return b[i++];
  };
  for (;;) {
    const c = next();
    codes.push(c);
    if (c === 0) return codes;
    if (c === 3 || c === 4) codes.push(next());
    else if (c === 7) {
      if (wideSubshape) codes.push(next() | (next() << 8));
      else codes.push(next());
    } else if (c === 8) codes.push(s8(next()), s8(next()));
    else if (c === 9) {
      for (;;) {
        const x = s8(next());
        const y = s8(next());
        codes.push(x, y);
        if (x === 0 && y === 0) break;
      }
    } else if (c === 10) codes.push(next(), s8(next()));
    else if (c === 11) codes.push(next(), next(), next(), next(), s8(next()));
    else if (c === 12) codes.push(s8(next()), s8(next()), s8(next()));
    else if (c === 13) {
      for (;;) {
        const x = s8(next());
        const y = s8(next());
        codes.push(x, y);
        if (x === 0 && y === 0) break;
        codes.push(s8(next()));
      }
    }
  }
}

const cstring = (b: Uint8Array, i: number): [string, number] => {
  let j = i;
  while (j < b.length && b[j] !== 0) j++;
  let s = '';
  for (let k = i; k < j; k++) s += String.fromCharCode(b[k]);
  return [s, j + 1];
};

function readShapes(b: Uint8Array): ShxFile {
  // "AutoCAD-86 shapes 1.0\r\n" and the 0x1A that ends the text.
  let i = 24;
  if (b[i - 1] !== 0x1a) throw new ShxError('no end-of-text mark');
  i += 4; // first and last shape number
  const count = u16(b, i);
  i += 2;
  const table: [number, number][] = [];
  for (let k = 0; k < count; k++) {
    table.push([u16(b, i), u16(b, i + 2)]);
    i += 4;
  }
  const shapes = new Map<number, ShxShape>();
  let above = 0;
  let below = 0;
  let name = '';
  for (const [num, length] of table) {
    const end = i + length;
    if (end > b.length) throw new ShxError('a record runs past the end of the file');
    const [shapeName, afterName] = cstring(b, i);
    if (num === 0) {
      name = shapeName;
      above = b[afterName] ?? 0;
      below = b[afterName + 1] ?? 0;
    } else shapes.set(num, { name: shapeName, codes: readCodes(b, afterName, end, false) });
    i = end;
  }
  return { kind: 'shapes', name, above, below, shapes };
}

function readUnifont(b: Uint8Array): ShxFile {
  // "AutoCAD-86 unifont 1.0\r\n" + 0x1A, a 4-byte count of records, a 2-byte length of the definition.
  let i = 25;
  i += 4;
  const length = u16(b, i);
  i += 2;
  const definitionEnd = i + length;
  const [name, afterName] = cstring(b, i);
  const above = b[afterName] ?? 0;
  const below = b[afterName + 1] ?? 0;
  i = definitionEnd;
  const shapes = new Map<number, ShxShape>();
  while (i + 4 <= b.length) {
    const num = u16(b, i);
    const len = u16(b, i + 2);
    i += 4;
    const end = Math.min(b.length, i + len);
    const [shapeName, afterShape] = cstring(b, i);
    try {
      shapes.set(num, { name: shapeName, codes: readCodes(b, afterShape, end, true) });
    } catch {
      // A broken record is a missing character.
    }
    i = end;
  }
  return { kind: 'unifont', name, above, below, shapes };
}

function readBigfont(b: Uint8Array): ShxFile {
  // "AutoCAD-86 bigfont 1.0\r\n" + 0x1A, a 2-byte count of characters, a 2-byte count of ranges of lead bytes (4 bytes each),
  // then per character: code (2), length (2), offset in the file (4). The record at code 0 holds the font's height.
  let i = 25;
  const count = u16(b, i);
  const ranges = u16(b, i + 2);
  i += 4 + ranges * 4;
  const shapes = new Map<number, ShxShape>();
  let above = 0;
  let below = 0;
  for (let k = 0; k < count; k++, i += 8) {
    const code = u16(b, i);
    const len = u16(b, i + 2);
    const offset = u32(b, i + 4);
    if (offset + len > b.length) continue;
    const [shapeName, afterName] = cstring(b, offset);
    if (code === 0) {
      above = b[afterName] ?? 0;
      below = b[afterName + 1] ?? 0;
      continue;
    }
    try {
      shapes.set(code, { name: shapeName, codes: readCodes(b, afterName, offset + len, false) });
    } catch {
      // A broken record is a missing character.
    }
  }
  return { kind: 'bigfont', name: '', above, below, shapes };
}

/** Reads a compiled shape file. Throws {@link ShxError} when it is none. */
export function readShx(bytes: Uint8Array): ShxFile {
  let head = '';
  for (let i = 0; i < Math.min(24, bytes.length); i++) head += String.fromCharCode(bytes[i]);
  const match = /^AutoCAD-86 (shapes|unifont|bigfont) \d\.\d/.exec(head);
  if (match === null) throw new ShxError('not an AutoCAD-86 shape file');
  try {
    return match[1] === 'shapes' ? readShapes(bytes) : match[1] === 'unifont' ? readUnifont(bytes) : readBigfont(bytes);
  } catch (e) {
    throw e instanceof ShxError ? e : new ShxError('the file is damaged');
  }
}

// The sixteen directions of a vector code: its low nibble. Its high nibble is the length.
const VX = [1, 1, 1, 0.5, 0, -0.5, -1, -1, -1, -1, -1, -0.5, 0, 0.5, 1, 1];
const VY = [0, 0.5, 1, 1, 1, 1, 1, 0.5, 0, -0.5, -1, -1, -1, -1, -1, -0.5];

/** A polyline per pen-down stretch, and where the pen ends (the advance). In the file's units. */
export interface ShxDrawing {
  lines: [number, number][][];
  end: [number, number];
}

/** The longest an arc's chord may turn, in radians. */
const ARC_STEP = Math.PI / 18;

/** Runs a shape. Throws {@link ShxError} on a broken code stream; a runaway shape stops after 100,000 steps. */
export function drawShxShape(file: ShxFile, number: number): ShxDrawing {
  const lines: [number, number][][] = [];
  const state = { x: 0, y: 0, down: true, scale: 1, stack: [] as [number, number][], current: null as [number, number][] | null, steps: 0 };
  const jump = (x: number, y: number): void => {
    state.x = x;
    state.y = y;
    state.current = null;
  };
  const lineTo = (x: number, y: number): void => {
    if (state.down) {
      if (state.current === null) {
        state.current = [[state.x, state.y]];
        lines.push(state.current);
      }
      state.current.push([x, y]);
    } else state.current = null;
    state.x = x;
    state.y = y;
  };
  const arc = (cx: number, cy: number, r: number, from: number, sweep: number): void => {
    const n = Math.max(2, Math.ceil(Math.abs(sweep) / ARC_STEP));
    if (!state.down) {
      jump(cx + r * Math.cos(from + sweep), cy + r * Math.sin(from + sweep));
      return;
    }
    for (let k = 1; k <= n; k++) lineTo(cx + r * Math.cos(from + (sweep * k) / n), cy + r * Math.sin(from + (sweep * k) / n));
  };
  const bulge = (dx: number, dy: number, bu: number): void => {
    if (bu === 0 || !state.down) {
      if (state.down) lineTo(state.x + dx, state.y + dy);
      else jump(state.x + dx, state.y + dy);
      return;
    }
    const chord = Math.hypot(dx, dy);
    if (chord === 0) return;
    // A polyline bulge: tan of a quarter of the included angle; positive turns counter-clockwise.
    const b = bu / 127;
    const sweep = 4 * Math.atan(b);
    const r = chord / (2 * Math.sin(Math.abs(sweep) / 2));
    const offset = ((chord / 2) * (1 - b * b)) / (2 * Math.abs(b));
    const mx = state.x + dx / 2;
    const my = state.y + dy / 2;
    const side = b > 0 ? 1 : -1;
    const cx = mx + (side * -dy * offset) / chord;
    const cy = my + (side * dx * offset) / chord;
    arc(cx, cy, r, Math.atan2(state.y - cy, state.x - cx), sweep);
    // Land exactly on the end point.
    state.x = mx + dx / 2;
    state.y = my + dy / 2;
  };
  const run = (num: number, depth: number): void => {
    if (depth > 8) throw new ShxError('subshapes nest too deep');
    const shape = file.shapes.get(num);
    if (shape === undefined) throw new ShxError(`missing subshape ${num}`);
    const c = shape.codes;
    let skipNext = false;
    for (let i = 0; i < c.length; ) {
      if (++state.steps > 100000) throw new ShxError('a shape runs away');
      const code = c[i++];
      if (code === 0) return;
      const skip = skipNext;
      skipNext = false;
      if (code > 15) {
        if (!skip) {
          const length = (code >> 4) * state.scale;
          const d = code & 15;
          lineTo(state.x + VX[d] * length, state.y + VY[d] * length);
        }
        continue;
      }
      switch (code) {
        case 1:
          if (!skip) state.down = true;
          break;
        case 2:
          if (!skip) {
            state.down = false;
            state.current = null;
          }
          break;
        case 3: {
          const n = c[i++];
          if (!skip && n !== 0) state.scale /= n;
          break;
        }
        case 4: {
          const n = c[i++];
          if (!skip) state.scale *= n;
          break;
        }
        case 5:
          if (!skip) {
            if (state.stack.length >= 4) throw new ShxError('the position stack overflows');
            state.stack.push([state.x, state.y]);
          }
          break;
        case 6:
          if (!skip) {
            const p = state.stack.pop();
            if (p === undefined) throw new ShxError('the position stack underflows');
            jump(p[0], p[1]);
          }
          break;
        case 7: {
          const n = c[i++];
          if (!skip) run(n, depth + 1);
          break;
        }
        case 8: {
          const x = c[i++];
          const y = c[i++];
          if (!skip) lineTo(state.x + x * state.scale, state.y + y * state.scale);
          break;
        }
        case 9:
          for (;;) {
            const x = c[i++];
            const y = c[i++];
            if (x === 0 && y === 0) break;
            if (!skip) lineTo(state.x + x * state.scale, state.y + y * state.scale);
          }
          break;
        case 10: {
          // Octant arc: radius, then a signed byte: start octant (high nibble) and number of octants (low nibble, 0 = 8).
          const r = c[i++] * state.scale;
          const sc = c[i++];
          if (skip) break;
          const ccw = sc >= 0;
          const v = Math.abs(sc);
          const span = (v & 7) === 0 ? 8 : v & 7;
          const a0 = (((v >> 4) & 7) * Math.PI) / 4;
          const sweep = (ccw ? span : -span) * (Math.PI / 4);
          arc(state.x - r * Math.cos(a0), state.y - r * Math.sin(a0), r, a0, sweep);
          break;
        }
        case 11: {
          // Fractional arc: start offset, end offset (each in 1/256 of an octant), radius (2 bytes), the octant byte as above.
          const startOffset = c[i++];
          const endOffset = c[i++];
          const r = (c[i++] * 256 + c[i++]) * state.scale;
          const sc = c[i++];
          if (skip) break;
          const ccw = sc >= 0;
          const v = Math.abs(sc);
          const span = (v & 7) === 0 ? 8 : v & 7;
          const octant = Math.PI / 4;
          const o0 = (v >> 4) & 7;
          const e = endOffset === 0 ? 256 : endOffset;
          const a0 = ccw ? o0 * octant + (startOffset * octant) / 256 : o0 * octant - (startOffset * octant) / 256;
          const a1 = ccw ? (o0 + span - 1) * octant + (e * octant) / 256 : (o0 - span + 1) * octant - (e * octant) / 256;
          arc(state.x - r * Math.cos(a0), state.y - r * Math.sin(a0), r, a0, a1 - a0);
          break;
        }
        case 12: {
          const x = c[i++];
          const y = c[i++];
          const bu = c[i++];
          if (!skip) bulge(x * state.scale, y * state.scale, bu);
          break;
        }
        case 13:
          for (;;) {
            const x = c[i++];
            const y = c[i++];
            if (x === 0 && y === 0) break;
            const bu = c[i++];
            if (!skip) bulge(x * state.scale, y * state.scale, bu);
          }
          break;
        case 14:
          // Only for vertical text: the next command is skipped in a horizontal one.
          skipNext = true;
          break;
        default:
          throw new ShxError(`unknown code ${code}`);
      }
    }
    throw new ShxError('the codes end without a 0');
  };
  run(number, 0);
  return { lines, end: [state.x, state.y] };
}

export interface ShxFontOptions {
  id: string;
  name: string;
  /** A second file whose characters take over those that the first lacks (for the codes of a bigfont). */
  bigFont?: ShxFile;
  oblique?: number;
}

/**
 * A compiled shape font as a {@link Font}. A character's code is its Unicode code point (a unifont's own, and the Latin-1 range of
 * a shapes file); a character without a shape is a box. The height of a capital is the font's "above" value.
 */
export function createShxFont(file: ShxFile, options: ShxFontOptions): Font {
  const unit = file.above > 0 ? file.above : 21;
  const drawn = new Map<string, { shape: GlyphShape | null; advance: number } | null>();
  const lookup = (char: string): { file: ShxFile; code: number } | undefined => {
    const code = char.codePointAt(0) ?? 0;
    if (file.shapes.has(code)) return { file, code };
    if (options.bigFont?.shapes.has(code)) return { file: options.bigFont, code };
    return undefined;
  };
  const get = (char: string): { shape: GlyphShape | null; advance: number } => {
    const cached = drawn.get(char);
    if (cached !== undefined && cached !== null) return cached;
    let result: { shape: GlyphShape | null; advance: number };
    const found = lookup(char);
    if (found === undefined) {
      const w = unit * 0.6;
      const box: GlyphCommand[] = [['M', (w * 0.1) / unit, 0], ['L', (w * 0.9) / unit, 0], ['L', (w * 0.9) / unit, 1], ['L', (w * 0.1) / unit, 1], ['L', (w * 0.1) / unit, 0]];
      result = { shape: { kind: 'stroke', commands: box }, advance: w / unit };
    } else {
      try {
        const d = drawShxShape(found.file, found.code);
        const commands: GlyphCommand[] = [];
        for (const line of d.lines) line.forEach(([x, y], i) => commands.push([i === 0 ? 'M' : 'L', x / unit, y / unit]));
        result = { shape: commands.length === 0 ? null : { kind: 'stroke', commands }, advance: Math.max(0, d.end[0]) / unit };
      } catch {
        result = { shape: null, advance: 0.6 };
      }
    }
    drawn.set(char, result);
    return result;
  };
  return {
    id: options.id,
    kind: 'stroke',
    name: options.name,
    oblique: options.oblique ?? 0,
    lineSpacing: SINGLE_SPACING,
    descent: file.below > 0 ? file.below / unit : 0.3,
    has: (char) => char === ' ' || lookup(char) !== undefined,
    advance: (char) => get(char).advance,
    shape: (char) => get(char).shape,
  };
}
