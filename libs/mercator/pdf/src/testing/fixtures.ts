// Invented test data: a TrueType font built in code, a PNG encoder, a minimal JPEG header. No real font, plan or picture is used.

import { deflateSync } from 'node:zlib';

class Bytes {
  public readonly data: number[] = [];
  public u8(v: number): this {
    this.data.push(v & 0xff);
    return this;
  }
  public u16(v: number): this {
    return this.u8(v >> 8).u8(v);
  }
  public u32(v: number): this {
    return this.u16(Math.floor(v / 65536)).u16(v & 0xffff);
  }
  public bytes(values: ArrayLike<number>): this {
    for (let i = 0; i < values.length; i++) {
      this.u8(values[i] as number);
    }
    return this;
  }
  public pad4(): this {
    while (this.data.length % 4 !== 0) {
      this.u8(0);
    }
    return this;
  }
  public get length(): number {
    return this.data.length;
  }
  public toArray(): Uint8Array {
    return Uint8Array.from(this.data);
  }
}

type Contour = readonly (readonly [number, number])[];

/** A simple glyph from contours of on-curve points, with a hinting program of `instructions` bytes. */
function simpleGlyph(contours: readonly Contour[], instructions = 0): Uint8Array {
  const points = contours.flat();
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const b = new Bytes();
  b.u16(contours.length).u16(Math.min(...xs)).u16(Math.min(...ys)).u16(Math.max(...xs)).u16(Math.max(...ys));
  let end = -1;
  for (const c of contours) {
    end += c.length;
    b.u16(end);
  }
  b.u16(instructions);
  for (let i = 0; i < instructions; i++) {
    b.u8(0xb0);
  }
  for (let i = 0; i < points.length; i++) {
    b.u8(0x01);
  }
  let previous = 0;
  for (const x of xs) {
    b.u16(x - previous);
    previous = x;
  }
  previous = 0;
  for (const y of ys) {
    b.u16(y - previous);
    previous = y;
  }
  return b.pad4().toArray();
}

/** A composite glyph from two parts, with a hinting program after them. */
function compositeGlyph(first: number, second: number, dx: number, dy: number): Uint8Array {
  const b = new Bytes();
  b.u16(0xffff).u16(0).u16(0).u16(600).u16(800);
  // ARG_1_AND_2_ARE_WORDS | ARGS_ARE_XY_VALUES | MORE_COMPONENTS
  b.u16(0x0001 | 0x0002 | 0x0020).u16(first).u16(0).u16(0);
  // ... | WE_HAVE_INSTRUCTIONS on the last part
  b.u16(0x0001 | 0x0002 | 0x0100).u16(second).u16(dx).u16(dy);
  b.u16(3).u8(0xb0).u8(0xb0).u8(0xb0);
  return b.pad4().toArray();
}

export interface TestFontOptions {
  /** OS/2 fsType. Default 0 (installable). */
  readonly fsType?: number;
  /** Add glyphs up to this count (more empty-looking squares), to test ids kept far up. Default 40. */
  readonly glyphCount?: number;
  readonly postScriptName?: string;
  /** Which cmap subtables to write. Default both: format 4 for the BMP and format 12 for everything. */
  readonly cmapFormats?: 4 | 12 | 'both';
}

/**
 * The code points the test font maps, and the glyph ids it gives them:
 * space 1, A 2, B 3 (with a hole and hinting), e-acute 4 (composite of e and the accent), e 5, the accent 6, euro 7, a non-BMP 8.
 */
export const TEST_GLYPHS = {
  space: { codePoint: 0x20, gid: 1 },
  A: { codePoint: 0x41, gid: 2 },
  B: { codePoint: 0x42, gid: 3 },
  eAcute: { codePoint: 0xe9, gid: 4 },
  e: { codePoint: 0x65, gid: 5 },
  accent: { codePoint: 0xb4, gid: 6 },
  euro: { codePoint: 0x20ac, gid: 7 },
  smile: { codePoint: 0x1f600, gid: 8 },
} as const;

