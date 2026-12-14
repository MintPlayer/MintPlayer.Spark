// The size and kind of an image file, read from its header and nothing else (Stage 4 PRD D17: "its size is shown before it is added").
// No pixel is decoded. A Blob is read in small slices, so a 200 MB TIFF costs a few kilobytes of reading.

export type ImageFormat = 'jpeg' | 'png' | 'tiff' | 'webp' | 'bmp' | 'gif';

export interface ImageHeader {
  readonly format: ImageFormat;
  readonly width: number;
  readonly height: number;
  /** Dots per inch when the file says so. */
  readonly dpi: { readonly x: number; readonly y: number } | null;
  /** Bits per colour channel; null when it is not known (WebP). */
  readonly bitsPerChannel: number | null;
  readonly channels: number | null;
  /** The file has one bit per pixel (a black and white scan). */
  readonly oneBit: boolean;
  /** How the pixels are packed: 'none' means that the file holds raw pixels, so D25 stores it as PNG. */
  readonly compression: string;
  /** JPEG: progressive; PNG: interlaced. */
  readonly progressive: boolean;
  /** WebP and GIF: more than one frame; TIFF: `pages` below says how many. */
  readonly animated: boolean;
  /** TIFF: the number of pages (only the first is described); 1 for the rest. */
  readonly pages: number;
  /** TIFF: the first page has GeoTIFF tags. */
  readonly geoTagged: boolean;
  /** TIFF: the first page is made of tiles. */
  readonly tiled: boolean;
  /** TIFF: planar (one plane per channel) rather than interleaved; the lossless PNG encoder needs interleaved. */
  readonly planar: boolean;
}

export class ImageHeaderError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'ImageHeaderError';
  }
}

/** Random access to the bytes of a file. */
export interface ByteReader {
  readonly size: number;
  /** Fewer bytes than asked are given at the end of the file. */
  read(offset: number, length: number): Promise<Uint8Array>;
}

export function readerOf(source: Uint8Array | Blob): ByteReader {
  if (source instanceof Uint8Array) {
    return {
      size: source.length,
      read: async (offset, length) => source.subarray(Math.max(0, offset), Math.max(0, Math.min(source.length, offset + length))),
    };
  }
  return {
    size: source.size,
    read: async (offset, length) => new Uint8Array(await source.slice(Math.max(0, offset), Math.max(0, offset + length)).arrayBuffer()),
  };
}

const view = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const ascii = (bytes: Uint8Array, at: number, length: number): string => String.fromCharCode(...bytes.subarray(at, at + length));

const base = (format: ImageFormat, width: number, height: number): ImageHeader => ({
  format,
  width,
  height,
  dpi: null,
  bitsPerChannel: null,
  channels: null,
  oneBit: false,
  compression: 'unknown',
  progressive: false,
  animated: false,
  pages: 1,
  geoTagged: false,
  tiled: false,
  planar: false,
});

// ---------------------------------------------------------------------------------------------------------------------------------
// TIFF (also the EXIF block of a JPEG or WebP)
// ---------------------------------------------------------------------------------------------------------------------------------

const TIFF_COMPRESSION: Record<number, string> = {
  1: 'none',
  2: 'ccitt-rle',
  3: 'ccitt-g3',
  4: 'ccitt-g4',
  5: 'lzw',
  6: 'jpeg-old',
  7: 'jpeg',
  8: 'deflate',
  32771: 'none-word-aligned',
  32773: 'packbits',
  32946: 'deflate',
  34712: 'jpeg2000',
  34925: 'lzma',
  50000: 'zstd',
  50001: 'webp',
};

export interface TiffEntry {
  readonly tag: number;
  readonly type: number;
  readonly count: number;
  /** The values (the first 16, or all of a tag that was asked for in full) as numbers; rationals as numerator / denominator. */
  readonly values: number[];
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8, 17: 8, 18: 8 };

const NO_TAGS: ReadonlySet<number> = new Set();

export interface TiffIfd {
  readonly entries: Map<number, TiffEntry>;
  readonly next: number;
}

