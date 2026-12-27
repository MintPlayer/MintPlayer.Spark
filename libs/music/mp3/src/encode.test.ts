import { encodeMp3 } from './encode';
import { decodeMp3 } from './testing/decode';

/** How much later the sound comes out of the decoder: the filterbanks of both, and what the encoder looks ahead. */
const DELAY = 1057;

const sound = (count: number, at: (i: number, channel: number) => number): readonly Float32Array[] =>
  [0, 1].map((channel) => Float32Array.from({ length: count }, (_, i) => at(i, channel)));

/** The same numbers every time, from -1 to 1. */
function noise(): () => number {
  let seed = 1;
  return () => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return (seed / 0x7fffffff) * 2 - 1;
  };
}

/** How far the sound lies above what was changed in it, in dB. */
function closeness(before: Float32Array, after: Float64Array): number {
  let [signal, difference] = [0, 0];
  before.forEach((value, i) => {
    signal += value ** 2;
    difference += (after[i + DELAY] - value) ** 2;
  });
  return 10 * Math.log10(signal / difference);
}

const text = (bytes: Uint8Array): string => String.fromCharCode(...bytes);

describe('encodeMp3', () => {
  it.each([32000, 44100, 48000])('gives a tone back at %d Hz', (rate) => {
    const tones = sound(rate / 2, (i, channel) => 0.5 * Math.sin((2 * Math.PI * (channel ? 3111 : 997) * i) / rate));
    const decoded = decodeMp3(encodeMp3(tones, rate, 192));
    expect(decoded.sampleRate).toBe(rate);
    expect(decoded.channels[0].length).toBeGreaterThanOrEqual(tones[0].length + DELAY);
    for (const channel of [0, 1]) expect(closeness(tones[channel], decoded.channels[channel])).toBeGreaterThan(30);
  });

  it.each([64, 128, 192, 256, 320])('writes noise at %d kbit/s, with all the bits it may use and no more', (kbits) => {
    const next = noise();
    const loud = sound(12_000, () => next() * 0.9);
    const file = encodeMp3(loud, 48000, kbits);
    // The decoder checks the count of every granule's bits, and the reach of each frame into the ones before.
    const { frames } = decodeMp3(file);
    expect(file.length).toBe((frames.length + 1) * kbits * 3);
  });

  it('goes over to short blocks where a sound starts', () => {
    const next = noise();
    const start = 10_000;
    const burst = sound(20_000, (i) => (i >= start && i < start + 2000 ? next() * 0.5 : 0));
    const { channels, frames } = decodeMp3(encodeMp3(burst, 48000, 192));
    const blocks = frames.flatMap((frame) => frame.blocks);
    const first = blocks.indexOf(2);
    expect(first).toBeGreaterThan(0);
    expect(blocks[first - 1]).toBe(1);
    expect(blocks[blocks.lastIndexOf(2) + 1]).toBe(3);
    // Next to nothing is heard of it 10 ms before.
    const early = channels[0].subarray(DELAY, DELAY + start - 480);
    expect(Math.max(...early.map(Math.abs))).toBeLessThan(0.001);
  });

  it('writes the same sound on both sides as a middle without a side', () => {
    const same = sound(10_000, (i) => 0.4 * Math.sin(i / 13) + 0.2 * Math.sin(i / 5));
    const { channels, frames } = decodeMp3(encodeMp3(same, 48000, 192));
    expect(frames.slice(1, 6).every((frame) => frame.isMiddle)).toBe(true);
    expect(channels[0]).toEqual(channels[1]);
  });

  it('writes one channel to both sides', () => {
    const [one] = sound(5000, (i) => 0.4 * Math.sin(i / 13));
    expect(encodeMp3([one], 48000, 192)).toEqual(encodeMp3([one, one], 48000, 192));
  });

  it.each([
    ['silence', sound(3000, () => 0)],
    ['nothing at all', sound(0, () => 0)],
    ['one sample', sound(1, () => 0.5)],
    ['the loudest square', sound(3000, (i) => (i % 100 < 50 ? 1 : -1))],
    ['more than fits', sound(3000, (i) => 1.5 * Math.sin(i / 9))],
    ['nothing but opposites', sound(3000, (i, channel) => (channel ? -0.9 : 0.9) * Math.sin(i / 11))],
  ])('takes %s', (_, channels) => {
    expect(decodeMp3(encodeMp3(channels, 48000, 192)).channels[0].length).toBeGreaterThanOrEqual(channels[0].length);
  });

  it('says how long it is, in a first frame without sound', () => {
    const file = encodeMp3(sound(48_000, () => 0), 48000, 192);
    const view = new DataView(file.buffer);
    expect(text(file.subarray(36, 40))).toBe('Info');
    expect(view.getUint32(44)).toBe(file.length / 576 - 1);
    expect(view.getUint32(48)).toBe(file.length);
  });

  it('has a tag with the title, the composer and the comment in front', () => {
    const file = encodeMp3(sound(100, () => 0), 48000, 192, { title: 'Één 🎵', composer: 'Johann Pachelbel', comment: 'CC BY 4.0' });
    expect(text(file.subarray(0, 5))).toBe('ID3\u0003\u0000');
    const size = file.subarray(6, 10).reduce((sum, byte) => sum * 128 + byte, 0);
    expect(() => decodeMp3(file, 10 + size)).not.toThrow();

    const said: Record<string, string> = {};
    const view = new DataView(file.buffer);
    for (let at = 10; at < 10 + size; ) {
      const [id, length] = [text(file.subarray(at, at + 4)), view.getUint32(at + 4)];
      said[id] = new TextDecoder('utf-16le').decode(file.subarray(at + (id === 'COMM' ? 18 : 11), at + 10 + length));
      at += 10 + length;
    }
    expect(said).toEqual({ TIT2: 'Één 🎵', TCOM: 'Johann Pachelbel', COMM: 'CC BY 4.0' });
  });

  it('has no tag when there is nothing to say', () => {
    expect([...encodeMp3(sound(100, () => 0), 48000, 192).subarray(0, 2)]).toEqual([0xff, 0xfb]);
  });

  it('refuses what the format does not have', () => {
    const [one] = sound(10, () => 0);
    expect(() => encodeMp3([one], 22050, 192)).toThrow();
    expect(() => encodeMp3([one], 48000, 200)).toThrow();
    expect(() => encodeMp3([one, one, one], 48000, 192)).toThrow();
  });
});