/** A TrueType font made in code: boxy letters, one composite, hinting programs, a format 4 and a format 12 cmap. */
export function buildTestFont(options: TestFontOptions = {}): Uint8Array {
  const glyphCount = options.glyphCount ?? 40;
  const box = (x: number, y: number, w: number, h: number): Contour => [
    [x, y],
    [x, y + h],
    [x + w, y + h],
    [x + w, y],
  ];
  const outlines: Uint8Array[] = [];
  outlines[0] = simpleGlyph([box(50, 0, 500, 700)]);
  outlines[1] = new Uint8Array(0);
  outlines[2] = simpleGlyph([
    [
      [0, 0],
      [300, 700],
      [600, 0],
    ],
  ]);
  outlines[3] = simpleGlyph([box(50, 0, 500, 700), box(200, 200, 200, 300)], 5);
  outlines[5] = simpleGlyph([box(50, 0, 450, 500)], 2);
  outlines[6] = simpleGlyph([
    [
      [100, 600],
      [250, 800],
      [300, 600],
    ],
  ]);
  outlines[4] = compositeGlyph(5, 6, 120, 0);
  outlines[7] = simpleGlyph([box(50, 100, 500, 400)]);
  outlines[8] = simpleGlyph([box(100, 100, 400, 400)]);
  for (let gid = 9; gid < glyphCount; gid++) {
    outlines[gid] = simpleGlyph([box(50 + gid, 0, 400, 500)]);
  }

  const glyf = new Bytes();
  const loca = new Bytes();
  for (let gid = 0; gid < glyphCount; gid++) {
    loca.u32(glyf.length);
    glyf.bytes(outlines[gid] as Uint8Array);
  }
  loca.u32(glyf.length);

  const numHMetrics = glyphCount - 4;
  const hmtx = new Bytes();
  for (let gid = 0; gid < glyphCount; gid++) {
    if (gid < numHMetrics) {
      hmtx.u16(gid === 1 ? 250 : 600 + gid).u16(50);
    } else {
      hmtx.u16(50);
    }
  }

  const head = new Bytes();
  head.u32(0x00010000).u32(0x00010000).u32(0).u32(0x5f0f3cf5).u16(0).u16(1000);
  head.u32(0).u32(0).u32(0).u32(0); // created, modified
  head.u16(0).u16(0).u16(1000).u16(800); // xMin yMin xMax yMax
  head.u16(0).u16(8).u16(2).u16(1).u16(0); // macStyle, lowestRecPPEM, fontDirectionHint, indexToLocFormat (long), glyphDataFormat

  const hhea = new Bytes();
  hhea.u32(0x00010000).u16(800).u16(0xff38).u16(0).u16(700).u16(0).u16(0).u16(0).u16(1).u16(0).u16(0);
  for (let i = 0; i < 4; i++) {
    hhea.u16(0);
  }
  hhea.u16(0).u16(numHMetrics);

  const maxp = new Bytes();
  maxp.u32(0x00010000).u16(glyphCount);
  for (let i = 0; i < 13; i++) {
    maxp.u16(0);
  }

  const os2 = new Bytes();
  os2.u16(2).u16(600).u16(400).u16(5).u16(options.fsType ?? 0);
  while (os2.length < 88) {
    os2.u8(0);
  }
  os2.u16(700); // sCapHeight at 88
  while (os2.length < 96) {
    os2.u8(0);
  }

  const post = new Bytes();
  post.u32(0x00030000).u32(0).u16(0).u16(0).u32(0);
  while (post.length < 32) {
    post.u8(0);
  }

  const nameText = options.postScriptName ?? 'TestSans-Regular';
  const nameBytes = new Bytes();
  for (const ch of nameText) {
    nameBytes.u16(ch.charCodeAt(0));
  }
  const name = new Bytes();
  name.u16(0).u16(1).u16(6 + 12).u16(3).u16(1).u16(0x409).u16(6).u16(nameBytes.length).u16(0).bytes(nameBytes.data);

  // cmap: format 4 for the BMP characters (sorted), format 12 for all of them
  const bmp = Object.values(TEST_GLYPHS)
    .filter((g) => g.codePoint <= 0xffff)
    .sort((a, b) => a.codePoint - b.codePoint);
  const segments = [...bmp.map((g) => ({ start: g.codePoint, end: g.codePoint, delta: (g.gid - g.codePoint) & 0xffff })), { start: 0xffff, end: 0xffff, delta: 1 }];
  const f4 = new Bytes();
  const segCount = segments.length;
  f4.u16(4).u16(16 + segCount * 8).u16(0).u16(segCount * 2).u16(0).u16(0).u16(0);
  for (const s of segments) {
    f4.u16(s.end);
  }
  f4.u16(0);
  for (const s of segments) {
    f4.u16(s.start);
  }
  for (const s of segments) {
    f4.u16(s.delta);
  }
  for (let i = 0; i < segCount; i++) {
    f4.u16(0);
  }
  const all = Object.values(TEST_GLYPHS).sort((a, b) => a.codePoint - b.codePoint);
  const f12 = new Bytes();
  f12.u16(12).u16(0).u32(16 + all.length * 12).u32(0).u32(all.length);
  for (const g of all) {
    f12.u32(g.codePoint).u32(g.codePoint).u32(g.gid);
  }
  const formats = options.cmapFormats ?? 'both';
  const cmap = new Bytes();
  if (formats === 'both') {
    cmap.u16(0).u16(2);
    cmap.u16(3).u16(1).u32(4 + 16);
    cmap.u16(3).u16(10).u32(4 + 16 + f4.length);
    cmap.bytes(f4.data).bytes(f12.data);
  } else {
    cmap.u16(0).u16(1);
    cmap.u16(3).u16(formats === 4 ? 1 : 10).u32(4 + 8);
    cmap.bytes(formats === 4 ? f4.data : f12.data);
  }

  return sfnt([
    ['OS/2', os2.toArray()],
    ['cmap', cmap.toArray()],
    ['glyf', glyf.toArray()],
    ['head', head.toArray()],
    ['hhea', hhea.toArray()],
    ['hmtx', hmtx.toArray()],
    ['loca', loca.toArray()],
    ['maxp', maxp.toArray()],
    ['name', name.toArray()],
    ['post', post.toArray()],
  ]);
}

