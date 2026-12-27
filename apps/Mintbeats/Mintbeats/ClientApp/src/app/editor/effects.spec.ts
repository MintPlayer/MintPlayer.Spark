import { COMPRESSOR, FLAT, NO_EFFECTS, SONG_MIX } from '@mintplayer/music-model';
import type { Knob } from './effects';
import { COMPRESSOR_KNOBS, EQUALIZER_KNOBS, fromHertz, hasEffects, SEND_KNOBS, SONG_KNOBS, toHertz } from './effects';

/** Each slider reads back what it turned, and turns nothing else. */
function check<T extends object>(knobs: readonly Knob<T>[], start: T): void {
  for (const knob of knobs) {
    for (const value of [knob.min, knob.max]) {
      const turned = knob.turn(start, value);
      expect(knob.read(turned), knob.key).toBe(value);
      for (const other of knobs) if (other !== knob) expect(other.read(turned), `${knob.key} and ${other.key}`).toBe(other.read(start));
    }
  }
}

describe('the sliders of the effects', () => {
  it('read back what they turned', () => {
    check(EQUALIZER_KNOBS, FLAT);
    check(COMPRESSOR_KNOBS, COMPRESSOR);
    check(SEND_KNOBS, NO_EFFECTS);
    check(SONG_KNOBS, SONG_MIX);
  });

  it('go through the tones in equal steps', () => {
    expect([toHertz(0), toHertz(50), toHertz(100)]).toEqual([100, 1000, 10_000]);
    expect(fromHertz(1000)).toBe(50);
  });

  it('know whether a track has any', () => {
    expect(hasEffects(NO_EFFECTS)).toBe(false);
    expect(hasEffects({ ...NO_EFFECTS, delay: 0.1 })).toBe(true);
    expect(hasEffects({ ...NO_EFFECTS, equalizer: FLAT })).toBe(true);
  });
});
