import { encodeWav, FILE_PEAK, gainFor } from './wav';

const text = (data: Uint8Array, at: number) => String.fromCharCode(...data.subarray(at, at + 4));

describe('the loudness of a file', () => {
  it('brings the loudest sample just below the most that fits, up or down', () => {
    expect(0.2 * gainFor([new Float32Array([0.1, -0.2])])).toBeCloseTo(FILE_PEAK, 6);
    expect(1.5 * gainFor([new Float32Array([0.1]), new Float32Array([1.5])])).toBeCloseTo(FILE_PEAK, 6);
  });

  it('leaves silence alone, and does not blow up what is nearly silent', () => {
    expect(gainFor([new Float32Array(4)])).toBe(1);
    expect(gainFor([new Float32Array([0.0001])])).toBeCloseTo(15.85, 1);
  });
});

describe('a WAV file', () => {
  const left = new Float32Array([0, 1, -1, 0.5, 2]);
  const right = new Float32Array([0, -0.5, 0.25, -2, 1]);

  it('has the header and the interleaved samples of 16 bit stereo', () => {
    const data = encodeWav([left, right], 44_100, 16);
    const view = new DataView(data.buffer);
    expect([text(data, 0), text(data, 8), text(data, 12), text(data, 36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
    expect(view.getUint32(4, true)).toBe(data.length - 8);
    expect([view.getUint16(20, true), view.getUint16(22, true), view.getUint32(24, true), view.getUint32(28, true)]).toEqual([1, 2, 44_100, 176_400]);
    expect([view.getUint16(32, true), view.getUint16(34, true), view.getUint32(40, true)]).toEqual([4, 16, 20]);
    const samples = Array.from({ length: 10 }, (_, i) => view.getInt16(44 + 2 * i, true));
    expect(samples).toEqual([0, 0, 32_767, -16_384, -32_768, 8192, 16_384, -32_768, 32_767, 32_767]);
  });

  it('writes 24 bit in three bytes and pads an odd length', () => {
    const data = encodeWav([left], 48_000, 24);
    const view = new DataView(data.buffer);
    expect(view.getUint32(40, true)).toBe(15);
    expect(data.length).toBe(44 + 16);
    const sample = (i: number) => view.getUint16(44 + 3 * i, true) | (view.getInt8(46 + 3 * i) << 16);
    expect([0, 1, 2, 3, 4].map(sample)).toEqual([0, 8_388_607, -8_388_608, 4_194_304, 8_388_607]);
  });
});
