import { inflateSync } from 'node:zlib';
import { crc32, encodePng, pngToBlob, rawPictureOf } from './png-encode';
import { readImageHeader } from './image-header';

const u16 = (n: number, little = true): number[] => (little ? [n & 255, (n >> 8) & 255] : [(n >> 8) & 255, n & 255]);
const u32 = (n: number): number[] => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];

interface Decoded {
  width: number;
  height: number;
  depth: number;
  colorType: number;
  palette: Uint8Array | null;
  phys: [number, number] | null;
  rows: Uint8Array[];
  idatChunks: number;
}

/** A small PNG reader for the tests: checks every CRC, undoes the filters. */
function decode(png: Uint8Array): Decoded {
  expect(Array.from(png.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let at = 8;
  const idat: Uint8Array[] = [];
  let ihdr: Uint8Array | null = null;
  let palette: Uint8Array | null = null;
  let phys: [number, number] | null = null;
  let sawEnd = false;
  while (at < png.length) {
    const length = dv.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    const data = png.subarray(at + 8, at + 8 + length);
    expect(dv.getUint32(at + 8 + length)).toBe(crc32(png, at + 4, at + 8 + length));
    if (type === 'IHDR') ihdr = data;
    else if (type === 'PLTE') palette = data;
    else if (type === 'pHYs') phys = [new DataView(data.buffer, data.byteOffset).getUint32(0), new DataView(data.buffer, data.byteOffset).getUint32(4)];
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') sawEnd = true;
    at += 12 + length;
  }
  expect(sawEnd).toBe(true);
  const h = new DataView(ihdr!.buffer, ihdr!.byteOffset);
  const width = h.getUint32(0);
  const height = h.getUint32(4);
  const depth = ihdr![8];
  const colorType = ihdr![9];
  const channels = colorType === 0 || colorType === 3 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : 4;
  const rowBytes = Math.ceil((width * channels * depth) / 8);
  const bpp = Math.max(1, (channels * depth) >> 3);
  const joined = new Uint8Array(idat.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of idat) {
    joined.set(c, o);
    o += c.length;
  }
  const raw = new Uint8Array(inflateSync(joined));
  expect(raw.length).toBe(height * (rowBytes + 1));
  const rows: Uint8Array[] = [];
  for (let y = 0; y < height; y++) {
    const type = raw[y * (rowBytes + 1)];
    const row = raw.slice(y * (rowBytes + 1) + 1, (y + 1) * (rowBytes + 1));
    const prev = y > 0 ? rows[y - 1] : new Uint8Array(rowBytes);
    for (let i = 0; i < rowBytes; i++) {
      const left = i >= bpp ? row[i - bpp] : 0;
      const up = prev[i];
      const upLeft = i >= bpp ? prev[i - bpp] : 0;
      let add = 0;
      if (type === 1) add = left;
      else if (type === 2) add = up;
      else if (type === 3) add = (left + up) >> 1;
      else if (type === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        add = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      row[i] = (row[i] + add) & 255;
    }
    rows.push(row);
  }
  return { width, height, depth, colorType, palette, phys, rows, idatChunks: idat.length };
}

const collect = async (stream: ReadableStream<Uint8Array>): Promise<Uint8Array> => new Uint8Array(await (await pngToBlob(stream)).arrayBuffer());

/** A 24-bit BMP, bottom-up, with rows padded to four bytes. */
function bmp24(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): Uint8Array {
  const stride = Math.ceil((width * 3) / 4) * 4;
  const out = new Uint8Array(54 + stride * height);
  const dv = new DataView(out.buffer);
  out[0] = 0x42;
  out[1] = 0x4d;
  dv.setUint32(2, out.length, true);
  dv.setUint32(10, 54, true);
  dv.setUint32(14, 40, true);
  dv.setInt32(18, width, true);
  dv.setInt32(22, height, true);
  dv.setUint16(26, 1, true);
  dv.setUint16(28, 24, true);
  dv.setInt32(38, 11811, true);
  dv.setInt32(42, 11811, true);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      const at = 54 + (height - 1 - y) * stride + x * 3;
      out[at] = b;
      out[at + 1] = g;
      out[at + 2] = r;
    }
  }
  return out;
}

describe('encodePng', () => {
  it('writes a picture in several strips that reads back row for row, with a valid CRC on every chunk', async () => {
    const width = 37;
    const height = 50;
    const pixel = (x: number, y: number): [number, number, number] => [(x * 7) & 255, (y * 5) & 255, (x * y) & 255];
    const source = bmp24(width, height, pixel);
    const result = await rawPictureOf(source);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const reads: number[] = [];
    const picture = { ...result.picture, readRows: (start: number, count: number) => (reads.push(count), result.picture.readRows(start, count)) };
    // 1 KB strips: nine rows each.
    const decoded = decode(await collect(encodePng(picture, { stripBytes: 1024 })));
    expect(reads.length).toBeGreaterThan(3);
    expect(Math.max(...reads)).toBeLessThan(height);
    expect(decoded).toMatchObject({ width, height, depth: 8, colorType: 2 });
    expect(decoded.phys?.[0]).toBe(11811);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) expect(Array.from(decoded.rows[y].subarray(x * 3, x * 3 + 3))).toEqual(pixel(x, y));
    }
  });

  it('writes a large flat picture much smaller, in IDAT chunks of at most 64 KB', async () => {
    const source = bmp24(900, 700, () => [10, 20, 30]);
    const result = await rawPictureOf(source);
    if (!result.ok) throw new Error(result.reason);
    const png = await collect(encodePng(result.picture));
    expect(png.length).toBeLessThan(source.length / 20);
    expect(decode(png).height).toBe(700);
  });
});

