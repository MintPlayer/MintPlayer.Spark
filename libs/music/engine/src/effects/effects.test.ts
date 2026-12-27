import type { TrackEffects } from '@mintplayer/music-model';
import { CHORUS, DISTORTION, NO_EFFECTS, PHASER } from '@mintplayer/music-model';
import type { StereoOutput } from '../instrument';
import type { IStereoEffect } from './effect';
import { Hall } from './hall';
import { Inserts } from './inserts';
import { Limiter, limiterSamples } from './limiter';
import { Tape } from './tape';

const RATE = 48_000;
const BLOCK = 128;

/** Noise that is the same every time. */
function noise(length: number, level: number): Float32Array {
  let seed = 11;
  return Float32Array.from({ length }, () => ((seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647 - 0.5) * 2 * level);
}
const peak = (sound: Float32Array): number => sound.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
const loudness = (sound: Float32Array, from = 0, to = sound.length): number => Math.sqrt(sound.subarray(from, to).reduce((sum, v) => sum + v * v, 0) / (to - from));

function through<T>(effect: IStereoEffect<T>, left: Float32Array, right = left): StereoOutput {
  const out = [new Float32Array(left.length), new Float32Array(left.length)];
  for (let i = 0; i < left.length; i += BLOCK) {
    const part = (sound: Float32Array) => sound.subarray(i, i + BLOCK);
    effect.process(part(left), part(right), part(out[0]), part(out[1]));
  }
  return out;
}

describe('the limiter', () => {
  it('lets nothing over -1 dB, however loud it comes in', () => {
    const [left, right] = through(new Limiter(RATE), noise(BLOCK * 200, 4), noise(BLOCK * 200, 0.5));
    expect(peak(left)).toBeLessThanOrEqual(0.8913);
    expect(peak(left)).toBeGreaterThan(0.7);
    expect(peak(right)).toBeLessThan(0.5);
  });

  it('passes what is quiet to the bit, 20 ms later', () => {
    const sound = noise(BLOCK * 60, 0.8);
    const late = limiterSamples(RATE);
    expect(late).toBe(960);
    expect(through(new Limiter(RATE), sound)[0].subarray(late)).toEqual(sound.subarray(0, sound.length - late));
  });
});

describe('the hall', () => {
  const impulse = new Float32Array(BLOCK * 800);
  impulse[0] = 1;

  it('dies away in about the time that it is given, and is the same every time', () => {
    const [left, right] = through(new Hall(RATE, { seconds: 1 }), impulse);
    expect(through(new Hall(RATE, { seconds: 1 }), impulse)[0]).toEqual(left);
    expect(left).not.toEqual(right);
    // 30 dB in half a second; its high tones go faster.
    const fell = 20 * Math.log10(loudness(left, 9600, 14_400) / loudness(left, 33_600, 38_400));
    expect(fell).toBeGreaterThan(28);
    expect(fell).toBeLessThan(40);
  });

  it('stays as loud as it is, however long it sounds', () => {
    const [left] = through(new Hall(RATE, { seconds: 20 }), noise(BLOCK * 3000, 0.5));
    expect(peak(left)).toBeLessThan(3);
  });
});

describe('the tape', () => {
  it('repeats after the time between two echoes, softer each time', () => {
    const sound = new Float32Array(BLOCK * 500);
    for (let i = 0; i < 480; i++) sound[i] = Math.sin((2 * Math.PI * 1000 * i) / RATE);
    const [left] = through(new Tape(RATE, { seconds: 0.25, feedback: 0.6, tone: 0.65, flutter: 0 }), sound);
    const echo = (n: number) => loudness(left, 12_000 * n, 12_000 * n + 480);
    expect(loudness(left, 0, 11_900)).toBeLessThan(0.001);
    expect(echo(1)).toBeGreaterThan(0.5);
    expect(echo(2) / echo(1)).toBeGreaterThan(0.5);
    expect(echo(2) / echo(1)).toBeLessThan(0.65);
  });

  it('does not run away at the most feedback, on an unsteady tape', () => {
    const [left] = through(new Tape(RATE, { seconds: 0.05, feedback: 0.9, tone: 1, flutter: 1 }), noise(BLOCK * 3000, 0.5));
    expect(loudness(left, BLOCK * 2500)).toBeLessThan(loudness(left, BLOCK * 500, BLOCK * 1000) * 1.2);
  });
});

describe('the effects of a track', () => {
  const tracks = (effects: Partial<TrackEffects>) => [{ id: 't', output: 0, instrument: 'x', compressor: null, inserts: { ...NO_EFFECTS, ...effects } }];
  function play(effects: Partial<TrackEffects>, sound: Float32Array): StereoOutput {
    const inserts = new Inserts(RATE);
    inserts.setTracks(tracks(effects));
    const out = [sound.slice(), sound.slice()];
    for (let i = 0; i < sound.length; i += BLOCK) inserts.process([out], i, BLOCK);
    return out;
  }
  const sound = noise(BLOCK * 400, 0.2);

  it('leave a track without any as it is', () => {
    expect(play({}, sound)[0]).toEqual(sound);
  });

  it('distort more with more drive, and not at all without', () => {
    const with_ = (drive: number) => loudness(play({ distortion: { ...DISTORTION, drive, level: 0 } }, sound)[0]);
    expect(play({ distortion: { ...DISTORTION, drive: 0, level: 0 } }, sound)[0]).toEqual(sound);
    expect(with_(0.4)).toBeGreaterThan(with_(0.2));
    expect(with_(1)).toBeLessThanOrEqual(1);
  });

  it('make the sides differ, and stay within bounds at the most', () => {
    for (const effects of [{ chorus: CHORUS }, { phaser: PHASER }, { chorus: { rate: 8, depth: 1, mix: 1 } }, { phaser: { rate: 8, feedback: 0.95, mix: 1 } }]) {
      const [left, right] = play(effects, sound);
      expect(left).not.toEqual(right);
      expect(peak(left)).toBeLessThan(2);
    }
  });

  it('go on with what is in them when a knob turns', () => {
    const inserts = new Inserts(RATE);
    inserts.setTracks(tracks({ chorus: { rate: 1, depth: 1, mix: 1 } }));
    const block = (level: number): StereoOutput => [noise(BLOCK, level), noise(BLOCK, level)];
    for (let i = 0; i < 40; i++) inserts.process([block(0.5)], 0, BLOCK);
    inserts.setTracks(tracks({ chorus: { rate: 1, depth: 0.9, mix: 1 } }));
    const after = block(0);
    inserts.process([after], 0, BLOCK);
    expect(peak(after[0])).toBeGreaterThan(0.1);
  });
});
