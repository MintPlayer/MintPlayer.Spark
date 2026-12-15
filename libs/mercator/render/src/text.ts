import type { Font, GlyphCommand, GlyphShape, LineTextInput, PlacedGlyph, RichTextInput, TextEngine, TextLayout, TextRule } from '@mintplayer/mercator-text';

/** What the scene needs to know of a glyph: its cell in the atlas and its advance, as a fraction of the text height. */
export interface GlyphInfo {
  index: number;
  advance: number;
}

/**
 * Where glyphs come from: the SDF atlas in the browser (`glyph-atlas.ts`), fixed metrics in tests.
 *
 * `glyph(char)` is the source's own font, which a drawing without a text engine is laid out with (today's behaviour:
 * boxes, snapping, the first screens). `cell` is the cell of any font's character, when the source can draw one
 * (annotation PRD D2, M2); a source without it gives every font the cells of `glyph`.
 */
export interface GlyphSource {
  glyph(char: string): GlyphInfo;
  cell?(font: Font, char: string): number;
  /** The font `glyph` stands for, when it is a real one. */
  readonly defaultFont?: Font;
}

/**
 * Glyphs without an atlas: one cell, 0.6 of the height wide, about a sans serif's average. Boxes and snapping use it
 * where no atlas is loaded (a worker, a test).
 */
export const FIXED_GLYPHS: GlyphSource = { glyph: () => ({ index: 0, advance: 0.6 }) };

/** A font of fixed widths with no shapes: what a drawing is laid out with before real fonts exist. */
export class SourceFont implements Font {
  readonly kind = 'outline';
  readonly oblique = 0;
  readonly lineSpacing = 5 / 3;

  constructor(private readonly source: GlyphSource = FIXED_GLYPHS, readonly id = 'fixed', readonly name = 'fixed') {}

  has(): boolean {
    return true;
  }

  advance(char: string): number {
    return this.source.glyph(char).advance;
  }

  shape(): GlyphShape | null {
    return null;
  }
}

/** The font a glyph source stands for. */
export function fontOf(source: GlyphSource): Font {
  return source.defaultFont ?? new SourceFont(source);
}

/** The atlas cell of a glyph: the source's own for its fonts, the legacy cell of the character when it has none. */
export function cellOf(source: GlyphSource, font: Font, char: string): number {
  return source.cell ? source.cell(font, char) : source.glyph(char).index;
}

/** A line of text laid out: its glyphs in order (a space has index -1) and its whole advance, in text heights. */
export interface LaidOutLine {
  glyphs: GlyphInfo[];
  advance: number;
}

/**
 * Lays a single line out along its baseline (S7). Advances are in text heights, as DXF's height is the height of a
 * capital; `draw.ts` scales them by the height and width factor, and places the line by its alignment.
 */
export function layoutLine(value: string, glyphs: GlyphSource): LaidOutLine {
  const placed: GlyphInfo[] = [];
  let advance = 0;
  for (const char of value) {
    const glyph = glyphs.glyph(char);
    placed.push({ index: char === ' ' ? -1 : glyph.index, advance: glyph.advance });
    advance += glyph.advance;
  }
  return { glyphs: placed, advance };
}

/** DXF's text codes: %%c, %%d and %%p as their signs; underline and overline switches left out. */
export function plainText(value: string): string {
  return value.replace(/%%([cdpCDP])/g, (_, code: string) => ({ c: 'Ø', d: '°', p: '±' })[code.toLowerCase() as 'c' | 'd' | 'p'])
    .replace(/%%[uoUOkK]/g, '').replace(/%%%/g, '%');
}