function sfnt(tables: readonly (readonly [string, Uint8Array])[]): Uint8Array {
  const out = new Bytes();
  out.u32(0x00010000).u16(tables.length).u16(0).u16(0).u16(0);
  let at = 12 + tables.length * 16;
  for (const [tag, data] of tables) {
    for (const ch of tag) {
      out.u8(ch.charCodeAt(0));
    }
    out.u32(0).u32(at).u32(data.length);
    at += (data.length + 3) & ~3;
  }
  for (const [, data] of tables) {
    out.bytes(data).pad4();
  }
  return out.toArray();
}

// ------------------------------------------------------------------ PNG

const crcTable = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table.push(c >>> 0);
  }
  return table;
})();

function chunk(type: string, data: Uint8Array): number[] {
  const typeBytes = [...type].map((c) => c.charCodeAt(0));
  let crc = 0xffffffff;
  for (const b of [...typeBytes, ...data]) {
    crc = (crcTable[(crc ^ b) & 0xff] as number) ^ (crc >>> 8);
  }
  const out = new Bytes();
  out.u32(data.length).bytes(typeBytes).bytes(data).u32((crc ^ 0xffffffff) >>> 0);
  return out.data;
}

export interface TestPng {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly colourType: 0 | 2 | 3 | 4 | 6;
  /** The sample of channel `c` of pixel (x, y), within the depth. */
  readonly sample: (x: number, y: number, c: number) => number;
  readonly interlace?: boolean;
  readonly palette?: readonly (readonly [number, number, number])[];
  readonly transparency?: readonly number[];
  /** The row filter to use (0 to 4). Default 0. */
  readonly filter?: number;
}

