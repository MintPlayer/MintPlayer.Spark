// gifenc ships no types: its declaration travels with this file, so every program that compiles it (the app's worker too) has it.
/// <reference path="./gifenc.d.ts" />
import { applyPalette, GIFEncoder, quantize } from 'gifenc';
import { delayOf } from './bytes.js';
import type { Rgba } from './png.js';

export interface GifOptions {
  /** Display time per frame in milliseconds (GIF keeps hundredths of a second): one value for all, or one per frame. */
  delayMs: number | readonly number[];
  /** How many times it plays; 0 is forever, 1 plays once and writes no loop block. */
  loops: number;
  /** Alpha under this (0 to 255) is cut out as transparent; at or over it the pixel is kept. */
  alphaThreshold: number;
  /** The colour semi-transparent pixels are blended onto, as `#rrggbb`: it is what soft edges look like in a GIF. */
  matte: string;
}

/**
 * Animated GIF through gifenc (MIT). GIF has one bit of transparency, so each pixel is either cut (alpha under the
 * threshold) or blended onto the matte colour and kept opaque. One palette for the whole animation (255 colours plus
 * the transparent entry) keeps colours from flickering between frames.
 */
export function encodeGif(frames: readonly Rgba[], options: GifOptions): Uint8Array {
  if (frames.length === 0) throw new Error('No frames.');
  const { width, height } = frames[0];
  if (frames.some(f => f.width !== width || f.height !== height)) throw new Error('Every frame needs the size of the first.');
  const matte = parseHex(options.matte);
  const prepared = frames.map(f => flatten(f, options.alphaThreshold, matte));

  // One palette from the opaque pixels of every frame together (every few frames when there are many). Cut pixels
  // stay out of the sample, or the transparent areas would spend palette entries on black.
  const step = Math.max(1, Math.ceil(prepared.length / 24));
  const sampled = prepared.filter((_, i) => i % step === 0);
  const opaque = sampled.reduce((n, p) => n + p.cut.length - p.cut.reduce((a, b) => a + b, 0), 0);
  const sample = new Uint8Array(Math.max(opaque, 1) * 4);
  let o = 0;
  for (const p of sampled) {
    for (let i = 0; i < p.cut.length; i++) {
      if (p.cut[i]) continue;
      sample.set(p.rgba.subarray(i * 4, i * 4 + 4), o);
      o += 4;
    }
  }
  const colors = quantize(sample, 255, { format: 'rgb565' });
  const transparentIndex = colors.length;
  const palette = [...colors, [0, 0, 0]];

  // gifenc: 0 loops forever, -1 writes no loop block, n adds n more plays.
  const repeat = options.loops <= 0 ? 0 : options.loops === 1 ? -1 : options.loops - 1;
  const gif = GIFEncoder();
  prepared.forEach((p, i) => {
    const index = applyPalette(p.rgba, colors, 'rgb565');
    for (let k = 0; k < p.cut.length; k++) if (p.cut[k]) index[k] = transparentIndex;
    gif.writeFrame(index, width, height, {
      palette,
      delay: delayOf(options.delayMs, i),
      repeat,
      transparent: true,
      transparentIndex,
      // Restore to background: a transparent pixel shows through to the page, not to the previous frame.
      dispose: 2,
    });
  });
  gif.finish();
  return gif.bytes();
}

function flatten(image: Rgba, threshold: number, matte: [number, number, number]): { rgba: Uint8Array; cut: Uint8Array } {
  const n = image.width * image.height;
  const rgba = new Uint8Array(n * 4);
  const cut = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const a = image.data[i * 4 + 3];
    if (a < threshold || a === 0) {
      cut[i] = 1;
      continue;
    }
    const k = a / 255;
    for (let c = 0; c < 3; c++) rgba[i * 4 + c] = Math.round(image.data[i * 4 + c] * k + matte[c] * (1 - k));
    rgba[i * 4 + 3] = 255;
  }
  return { rgba, cut };
}

/** `#rrggbb` as bytes; anything else is white. */
export function parseHex(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const v = m ? parseInt(m[1], 16) : 0xffffff;
  return [(v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
}
