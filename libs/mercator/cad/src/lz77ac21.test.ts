import { Lz77Ac21Decompressor, reedSolomonDeinterleave } from './index';

const ascii = (text: string) => Uint8Array.from(text, c => c.charCodeAt(0));
const text = (bytes: Uint8Array) => String.fromCharCode(...bytes);
const decompress = (src: Uint8Array, length: number) => {
  const dst = new Uint8Array(length);
  Lz77Ac21Decompressor.decompress(src, 0, src.length, dst);
  return dst;
};

// Hand-made pages. A first opcode below 0x20 starts a literal run of (opcode + 8) bytes; 0x1X after it is a
// back-reference of (X + 3) bytes whose offset is the next byte plus 1 (plus the high bits of the byte after).
describe('AC21 LZ77 decompressor (lz77ac21.pg, TypeScript build)', () => {
  it('copies an 8-byte literal run as it is', () => {
    expect(text(decompress(Uint8Array.of(0x00, ...ascii('abcdefgh')), 8))).toBe('abcdefgh');
  });

  it('copies a 32-byte literal run in groups of 8, last group first', () => {
    const bytes = Array.from({ length: 32 }, (_, i) => i);
    const expected = [...bytes.slice(24), ...bytes.slice(16, 24), ...bytes.slice(8, 16), ...bytes.slice(0, 8)];
    expect([...decompress(Uint8Array.of(24, ...bytes), 32)]).toEqual(expected);
  });

  it('copies the tail of a literal run in its shuffled order', () => {
    // A run of 9: its last byte first, then the 8 before it.
    expect(text(decompress(Uint8Array.of(0x01, ...ascii('abcdefghi')), 9))).toBe('iabcdefgh');
  });

  it('copies a back-reference, and repeats the last byte when it overlaps its own output', () => {
    expect(text(decompress(Uint8Array.of(0x00, ...ascii('abcdefgh'), 0x11, 0x03, 0x00), 12))).toBe('abcdefghefgh');
    expect(text(decompress(Uint8Array.of(0x00, ...ascii('abcdefgh'), 0x11, 0x00, 0x00), 12))).toBe('abcdefghhhhh');
  });

  it('refuses a back-reference to before the start of the output', () => {
    expect(() => decompress(Uint8Array.of(0x00, ...ascii('abcdefgh'), 0x11, 0x10, 0x00), 12)).toThrow(
      "before the output's start",
    );
  });

  it('de-interleaves blocks, the last one short', () => {
    const decoded = new Uint8Array(5);
    reedSolomonDeinterleave(ascii('aAbBcC'), decoded, 2, 3);
    expect(text(decoded)).toBe('abcAB');
  });
});
