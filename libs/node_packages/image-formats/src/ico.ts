import { concat, viewOf } from './bytes.js';
import { decodePng, encodePng, hasPngSignature, type Rgba } from './png.js';

/**
 * ICO and CUR files: a 6-byte ICONDIR, a 16-byte entry per image, then the images. An entry is a PNG (Vista and
 * later) or a classic DIB: a BITMAPINFOHEADER with the height doubled, bottom-up 32-bit BGRA rows, then a 1-bit AND
 * mask padded to 4 bytes per row. A CUR stores the hotspot where an ICO stores colour planes and bit count.
 * Each image chooses its own encoding, so one file can mix BMP for small sizes with PNG at 256.
 */

export interface Hotspot {
  x: number;
  y: number;
}

export interface IconEntry {
  /** 1 to 256 pixels each way. */
  image: Rgba;
  encoding: 'png' | 'bmp';
  /** CUR only: the hotspot in this image's pixels. */
  hotspot?: Hotspot;
}

export interface DecodedIconEntry {
  width: number;
  height: number;
  encoding: 'png' | 'bmp';
  /** Set for a CUR. */
  hotspot?: Hotspot;
  image: Rgba;
}

export interface DecodedIcon {
  kind: 'ico' | 'cur';
  entries: DecodedIconEntry[];
}

/** Alpha below this is transparent in the AND mask, which readers that ignore alpha (old shells) use. */
const MASK_ALPHA_THRESHOLD = 128;

/** The DIB form of an entry: header, XOR (BGRA) bitmap bottom-up, AND mask bottom-up. */
export function encodeDib(image: Rgba): Uint8Array {
  const { width, height, data } = image;
  const maskStride = Math.ceil(width / 32) * 4;
  const out = new Uint8Array(40 + width * height * 4 + maskStride * height);
  const view = new DataView(out.buffer);
  view.setUint32(0, 40, true);
  view.setInt32(4, width, true);
  // The height counts the XOR bitmap and the AND mask, hence doubled.
  view.setInt32(8, height * 2, true);
  view.setUint16(12, 1, true);
  view.setUint16(14, 32, true);
  view.setUint32(20, width * height * 4 + maskStride * height, true);
  let o = 40;
  for (let y = height - 1; y >= 0; y--) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      out[o++] = data[i + 2];
      out[o++] = data[i + 1];
      out[o++] = data[i];
      out[o++] = data[i + 3];
    }
  }
  // The AND mask: 1 = transparent.
  for (let y = height - 1; y >= 0; y--) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < MASK_ALPHA_THRESHOLD) out[o + (x >> 3)] |= 0x80 >> (x & 7);
    }
    o += maskStride;
  }
  return out;
}

/** Writes an ICO or CUR. Entries come out smallest first, as Windows expects; 256 is stored as 0. */
export function encodeIcon(entries: IconEntry[], kind: 'ico' | 'cur' = 'ico'): Uint8Array {
  if (entries.length === 0) throw new Error('An icon needs at least one image.');
  for (const e of entries) {
    const { width, height } = e.image;
    if (width < 1 || height < 1 || width > 256 || height > 256) throw new Error(`An icon image is 1 to 256 pixels each way, not ${width} x ${height}.`);
  }
  const sorted = [...entries].sort((a, b) => a.image.width - b.image.width || a.image.height - b.image.height);
  const images = sorted.map(e => (e.encoding === 'png' ? encodePng(e.image) : encodeDib(e.image)));
  const header = new Uint8Array(6 + 16 * sorted.length);
  const view = new DataView(header.buffer);
  view.setUint16(2, kind === 'ico' ? 1 : 2, true);
  view.setUint16(4, sorted.length, true);
  let offset = header.length;
  sorted.forEach((e, i) => {
    const o = 6 + 16 * i;
    header[o] = e.image.width === 256 ? 0 : e.image.width;
    header[o + 1] = e.image.height === 256 ? 0 : e.image.height;
    if (kind === 'ico') {
      view.setUint16(o + 4, 1, true);
      view.setUint16(o + 6, 32, true);
    } else {
      view.setUint16(o + 4, Math.round(e.hotspot?.x ?? 0), true);
      view.setUint16(o + 6, Math.round(e.hotspot?.y ?? 0), true);
    }
    view.setUint32(o + 8, images[i].length, true);
    view.setUint32(o + 12, offset, true);
    offset += images[i].length;
  });
  return concat([header, ...images]);
}

