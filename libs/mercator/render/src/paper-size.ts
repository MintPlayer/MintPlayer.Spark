// The size of a sheet whose layout has no usable paper size (width or height 0, as a drawing that was never given a page setup has).
// The order: the size the layout holds; the size in the paper's name ("ISO_A0_(1189.00_x_841.00_MM)", "ANSI_D_(34.00_x_22.00_Inches)");
// a standard paper by its name (A3, Letter); the extents of the paper's own shapes rounded up to the next standard paper; A3
// (annotation PRD D15). A pure function: the shapes' extents come in as a number. `sheetOf` uses it without them, so the screen,
// the sheet commands and the plot all see the same paper.

import type { Layout } from '@mintplayer/mercator-cad';

export type PaperSizeSource = 'layout' | 'name' | 'standard-name' | 'extents' | 'default';

export interface PaperSize {
  widthMm: number;
  heightMm: number;
  source: PaperSizeSource;
}

/** The standard papers, landscape, in millimetres, smallest first within each family. */
const STANDARD: [string, number, number][] = [
  ['A6', 148, 105], ['A5', 210, 148], ['A4', 297, 210], ['A3', 420, 297], ['A2', 594, 420], ['A1', 841, 594], ['A0', 1189, 841],
];
const NAMED: Record<string, [number, number]> = {
  A0: [841, 1189], A1: [594, 841], A2: [420, 594], A3: [297, 420], A4: [210, 297], A5: [148, 210], A6: [105, 148],
  B0: [1000, 1414], B1: [707, 1000], B2: [500, 707], B3: [353, 500], B4: [250, 353], B5: [176, 250],
  LETTER: [215.9, 279.4], LEGAL: [215.9, 355.6], TABLOID: [279.4, 431.8], LEDGER: [431.8, 279.4],
  ANSI_A: [215.9, 279.4], ANSI_B: [279.4, 431.8], ANSI_C: [431.8, 558.8], ANSI_D: [558.8, 863.6], ANSI_E: [863.6, 1117.6],
};

const valid = (w: number, h: number): boolean => w > 0 && h > 0 && Number.isFinite(w) && Number.isFinite(h);

/** The size written in a paper name, in millimetres, or null. */
export function sizeInPaperName(name: string): [number, number] | null {
  const written = /\(\s*([\d.]+)\s*_?x_?\s*([\d.]+)\s*_?(mm|inches|inch|pixels)?\s*\)/i.exec(name);
  if (written !== null) {
    const unit = (written[3] ?? 'mm').toLowerCase().startsWith('inch') ? 25.4 : 1;
    const w = Number(written[1]) * unit;
    const h = Number(written[2]) * unit;
    if (valid(w, h)) return [w, h];
  }
  const clean = name.toUpperCase().replace(/^ISO[_ ]?(FULL_BLEED_|EXPAND_|SUB_)?/, '').replace(/\(.*$/, '').replace(/[\s_]+$/, '').replace(/\s+/g, '_');
  const found = NAMED[clean] ?? NAMED[clean.replace(/^ANSI_/, 'ANSI_')];
  return found === undefined ? null : [found[0], found[1]];
}

/**
 * The size of a layout's sheet. `shapesMm` is the width and height of the paper space's own shapes in millimetres (null when it has
 * none); they only count when nothing in the layout names a size.
 */
export function paperSizeOf(layout: Pick<Layout, 'paperWidth' | 'paperHeight' | 'paperSize' | 'pageName'>, shapesMm: readonly [number, number] | null): PaperSize {
  if (valid(layout.paperWidth, layout.paperHeight)) return { widthMm: layout.paperWidth, heightMm: layout.paperHeight, source: 'layout' };
  for (const name of [layout.paperSize, layout.pageName]) {
    const written = sizeInPaperName(name);
    if (written === null) continue;
    const fromList = !/\(\s*[\d.]+/.test(name);
    return { widthMm: written[0], heightMm: written[1], source: fromList ? 'standard-name' : 'name' };
  }
  if (shapesMm !== null && valid(shapesMm[0], shapesMm[1])) {
    const [w, h] = shapesMm;
    for (const [, sw, sh] of STANDARD) {
      if (w <= sw && h <= sh) return { widthMm: sw, heightMm: sh, source: 'extents' };
      if (h <= sw && w <= sh) return { widthMm: sh, heightMm: sw, source: 'extents' };
    }
    return { widthMm: 1189, heightMm: 841, source: 'extents' };
  }
  return { widthMm: 420, heightMm: 297, source: 'default' };
}
