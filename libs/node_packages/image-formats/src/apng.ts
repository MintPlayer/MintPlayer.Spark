import { concat, delayOf } from './bytes.js';
import { filterScanlines, ihdrChunk, PNG_SIGNATURE, pngChunk, zlibCompress, type Rgba } from './png.js';

export interface ApngOptions {
  /** Display time per frame in milliseconds: one value for every frame, or one per frame. */
  delayMs: number | readonly number[];
  /** How many times it plays; 0 is forever. */
  loops: number;
}

/**
 * Animated PNG: full-frame frames with full alpha. The first frame is the IDAT (what a reader without APNG support
 * shows); each later one is an fcTL + fdAT pair, and the sequence numbers run across fcTL and fdAT together. Every
 * frame replaces the canvas (dispose NONE, blend SOURCE), so transparent pixels stay transparent instead of piling up.
 */
export function encodeApng(frames: readonly Rgba[], options: ApngOptions): Uint8Array {
  if (frames.length === 0) throw new Error('No frames.');
  const { width, height } = frames[0];
  if (frames.some(f => f.width !== width || f.height !== height)) throw new Error('Every frame needs the size of the first.');
  const actl = new Uint8Array(8);
  new DataView(actl.buffer).setUint32(0, frames.length);
  new DataView(actl.buffer).setUint32(4, options.loops);
  const parts: Uint8Array[] = [PNG_SIGNATURE, ihdrChunk(width, height), pngChunk('acTL', actl)];
  let sequence = 0;
  frames.forEach((frame, i) => {
    const fctl = new Uint8Array(26);
    const view = new DataView(fctl.buffer);
    view.setUint32(0, sequence++);
    view.setUint32(4, width);
    view.setUint32(8, height);
    // The delay is a fraction of a second (numerator over denominator); milliseconds over 1000 fits 16 bits up to 65 s.
    view.setUint16(20, Math.min(65535, Math.max(0, Math.round(delayOf(options.delayMs, i)))));
    view.setUint16(22, 1000);
    fctl[24] = 0; // APNG_DISPOSE_OP_NONE
    fctl[25] = 0; // APNG_BLEND_OP_SOURCE
    parts.push(pngChunk('fcTL', fctl));
    const data = zlibCompress(filterScanlines(frame));
    if (i === 0) {
      parts.push(pngChunk('IDAT', data));
    } else {
      const fdat = new Uint8Array(4 + data.length);
      new DataView(fdat.buffer).setUint32(0, sequence++);
      fdat.set(data, 4);
      parts.push(pngChunk('fdAT', fdat));
    }
  });
  parts.push(pngChunk('IEND', new Uint8Array(0)));
  return concat(parts);
}