/** Reads an ICO or CUR: PNG entries and 32, 24, 8, 4 and 1-bit DIB entries. */
export function decodeIcon(bytes: Uint8Array): DecodedIcon {
  const view = viewOf(bytes);
  const type = view.getUint16(2, true);
  if (view.getUint16(0, true) !== 0 || (type !== 1 && type !== 2)) throw new Error('Not an ICO or CUR file.');
  const count = view.getUint16(4, true);
  const entries: DecodedIconEntry[] = [];
  for (let i = 0; i < count; i++) {
    const o = 6 + 16 * i;
    const size = view.getUint32(o + 8, true);
    const offset = view.getUint32(o + 12, true);
    const data = bytes.subarray(offset, offset + size);
    const isPng = hasPngSignature(data);
    const image = isPng ? decodePng(data) : decodeDib(data);
    entries.push({
      width: image.width,
      height: image.height,
      encoding: isPng ? 'png' : 'bmp',
      hotspot: type === 2 ? { x: view.getUint16(o + 4, true), y: view.getUint16(o + 6, true) } : undefined,
      image,
    });
  }
  return { kind: type === 1 ? 'ico' : 'cur', entries };
}

export function decodeDib(data: Uint8Array): Rgba {
  const view = viewOf(data);
  const headerSize = view.getUint32(0, true);
  const width = view.getInt32(4, true);
  const height = Math.abs(view.getInt32(8, true)) / 2;
  const bpp = view.getUint16(14, true);
  const colors = bpp <= 8 ? view.getUint32(32, true) || 1 << bpp : 0;
  const palette = headerSize;
  const pixels = palette + colors * 4;
  const stride = Math.ceil((width * bpp) / 32) * 4;
  const maskStride = Math.ceil(width / 32) * 4;
  const mask = pixels + stride * height;
  const out = new Uint8Array(width * height * 4);
  let anyAlpha = false;
  for (let y = 0; y < height; y++) {
    const row = pixels + (height - 1 - y) * stride;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 255;
      if (bpp === 32 || bpp === 24) {
        const p = row + x * (bpp / 8);
        b = data[p];
        g = data[p + 1];
        r = data[p + 2];
        if (bpp === 32) {
          a = data[p + 3];
          if (a) anyAlpha = true;
        }
      } else {
        const bit = x * bpp;
        const byte = data[row + (bit >> 3)];
        const index = (byte >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1);
        const c = palette + index * 4;
        b = data[c];
        g = data[c + 1];
        r = data[c + 2];
      }
      out[i] = r;
      out[i + 1] = g;
      out[i + 2] = b;
      out[i + 3] = a;
    }
  }
  // Without alpha in the colours, the AND mask says what is transparent.
  if (!anyAlpha && mask + maskStride * height <= data.length) {
    for (let y = 0; y < height; y++) {
      const row = mask + (height - 1 - y) * maskStride;
      for (let x = 0; x < width; x++) {
        if (data[row + (x >> 3)] & (0x80 >> (x & 7))) out[(y * width + x) * 4 + 3] = 0;
      }
    }
  } else if (bpp === 32 && !anyAlpha) {
    // A 32-bit bitmap whose alpha is all zero and which has no mask is an old one that never wrote alpha.
    for (let i = 3; i < out.length; i += 4) out[i] = 255;
  }
  return { width, height, data: out };
}