/** Multiline text's content without its formatting: paragraphs as lines, stacked fractions as a/b, codes left out. */
export function mtextLines(value: string): string[] {
  const text = value
    // The escaped characters first, set aside: what follows an escaped backslash is text, not a code.
    .replace(/\\\\/g, '\u0000')
    .replace(/\\\{/g, '\u0001')
    .replace(/\\\}/g, '\u0002')
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\S([^;]*?)[\^/#]([^;]*?);/g, '$1/$2')
    .replace(/\\[ACcFfHhQTtWp][^;]*;/g, '')
    .replace(/\\[LlOoKkNX]/g, '')
    .replace(/\\~/g, ' ')
    .replace(/\\[Pp]/g, '\n')
    .replace(/[{}]/g, '')
    .replace(/\u0000/g, '\\')
    .replace(/\u0001/g, '{')
    .replace(/\u0002/g, '}');
  return plainText(text).split('\n');
}

/** A text's content as plain characters, for a PDF that writes searchable text (D14): codes left out, paragraphs as lines. */
export function plainContent(value: string, rich: boolean): string {
  return rich ? mtextLines(value).join('\n') : plainText(value);
}

/**
 * The default text engine (annotation PRD D3): one font, fixed or measured widths, no formatting codes. It is today's
 * layout, kept for boxes, snapping, tests and drawings without fonts: a line along its baseline by its alignment, and an
 * MTEXT as its lines wrapped at the box's width, the line step 5/3 of the height. Run colours, rules and columns need the
 * real engine of `@mintplayer/mercator-text`.
 */
export class FixedTextEngine implements TextEngine {
  constructor(private readonly font: Font = new SourceFont()) {}

  line(input: LineTextInput): TextLayout {
    const value = input.value;
    const font = this.font;
    const oblique = input.oblique + input.style.oblique + font.oblique;
    let height = input.height;
    let width = input.width || 1;
    let advance = 0;
    for (const char of value) advance += font.advance(char);
    if ((input.horizontal === 'aligned' || input.horizontal === 'fit') && input.length !== undefined && input.length > 0 && advance > 0) {
      // Aligned keeps the proportions, fit the height.
      const factor = input.length / (advance * height * width);
      if (input.horizontal === 'aligned') height *= factor;
      else width *= factor;
    }
    const total = advance * height * width;
    const h = input.horizontal;
    const v = input.vertical;
    const shiftX = h === 'center' || h === 'middle' ? -total / 2 : h === 'right' ? -total : 0;
    const shiftY = h === 'middle' || v === 'middle' ? -height / 2 : v === 'top' ? -height : v === 'bottom' ? height * 0.25 : 0;
    const glyphs: PlacedGlyph[] = [];
    const { backward, upsideDown } = input.style;
    let along = 0;
    for (const char of value) {
      const a = font.advance(char) * height * width;
      // A backward text runs to the left of its anchor: the pen position is mirrored and the advance is negative.
      const placed: PlacedGlyph = { char, font, x: backward ? 0 - (shiftX + along) : shiftX + along, y: shiftY, height, width, oblique, advance: backward ? 0 - a : a, color: undefined };
      if (backward) placed.backward = true;
      if (upsideDown) placed.upsideDown = true;
      glyphs.push(placed);
      along += a;
    }
    const [bx0, bx1] = backward ? [0 - (shiftX + total), 0 - shiftX] : [shiftX, shiftX + total];
    return { glyphs, rules: [], box: [bx0, shiftY, bx1, shiftY + height], width: total, height, lines: 1 };
  }

  rich(input: RichTextInput): TextLayout {
    const { height, boxWidth } = input;
    const font = this.font;
    const advanceOf = (text: string): number => {
      let advance = 0;
      for (const char of text) advance += font.advance(char);
      return advance * height;
    };
    const lines: string[] = [];
    for (const paragraph of mtextLines(input.value)) {
      if (boxWidth <= 0 || advanceOf(paragraph) <= boxWidth) {
        lines.push(paragraph);
        continue;
      }
      let current = '';
      for (const word of paragraph.split(' ')) {
        const tried = current === '' ? word : `${current} ${word}`;
        if (current !== '' && advanceOf(tried) > boxWidth) {
          lines.push(current);
          current = word;
        } else {
          current = tried;
        }
      }
      lines.push(current);
    }
    const step = height * (5 / 3) * (input.lineSpacing || 1);
    const column = (input.attachment - 1) % 3;
    const row = Math.floor((input.attachment - 1) / 3);
    const total = height + step * (lines.length - 1);
    // The first baseline: one height under the top, then the block moves up for middle and bottom attachments.
    const top = row === 0 ? 0 : row === 1 ? total / 2 : total;
    const oblique = input.style.oblique + font.oblique;
    const glyphs: PlacedGlyph[] = [];
    const rules: TextRule[] = [];
    let widest = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    lines.forEach((line, i) => {
      const advance = advanceOf(line);
      widest = Math.max(widest, advance);
      const shiftX = column === 0 ? 0 : column === 1 ? -advance / 2 : -advance;
      minX = Math.min(minX, shiftX);
      maxX = Math.max(maxX, shiftX + advance);
      let along = 0;
      for (const char of line) {
        const a = font.advance(char) * height;
        glyphs.push({ char, font, x: shiftX + along, y: top - height - step * i, height, width: 1, oblique, advance: a, color: undefined });
        along += a;
      }
    });
    if (glyphs.length === 0 || minX > maxX) return { glyphs, rules, box: [0, 0, 0, 0], width: 0, height: 0, lines: 0 };
    return { glyphs, rules, box: [minX, top - total, maxX, top], width: widest, height: total, lines: lines.length };
  }
}

/** The glyph matrix's parts a text asks for: a glyph's height in world units for a matrix of glyph space. */
export function glyphHeightOf(matrix: readonly [number, number, number, number, number, number]): number {
  return Math.hypot(matrix[2], matrix[3]);
}

type Pt = readonly [number, number];

/**
 * A glyph's commands as flat x, y polylines in glyph space, curves cut into chords: an open polyline for each stroke or,
 * for an outline, a closed contour (a contour ends where it began). `flat` is how many chords a curve gets.
 */
export function flattenShape(shape: GlyphShape, flat = 6): Pt[][] {
  const result: Pt[][] = [];
  let current: Pt[] = [];
  let start: Pt = [0, 0];
  let at: Pt = [0, 0];
  const finish = (): void => {
    if (current.length > 1) result.push(current);
    current = [];
  };
  for (const command of shape.commands as readonly GlyphCommand[]) {
    switch (command[0]) {
      case 'M':
        finish();
        start = at = [command[1], command[2]];
        current = [at];
        break;
      case 'L':
        at = [command[1], command[2]];
        current.push(at);
        break;
      case 'Q': {
        const [, cx, cy, x, y] = command;
        const from = at;
        for (let i = 1; i <= flat; i++) {
          const t = i / flat;
          const u = 1 - t;
          current.push([u * u * from[0] + 2 * u * t * cx + t * t * x, u * u * from[1] + 2 * u * t * cy + t * t * y]);
        }
        at = [x, y];
        break;
      }
      case 'C': {
        const [, c1x, c1y, c2x, c2y, x, y] = command;
        const from = at;
        for (let i = 1; i <= flat; i++) {
          const t = i / flat;
          const u = 1 - t;
          current.push([
            u * u * u * from[0] + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x,
            u * u * u * from[1] + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y,
          ]);
        }
        at = [x, y];
        break;
      }
      case 'Z':
        if (current.length > 0 && (at[0] !== start[0] || at[1] !== start[1])) current.push(start);
        at = start;
        finish();
        break;
    }
  }
  finish();
  return result;
}
