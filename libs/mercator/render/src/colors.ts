import type { Color, Entity, Tables } from '@mintplayer/mercator-core';

/** The AutoCAD Color Index colours 1–9, which survey drawings use most; the rest come with the full table (Stage 1). */
const ACI: Record<number, [number, number, number]> = {
  1: [255, 0, 0],
  2: [255, 255, 0],
  3: [0, 255, 0],
  4: [0, 255, 255],
  5: [0, 0, 255],
  6: [255, 0, 255],
  7: [255, 255, 255],
  8: [128, 128, 128],
  9: [192, 192, 192],
};

/** An entity's colour as RGB: its own, else its layer's, else one derived from the layer's name so layers differ. */
export function resolveColor(entity: Entity, tables: Tables | undefined, background: 'dark' | 'light'): [number, number, number] {
  const own = toRgb(entity.color, background);
  if (own) return own;
  const layer = tables?.layers[entity.layer];
  const fromLayer = toRgb(layer?.color, background);
  if (fromLayer) return fromLayer;
  return hashColor(entity.layer);
}

function toRgb(color: Color | undefined, background: 'dark' | 'light'): [number, number, number] | null {
  if (!color) return null;
  if (color.rgb !== undefined) return [(color.rgb >> 16) & 255, (color.rgb >> 8) & 255, color.rgb & 255];
  if (color.aci !== undefined) {
    // ACI 7 is white on a dark background and black on a light one, as in AutoCAD.
    if (color.aci === 7) return background === 'dark' ? [255, 255, 255] : [0, 0, 0];
    return ACI[color.aci] ?? hashColor(String(color.aci));
  }
  return null;
}

function hashColor(name: string): [number, number, number] {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  const hue = ((h >>> 0) % 360) / 60;
  const x = 1 - Math.abs((hue % 2) - 1);
  const [r, g, b] = hue < 1 ? [1, x, 0] : hue < 2 ? [x, 1, 0] : hue < 3 ? [0, 1, x] : hue < 4 ? [0, x, 1] : hue < 5 ? [x, 0, 1] : [1, 0, x];
  return [Math.round(80 + r * 175), Math.round(80 + g * 175), Math.round(80 + b * 175)];
}
