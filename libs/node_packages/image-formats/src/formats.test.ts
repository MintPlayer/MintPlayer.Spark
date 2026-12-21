import { unzipSync } from 'fflate';
import { decodeAni, decodeDib, decodeIcon, encodeAni, encodeApng, encodeBmp, encodeDib, encodeGif, encodeIcon, encodePng, decodePng, crc32, flattenOnto, zipFiles, type Rgba } from './index.js';

/** A small image with every alpha class: opaque red, half-transparent green, transparent, opaque blue. */
function sample(width = 3, height = 2): Rgba {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const kind = i % 4;
    data.set(kind === 0 ? [255, 0, 0, 255] : kind === 1 ? [0, 255, 0, 128] : kind === 2 ? [0, 0, 0, 0] : [0, 0, 255, 255], i * 4);
  }
  return { width, height, data };
}

const u32le = (b: Uint8Array, o: number) => new DataView(b.buffer, b.byteOffset).getUint32(o, true);
const u32be = (b: Uint8Array, o: number) => new DataView(b.buffer, b.byteOffset).getUint32(o);
const u16le = (b: Uint8Array, o: number) => new DataView(b.buffer, b.byteOffset).getUint16(o, true);
const ascii = (b: Uint8Array, o: number, n = 4) => String.fromCharCode(...b.subarray(o, o + n));

describe('PNG', () => {
  it('computes the standard CRC-32', () => {
    // CRC-32 of "IEND" is the constant every PNG ends with.
    expect((crc32(new TextEncoder().encode('IEND')) ^ 0xffffffff) >>> 0).toBe(0xae426082);
  });

  it('round-trips RGBA through our encoder and decoder', () => {
    const image = sample(7, 5);
    const png = encodePng(image);
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const back = decodePng(png);
    expect(back.width).toBe(7);
    expect(back.height).toBe(5);
    expect([...back.data]).toEqual([...image.data]);
  });

  it('refuses pixel data that does not match the size', () => {
    expect(() => encodePng({ width: 2, height: 2, data: new Uint8Array(4) })).toThrow();
  });
});

describe('BMP', () => {
  const i32 = (b: Uint8Array, o: number) => new DataView(b.buffer, b.byteOffset).getInt32(o, true);
  /** The pixels of a file, read by what its own header says. */
  const read = (b: Uint8Array): number[][] => {
    const [start, width, height, bytes] = [u32le(b, 10), i32(b, 18), i32(b, 22), u16le(b, 28) / 8];
    const stride = Math.ceil((width * bytes) / 4) * 4;
    return Array.from({ length: width * height }, (_, i) => {
      const o = start + (height - 1 - Math.floor(i / width)) * stride + (i % width) * bytes;
      return [b[o + 2], b[o + 1], b[o], bytes === 4 ? b[o + 3] : 255];
    });
  };
  const pixels = ({ data }: Rgba) => Array.from({ length: data.length / 4 }, (_, i) => [...data.subarray(i * 4, i * 4 + 4)]);

  it('writes an opaque image in the plain form of 24 bits, its rows padded', () => {
    // Three pixels wide: nine bytes a row, and three to fill it up.
    const image = sample(3, 2);
    for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
    const bmp = encodeBmp(image);
    expect([ascii(bmp, 0, 2), u32le(bmp, 2), u32le(bmp, 10), u32le(bmp, 14), u16le(bmp, 28), u32le(bmp, 30)]).toEqual(['BM', bmp.length, 54, 40, 24, 0]);
    expect(bmp.length).toBe(54 + 2 * 12);
    expect(read(bmp)).toEqual(pixels(image));
  });

  it('keeps transparency, in 32 bits with a header that says where it is', () => {
    const image = sample(5, 3);
    const bmp = encodeBmp(image, 300);
    expect([u32le(bmp, 2), u32le(bmp, 14), u16le(bmp, 28), u32le(bmp, 30)]).toEqual([bmp.length, 108, 32, 3]);
    expect([54, 58, 62, 66].map((o) => u32le(bmp, o))).toEqual([0x00ff0000, 0x0000ff00, 0x000000ff, 0xff000000]);
    expect(i32(bmp, 38)).toBe(11811);
    expect(read(bmp)).toEqual(pixels(image));
  });
});

describe('an image on a colour, for a format without transparency', () => {
  it('blends each pixel onto it, and leaves the image itself', () => {
    const image: Rgba = { width: 3, height: 1, data: Uint8ClampedArray.of(255, 0, 0, 255, 255, 0, 0, 0, 255, 0, 0, 51) };
    expect([...flattenOnto(image, '#0000ff').data]).toEqual([255, 0, 0, 255, 0, 0, 255, 255, 51, 0, 204, 255]);
    expect(image.data[7]).toBe(0);
  });
});

