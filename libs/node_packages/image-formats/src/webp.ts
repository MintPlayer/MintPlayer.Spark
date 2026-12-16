import { concat, delayOf, fourcc, readRiffChunks, riffChunk, riffFile } from './bytes.js';
import type { Rgba } from './png.js';

/**
 * Encodes one image as a still WebP with full alpha. The app passes the browser's own encoder where it has one
 * (`canvas.convertToBlob({ type: 'image/webp' })`, lossless) and the WebAssembly one (`createWasmWebpEncoder`) where it
 * has not, which is Safari's canvas.
 */
export type WebpStillEncoder = (image: Rgba) => Promise<Uint8Array>;

export interface AnimatedWebpOptions {
  /** Display time per frame in milliseconds: one value for every frame, or one per frame. */
  delayMs: number | readonly number[];
  /** How many times it plays; 0 is forever. */
  loops: number;
}

/** Encodes every frame with the given encoder, one after the other, then muxes them into an animated WebP. */
export async function encodeAnimatedWebp(frames: readonly Rgba[], encoder: WebpStillEncoder, options: AnimatedWebpOptions): Promise<Uint8Array> {
  if (frames.length === 0) throw new Error('No frames.');
  const { width, height } = frames[0];
  if (frames.some(f => f.width !== width || f.height !== height)) throw new Error('Every frame needs the size of the first.');
  const stills: Uint8Array[] = [];
  // In turn, not together: a WebAssembly encoder has one heap, and a canvas encoder holds a bitmap per call.
  for (const frame of frames) stills.push(await encoder(frame));
  return muxAnimatedWebp(stills, { width, height, ...options });
}

/**
 * Muxes still WebP frames into an animation: `VP8X` with the animation and alpha flags, `ANIM` (background, loops) and
 * one `ANMF` per frame wrapping that still's `ALPH`/`VP8 `/`VP8L` chunks. Every frame replaces the canvas (blend off,
 * dispose none), so a transparent pixel stays transparent.
 */
export function muxAnimatedWebp(stills: readonly Uint8Array[], options: AnimatedWebpOptions & { width: number; height: number }): Uint8Array {
  const { width, height } = options;
  if (width < 1 || height < 1 || width > 1 << 24 || height > 1 << 24) throw new Error('A WebP is 1 to 16777216 pixels each way.');
  const vp8x = new Uint8Array(10);
  vp8x[0] = 0x10 | 0x02; // alpha | animation
  put24(vp8x, 4, width - 1);
  put24(vp8x, 7, height - 1);
  const anim = new Uint8Array(6);
  // The background colour stays 0, transparent; then the loop count.
  new DataView(anim.buffer).setUint16(4, options.loops, true);
  const frames = stills.map((still, i) => {
    const header = new Uint8Array(16);
    put24(header, 0, 0); // x / 2
    put24(header, 3, 0); // y / 2
    put24(header, 6, width - 1);
    put24(header, 9, height - 1);
    put24(header, 12, Math.max(1, Math.round(delayOf(options.delayMs, i))));
    header[15] = 0x02; // bit 1: do not blend; bit 0 (dispose to background) stays off
    return riffChunk('ANMF', concat([header, imageChunks(still)]));
  });
  return riffFile('WEBP', [riffChunk('VP8X', vp8x), riffChunk('ANIM', anim), ...frames]);
}

/** The `ALPH`, `VP8 ` and `VP8L` chunks of a still WebP, as they appear in it (with headers and padding). */
export function imageChunks(webp: Uint8Array): Uint8Array {
  if (!isWebp(webp)) throw new Error('Not a WebP image.');
  const keep = new Set(['ALPH', 'VP8 ', 'VP8L']);
  const parts: Uint8Array[] = [];
  for (const chunk of readRiffChunks(webp, 12)) {
    if (keep.has(chunk.id)) parts.push(riffChunk(chunk.id, chunk.data));
  }
  return concat(parts);
}

export function isWebp(bytes: Uint8Array): boolean {
  const riffTag = fourcc('RIFF');
  const webpTag = fourcc('WEBP');
  return bytes.length > 12 && riffTag.every((b, i) => bytes[i] === b) && webpTag.every((b, i) => bytes[8 + i] === b);
}

function put24(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >> 8) & 0xff;
  target[offset + 2] = (value >> 16) & 0xff;
}