export async function readIfd(
  reader: ByteReader,
  offset: number,
  little: boolean,
  big: boolean,
  full: ReadonlySet<number> = NO_TAGS,
): Promise<TiffIfd | null> {
  const countSize = big ? 8 : 2;
  const entrySize = big ? 20 : 12;
  if (offset <= 0 || offset + countSize > reader.size) return null;
  const head = view(await reader.read(offset, countSize));
  const n = big ? Number(head.getBigUint64(0, little)) : head.getUint16(0, little);
  if (n > 4096) return null;
  const body = await reader.read(offset + countSize, n * entrySize + (big ? 8 : 4));
  if (body.length < n * entrySize) return null;
  const dv = view(body);
  const entries = new Map<number, TiffEntry>();
  const valueSlot = big ? 8 : 4;
  for (let i = 0; i < n; i++) {
    const at = i * entrySize;
    const tag = dv.getUint16(at, little);
    const type = dv.getUint16(at + 2, little);
    const count = big ? Number(dv.getBigUint64(at + 4, little)) : dv.getUint32(at + 4, little);
    const size = (TYPE_SIZE[type] ?? 1) * count;
    const slot = at + (big ? 12 : 8);
    let data: DataView;
    if (size <= valueSlot) {
      data = new DataView(body.buffer, body.byteOffset + slot, valueSlot);
    } else {
      const pointer = big ? Number(dv.getBigUint64(slot, little)) : dv.getUint32(slot, little);
      // Long arrays (strip offsets) are not needed; the first 16 values are enough.
      const wanted = full.has(tag) ? size : Math.min(size, (TYPE_SIZE[type] ?? 1) * 16);
      const raw = await reader.read(pointer, wanted);
      data = view(raw);
    }
    const values: number[] = [];
    const itemSize = TYPE_SIZE[type] ?? 1;
    for (let k = 0; k < (full.has(tag) ? count : Math.min(count, 16)) && (k + 1) * itemSize <= data.byteLength; k++) {
      const p = k * itemSize;
      switch (type) {
        case 1:
        case 2:
        case 7:
          values.push(data.getUint8(p));
          break;
        case 3:
          values.push(data.getUint16(p, little));
          break;
        case 4:
          values.push(data.getUint32(p, little));
          break;
        case 16:
          values.push(Number(data.getBigUint64(p, little)));
          break;
        case 5:
          values.push(data.getUint32(p, little) / (data.getUint32(p + 4, little) || 1));
          break;
        case 8:
          values.push(data.getInt16(p, little));
          break;
        case 9:
          values.push(data.getInt32(p, little));
          break;
        case 12:
          values.push(data.getFloat64(p, little));
          break;
        default:
          values.push(0);
      }
    }
    entries.set(tag, { tag, type, count, values });
  }
  const nextRaw = view(body.subarray(n * entrySize));
  const next = body.length >= n * entrySize + (big ? 8 : 4) ? (big ? Number(nextRaw.getBigUint64(0, little)) : nextRaw.getUint32(0, little)) : 0;
  return { entries, next };
}

/** The resolution of an IFD in dots per inch. */
function resolutionOf(ifd: TiffIfd): { x: number; y: number } | null {
  const x = ifd.entries.get(282)?.values[0];
  const y = ifd.entries.get(283)?.values[0];
  if (!x || !y || x <= 0 || y <= 0) return null;
  const unit = ifd.entries.get(296)?.values[0] ?? 2;
  if (unit === 2) return { x, y };
  if (unit === 3) return { x: x * 2.54, y: y * 2.54 };
  return null;
}

export async function tiffPreamble(reader: ByteReader): Promise<{ little: boolean; big: boolean; first: number } | null> {
  const head = await reader.read(0, 16);
  if (head.length < 8) return null;
  const little = head[0] === 0x49 && head[1] === 0x49;
  if (!little && !(head[0] === 0x4d && head[1] === 0x4d)) return null;
  const dv = view(head);
  const magic = dv.getUint16(2, little);
  if (magic === 42) return { little, big: false, first: dv.getUint32(4, little) };
  if (magic === 43 && head.length >= 16) return { little, big: true, first: Number(dv.getBigUint64(8, little)) };
  return null;
}

async function tiffHeader(reader: ByteReader): Promise<ImageHeader> {
  const pre = await tiffPreamble(reader);
  if (!pre) throw new ImageHeaderError('Not a TIFF file.');
  const ifd = await readIfd(reader, pre.first, pre.little, pre.big);
  if (!ifd) throw new ImageHeaderError('The first TIFF directory cannot be read.');
  const get = (tag: number): number | undefined => ifd.entries.get(tag)?.values[0];
  const width = get(256);
  const height = get(257);
  if (!width || !height) throw new ImageHeaderError('The TIFF has no size.');
  const samples = get(277) ?? 1;
  const bits = get(258) ?? 1;
  const compressionCode = get(259) ?? 1;
  let pages = 1;
  let next = ifd.next;
  while (next > 0 && pages < 256) {
    const more = await readIfd(reader, next, pre.little, pre.big);
    if (!more) break;
    pages++;
    next = more.next;
  }
  return {
    ...base('tiff', width, height),
    dpi: resolutionOf(ifd),
    bitsPerChannel: bits,
    channels: samples,
    oneBit: bits === 1 && samples === 1,
    compression: TIFF_COMPRESSION[compressionCode] ?? `unknown-${compressionCode}`,
    pages,
    geoTagged: ifd.entries.has(33550) || ifd.entries.has(33922) || ifd.entries.has(34264),
    tiled: ifd.entries.has(322),
    planar: get(284) === 2,
  };
}

