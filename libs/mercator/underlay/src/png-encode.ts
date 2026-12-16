// Lossless PNG for what is not compressed yet (Stage 4 PRD D25): a BMP, or a TIFF with no compression, is written as PNG, in strips of
// about 1 MB of rows, through the browser's `CompressionStream`. Of the picture only one strip is in memory at a time, and the PNG is
// written as it is compressed. What is compressed already (JPEG, PNG, a compressed TIFF) is kept byte for byte and never comes here.
import { readerOf, readIfd, tiffPreamble, type ByteReader } from './image-header';

/** A picture as PNG wants it, row by row. */
export interface RawPicture {
  readonly width: number;
  readonly height: number;
  readonly bitDepth: 1 | 2 | 4 | 8 | 16;
  /** PNG's colour types: 0 gray, 2 RGB, 3 palette, 4 gray and alpha, 6 RGBA. */
  readonly colorType: 0 | 2 | 3 | 4 | 6;
  /** RGB triples, for colour type 3. */
  readonly palette?: Uint8Array;
  readonly dpi?: { readonly x: number; readonly y: number } | null;
  /** Bytes of one row, in PNG's layout (big-endian samples, rows padded to a whole byte). */
  readonly rowBytes: number;
  /** Rows `start` to `start + count - 1`, one after the other. */
  readRows(start: number, count: number): Promise<Uint8Array>;
}

export type RawPictureResult = { readonly ok: true; readonly picture: RawPicture } | { readonly ok: false; readonly reason: string };

// ---------------------------------------------------------------------------------------------------------------------------------
// PNG writing
// ---------------------------------------------------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

/** Paeth's predictor: the one of left, up and upper left nearest to left + up − upper left. */
function paeth(left: number, up: number, upLeft: number): number {
  const p = left + up - upLeft;
  const pa = Math.abs(p - left);
  const pb = Math.abs(p - up);
  const pc = Math.abs(p - upLeft);
  return pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
}

/**
 * The PNG filter of a row: the one of None, Sub, Up and Paeth with the smallest sum of absolute values (the first of equal ones);
 * plain None under 8 bits.
 *
 * The four sums are taken in one pass, without a call per byte: a picture of a few megapixels went through millions of them, and
 * with V8's coverage on (CI) a 900 × 700 picture took over 5 s instead of 80 ms. A byte's weight is its distance from zero as a
 * signed byte.
 */
function filterRow(row: Uint8Array, previous: Uint8Array | null, bpp: number, out: Uint8Array, at: number, filtering: boolean): void {
  const n = row.length;
  if (!filtering) {
    out[at] = 0;
    out.set(row, at + 1);
    return;
  }
  let none = 0;
  let sub = 0;
  let up = 0;
  let paethSum = 0;
  for (let i = 0; i < n; i++) {
    const x = row[i];
    const left = i >= bpp ? row[i - bpp] : 0;
    none += x < 128 ? x : 256 - x;
    let v = (x - left) & 0xff;
    sub += v < 128 ? v : 256 - v;
    if (previous) {
      const above = previous[i];
      const upLeft = i >= bpp ? previous[i - bpp] : 0;
      v = (x - above) & 0xff;
      up += v < 128 ? v : 256 - v;
      const p = left + above - upLeft;
      const pa = Math.abs(p - left);
      const pb = Math.abs(p - above);
      const pc = Math.abs(p - upLeft);
      v = (x - (pa <= pb && pa <= pc ? left : pb <= pc ? above : upLeft)) & 0xff;
      paethSum += v < 128 ? v : 256 - v;
    }
  }
  let best = 0;
  let bestSum = none;
  if (sub < bestSum) {
    best = 1;
    bestSum = sub;
  }
  if (previous && up < bestSum) {
    best = 2;
    bestSum = up;
  }
  if (previous && paethSum < bestSum) best = 4;
  out[at] = best;
  const o = at + 1;
  if (best === 0) out.set(row, o);
  else if (best === 1) for (let i = 0; i < n; i++) out[o + i] = (row[i] - (i >= bpp ? row[i - bpp] : 0)) & 0xff;
  else if (best === 2) for (let i = 0; i < n; i++) out[o + i] = (row[i] - previous![i]) & 0xff;
  else for (let i = 0; i < n; i++) out[o + i] = (row[i] - paeth(i >= bpp ? row[i - bpp] : 0, previous![i], i >= bpp ? previous![i - bpp] : 0)) & 0xff;
}

