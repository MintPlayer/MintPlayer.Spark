/** What the scene needs to know of a glyph: its cell in the atlas and its advance, as a fraction of the text height. */
export interface GlyphInfo {
  index: number;
  advance: number;
}

/** Where glyphs come from: the SDF atlas in the browser (`glyph-atlas.ts`), fixed metrics in tests. */
export interface GlyphSource {
  glyph(char: string): GlyphInfo;
}

/**
 * Glyphs without an atlas: one cell, 0.6 of the height wide, about a sans serif's average. Boxes and snapping use it
 * where no atlas is loaded (a worker, a test).
 */
export const FIXED_GLYPHS: GlyphSource = { glyph: () => ({ index: 0, advance: 0.6 }) };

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
