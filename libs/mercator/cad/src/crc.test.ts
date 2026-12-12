import { Crc32, Crc8, DwgCheckSumCalculator, magicSequence } from './index';

const ascii = (text: string) => Uint8Array.from(text, c => c.charCodeAt(0));

describe('DWG CRCs (crc.pg, TypeScript build)', () => {
  it('computes the standard CRC-32 check value', () => {
    const data = ascii('123456789');
    expect(Crc32.finish(Crc32.update(Crc32.start(0), data, 0, data.length))).toBe(0xcbf43926);
  });

  it('computes the CRC-16/ARC check value behind the format\'s "CRC8"', () => {
    const data = ascii('123456789');
    expect(Crc8.getCrcValue(0, data, 0, data.length)).toBe(0xbb3d);
  });

  it('builds the AC18 magic sequence', () => {
    expect(Array.from(magicSequence.subarray(0, 8))).toEqual([0x29, 0x23, 0xbe, 0x84, 0xe1, 0x6c, 0xd6, 0xae]);
  });

  it('pads a compressed page to 32 bytes', () => {
    expect(DwgCheckSumCalculator.compressionCalculator(1)).toBe(0x1f);
    expect(DwgCheckSumCalculator.compressionCalculator(0x20)).toBe(0);
  });
});
