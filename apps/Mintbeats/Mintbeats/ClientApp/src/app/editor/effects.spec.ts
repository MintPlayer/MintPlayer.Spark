import { CHORUS, COMPRESSOR, DISTORTION, FLAT, NO_EFFECTS, PHASER, SONG_MIX, WARM_COMPRESSOR } from '@mintplayer/music-model';
import {
  CHORUS_KNOBS, COMPRESSOR_KNOBS, DISTORTION_KNOBS, EQUALIZER_KNOBS, fromHertz, hasEffects, PHASER_KNOBS, SEND_KNOBS, SONG_KNOBS, TAPE_KNOBS, toHertz, WARM_KNOBS,
} from './effects';
import type { Knob } from './knob';
import { rowsOf } from './knob';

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
    check([...SONG_KNOBS, ...TAPE_KNOBS], SONG_MIX);
    check(WARM_KNOBS, WARM_COMPRESSOR);
    check(DISTORTION_KNOBS, DISTORTION);
    check(CHORUS_KNOBS, CHORUS);
    check(PHASER_KNOBS, PHASER);
  });

  it('turn the newest of what they are for, not what they were drawn with', () => {
    let mix = SONG_MIX;
    const rows = rowsOf(SONG_KNOBS, mix, (edit) => (mix = edit(mix)));
    rows.find((r) => r.key === 'reverbSeconds')?.turn(5, true);
    rows.find((r) => r.key === 'reverbVolume')?.turn(30, true);
    expect(mix.reverb).toEqual({ ...SONG_MIX.reverb, seconds: 5, volume: 0.3 });
  });

  it('go through the tones in equal steps', () => {
    expect([toHertz(0), toHertz(50), toHertz(100)]).toEqual([100, 1000, 10_000]);
    expect(fromHertz(1000)).toBe(50);
  });

  it('know whether a track has any', () => {
    expect(hasEffects(NO_EFFECTS)).toBe(false);
    expect(hasEffects({ ...NO_EFFECTS, delay: 0.1 })).toBe(true);
    expect(hasEffects({ ...NO_EFFECTS, equalizer: FLAT })).toBe(true);
    expect(hasEffects({ ...NO_EFFECTS, phaser: PHASER })).toBe(true);
  });
});
