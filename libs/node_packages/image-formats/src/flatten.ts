import { parseHex } from './gif.js';
import type { Rgba } from './png.js';

/** The image on a colour, `#rrggbb`, for a format without transparency: every pixel is opaque after it. */
export function flattenOnto({ width, height, data }: Rgba, colour: string): Rgba {
  const under = parseHex(colour);
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const k = data[i + 3] / 255;
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(data[i + c] * k + under[c] * (1 - k));
    out[i + 3] = 255;
  }
  return { width, height, data: out };
}
