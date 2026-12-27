import { SampleSource } from './sample-source';

const RATE = 48_000;

/** A sine of 440 Hz at half the context's rate, so that both ratios count. */
const tone = Float32Array.from({ length: RATE }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / (RATE / 2)));

function play(key: number, seconds: number, heldFor = seconds): { left: Float32Array; source: SampleSource } {
  const source = new SampleSource(RATE);
  source.load('s', { kind: 'sample', channels: [tone], sampleRate: RATE / 2, key: 69 });
  source.noteOn(0, 's', key, 127);
  const [left, right] = [new Float32Array(seconds * RATE), new Float32Array(seconds * RATE)];
  for (let at = 0; at < left.length; at += 128) {
    if (at >= heldFor * RATE) source.noteOff(0, key);
    source.render([[left, right]], at, Math.min(128, left.length - at));
  }
  expect(right).toEqual(left);
  return { left, source };
}

/** Times the sound rises through zero in a second. */
const pitch = (sound: Float32Array): number => sound.subarray(4800, 4800 + RATE).reduce((n, v, i, all) => n + (i > 0 && all[i - 1] < 0 && v >= 0 ? 1 : 0), 0);

describe('SampleSource', () => {
  it('sounds as recorded on its own key, and an octave lower or higher on others', () => {
    expect(Math.abs(pitch(play(69, 1.5).left) - 440)).toBeLessThanOrEqual(1);
    expect(Math.abs(pitch(play(57, 1.5).left) - 220)).toBeLessThanOrEqual(1);
  });

  it('bends the key that is held, and only that one', () => {
    const source = new SampleSource(RATE);
    source.load('s', { kind: 'sample', channels: [tone], sampleRate: RATE / 2, key: 69 });
    source.noteOn(0, 's', 69, 127);
    source.bend(0, 60, 12);
    const [left, right] = [new Float32Array(1.5 * RATE), new Float32Array(1.5 * RATE)];
    source.render([[left, right]], 0, 128);
    source.bend(0, 69, 2);
    for (let at = 128; at < left.length; at += 128) source.render([[left, right]], at, Math.min(128, left.length - at));
    expect(Math.abs(pitch(left) - 440 * 2 ** (2 / 12))).toBeLessThanOrEqual(2);
  });

  it('ends with the recording, also while the key is held', () => {
    const { left, source } = play(81, 1.5);
    expect(source.voiceCount).toBe(0);
    expect(Math.max(...left.subarray(RATE * 0.9, RATE * 0.95))).toBeGreaterThan(0.9);
    expect(Math.max(...left.subarray(RATE * 1.1))).toBe(0);
  });

  it('dies away when the key is let go', () => {
    const { left, source } = play(69, 1, 0.5);
    expect(source.voiceCount).toBe(0);
    expect(Math.max(...left.subarray(RATE * 0.55, RATE * 0.6))).toBeGreaterThan(0.3);
    expect(Math.max(...left.subarray(RATE * 0.7))).toBe(0);
  });
});
