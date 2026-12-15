import { createShxFont, createTrueTypeFont, readShx, type Font, type GlyphCommand } from '@mintplayer/mercator-text';

// A sample of a font's letters drawn with the font itself (annotation PRD D2, M2), for the account page: the path of an SVG. The font is the
// text library's own, the one a drawing is drawn with, so what the page shows is what the drawing will show.

/** Size of a text height in the path's units. */
const UNIT = 100;

/** The characters of a sample: capitals, small letters, digits and what a surveyor writes. */
export const SAMPLE_TEXT = 'AaBb Cc 0123 Éé ² ± °';

export interface FontSample {
  /** 'outline' is filled; 'stroke' (a SHX font) is a line drawn with a pen. */
  readonly kind: 'outline' | 'stroke';
  /** The SVG path data, y down, the baseline at `baseline`. */
  readonly path: string;
  readonly width: number;
  readonly height: number;
  readonly baseline: number;
}

const round = (n: number): string => String(Math.round(n * 10) / 10);

/** One glyph's commands as SVG path data, moved by `x`, scaled by `UNIT` and turned y down about `baseline`. */
function pathOf(commands: readonly GlyphCommand[], x: number, baseline: number): string {
  const px = (v: number): string => round(x + v * UNIT);
  const py = (v: number): string => round(baseline - v * UNIT);
  return commands
    .map((c) => {
      switch (c[0]) {
        case 'M':
        case 'L':
          return `${c[0]}${px(c[1])} ${py(c[2])}`;
        case 'Q':
          return `Q${px(c[1])} ${py(c[2])} ${px(c[3])} ${py(c[4])}`;
        case 'C':
          return `C${px(c[1])} ${py(c[2])} ${px(c[3])} ${py(c[4])} ${px(c[5])} ${py(c[6])}`;
        default:
          return 'Z';
      }
    })
    .join('');
}

/** The font of a file, or null when it cannot be read. The same decision the worker takes: `.shx` is SHX, everything else TrueType or OpenType. */
export function fontOfFile(name: string, bytes: Uint8Array): Font | null {
  try {
    const id = `sample:${name}`;
    return /\.shx$/i.test(name) ? createShxFont(readShx(bytes), { id, name }) : createTrueTypeFont(bytes, { id, name: name.replace(/\.[^.]+$/, '') });
  } catch {
    return null;
  }
}

/** `text` laid out in a font on one line; characters the font lacks are left out. Null when the font cannot be read or draws nothing. */
export function sampleOf(name: string, bytes: Uint8Array, text = SAMPLE_TEXT): FontSample | null {
  const font = fontOfFile(name, bytes);
  if (font === null) return null;
  const baseline = UNIT * 1.15;
  const parts: string[] = [];
  let x = UNIT * 0.1;
  for (const char of text) {
    if (char !== ' ' && !font.has(char)) continue;
    const shape = char === ' ' ? null : font.shape(char);
    if (shape !== null) parts.push(pathOf(shape.commands, x, baseline));
    x += font.advance(char) * UNIT;
  }
  if (parts.length === 0) return null;
  return { kind: font.kind, path: parts.join(''), width: Math.ceil(x + UNIT * 0.1), height: Math.ceil(UNIT * 1.15 + (font.descent ?? 0.3) * UNIT + UNIT * 0.1), baseline };
}
