// Brightness, contrast and the transparent colour of a picture (D15). A PDF has no brightness or contrast for an image, so the pixels are
// changed: a PNG of 1 or 8 bits per channel, not interlaced, is decoded, adjusted and given to the PDF as raw pixels. A JPEG, or a PNG of
// another kind, goes in as it is and the plot says so (note `image-adjust-skipped`). Fade is not here: it is an opacity of the drawing.

import type { ImageInput } from '@mintplayer/mercator-pdf';
import type { DecodedPixels } from './types';

export interface ImageAdjust {
  /** 0 to 100, 50 is as the file is. */
  brightness: number;
  /** 0 to 100, 50 is as the file is. */
  contrast: number;
  /** The picture's white is see-through (the "transparency is on" flag, which AutoCAD offers for bitonal pictures only: a colour picture keeps its own alpha). */
  transparentWhite: boolean;
}

export const adjustsAnything = (a: ImageAdjust): boolean => a.brightness !== 50 || a.contrast !== 50 || a.transparentWhite;

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const paeth = (a: number, b: number, c: number): number => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** The levels a pixel value is mapped through: contrast turns it about the middle grey, brightness moves it. */
export function levels(adjust: ImageAdjust): Uint8Array {
  const c = Math.min(100, Math.max(0, adjust.contrast));
  const k = c <= 50 ? c / 50 : 1 + ((c - 50) / 50) * 3;
  const offset = ((Math.min(100, Math.max(0, adjust.brightness)) - 50) / 50) * 128;
  const table = new Uint8Array(256);
  for (let v = 0; v < 256; v++) table[v] = Math.min(255, Math.max(0, Math.round((v - 128) * k + 128 + offset)));
  return table;
}

/** The adjusted picture, or null when this kind of file cannot be adjusted here. */
export async function adjustImage(input: ImageInput, adjust: ImageAdjust, pixels?: (input: ImageInput) => Promise<DecodedPixels | null>): Promise<ImageInput | null> {
  const own = input.kind === 'png' ? await adjustPng(input.data, adjust) : null;
  if (own !== null || pixels === undefined) return own;
  const decoded = await pixels(input);
  if (decoded === null || decoded.rgba.length < decoded.width * decoded.height * 4) return null;
  const table = levels(adjust);
  // A black and white scan is two-toned: only then is its white see-through (the file's header says one bit per pixel for a PNG, as readImageHeader reads it).
  const seeThrough = adjust.transparentWhite && isTwoToned(decoded.rgba);
  const out = new Uint8Array(decoded.width * decoded.height * 4);
  for (let i = 0; i < out.length; i += 4) {
    const r = decoded.rgba[i];
    const g = decoded.rgba[i + 1];
    const b = decoded.rgba[i + 2];
    out[i] = table[r];
    out[i + 1] = table[g];
    out[i + 2] = table[b];
    out[i + 3] = seeThrough && r > 250 && g > 250 && b > 250 ? 0 : decoded.rgba[i + 3];
  }
  return { kind: 'raw', width: decoded.width, height: decoded.height, format: 'rgba', data: out };
}

/** Whether every pixel is black or white: a bitonal scan that a decoder gave as colour. */
export function isTwoToned(rgba: Uint8Array): boolean {
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const [r, g, b] = [rgba[i], rgba[i + 1], rgba[i + 2]];
    if (r !== g || g !== b || (r > 5 && r < 250)) return false;
  }
  return true;
}

async function adjustPng(d: Uint8Array, adjust: ImageAdjust): Promise<ImageInput | null> {
  if (d.length < 33 || d[0] !== 137 || d[1] !== 80) return null;
  const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
  let pos = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let type = 0;
  let interlace = 0;
  const idat: Uint8Array[] = [];
  let palette: Uint8Array | null = null;
  while (pos + 8 <= d.length) {
    const length = view.getUint32(pos);
    const name = String.fromCharCode(d[pos + 4], d[pos + 5], d[pos + 6], d[pos + 7]);
    const body = d.subarray(pos + 8, pos + 8 + length);
    if (name === 'IHDR') {
      width = view.getUint32(pos + 8);
      height = view.getUint32(pos + 12);
      depth = d[pos + 16];
      type = d[pos + 17];
      interlace = d[pos + 20];
    } else if (name === 'PLTE') palette = body;
    else if (name === 'IDAT') idat.push(body);
    else if (name === 'IEND') break;
    pos += 12 + length;
  }
  if (interlace !== 0 || !(depth === 8 || (depth === 1 && (type === 0 || type === 3))) || ![0, 2, 3, 6].includes(type)) return null;
  if (type === 3 && palette === null) return null;
  let total = 0;
  for (const part of idat) total += part.length;
  const joined = new Uint8Array(total);
  let at = 0;
  for (const part of idat) {
    joined.set(part, at);
    at += part.length;
  }
  const raw = await inflate(joined);
  const channels = type === 0 || type === 3 ? 1 : type === 2 ? 3 : 4;
  const bits = channels * depth;
  const stride = Math.ceil((width * bits) / 8);
  const bpp = Math.max(1, bits >> 3);
  if (raw.length < height * (stride + 1)) return null;
  const rows = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= bpp ? rows[dst + x - bpp] : 0;
      const up = y > 0 ? rows[dst - stride + x] : 0;
      const upLeft = y > 0 && x >= bpp ? rows[dst - stride + x - bpp] : 0;
      const v = raw[src + x];
      rows[dst + x] = (filter === 0 ? v : filter === 1 ? v + left : filter === 2 ? v + up : filter === 3 ? v + ((left + up) >> 1) : v + paeth(left, up, upLeft)) & 255;
    }
  }
  const table = levels(adjust);
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r: number;
      let g: number;
      let b: number;
      let a = 255;
      const o = (y * width + x) * 4;
      if (depth === 1) {
        const bit = (rows[y * stride + (x >> 3)] >> (7 - (x & 7))) & 1;
        if (type === 3) {
          r = palette![bit * 3];
          g = palette![bit * 3 + 1];
          b = palette![bit * 3 + 2];
        } else r = g = b = bit * 255;
      } else {
        const i = y * stride + x * channels;
        if (type === 0) r = g = b = rows[i];
        else if (type === 3) {
          r = palette![rows[i] * 3];
          g = palette![rows[i] * 3 + 1];
          b = palette![rows[i] * 3 + 2];
        } else {
          r = rows[i];
          g = rows[i + 1];
          b = rows[i + 2];
          if (type === 6) a = rows[i + 3];
        }
      }
      if (adjust.transparentWhite && depth === 1 && r > 250 && g > 250 && b > 250) a = 0;
      out[o] = table[r];
      out[o + 1] = table[g];
      out[o + 2] = table[b];
      out[o + 3] = a;
    }
  }
  return { kind: 'raw', width, height, format: 'rgba', data: out };
}