const channelsOf = (t: RawPicture['colorType']): number => (t === 0 || t === 3 ? 1 : t === 2 ? 3 : t === 4 ? 2 : 4);

/** The PNG file of a picture, as a stream of bytes. */
export function encodePng(picture: RawPicture, options: { readonly stripBytes?: number } = {}): ReadableStream<Uint8Array> {
  const bitsPerPixel = picture.bitDepth * channelsOf(picture.colorType);
  const bpp = Math.max(1, bitsPerPixel >> 3);
  const filtering = picture.bitDepth >= 8;
  const stripRows = Math.max(1, Math.floor((options.stripBytes ?? 1 << 20) / (picture.rowBytes + 1)));
  const IDAT_SIZE = 1 << 16;

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const header = new Uint8Array(13);
      const hv = new DataView(header.buffer);
      hv.setUint32(0, picture.width);
      hv.setUint32(4, picture.height);
      header[8] = picture.bitDepth;
      header[9] = picture.colorType;
      controller.enqueue(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      controller.enqueue(chunk('IHDR', header));
      if (picture.colorType === 3 && picture.palette) controller.enqueue(chunk('PLTE', picture.palette));
      if (picture.dpi && picture.dpi.x > 0 && picture.dpi.y > 0) {
        const phys = new Uint8Array(9);
        const pv = new DataView(phys.buffer);
        pv.setUint32(0, Math.round(picture.dpi.x / 0.0254));
        pv.setUint32(4, Math.round(picture.dpi.y / 0.0254));
        phys[8] = 1;
        controller.enqueue(chunk('pHYs', phys));
      }

      const compressor = new CompressionStream('deflate');
      const writer = compressor.writable.getWriter();
      // The compressed bytes go out as IDAT chunks of at most 64 KB while the writer is still being fed.
      const drain = (async () => {
        const reader = compressor.readable.getReader();
        let pending = new Uint8Array(0);
        for (;;) {
          const { value, done } = await reader.read();
          if (value) {
            const joined = new Uint8Array(pending.length + value.length);
            joined.set(pending);
            joined.set(value, pending.length);
            pending = joined;
            while (pending.length >= IDAT_SIZE) {
              controller.enqueue(chunk('IDAT', pending.slice(0, IDAT_SIZE)));
              pending = pending.slice(IDAT_SIZE);
            }
          }
          if (done) break;
        }
        if (pending.length > 0) controller.enqueue(chunk('IDAT', pending));
      })();

      let previous: Uint8Array | null = null;
      try {
        for (let start = 0; start < picture.height; start += stripRows) {
          const count = Math.min(stripRows, picture.height - start);
          const rows = await picture.readRows(start, count);
          if (rows.length < count * picture.rowBytes) throw new Error('The picture ended before its last row.');
          const out = new Uint8Array(count * (picture.rowBytes + 1));
          for (let r = 0; r < count; r++) {
            const row = rows.subarray(r * picture.rowBytes, (r + 1) * picture.rowBytes);
            filterRow(row, previous, bpp, out, r * (picture.rowBytes + 1), filtering);
            previous = row;
          }
          await writer.write(out);
          // `previous` points into `rows`, which stays alive only until the next strip is read.
          previous = previous ? previous.slice() : null;
        }
        await writer.close();
        await drain;
        controller.enqueue(chunk('IEND', new Uint8Array(0)));
        controller.close();
      } catch (error) {
        writer.abort(error).catch(() => undefined);
        controller.error(error);
      }
    },
  });
}

/** The whole PNG as a Blob (it holds the compressed picture, once). */
export const pngToBlob = (stream: ReadableStream<Uint8Array>): Promise<Blob> => new Response(stream, { headers: { 'content-type': 'image/png' } }).blob();

// ---------------------------------------------------------------------------------------------------------------------------------
// BMP
// ---------------------------------------------------------------------------------------------------------------------------------

