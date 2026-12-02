import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Lz77Ac18Compressor, Lz77Ac18Decompressor } from './index';

const ascii = (text: string) => Uint8Array.from(text, c => c.charCodeAt(0));
const text = (bytes: Uint8Array) => String.fromCharCode(...bytes);

// Hand-made pages, one per opcode branch. 0x11 ends a page; a first opcode above 0x11 is (literal count + 17).
describe('AC18 LZ77 decompressor (lz77ac18.pg, TypeScript build)', () => {
  it('copies a leading literal run', () => {
    const page = Uint8Array.of(0x14, ...ascii('abc'), 0x11);
    expect(text(Lz77Ac18Decompressor.decompress(page, 0, 3))).toBe('abc');
  });

  it('copies a short back-reference (0x40+): 3 bytes from 4 back, without overlap', () => {
    // 0x4C: count (0x4C >> 4) - 1 = 3, offset ((0x4C >> 2) & 3 | 0x00 << 2) + 1 = 4, no literals after.
    const page = Uint8Array.of(0x15, ...ascii('abcd'), 0x4c, 0x00, 0x11);
    expect(text(Lz77Ac18Decompressor.decompress(page, 0, 7))).toBe('abcdabc');
  });

  it('repeats the last bytes when the back-reference overlaps its own output', () => {
    // 0x98: count 8, offset 3.
    const page = Uint8Array.of(0x14, ...ascii('abc'), 0x98, 0x00, 0x11);
    expect(text(Lz77Ac18Decompressor.decompress(page, 0, 11))).toBe('abcabcabcab');
  });

  it('reads a two-byte offset (0x20-0x3F) and takes the literal count from its first byte', () => {
    // 0x22: count 2 + 2 = 4; offset bytes 0x0D 0x00: (0x0D >> 2 | 0 << 6) + 1 = 4, and 0x0D & 3 = 1 literal follows.
    const page = Uint8Array.of(0x15, ...ascii('abcd'), 0x22, 0x0d, 0x00, ...ascii('z'), 0x11);
    expect(text(Lz77Ac18Decompressor.decompress(page, 0, 9))).toBe('abcdabcdz');
  });

  it('extends a zero count with 0xFF per zero byte (0x20-0x3F)', () => {
    // 0x20: count bits 0, so 0x00 adds 0xFF and 0x01 ends it: 0xFF + 0x01 + 0x1F + 2 = 0x121 bytes of 'a'.
    const page = Uint8Array.of(0x12, ...ascii('a'), 0x20, 0x00, 0x01, 0x00, 0x00, 0x11);
    const out = Lz77Ac18Decompressor.decompress(page, 0, 1 + 0x121);
    expect(out.every(b => b === 0x61)).toBe(true);
  });

  it('reads a long literal length after a copy', () => {
    // 0x48: count 3, offset 3, litCount 0, so the next byte (0x00) is a literal length: 0x0F + 0x01 + 3 = 19 bytes.
    const tail = ascii('0123456789abcdefghi');
    const page = Uint8Array.of(0x14, ...ascii('xyz'), 0x48, 0x00, 0x00, 0x01, ...tail, 0x11);
    expect(text(Lz77Ac18Decompressor.decompress(page, 0, 3 + 3 + 19))).toBe('xyzxyz0123456789abcdefghi');
  });

  it('appends a page at the offset it is given, so a section can be built page by page', () => {
    const dst = new Uint8Array(6);
    const end = Lz77Ac18Decompressor.decompressInto(Uint8Array.of(0x14, ...ascii('abc'), 0x11), 0, dst, 0);
    expect(end).toBe(3);
    expect(Lz77Ac18Decompressor.decompressInto(Uint8Array.of(0x14, ...ascii('def'), 0x11), 0, dst, end)).toBe(6);
    expect(text(dst)).toBe('abcdef');
  });

  it('throws when a page writes past its buffer', () => {
    const page = Uint8Array.of(0x14, ...ascii('abc'), 0x11);
    expect(() => Lz77Ac18Decompressor.decompress(page, 0, 2)).toThrow();
  });
});

describe('AC18 LZ77 compressor (lz77ac18.pg, TypeScript build)', () => {
  // A fixed pseudo-random sequence, so a failure repeats.
  const noise = (length: number, seed: number, range = 256) => {
    const out = new Uint8Array(length);
    let state = seed >>> 0;
    for (let i = 0; i < length; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      out[i] = (state >>> 24) % range;
    }
    return out;
  };
  const roundTrip = (data: Uint8Array, label: string, offset = 0, size = data.length - offset) => {
    const compressed = Lz77Ac18Compressor.compress(data, offset, size);
    expect(Lz77Ac18Decompressor.decompress(compressed, 0, size), label).toEqual(data.subarray(offset, offset + size));
    return compressed.length;
  };

  it('writes every short input so that it decompresses back, from empty to past the first match window', () => {
    for (let size = 0; size <= 40; size++) {
      roundTrip(noise(size, size, 4), `size ${size}`);
      roundTrip(new Uint8Array(size), `zeros ${size}`);
    }
  });

  it('writes a page of each kind of data so that it decompresses back, and compresses the repetitive ones', () => {
    const page = 0x7400;
    expect(roundTrip(new Uint8Array(page), 'zeros')).toBeLessThan(200);
    roundTrip(noise(page, 1), 'noise');
    roundTrip(noise(page, 2, 3), 'three symbols');
    const words = ascii('LINE 0 CIRCLE 8 Muur 62 7 10 0.0 20 0.0 '.repeat(800)).subarray(0, page);
    expect(roundTrip(words, 'text')).toBeLessThan(page / 10);
    // A block that comes back past 0x4000 (the far copy form) and past 0xBFFF (out of reach).
    const far = new Uint8Array(page);
    far.set(noise(0x100, 3), 0);
    far.set(noise(0x2000, 4), 0x100);
    far.set(noise(0x100, 3), 0x4800);
    far.set(noise(0x100, 3), 0x7200);
    roundTrip(far, 'far copies');
    // Runs of every length around the opcodes' limits: literal runs 1-3 go in the copy before them.
    const mixed = new Uint8Array(page);
    let at = 0;
    for (let run = 1; at < page - 600; run = run % 300 + 1) {
      mixed.set(noise(run, run), at);
      at += run;
      mixed.set(mixed.subarray(at - run, at).slice(0, Math.min(run, page - at)), at);
      at += run;
    }
    roundTrip(mixed, 'mixed runs');
  });

  it('compresses a slice of a larger buffer, as the file writer does with a section\'s pages', () => {
    const data = noise(0x10000, 9, 16);
    roundTrip(data, 'second page', 0x7400, 0x7400);
  });

  it('writes AutoCAD\'s own file bytes so that they decompress back', () => {
    const samples = process.env['MERCATOR_S4_SAMPLES'];
    if (!samples) return;
    const file = new Uint8Array(readFileSync(join(samples, 'sample_AC1032.dwg')));
    for (let offset = 0; offset + 0x7400 <= file.length && offset < 0x7400 * 6; offset += 0x7400) {
      roundTrip(file, `sample_AC1032 at ${offset}`, offset, 0x7400);
    }
  });
});
