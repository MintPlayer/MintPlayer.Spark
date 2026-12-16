import { unzlibSync, zlibSync } from 'fflate';
import { concat } from './bytes.js';

/**
 * PNG writing with no canvas involved: RGBA in, bytes out. One deterministic encoder for ICO entries, PNG files and
 * APNG frames, so it runs the same in a worker, in Node and in tests. The compression is fflate's zlib.
 */

/** An image as plain pixels: RGBA, row-major, top-down, not premultiplied. */
export interface Rgba {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** The running CRC-32 register; finish it with `^ 0xffffffff`. */
export function crc32(bytes: Uint8Array, crc = 0xffffffff): number {
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return crc;
}

export const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function hasPngSignature(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((b, i) => bytes[i] === b);
}

/** A PNG chunk: length, type, data and the CRC over type and data (all big-endian). */
export function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, (crc32(out.subarray(4, 8 + data.length)) ^ 0xffffffff) >>> 0);
  return out;
}

export function zlibCompress(data: Uint8Array): Uint8Array {
  return zlibSync(data, { level: 9 });
}

/** The prediction a filter makes for one byte, from the byte to the left (a), above (b) and above-left (c). */
function predict(filter: number, a: number, b: number, c: number): number {
  switch (filter) {
    case 0: return 0;
    case 1: return a;
    case 2: return b;
    case 3: return (a + b) >> 1;
    default: {
      const p = a + b - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - b);
      const pc = Math.abs(p - c);
      return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    }
  }
}

/** Filtered scanlines: per row the filter (None, Sub, Up, Average, Paeth) with the smallest sum of magnitudes. */
export function filterScanlines(image: Rgba): Uint8Array {
  const stride = image.width * 4;
  const out = new Uint8Array((stride + 1) * image.height);
  for (let y = 0; y < image.height; y++) {
    const row = image.data.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? image.data.subarray((y - 1) * stride, y * stride) : null;
    const filtered = (filter: number, i: number): number => {
      const a = i >= 4 ? row[i - 4] : 0;
      const b = prev ? prev[i] : 0;
      const c = prev && i >= 4 ? prev[i - 4] : 0;
      return (row[i] - predict(filter, a, b, c)) & 0xff;
    };
    let best = 0;
    let bestScore = Infinity;
    for (let filter = 0; filter < 5; filter++) {
      let score = 0;
      for (let i = 0; i < stride && score < bestScore; i++) {
        const v = filtered(filter, i);
        score += v < 128 ? v : 256 - v;
      }
      if (score < bestScore) {
        bestScore = score;
        best = filter;
      }
    }
    const base = y * (stride + 1);
    out[base] = best;
    for (let i = 0; i < stride; i++) out[base + 1 + i] = filtered(best, i);
  }
  return out;
}

export function ihdrChunk(width: number, height: number): Uint8Array {
  const data = new Uint8Array(13);
  const view = new DataView(data.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  data[8] = 8; // bit depth
  data[9] = 6; // colour type: RGBA
  return pngChunk('IHDR', data);
}

export function encodePng(image: Rgba): Uint8Array {
  if (image.data.length !== image.width * image.height * 4) throw new Error('The pixel data does not match the size.');
  const idat = zlibCompress(filterScanlines(image));
  return concat([PNG_SIGNATURE, ihdrChunk(image.width, image.height), pngChunk('IDAT', idat), pngChunk('IEND', new Uint8Array(0))]);
}

/** Reads an 8-bit RGBA or RGB PNG (not interlaced): enough for ICO entries and for checking our own output. */
export function decodePng(bytes: Uint8Array): Rgba {
  if (!hasPngSignature(bytes)) throw new Error('Not a PNG image.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 6;
  const idat: Uint8Array[] = [];
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      colorType = data[9];
    }
    if (type === 'IDAT') idat.push(data);
    if (type === 'IEND') break;
    offset += 12 + length;
  }
  const channels = colorType === 2 ? 3 : 4;
  const raw = unzlibSync(concat(idat));
  const stride = width * channels;
  const out = new Uint8Array(width * height * 4);
  const prev = new Uint8Array(stride);
  const cur = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? cur[i - channels] : 0;
      const c = i >= channels ? prev[i - channels] : 0;
      cur[i] = (src[i] + predict(filter, a, prev[i], c)) & 0xff;
    }
    for (let x = 0; x < width; x++) {
      for (let k = 0; k < 3; k++) out[(y * width + x) * 4 + k] = cur[x * channels + k];
      out[(y * width + x) * 4 + 3] = channels === 4 ? cur[x * 4 + 3] : 255;
    }
    prev.set(cur);
  }
  return { width, height, data: out };
}
