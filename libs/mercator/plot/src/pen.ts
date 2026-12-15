// What a pen table does to an object (annotation PRD D15): one function, so the plot and the screen's preview agree.

import { Color } from '@mintplayer/mercator-cad';
import type { Rgb } from '@mintplayer/mercator-render';
import type { PenStyle, PenTable } from './pen-table';

/** What the object has of its own, resolved by the drawing code: its colour and its weight in mm (0 is the thinnest). */
export interface ObjectLook {
  rgb: Rgb;
  weightMm: number;
}

/** What is drawn: colour, whether the weight is the pen's (absolute on paper) or the object's (which a view may scale), cap and join. */
export interface ResolvedPen {
  rgb: Rgb;
  weightMm: number;
  /** True when the pen sets the weight: it is then millimetres on paper, whatever the view's scale. */
  penWeight: boolean;
  cap: 'butt' | 'round' | 'square' | null;
  join: 'miter' | 'round' | 'bevel' | null;
  /** The plotter's line pattern index (0 to 30) when the pen overrides the object's; null otherwise. */
  linetype: number | null;
  /** Whether a solid fill is plotted: the pen's fill style is the object's or solid. */
  fills: boolean;
}

const grey = (rgb: Rgb): number => Math.round(0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]);

/**
 * The object through its plot style (`style` null: no table, the object as it is). The pen's colour replaces the object's;
 * greyscale turns the result to grey; screening lightens it towards white; a pen weight above 0 replaces the weight (a pen
 * weight is millimetres on paper); the pen's cap and join replace the object's.
 */
export function resolvePen(style: PenStyle | null, entity: ObjectLook): ResolvedPen {
  if (style === null) return { rgb: entity.rgb, weightMm: entity.weightMm, penWeight: false, cap: null, join: null, linetype: null, fills: true };
  let rgb: Rgb = style.color ?? entity.rgb;
  if (style.grayscale) {
    const g = grey(rgb);
    rgb = [g, g, g];
  }
  if (style.screening < 100) {
    const k = Math.max(0, style.screening) / 100;
    rgb = [Math.round(255 - (255 - rgb[0]) * k), Math.round(255 - (255 - rgb[1]) * k), Math.round(255 - (255 - rgb[2]) * k)];
  }
  const penWeight = style.weightMm > 0;
  return {
    rgb,
    weightMm: penWeight ? style.weightMm : entity.weightMm,
    penWeight,
    cap: style.end === 'butt' ? 'butt' : style.end === 'round' ? 'round' : style.end === 'square' ? 'square' : null,
    join: style.join === 'miter' ? 'miter' : style.join === 'round' ? 'round' : style.join === 'bevel' ? 'bevel' : null,
    linetype: style.linetype >= 0 && style.linetype <= 30 ? style.linetype : null,
    fills: style.fillStyle === 73 || style.fillStyle === 64,
  };
}

let palette: Map<number, number> | null = null;

/** The colour index whose RGB is `rgb`, else the nearest: how a colour dependent table finds its style for a resolved colour. */
export function colorIndexOf(rgb: Rgb): number {
  if (rgb[0] === 0 && rgb[1] === 0 && rgb[2] === 0) return 7;
  if (palette === null) {
    palette = new Map();
    for (let i = 1; i <= 255; i++) {
      const c = Color.fromIndex(i);
      const key = (c.rgbAt(0) << 16) | (c.rgbAt(1) << 8) | c.rgbAt(2);
      if (!palette.has(key)) palette.set(key, i);
    }
  }
  const exact = palette.get((rgb[0] << 16) | (rgb[1] << 8) | rgb[2]);
  if (exact !== undefined) return exact;
  let best = 7;
  let bestDistance = Infinity;
  for (const [key, index] of palette) {
    const d = ((key >> 16) - rgb[0]) ** 2 + (((key >> 8) & 255) - rgb[1]) ** 2 + ((key & 255) - rgb[2]) ** 2;
    if (d < bestDistance) {
      bestDistance = d;
      best = index;
    }
  }
  return best;
}

/** The style of a colour dependent table for a resolved colour; null for none (or a named table: names come with the entity). */
export function penStyleOf(table: PenTable | null, rgb: Rgb): PenStyle | null {
  if (table === null || table.kind !== 'ctb') return null;
  return table.styles[colorIndexOf(rgb) - 1] ?? null;
}
