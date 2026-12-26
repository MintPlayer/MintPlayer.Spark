import { BLOCK, SoundFontSource } from './soundfont-source';
import { testBank } from './testing';

const RATE = 48_000;

const outputs = (count: number) => Array.from({ length: count }, () => [new Float32Array(BLOCK), new Float32Array(BLOCK)]);
const loudest = (data: Float32Array) => data.reduce((max, x) => Math.max(max, Math.abs(x)), 0);

/** The peak of each output over some blocks. */
function peaks(source: SoundFontSource, count: number, blocks = 4): number[] {
  const result = new Array<number>(count).fill(0);
  for (let b = 0; b < blocks; b++) {
    const out = outputs(count);
    source.render(out, 0, BLOCK);
    out.forEach(([left, right], i) => (result[i] = Math.max(result[i], loudest(left), loudest(right))));
  }
  return result;
}

describe('the SoundFont instruments', () => {
  it('sounds a note on its own output and on no other, also past sixteen channels', () => {
    for (const output of [0, 9, 17]) {
      const source = new SoundFontSource(RATE, 64);
      source.load('square', testBank());
      source.noteOn(output, 'square', 69, 100);
      const heard = peaks(source, 20);
      expect(heard[output]).toBeGreaterThan(0.01);
      expect(heard.filter((peak, i) => i !== output && peak !== 0)).toEqual([]);
    }
  });

  it('starts where it is asked to, within a sample', () => {
    const source = new SoundFontSource(RATE, 64);
    source.load('square', testBank());
    const out = outputs(1);
    source.render(out, 0, 50);
    source.noteOn(0, 'square', 69, 100);
    source.render(out, 50, BLOCK - 50);
    // The first sample of a voice is still silent.
    expect(out[0][0].findIndex((x) => x !== 0)).toBe(51);
  });

  it('refuses a bank that does not hold the instrument, and never plays another one for it', () => {
    const source = new SoundFontSource(RATE, 64);
    source.load('square', testBank(3));
    expect(() => source.load('flute', { ...testBank(3), program: 73 })).toThrow();
    expect(source.has('flute')).toBe(false);
    source.noteOn(0, 'flute', 69, 100);
    expect(peaks(source, 1)).toEqual([0]);
  });

  it('keeps instruments apart that have the same program number in their files', () => {
    const source = new SoundFontSource(RATE, 64);
    source.load('one', testBank());
    source.load('two', testBank());
    source.noteOn(0, 'one', 69, 100);
    source.noteOn(1, 'two', 69, 100);
    source.unload('two');
    const heard = peaks(source, 2);
    expect(heard[0]).toBeGreaterThan(0.01);
    source.noteOn(1, 'two', 69, 100);
    expect(peaks(source, 2)[1]).toBe(0);
  });

  it('falls silent after as many note offs as note ons', () => {
    const source = new SoundFontSource(RATE, 64);
    source.load('square', testBank());
    for (let i = 0; i < 20; i++) {
      source.noteOn(0, 'square', 69, 100);
      source.noteOff(0, 69);
      source.noteOn(0, 'square', 69, 100);
      source.noteOff(0, 69);
      peaks(source, 1, 3);
    }
    peaks(source, 1, 400);
    expect(source.voiceCount).toBe(0);
  });
});
