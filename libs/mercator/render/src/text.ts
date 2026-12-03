import type { TextEntity } from '@mintplayer/mercator-core';

/** What the scene needs to know of a glyph: its cell in the atlas and its advance, as a fraction of the text height. */
export interface GlyphInfo {
  index: number;
  advance: number;
}

/** Where glyphs come from: the SDF atlas in the browser (`glyph-atlas.ts`), fixed metrics in tests. */
export interface GlyphSource {
  glyph(char: string): GlyphInfo;
}

/** One glyph of a text, placed: its origin on the baseline relative to the text's insertion point, before rotation. */
export interface PlacedGlyph {
  index: number;
  dx: number;
  dy: number;
}

/**
 * Lays a single-line text out along its baseline (S7). The advance is in text heights, as DXF's height is the height of
 * a capital. Alignment shifts the whole line: left, centre or right on the insertion point, and the baseline, middle or
 * top of the capitals on it.
 */
export function layoutText(text: Pick<TextEntity, 'value' | 'height' | 'align' | 'baseline' | 'widthFactor'>, glyphs: GlyphSource): PlacedGlyph[] {
  const width = text.widthFactor ?? 1;
  const placed: PlacedGlyph[] = [];
  let x = 0;
  for (const char of text.value) {
    const glyph = glyphs.glyph(char);
    if (char !== ' ') placed.push({ index: glyph.index, dx: x, dy: 0 });
    x += glyph.advance * text.height * width;
  }
  const shiftX = text.align === 'center' || text.align === 'middle' ? -x / 2 : text.align === 'right' ? -x : 0;
  const shiftY =
    text.baseline === 'middle' || text.align === 'middle' ? -text.height / 2 : text.baseline === 'top' ? -text.height : text.baseline === 'bottom' ? text.height * 0.25 : 0;
  for (const g of placed) {
    g.dx += shiftX;
    g.dy += shiftY;
  }
  return placed;
}
