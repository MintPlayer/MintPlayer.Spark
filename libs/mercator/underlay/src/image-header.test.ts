import { ImageHeaderError, readImageHeader } from './image-header';

const bytes = (...parts: (number[] | string | Uint8Array)[]): Uint8Array => {
  const arrays = parts.map((p) => (typeof p === 'string' ? Uint8Array.from([...p].map((c) => c.charCodeAt(0))) : Uint8Array.from(p)));
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
  let at = 0;
  for (const a of arrays) {
    out.set(a, at);
    at += a.length;
  }
  return out;
};
const u16 = (n: number, little = false): number[] => (little ? [n & 255, n >> 8] : [n >> 8, n & 255]);
const u32 = (n: number, little = false): number[] => {
  const b = [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  return little ? b.reverse() : b;
};

interface Tag {
  readonly tag: number;
  readonly type: number;
  readonly count: number;
  /** The value, or the offset of a value that does not fit. */
  readonly value: number;
}

/** A little-endian classic TIFF with one directory (plus optional others) and a data block after it. */
function tiff(tags: readonly Tag[], extra: Uint8Array = new Uint8Array(0), directories = 1): Uint8Array {
  const header = bytes('II', u16(42, true), u32(8, true));
  const dirSize = 2 + tags.length * 12 + 4;
  const directory = (next: number): Uint8Array =>
    bytes(
      u16(tags.length, true),
      ...[...tags].sort((a, b) => a.tag - b.tag).map((t) => bytes(u16(t.tag, true), u16(t.type, true), u32(t.count, true), t.type === 3 && t.count === 1 ? [...u16(t.value, true), 0, 0] : u32(t.value, true))),
      u32(next, true),
    );
  const parts: Uint8Array[] = [header];
  for (let i = 0; i < directories; i++) parts.push(directory(i + 1 < directories ? 8 + (i + 1) * dirSize : 0));
  parts.push(extra);
  return bytes(...parts);
}

describe('readImageHeader', () => {
  it('reads a JPEG after a JFIF header and an EXIF block, with its dpi from EXIF', async () => {
    const exifIfd = bytes('MM', u16(42), u32(8), u16(3), [0x01, 0x1a, 0, 5, 0, 0, 0, 1], u32(50), [0x01, 0x1b, 0, 5, 0, 0, 0, 1], u32(58), [0x01, 0x28, 0, 3, 0, 0, 0, 1, 0, 2, 0, 0], u32(0), u32(300), u32(1), u32(300), u32(1));
    const app1 = bytes([0xff, 0xe1], u16(2 + 6 + exifIfd.length), 'Exif\0\0', exifIfd);
    const jfif = bytes([0xff, 0xe0], u16(16), 'JFIF\0', [1, 1], [0], u16(1), u16(1), [0, 0]);
    const sof = bytes([0xff, 0xc2], u16(17), [8], u16(3000), u16(4000), [3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
    const header = await readImageHeader(bytes([0xff, 0xd8], jfif, app1, sof, [0xff, 0xda]));
    expect(header).toMatchObject({ format: 'jpeg', width: 4000, height: 3000, bitsPerChannel: 8, channels: 3, progressive: true, oneBit: false });
    expect(header.dpi).toEqual({ x: 300, y: 300 });
  });

  it('reads the JFIF density when there is no EXIF, in dots per centimetre too', async () => {
    const jfif = bytes([0xff, 0xe0], u16(16), 'JFIF\0', [1, 1], [2], u16(118), u16(118), [0, 0]);
    const sof = bytes([0xff, 0xc0], u16(11), [8], u16(10), u16(20), [1, 1, 0x11, 0]);
    const header = await readImageHeader(bytes([0xff, 0xd8], jfif, sof));
    expect(header).toMatchObject({ format: 'jpeg', width: 20, height: 10, channels: 1, progressive: false });
    expect(header.dpi?.x).toBeCloseTo(299.72, 2);
  });

  it('reads a PNG with its pHYs, and a one-bit PNG', async () => {
    const ihdr = (w: number, h: number, depth: number, type: number): number[] => [...u32(13), ...[...'IHDR'].map((c) => c.charCodeAt(0)), ...u32(w), ...u32(h), depth, type, 0, 0, 0, 0, 0, 0, 0];
    const phys = [...u32(9), ...[...'pHYs'].map((c) => c.charCodeAt(0)), ...u32(11811), ...u32(11811), 1, 0, 0, 0, 0];
    const png = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], ihdr(640, 480, 1, 0), phys, [0, 0, 0, 0], 'IDAT');
    const header = await readImageHeader(png);
    expect(header).toMatchObject({ format: 'png', width: 640, height: 480, oneBit: true, bitsPerChannel: 1 });
    expect(header.dpi?.x).toBeCloseTo(300, 0);
    const plain = await readImageHeader(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], ihdr(5, 6, 8, 6)));
    expect(plain).toMatchObject({ width: 5, height: 6, channels: 4, oneBit: false, dpi: null });
  });

  it('reads the first directory of a TIFF: size, compression, one bit, resolution and the number of pages', async () => {
    // Data block starts after one directory of 9 tags: header 8 + (2 + 9*12 + 4) = 122.
    const dataAt = 8 + 2 + 9 * 12 + 4;
    const data = bytes(u32(300, true), u32(1, true), u32(300, true), u32(1, true));
    const file = tiff(
      [
        { tag: 256, type: 4, count: 1, value: 9000 },
        { tag: 257, type: 4, count: 1, value: 12000 },
        { tag: 258, type: 3, count: 1, value: 1 },
        { tag: 259, type: 3, count: 1, value: 4 },
        { tag: 262, type: 3, count: 1, value: 0 },
        { tag: 277, type: 3, count: 1, value: 1 },
        { tag: 282, type: 5, count: 1, value: dataAt },
        { tag: 283, type: 5, count: 1, value: dataAt + 8 },
        { tag: 296, type: 3, count: 1, value: 2 },
      ],
      data,
    );
    const header = await readImageHeader(file);
    expect(header).toMatchObject({ format: 'tiff', width: 9000, height: 12000, compression: 'ccitt-g4', oneBit: true, pages: 1, geoTagged: false, tiled: false });
    expect(header.dpi).toEqual({ x: 300, y: 300 });
  });

  it('flags a GeoTIFF and an uncompressed TIFF, and counts the pages', async () => {
    const file = tiff(
      [
        { tag: 256, type: 4, count: 1, value: 10 },
        { tag: 257, type: 4, count: 1, value: 10 },
        { tag: 258, type: 3, count: 1, value: 8 },
        { tag: 259, type: 3, count: 1, value: 1 },
        { tag: 277, type: 3, count: 1, value: 1 },
        { tag: 33550, type: 12, count: 3, value: 0 },
      ],
      new Uint8Array(32),
      2,
    );
    const header = await readImageHeader(file);
    expect(header).toMatchObject({ compression: 'none', geoTagged: true, pages: 2, oneBit: false });
  });

  it('reads the three kinds of WebP', async () => {
    const riff = (kind: string, body: number[]): Uint8Array => bytes('RIFF', u32(4 + body.length, true), 'WEBP', kind, u32(body.length - 0, true), body);
    const lossy = await readImageHeader(riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, ...u16(321, true), ...u16(123, true), 0, 0, 0, 0]));
    expect(lossy).toMatchObject({ format: 'webp', width: 321, height: 123, compression: 'webp-lossy' });
    const bits = (400 - 1) | ((250 - 1) << 14);
    const lossless = await readImageHeader(riff('VP8L', [0x2f, ...u32(bits, true), 0, 0, 0, 0, 0, 0, 0, 0]));
    expect(lossless).toMatchObject({ width: 400, height: 250, compression: 'webp-lossless' });
    const ext = await readImageHeader(riff('VP8X', [0x12, 0, 0, 0, ...[999 & 255, 999 >> 8, 0], ...[499 & 255, 499 >> 8, 0], 0, 0, 0, 0, 0, 0]));
    expect(ext).toMatchObject({ width: 1000, height: 500, animated: true });
  });

  it('reads a BMP with its resolution, and a negative height', async () => {
    const info = bytes(u32(40, true), u32(100, true), u32(-50 >>> 0, true), u16(1, true), u16(24, true), u32(0, true), u32(0, true), u32(11811, true), u32(11811, true), u32(0, true), u32(0, true));
    const header = await readImageHeader(bytes('BM', u32(0), u32(0), u32(54, true), info));
    expect(header).toMatchObject({ format: 'bmp', width: 100, height: 50, compression: 'none', bitsPerChannel: 8, channels: 3 });
    expect(header.dpi?.x).toBeCloseTo(300, 0);
  });

  it('reads a Blob in slices and refuses what it does not know', async () => {
    const file = tiff([
      { tag: 256, type: 4, count: 1, value: 7 },
      { tag: 257, type: 4, count: 1, value: 8 },
    ]);
    expect((await readImageHeader(new Blob([file.buffer as ArrayBuffer]))).width).toBe(7);
    await expect(readImageHeader(bytes('hello world, this is text'))).rejects.toBeInstanceOf(ImageHeaderError);
    await expect(readImageHeader(bytes([0xff, 0xd8, 0xff, 0xda, 0, 2]))).rejects.toBeInstanceOf(ImageHeaderError);
  });
});