/** Encodes a PNG. */
export function encodePng(png: TestPng): Uint8Array {
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[png.colourType];
  const bitsPerPixel = channels * png.depth;
  const bpp = Math.max(1, bitsPerPixel >> 3);
  const raw: number[] = [];
  const passes = png.interlace
    ? [
        [0, 0, 8, 8],
        [4, 0, 8, 8],
        [0, 4, 4, 8],
        [2, 0, 4, 4],
        [0, 2, 2, 4],
        [1, 0, 2, 2],
        [0, 1, 1, 2],
      ]
    : [[0, 0, 1, 1]];
  for (const [xs, ys, dx, dy] of passes as number[][]) {
    const pw = Math.ceil((png.width - (xs as number)) / (dx as number));
    const ph = Math.ceil((png.height - (ys as number)) / (dy as number));
    if (pw <= 0 || ph <= 0) {
      continue;
    }
    const rowBytes = Math.ceil((pw * bitsPerPixel) / 8);
    let previous = new Array<number>(rowBytes).fill(0);
    for (let row = 0; row < ph; row++) {
      const bytes = new Array<number>(rowBytes).fill(0);
      for (let px = 0; px < pw; px++) {
        const x = (xs as number) + px * (dx as number);
        const y = (ys as number) + row * (dy as number);
        for (let c = 0; c < channels; c++) {
          const value = png.sample(x, y, c);
          const bit = (px * channels + c) * png.depth;
          if (png.depth === 16) {
            bytes[bit >> 3] = value >> 8;
            bytes[(bit >> 3) + 1] = value & 0xff;
          } else if (png.depth === 8) {
            bytes[bit >> 3] = value;
          } else {
            bytes[bit >> 3] = (bytes[bit >> 3] as number) | (value << (8 - png.depth - (bit & 7)));
          }
        }
      }
      const filter = png.filter ?? 0;
      raw.push(filter);
      for (let i = 0; i < rowBytes; i++) {
        const left = i >= bpp ? (bytes[i - bpp] as number) : 0;
        const up = previous[i] as number;
        const upLeft = i >= bpp ? (previous[i - bpp] as number) : 0;
        let predicted = 0;
        if (filter === 1) {
          predicted = left;
        } else if (filter === 2) {
          predicted = up;
        } else if (filter === 3) {
          predicted = (left + up) >> 1;
        } else if (filter === 4) {
          const p = left + up - upLeft;
          const pa = Math.abs(p - left);
          const pb = Math.abs(p - up);
          const pc = Math.abs(p - upLeft);
          predicted = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        }
        raw.push(((bytes[i] as number) - predicted) & 0xff);
      }
      previous = bytes;
    }
  }
  const ihdr = new Bytes().u32(png.width).u32(png.height).u8(png.depth).u8(png.colourType).u8(0).u8(0).u8(png.interlace ? 1 : 0).toArray();
  const out: number[] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('IHDR', ihdr)];
  if (png.palette) {
    out.push(...chunk('PLTE', Uint8Array.from(png.palette.flat())));
  }
  if (png.transparency) {
    out.push(...chunk('tRNS', Uint8Array.from(png.transparency)));
  }
  const compressed = deflateSync(Uint8Array.from(raw));
  // Two IDAT chunks, as real encoders write many.
  const half = Math.ceil(compressed.length / 2);
  out.push(...chunk('IDAT', compressed.subarray(0, half)), ...chunk('IDAT', compressed.subarray(half)), ...chunk('IEND', new Uint8Array(0)));
  return Uint8Array.from(out);
}

/** Just the markers of a JPEG that matter to the writer: SOI, optional Adobe APP14, SOF0, SOS, EOI. Not decodable, but its header is real. */
export function jpegHeader(width: number, height: number, components: number, adobeTransform?: number, marker = 0xc0): Uint8Array {
  const b = new Bytes();
  b.u8(0xff).u8(0xd8);
  if (adobeTransform !== undefined) {
    b.u8(0xff).u8(0xee).u16(14).bytes([0x41, 0x64, 0x6f, 0x62, 0x65]).u16(100).u16(0).u16(0).u8(adobeTransform);
  }
  b.u8(0xff).u8(marker).u16(8 + components * 3).u8(8).u16(height).u16(width).u8(components);
  for (let i = 0; i < components; i++) {
    b.u8(i + 1).u8(0x11).u8(0);
  }
  b.u8(0xff).u8(0xda).u16(2).u8(0xff).u8(0xd9);
  return b.toArray();
}