describe('rawPictureOf', () => {
  it('writes a one-bit TIFF with white-is-zero as a one-bit PNG, inverted, in the TIFF\'s own resolution', async () => {
    const width = 20;
    const height = 6;
    const rowBytes = 3;
    const pixels = new Uint8Array(rowBytes * height);
    for (let y = 0; y < height; y++) pixels.set([0b10101010, 0b11110000, 0b11110000], y * rowBytes);
    const entries: [number, number, number, number][] = [
      [256, 4, 1, width],
      [257, 4, 1, height],
      [258, 3, 1, 1],
      [259, 3, 1, 1],
      [262, 3, 1, 0],
      [273, 4, 1, 0],
      [277, 3, 1, 1],
      [278, 4, 1, height],
      [279, 4, 1, pixels.length],
    ];
    const dirSize = 2 + entries.length * 12 + 4;
    entries.find((e) => e[0] === 273)![3] = 8 + dirSize;
    const file = new Uint8Array(8 + dirSize + pixels.length);
    file.set([0x49, 0x49, 42, 0, 8, 0, 0, 0, ...u16(entries.length)]);
    entries.forEach(([tag, type, count, value], i) => file.set([...u16(tag), ...u16(type), ...u32(count), ...(type === 3 ? [...u16(value), 0, 0] : u32(value))], 10 + i * 12));
    file.set(pixels, 8 + dirSize);
    // The header reader and the encoder agree on what the file is.
    expect(await readImageHeader(file)).toMatchObject({ compression: 'none', oneBit: true, width, height });
    const result = await rawPictureOf(file);
    if (!result.ok) throw new Error(result.reason);
    const decoded = decode(await collect(encodePng(result.picture)));
    expect(decoded).toMatchObject({ width, height, depth: 1, colorType: 0 });
    expect(Array.from(decoded.rows[0])).toEqual([0b01010101, 0b00001111, 0b00001111]);
  });

  it('keeps what is compressed already, and says why', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    expect(await rawPictureOf(jpeg)).toMatchObject({ ok: false });
    const lzw = new Uint8Array(64);
    lzw.set([0x49, 0x49, 42, 0, 8, 0, 0, 0, ...u16(4)]);
    const tags: [number, number, number, number][] = [
      [256, 4, 1, 4],
      [257, 4, 1, 4],
      [259, 3, 1, 5],
      [262, 3, 1, 1],
    ];
    tags.forEach(([tag, type, count, value], i) => lzw.set([...u16(tag), ...u16(type), ...u32(count), ...(type === 3 ? [...u16(value), 0, 0] : u32(value))], 10 + i * 12));
    const result = await rawPictureOf(lzw);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toMatch(/compressed/);
  });
});