async function bmpPicture(reader: ByteReader): Promise<RawPictureResult> {
  const head = new DataView((await reader.read(0, 138)).slice().buffer);
  if (head.byteLength < 30) return { ok: false, reason: 'The BMP has no header.' };
  const dataAt = head.getUint32(10, true);
  const size = head.getUint32(14, true);
  if (size < 40) return { ok: false, reason: 'An OS/2 BMP is not written as PNG.' };
  const width = head.getInt32(18, true);
  const signedHeight = head.getInt32(22, true);
  const height = Math.abs(signedHeight);
  const topDown = signedHeight < 0;
  const bits = head.getUint16(28, true);
  const method = head.getUint32(30, true);
  const colors = head.getUint32(46, true);
  const xppm = head.getInt32(38, true);
  const yppm = head.getInt32(42, true);
  if (method !== 0 && !(method === 3 && (bits === 32 || bits === 16))) return { ok: false, reason: 'The BMP is compressed or has bit fields.' };
  if (bits === 16) return { ok: false, reason: 'A 16-bit BMP is not written as PNG.' };
  if (![1, 4, 8, 24, 32].includes(bits)) return { ok: false, reason: `A ${bits}-bit BMP is not written as PNG.` };
  const rowStride = Math.ceil((width * bits) / 32) * 4;
  const dpi = xppm > 0 && yppm > 0 ? { x: xppm * 0.0254, y: yppm * 0.0254 } : null;
  // The pixel rows of a BMP run bottom to top, unless the height is negative.
  const fileRows = async (start: number, count: number): Promise<Uint8Array> => {
    const first = topDown ? start : height - start - count;
    const raw = await reader.read(dataAt + first * rowStride, count * rowStride);
    if (raw.length < count * rowStride) throw new Error('The BMP ends before its last row.');
    if (topDown) return raw;
    const flipped = new Uint8Array(raw.length);
    for (let r = 0; r < count; r++) flipped.set(raw.subarray((count - 1 - r) * rowStride, (count - r) * rowStride), r * rowStride);
    return flipped;
  };

  if (bits <= 8) {
    const used = colors > 0 ? colors : 1 << bits;
    const table = await reader.read(14 + size, used * 4);
    const palette = new Uint8Array(used * 3);
    for (let i = 0; i < used; i++) {
      palette[i * 3] = table[i * 4 + 2];
      palette[i * 3 + 1] = table[i * 4 + 1];
      palette[i * 3 + 2] = table[i * 4];
    }
    const rowBytes = Math.ceil((width * bits) / 8);
    return {
      ok: true,
      picture: {
        width,
        height,
        bitDepth: bits as 1 | 4 | 8,
        colorType: 3,
        palette,
        dpi,
        rowBytes,
        async readRows(start, count) {
          const raw = await fileRows(start, count);
          const out = new Uint8Array(count * rowBytes);
          for (let r = 0; r < count; r++) out.set(raw.subarray(r * rowStride, r * rowStride + rowBytes), r * rowBytes);
          return out;
        },
      },
    };
  }

  // 24 bits are B, G, R; 32 bits are B, G, R and a byte that BI_RGB leaves unused. Both come out as RGB.
  const rowBytes = width * 3;
  const step = bits / 8;
  return {
    ok: true,
    picture: {
      width,
      height,
      bitDepth: 8,
      colorType: 2,
      dpi,
      rowBytes,
      async readRows(start, count) {
        const raw = await fileRows(start, count);
        const out = new Uint8Array(count * rowBytes);
        for (let r = 0; r < count; r++) {
          let from = r * rowStride;
          let to = r * rowBytes;
          for (let x = 0; x < width; x++, from += step, to += 3) {
            out[to] = raw[from + 2];
            out[to + 1] = raw[from + 1];
            out[to + 2] = raw[from];
          }
        }
        return out;
      },
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// TIFF without compression
// ---------------------------------------------------------------------------------------------------------------------------------

const FULL_TAGS: ReadonlySet<number> = new Set([273, 279, 320]);

async function tiffPicture(reader: ByteReader): Promise<RawPictureResult> {
  const pre = await tiffPreamble(reader);
  if (!pre) return { ok: false, reason: 'Not a TIFF file.' };
  const ifd = await readIfd(reader, pre.first, pre.little, pre.big, FULL_TAGS);
  if (!ifd) return { ok: false, reason: 'The first TIFF directory cannot be read.' };
  const one = (tag: number, fallback?: number): number | undefined => ifd.entries.get(tag)?.values[0] ?? fallback;
  const width = one(256);
  const height = one(257);
  const bits = one(258, 1) as number;
  const samples = one(277, 1) as number;
  const photometric = one(262);
  if (!width || !height || photometric === undefined) return { ok: false, reason: 'The TIFF lacks its size or its colour model.' };
  if (one(259, 1) !== 1) return { ok: false, reason: 'The TIFF is compressed: it is kept as it is.' };
  if (ifd.entries.has(322)) return { ok: false, reason: 'A tiled TIFF is not written as PNG.' };
  if (one(284, 1) !== 1) return { ok: false, reason: 'A planar TIFF is not written as PNG.' };
  if (one(339, 1) !== 1) return { ok: false, reason: 'A TIFF with floating point or signed samples is not written as PNG.' };
  if (![1, 2, 4, 8, 16].includes(bits)) return { ok: false, reason: `A ${bits}-bit TIFF is not written as PNG.` };
  const offsets = ifd.entries.get(273)?.values;
  if (!offsets || offsets.length === 0) return { ok: false, reason: 'The TIFF has no strips.' };
  const rowsPerStrip = Math.min(one(278, height) as number, height);
  const rowBytes = Math.ceil((width * samples * bits) / 8);

  let colorType: RawPicture['colorType'];
  let palette: Uint8Array | undefined;
  if (photometric === 3) {
    if (samples !== 1 || bits > 8) return { ok: false, reason: 'The TIFF palette is not usable.' };
    const map = ifd.entries.get(320)?.values;
    const n = 1 << bits;
    if (!map || map.length < 3 * n) return { ok: false, reason: 'The TIFF has no colour map.' };
    palette = new Uint8Array(n * 3);
    for (let i = 0; i < n; i++) {
      palette[i * 3] = map[i] >> 8;
      palette[i * 3 + 1] = map[n + i] >> 8;
      palette[i * 3 + 2] = map[2 * n + i] >> 8;
    }
    colorType = 3;
  } else if (photometric === 0 || photometric === 1) {
    colorType = samples === 1 ? 0 : samples === 2 ? 4 : 0;
    if (samples > 2) return { ok: false, reason: 'A gray TIFF with more than one extra channel is not written as PNG.' };
  } else if (photometric === 2) {
    if (bits < 8) return { ok: false, reason: 'An RGB TIFF under 8 bits is not written as PNG.' };
    colorType = samples === 3 ? 2 : samples === 4 ? 6 : 2;
    if (samples !== 3 && samples !== 4) return { ok: false, reason: 'The TIFF RGB has an odd number of channels.' };
  } else {
    return { ok: false, reason: 'This TIFF colour model (CMYK, YCbCr, Lab) is not written as PNG.' };
  }
  if (bits < 8 && colorType === 4) return { ok: false, reason: 'A gray TIFF with alpha under 8 bits is not written as PNG.' };
  const invert = photometric === 0;
  const swap = bits === 16 && pre.little;
  const resolution = (() => {
    const x = ifd.entries.get(282)?.values[0];
    const y = ifd.entries.get(283)?.values[0];
    const unit = one(296, 2);
    if (!x || !y) return null;
    return unit === 2 ? { x, y } : unit === 3 ? { x: x * 2.54, y: y * 2.54 } : null;
  })();

  return {
    ok: true,
    picture: {
      width,
      height,
      bitDepth: bits as 1 | 2 | 4 | 8 | 16,
      colorType,
      palette,
      dpi: resolution,
      rowBytes,
      async readRows(start, count) {
        const out = new Uint8Array(count * rowBytes);
        let row = start;
        while (row < start + count) {
          const strip = Math.floor(row / rowsPerStrip);
          const inStrip = row - strip * rowsPerStrip;
          const take = Math.min(start + count - row, rowsPerStrip - inStrip);
          const bytes = await reader.read(offsets[strip] + inStrip * rowBytes, take * rowBytes);
          if (bytes.length < take * rowBytes) throw new Error('The TIFF ends before its last row.');
          out.set(bytes, (row - start) * rowBytes);
          row += take;
        }
        if (invert) for (let i = 0; i < out.length; i++) out[i] = ~out[i] & 0xff;
        if (swap) {
          for (let i = 0; i + 1 < out.length; i += 2) {
            const t = out[i];
            out[i] = out[i + 1];
            out[i + 1] = t;
          }
        }
        return out;
      },
    },
  };
}

/**
 * The raw rows of a BMP or of a TIFF with no compression, ready for `encodePng`. `ok: false` with a reason for anything else: a file
 * that is compressed already is kept as it is, and a kind that this does not write (tiled, planar, CMYK) is left to the caller.
 */
export async function rawPictureOf(source: Uint8Array | Blob): Promise<RawPictureResult> {
  const reader = readerOf(source);
  const magic = await reader.read(0, 4);
  if (magic[0] === 0x42 && magic[1] === 0x4d) return bmpPicture(reader);
  if ((magic[0] === 0x49 && magic[1] === 0x49) || (magic[0] === 0x4d && magic[1] === 0x4d)) return tiffPicture(reader);
  return { ok: false, reason: 'Only a BMP or an uncompressed TIFF is written as PNG.' };
}