/** The resolution in a bare TIFF block (the EXIF of a JPEG or a WebP). */
async function exifResolution(block: Uint8Array): Promise<{ x: number; y: number } | null> {
  try {
    const reader = readerOf(block);
    const pre = await tiffPreamble(reader);
    if (!pre || pre.big) return null;
    const ifd = await readIfd(reader, pre.first, pre.little, false);
    return ifd ? resolutionOf(ifd) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// JPEG
// ---------------------------------------------------------------------------------------------------------------------------------

async function jpegHeader(reader: ByteReader): Promise<ImageHeader> {
  let at = 2;
  let dpi: { x: number; y: number } | null = null;
  while (at + 4 <= reader.size) {
    const head = await reader.read(at, 4);
    if (head[0] !== 0xff) throw new ImageHeaderError('The JPEG has a broken marker.');
    const marker = head[1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    const length = (head[2] << 8) | head[3];
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      const body = await reader.read(at + 4, 6);
      const dv = view(body);
      const bits = body[0];
      const height = dv.getUint16(1);
      const width = dv.getUint16(3);
      const channels = body[5];
      const progressive = marker === 0xc2 || marker === 0xc6 || marker === 0xca || marker === 0xce;
      return {
        ...base('jpeg', width, height),
        dpi,
        bitsPerChannel: bits,
        channels,
        compression: marker === 0xc3 || marker === 0xc7 || marker === 0xcb || marker === 0xcf ? 'jpeg-lossless' : 'jpeg',
        progressive,
        oneBit: false,
      };
    }
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0xe0 && length >= 14 && !dpi) {
      const body = await reader.read(at + 4, 12);
      if (ascii(body, 0, 4) === 'JFIF') {
        const units = body[7];
        const dx = (body[8] << 8) | body[9];
        const dy = (body[10] << 8) | body[11];
        if (dx > 0 && dy > 0) {
          if (units === 1) dpi = { x: dx, y: dy };
          else if (units === 2) dpi = { x: dx * 2.54, y: dy * 2.54 };
        }
      }
    } else if (marker === 0xe1 && length >= 14) {
      const body = await reader.read(at + 4, Math.min(length - 2, 64 * 1024));
      if (ascii(body, 0, 4) === 'Exif') {
        // The EXIF block's own resolution is what cameras and scanners write; JFIF's density often says 1:1 only.
        const exif = await exifResolution(body.subarray(6));
        if (exif) dpi = exif;
      }
    }
    at += 2 + length;
  }
  throw new ImageHeaderError('The JPEG has no frame header.');
}

// ---------------------------------------------------------------------------------------------------------------------------------
// PNG, WebP, BMP, GIF
// ---------------------------------------------------------------------------------------------------------------------------------

async function pngHeader(reader: ByteReader): Promise<ImageHeader> {
  const head = await reader.read(8, 25);
  if (head.length < 25 || ascii(head, 4, 4) !== 'IHDR') throw new ImageHeaderError('The PNG has no header.');
  const dv = view(head);
  const width = dv.getUint32(8);
  const height = dv.getUint32(12);
  const depth = head[16];
  const colorType = head[17];
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : 4;
  let dpi: { x: number; y: number } | null = null;
  let at = 8 + 25;
  while (at + 8 <= reader.size) {
    const chunk = await reader.read(at, 8);
    const length = view(chunk).getUint32(0);
    const type = ascii(chunk, 4, 4);
    if (type === 'pHYs') {
      const body = view(await reader.read(at + 8, 9));
      if (body.getUint8(8) === 1) dpi = { x: body.getUint32(0) * 0.0254, y: body.getUint32(4) * 0.0254 };
      break;
    }
    if (type === 'IDAT' || type === 'IEND') break;
    at += 12 + length;
  }
  return {
    ...base('png', width, height),
    dpi,
    bitsPerChannel: depth,
    channels,
    oneBit: depth === 1 && (colorType === 0 || colorType === 3),
    compression: 'deflate',
    progressive: head[20] === 1,
  };
}

async function webpHeader(reader: ByteReader): Promise<ImageHeader> {
  const head = await reader.read(0, 64);
  if (head.length < 30 || ascii(head, 0, 4) !== 'RIFF' || ascii(head, 8, 4) !== 'WEBP') throw new ImageHeaderError('Not a WebP file.');
  const kind = ascii(head, 12, 4);
  const dv = view(head);
  let dpi: { x: number; y: number } | null = null;
  if (kind === 'VP8 ') {
    if (head[23] !== 0x9d || head[24] !== 0x01 || head[25] !== 0x2a) throw new ImageHeaderError('The WebP has no frame header.');
    return { ...base('webp', dv.getUint16(26, true) & 0x3fff, dv.getUint16(28, true) & 0x3fff), compression: 'webp-lossy', bitsPerChannel: 8, channels: 3 };
  }
  if (kind === 'VP8L') {
    if (head[20] !== 0x2f) throw new ImageHeaderError('The WebP has no frame header.');
    const bits = dv.getUint32(21, true);
    return {
      ...base('webp', (bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1),
      compression: 'webp-lossless',
      bitsPerChannel: 8,
      channels: (bits >>> 28) & 1 ? 4 : 3,
    };
  }
  if (kind === 'VP8X') {
    const flags = head[20];
    const width = (head[24] | (head[25] << 8) | (head[26] << 16)) + 1;
    const height = (head[27] | (head[28] << 8) | (head[29] << 16)) + 1;
    // Look for an EXIF chunk for the resolution, and the kind of the picture's own chunk.
    // After the 12-byte RIFF header and the 18 bytes of the VP8X chunk.
    let at = 30;
    let compression = 'webp';
    while (at + 8 <= reader.size) {
      const chunk = await reader.read(at, 8);
      const type = ascii(chunk, 0, 4);
      const length = view(chunk).getUint32(4, true);
      if (type === 'EXIF') {
        const body = await reader.read(at + 8, Math.min(length, 64 * 1024));
        dpi = await exifResolution(body.length > 6 && ascii(body, 0, 4) === 'Exif' ? body.subarray(6) : body);
      } else if (type === 'VP8 ') {
        compression = 'webp-lossy';
      } else if (type === 'VP8L') {
        compression = 'webp-lossless';
      }
      at += 8 + length + (length & 1);
    }
    return { ...base('webp', width, height), dpi, animated: (flags & 0x02) !== 0, compression, bitsPerChannel: 8, channels: flags & 0x10 ? 4 : 3 };
  }
  throw new ImageHeaderError('The WebP has an unknown kind.');
}

async function bmpHeader(reader: ByteReader): Promise<ImageHeader> {
  const head = await reader.read(0, 54);
  if (head.length < 26) throw new ImageHeaderError('The BMP has no header.');
  const dv = view(head);
  const size = dv.getUint32(14, true);
  if (size === 12) {
    return { ...base('bmp', dv.getUint16(18, true), dv.getUint16(20, true)), bitsPerChannel: dv.getUint16(24, true), compression: 'none' };
  }
  const width = dv.getInt32(18, true);
  const height = Math.abs(dv.getInt32(22, true));
  const bits = dv.getUint16(28, true);
  const method = dv.getUint32(30, true);
  const xppm = head.length >= 42 ? dv.getInt32(38, true) : 0;
  const yppm = head.length >= 46 ? dv.getInt32(42, true) : 0;
  return {
    ...base('bmp', width, height),
    dpi: xppm > 0 && yppm > 0 ? { x: xppm * 0.0254, y: yppm * 0.0254 } : null,
    bitsPerChannel: bits <= 8 ? bits : 8,
    channels: bits <= 8 ? 1 : bits === 32 ? 4 : 3,
    oneBit: bits === 1,
    compression: method === 0 || method === 3 ? 'none' : method === 1 || method === 2 ? 'rle' : method === 4 ? 'jpeg' : method === 5 ? 'png' : `unknown-${method}`,
  };
}

async function gifHeader(reader: ByteReader): Promise<ImageHeader> {
  const head = await reader.read(0, 13);
  if (head.length < 10) throw new ImageHeaderError('The GIF has no header.');
  const dv = view(head);
  return { ...base('gif', dv.getUint16(6, true), dv.getUint16(8, true)), compression: 'lzw', bitsPerChannel: 8, channels: 1 };
}

/** Reads the header of an image file; throws `ImageHeaderError` for a file that is none of the kinds. */
export async function readImageHeader(source: Uint8Array | Blob | ByteReader): Promise<ImageHeader> {
  const reader = source instanceof Uint8Array || (typeof Blob !== 'undefined' && source instanceof Blob) ? readerOf(source) : source;
  const magic = await reader.read(0, 12);
  if (magic[0] === 0xff && magic[1] === 0xd8) return jpegHeader(reader);
  if (magic[0] === 0x89 && ascii(magic, 1, 3) === 'PNG') return pngHeader(reader);
  if (ascii(magic, 0, 4) === 'RIFF' && ascii(magic, 8, 4) === 'WEBP') return webpHeader(reader);
  if ((magic[0] === 0x49 && magic[1] === 0x49) || (magic[0] === 0x4d && magic[1] === 0x4d)) return tiffHeader(reader);
  if (magic[0] === 0x42 && magic[1] === 0x4d) return bmpHeader(reader);
  if (ascii(magic, 0, 3) === 'GIF') return gifHeader(reader);
  throw new ImageHeaderError('This is not an image kind that Mercator knows.');
}