describe('ICO and CUR', () => {
  it('writes the directory as the format requires, with 256 px as 0', () => {
    const ico = encodeIcon([{ image: sample(256, 256), encoding: 'png' }, { image: sample(16, 16), encoding: 'bmp' }]);
    expect(u16le(ico, 0)).toBe(0);
    expect(u16le(ico, 2)).toBe(1);
    expect(u16le(ico, 4)).toBe(2);
    expect([ico[6], ico[7]]).toEqual([16, 16]);
    expect([ico[6 + 16], ico[7 + 16]]).toEqual([0, 0]);
    expect(u16le(ico, 6 + 4)).toBe(1); // planes
    expect(u16le(ico, 6 + 6)).toBe(32); // bit count
  });

  it('puts the entries smallest first, whatever order they came in', () => {
    const ico = encodeIcon([32, 256, 16, 48].map(s => ({ image: sample(s, s), encoding: 'png' as const })));
    expect([6, 22, 38, 54].map(o => ico[o])).toEqual([16, 32, 48, 0]);
    // The image offsets grow with the entries.
    const offsets = [6, 22, 38, 54].map(o => u32le(ico, o + 12));
    expect([...offsets].sort((a, b) => a - b)).toEqual(offsets);
  });

  it('stores a PNG entry as a PNG and a BMP entry as a DIB', () => {
    const ico = encodeIcon([{ image: sample(16, 16), encoding: 'png' }, { image: sample(32, 32), encoding: 'bmp' }]);
    const png = u32le(ico, 6 + 12);
    expect([...ico.subarray(png, png + 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    const dib = u32le(ico, 6 + 16 + 12);
    expect(u32le(ico, dib)).toBe(40); // BITMAPINFOHEADER
  });

  it('honours a BMP at 256 px, since each image chooses its own format', () => {
    const ico = encodeIcon([{ image: sample(256, 256), encoding: 'bmp' }]);
    const offset = u32le(ico, 6 + 12);
    expect(u32le(ico, offset)).toBe(40);
    expect(decodeIcon(ico).entries[0].encoding).toBe('bmp');
  });

  it('stores a cursor hotspot in the planes and bit-count fields, per image', () => {
    const cur = encodeIcon([{ image: sample(32, 32), encoding: 'png', hotspot: { x: 5, y: 9 } }, { image: sample(16, 16), encoding: 'bmp', hotspot: { x: 2, y: 4 } }], 'cur');
    expect(u16le(cur, 2)).toBe(2);
    // Smallest first: the 16 px image is the first entry.
    expect([u16le(cur, 6 + 4), u16le(cur, 6 + 6)]).toEqual([2, 4]);
    expect([u16le(cur, 22 + 4), u16le(cur, 22 + 6)]).toEqual([5, 9]);
  });

  it('writes a DIB with doubled height, bottom-up BGRA and an AND mask', () => {
    const image = sample(3, 2);
    const dib = encodeDib(image);
    expect(u32le(dib, 0)).toBe(40);
    expect(new DataView(dib.buffer).getInt32(8, true)).toBe(4);
    // The first stored row is the image's last row; its first pixel (index 3) is blue, stored as B, G, R, A.
    expect([...dib.subarray(40, 44)]).toEqual([255, 0, 0, 255]);
    // 3 px rows: the mask takes 4 bytes per row. The transparent pixel (index 2) is in the top row, stored last.
    const mask = 40 + 3 * 2 * 4;
    expect(dib.length).toBe(mask + 8);
    expect(dib[mask + 4] & (0x80 >> 2)).toBeTruthy(); // top row's pixel 2
    expect(dib[mask + 4] & (0x80 >> 1)).toBeFalsy(); // pixel 1 has alpha 128, so it is not masked
    expect(dib[mask] & 0x80).toBeFalsy(); // bottom row's pixel 0 is opaque
    expect([...decodeDib(dib).data]).toEqual([...image.data]);
  });

  it('reads back what it writes, PNG and BMP entries alike, with sizes and hotspots', () => {
    const small = sample(16, 16);
    const big = sample(48, 48);
    const decoded = decodeIcon(encodeIcon([{ image: small, encoding: 'bmp', hotspot: { x: 3, y: 4 } }, { image: big, encoding: 'png', hotspot: { x: 1, y: 2 } }], 'cur'));
    expect(decoded.kind).toBe('cur');
    expect(decoded.entries.map(e => [e.width, e.height, e.encoding])).toEqual([[16, 16, 'bmp'], [48, 48, 'png']]);
    expect([...decoded.entries[0].image.data]).toEqual([...small.data]);
    expect([...decoded.entries[1].image.data]).toEqual([...big.data]);
    expect(decoded.entries.map(e => e.hotspot)).toEqual([{ x: 3, y: 4 }, { x: 1, y: 2 }]);
  });

  it('round-trips an ICO and gives its entries no hotspot', () => {
    const decoded = decodeIcon(encodeIcon([{ image: sample(24, 24), encoding: 'bmp' }, { image: sample(64, 64), encoding: 'png' }]));
    expect(decoded.kind).toBe('ico');
    expect(decoded.entries.map(e => e.encoding)).toEqual(['bmp', 'png']);
    expect(decoded.entries.every(e => e.hotspot === undefined)).toBe(true);
  });

  it('refuses sizes outside 1 to 256 and an empty icon', () => {
    expect(() => encodeIcon([{ image: sample(257, 1), encoding: 'png' }])).toThrow();
    expect(() => encodeIcon([])).toThrow();
  });

  it('refuses a file that is not an ICO', () => {
    expect(() => decodeIcon(new Uint8Array(22))).toThrow();
  });
});

describe('ANI', () => {
  const cur = () => encodeIcon([{ image: sample(32, 32), encoding: 'png' }, { image: sample(16, 16), encoding: 'bmp' }], 'cur');

  it('wraps .cur frames in RIFF ACON with anih, rate and a fram list', () => {
    const ani = encodeAni([cur(), cur(), cur()], { jiffies: 5, width: 32, height: 32 });
    expect(ascii(ani, 0)).toBe('RIFF');
    expect(u32le(ani, 4)).toBe(ani.length - 8);
    expect(ascii(ani, 8)).toBe('ACON');
    expect(ascii(ani, 12)).toBe('anih');
    expect(u32le(ani, 20 + 4)).toBe(3); // frames
    expect(u32le(ani, 20 + 8)).toBe(3); // steps
    expect(u32le(ani, 20 + 28)).toBe(5); // default rate in jiffies
    expect(u32le(ani, 20 + 32)).toBe(1); // AF_ICON
    expect(ascii(ani, 56)).toBe('rate');
    expect(u32le(ani, 60)).toBe(12);
    expect(ascii(ani, 56 + 8 + 12)).toBe('LIST');
    expect(ascii(ani, 56 + 8 + 12 + 8)).toBe('fram');
    expect(ascii(ani, 56 + 8 + 12 + 12)).toBe('icon');
  });

  it('round-trips frames, per-frame rates and a play order', () => {
    const frames = [cur(), encodeIcon([{ image: sample(32, 32), encoding: 'png', hotspot: { x: 4, y: 4 } }], 'cur')];
    const ani = encodeAni(frames, { jiffies: [3, 6, 9], sequence: [0, 1, 0], width: 32, height: 32, title: 'Spin' });
    const back = decodeAni(ani);
    expect(back.frames.map(f => [...f])).toEqual(frames.map(f => [...f]));
    expect(back.jiffies).toEqual([3, 6, 9]);
    expect(back.sequence).toEqual([0, 1, 0]);
    expect(back.title).toBe('Spin');
    expect([back.width, back.height]).toEqual([32, 32]);
    // Every frame is still a readable multi-size cursor.
    expect(decodeIcon(back.frames[0]).entries.map(e => e.width)).toEqual([16, 32]);
  });

  it('sets the sequence flag and writes a seq chunk only when a sequence is given', () => {
    const plain = decodeAni(encodeAni([cur(), cur()], { jiffies: 2, width: 32, height: 32 }));
    expect(plain.sequence).toEqual([0, 1]);
    const text = (b: Uint8Array) => String.fromCharCode(...b);
    expect(text(encodeAni([cur()], { jiffies: 2, width: 32, height: 32 }))).not.toContain('seq ');
    expect(text(encodeAni([cur()], { jiffies: 2, sequence: [0, 0], width: 32, height: 32 }))).toContain('seq ');
  });

  it('refuses a sequence that names a frame that does not exist', () => {
    expect(() => encodeAni([cur()], { jiffies: 2, sequence: [1], width: 32, height: 32 })).toThrow();
  });
});

describe('APNG', () => {
  function chunksOf(png: Uint8Array): { type: string; offset: number; length: number }[] {
    const out: { type: string; offset: number; length: number }[] = [];
    let o = 8;
    while (o < png.length) {
      const length = u32be(png, o);
      out.push({ type: ascii(png, o + 4), offset: o + 8, length });
      o += 12 + length;
    }
    return out;
  }

  it('writes acTL, one fcTL per frame and fdAT after the first', () => {
    const png = encodeApng([sample(4, 4), sample(4, 4), sample(4, 4)], { delayMs: 100, loops: 0 });
    expect(chunksOf(png).map(c => c.type)).toEqual(['IHDR', 'acTL', 'fcTL', 'IDAT', 'fcTL', 'fdAT', 'fcTL', 'fdAT', 'IEND']);
  });

  it('counts frames and loops in acTL and numbers fcTL and fdAT in one sequence', () => {
    const png = encodeApng([sample(4, 4), sample(4, 4), sample(4, 4)], { delayMs: [40, 80, 120], loops: 3 });
    const chunks = chunksOf(png);
    const actl = chunks.find(c => c.type === 'acTL')!;
    expect([u32be(png, actl.offset), u32be(png, actl.offset + 4)]).toEqual([3, 3]);
    const sequence = chunks.filter(c => c.type === 'fcTL' || c.type === 'fdAT').map(c => u32be(png, c.offset));
    expect(sequence).toEqual([0, 1, 2, 3, 4]);
    const delays = chunks.filter(c => c.type === 'fcTL').map(c => new DataView(png.buffer, png.byteOffset).getUint16(c.offset + 20));
    expect(delays).toEqual([40, 80, 120]);
  });

  it('keeps full alpha in the first frame, which a reader without APNG shows', () => {
    const png = encodeApng([sample(4, 4), sample(4, 4)], { delayMs: 50, loops: 0 });
    const first = decodePng(png);
    expect([...first.data]).toEqual([...sample(4, 4).data]);
  });

  it('refuses frames of different sizes', () => {
    expect(() => encodeApng([sample(4, 4), sample(5, 4)], { delayMs: 50, loops: 0 })).toThrow();
  });
});

/** A second frame in other colours, so a per-frame palette would differ from the first's. */
function encodeShifted(): Rgba {
  const image = sample(8, 8);
  const data = Uint8Array.from(image.data, (v, i) => (i % 4 === 3 ? v : 255 - v));
  return { width: 8, height: 8, data };
}

describe('GIF', () => {
  const options = { delayMs: 100, loops: 0, alphaThreshold: 128, matte: '#ffffff' };
  const text = (b: Uint8Array) => String.fromCharCode(...b);

  it('writes GIF89a with a looping animation and a transparent index', () => {
    const gif = encodeGif([sample(8, 8), sample(8, 8)], options);
    expect(ascii(gif, 0, 6)).toBe('GIF89a');
    expect(text(gif)).toContain('NETSCAPE2.0');
    // Two graphic control extensions (one per frame), with the transparency flag set.
    const gce = [...text(gif).matchAll(/\x21\xf9\x04/g)].map(m => m.index!);
    expect(gce.length).toBe(2);
    expect(gif[gce[0] + 3] & 0x01).toBe(1);
  });

  it('writes the delay of each frame in hundredths of a second', () => {
    const gif = encodeGif([sample(8, 8), sample(8, 8)], { ...options, delayMs: [100, 250] });
    const gce = [...text(gif).matchAll(/\x21\xf9\x04/g)].map(m => m.index!);
    expect(gce.map(o => u16le(gif, o + 4))).toEqual([10, 25]);
  });

  it('writes no loop block for a single play', () => {
    expect(text(encodeGif([sample(8, 8)], { ...options, loops: 1 }))).not.toContain('NETSCAPE2.0');
  });

  it('uses one palette for all frames', () => {
    const gif = encodeGif([sample(8, 8), encodeShifted()], options);
    // gifenc repeats the palette as each frame's local table; they must all equal the global one.
    const tableBytes = 3 * 2 ** ((gif[10] & 7) + 1);
    const global = gif.subarray(13, 13 + tableBytes);
    const text = String.fromCharCode(...gif);
    const descriptors = [...text.matchAll(/\x2c\x00\x00\x00\x00\x08\x00\x08\x00/g)].map(m => m.index!);
    expect(descriptors.length).toBe(2);
    // The first frame uses the global table; each later one repeats it as its local table.
    expect(gif[descriptors[0] + 9] & 0x80).toBe(0);
    for (const d of descriptors.slice(1)) {
      expect(gif[d + 9] & 0x80).toBe(0x80);
      expect([...gif.subarray(d + 10, d + 10 + tableBytes)]).toEqual([...global]);
    }
  });
});

describe('zip', () => {
  it('reads back with fflate, names and bytes intact', () => {
    const files = [
      { name: 'icon-16.png', data: encodePng(sample(16, 16)) },
      { name: 'web/manifest.json', data: new TextEncoder().encode('{"name":"x"}') },
    ];
    const back = unzipSync(zipFiles(files));
    expect(Object.keys(back).sort()).toEqual(['icon-16.png', 'web/manifest.json']);
    expect([...back['icon-16.png']]).toEqual([...files[0].data]);
    expect(new TextDecoder().decode(back['web/manifest.json'])).toBe('{"name":"x"}');
  });

  it('refuses two files of one name', () => {
    expect(() => zipFiles([{ name: 'a', data: new Uint8Array(1) }, { name: 'a', data: new Uint8Array(1) }])).toThrow();
  });
});
