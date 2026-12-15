import { NEWSTROKE_TABLE } from './newstroke-table';
import { SINGLE_SPACING } from './metrics';
import type { Font, GlyphCommand, GlyphShape } from './types';

/** A capital in the table is this many units high. */
const CAP_UNITS = 21;

interface TableGlyph {
  /** In table units. */
  advance: number;
  strokes: readonly (readonly (readonly [number, number])[])[];
}

let table: Map<number, TableGlyph> | undefined;

/** The glyphs of Newstroke (CC0), decoded once. */
function glyphs(): Map<number, TableGlyph> {
  if (table !== undefined) return table;
  const binary = atob(NEWSTROKE_TABLE);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const result = new Map<number, TableGlyph>();
  let at = 0;
  while (at + 4 <= bytes.length) {
    const code = (bytes[at] << 8) | bytes[at + 1];
    const advance = bytes[at + 2] - 32;
    const count = bytes[at + 3];
    at += 4;
    const strokes: [number, number][][] = [];
    for (let s = 0; s < count; s++) {
      const points: [number, number][] = [];
      const length = bytes[at++];
      for (let p = 0; p < length; p++) {
        points.push([bytes[at] - 32, bytes[at + 1] - 32]);
        at += 2;
      }
      strokes.push(points);
    }
    result.set(code, { advance, strokes });
  }
  table = result;
  return result;
}

export interface StrokeFontOptions {
  id: string;
  name: string;
  /** Every advance and every x of a shape is multiplied by this: the width of the text it stands in for (see STROKE_TEXT). */
  widthFactor: number;
  /** Instead of widthFactor for the digits and the marks inside a number (. and ,): numbers are narrower than letters in these fonts. */
  numberFactor?: number;
  /** The lean of the whole font, in radians. */
  oblique: number;
}

const NUMBER_CHARS = '0123456789.,';

/** The box that a character the font lacks is drawn as. */
const MISSING_ADVANCE = 14;

/** Newstroke as a {@link Font}: strokes, a capital 1 high, advances in text heights. */
export function createStrokeFont(options: StrokeFontOptions): Font {
  const factorOf = (char: string): number => (options.numberFactor !== undefined && NUMBER_CHARS.includes(char) && char.length === 1 ? options.numberFactor : options.widthFactor);
  const cache = new Map<string, GlyphShape | null>();
  const glyphOf = (char: string): TableGlyph | undefined => glyphs().get(char.codePointAt(0) ?? 0);
  // The deepest descender of the letters that have one: where the bottom of a text is.
  const descent = Math.max(...['g', 'j', 'p', 'q', 'y'].map((c) => Math.max(0, ...(glyphOf(c)?.strokes.flat().map((p) => -p[1]) ?? [0])))) / CAP_UNITS;
  const strokeShape = (strokes: TableGlyph['strokes'], factor: number): GlyphShape => {
    const commands: GlyphCommand[] = [];
    for (const stroke of strokes) {
      stroke.forEach(([x, y], i) => commands.push([i === 0 ? 'M' : 'L', (x * factor) / CAP_UNITS, y / CAP_UNITS]));
      // A single point is a dot.
      if (stroke.length === 1) commands.push(['L', (stroke[0][0] * factor) / CAP_UNITS, stroke[0][1] / CAP_UNITS]);
    }
    return { kind: 'stroke', commands };
  };
  const box = (): GlyphShape => {
    const w = 10;
    const pts: [number, number][] = [[2, 0], [2 + w, 0], [2 + w, CAP_UNITS], [2, CAP_UNITS], [2, 0]];
    return strokeShape([pts], options.widthFactor);
  };
  return {
    id: options.id,
    kind: 'stroke',
    name: options.name,
    oblique: options.oblique,
    lineSpacing: SINGLE_SPACING,
    descent,
    has: (char) => char === ' ' || glyphOf(char) !== undefined,
    advance: (char) => ((glyphOf(char)?.advance ?? MISSING_ADVANCE) * factorOf(char)) / CAP_UNITS,
    shape: (char) => {
      const g = glyphOf(char);
      if (g === undefined) {
        if (!cache.has('?missing')) cache.set('?missing', box());
        return cache.get('?missing') ?? null;
      }
      if (g.strokes.length === 0) return null;
      if (!cache.has(char)) cache.set(char, strokeShape(g.strokes, factorOf(char)));
      return cache.get(char) ?? null;
    },
  };
}
