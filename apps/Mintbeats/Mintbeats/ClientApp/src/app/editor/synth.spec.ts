import { INSTRUMENTS } from '@mintplayer/music-bank';
import type { SynthPatch } from '@mintplayer/music-model';
import type { Knob } from './knob';
import { AMP_KNOBS, EXTRAS, FILTER_ENVELOPE_KNOBS, FILTER_KNOBS, FM_KNOBS, LEVEL_KNOBS, NEW_OSCILLATOR, OSCILLATOR_KNOBS, patchOf, SWEEP_KNOBS, VIBRATO_KNOBS } from './synth';

const START = patchOf({ synth: null, instrument: 'gm:81' }) as SynthPatch;

/** Each slider reads back what it turned, all the way, and turns nothing else. */
function check<T extends object>(knobs: readonly Knob<T>[], start: T): void {
  for (const knob of knobs) {
    for (let value = knob.min; value <= knob.max; value += (knob.max - knob.min) / 20) {
      const stepped = Math.round(value / knob.step) * knob.step;
      const turned = knob.turn(start, stepped);
      expect(knob.read(turned), `${knob.key} at ${stepped}`).toBeCloseTo(stepped, 6);
      for (const other of knobs) if (other !== knob) expect(other.read(turned), `${knob.key} and ${other.key}`).toBe(other.read(start));
    }
  }
}

describe('the sliders of a synth', () => {
  it('read back what they turned', () => {
    for (const knobs of [LEVEL_KNOBS, FILTER_KNOBS, FILTER_ENVELOPE_KNOBS, AMP_KNOBS]) check(knobs, START);
    check(OSCILLATOR_KNOBS, NEW_OSCILLATOR);
    check(VIBRATO_KNOBS, EXTRAS.vibrato);
    check(SWEEP_KNOBS, EXTRAS.sweep);
    check(FM_KNOBS, EXTRAS.fm);
  });

  it('can show every sound that we ship', () => {
    for (const { id } of INSTRUMENTS.filter((i) => i.patch !== undefined)) {
      const patch = patchOf({ synth: null, instrument: id }) as SynthPatch;
      for (const knob of [...LEVEL_KNOBS, ...FILTER_KNOBS, ...FILTER_ENVELOPE_KNOBS, ...AMP_KNOBS]) {
        const value = knob.read(patch);
        expect(value >= knob.min && value <= knob.max, `${id}: ${knob.key} ${value}`).toBe(true);
      }
    }
  });

  it('are for synths only', () => {
    expect(patchOf({ synth: null, instrument: 'gm:0' })).toBeNull();
    expect(patchOf({ synth: START, instrument: 'gm:0' })).toBe(START);
  });
});
