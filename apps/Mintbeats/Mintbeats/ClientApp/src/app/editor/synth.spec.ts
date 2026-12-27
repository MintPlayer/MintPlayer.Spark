import { INSTRUMENTS } from '@mintplayer/music-bank';
import type { OscillatorPatch } from '@mintplayer/music-model';
import { SYNTH_MODELS } from '@mintplayer/music-model';
import type { Knob } from './knob';
import { AMP_KNOBS, EXTRAS, FILTER_ENVELOPE_KNOBS, FILTER_KNOBS, FM_KNOBS, LEVEL_KNOBS, NEW_OSCILLATOR, OSCILLATOR_KNOBS, patchOf, SWEEP_KNOBS, VIBRATO_KNOBS } from './synth';
import { firstOf, MODEL_AMP_KNOBS, soundKnobs, startKnobs } from './synth-models';

const START = patchOf({ synth: null, instrument: 'gm:81' }) as OscillatorPatch;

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
      const patch = patchOf({ synth: null, instrument: id }) as OscillatorPatch;
      for (const knob of [...LEVEL_KNOBS, ...FILTER_KNOBS, ...FILTER_ENVELOPE_KNOBS, ...AMP_KNOBS]) {
        const value = knob.read(patch);
        expect(value >= knob.min && value <= knob.max, `${id}: ${knob.key} ${value}`).toBe(true);
      }
    }
  });

  it('are those of the model that makes the sound, each with a name of its own', () => {
    for (const model of SYNTH_MODELS) {
      const first = firstOf(model);
      for (const knobs of [soundKnobs(model), startKnobs(model), MODEL_AMP_KNOBS]) {
        check(knobs, first);
        expect(new Set(knobs.map((k) => k.key)).size, model).toBe(knobs.length);
        for (const knob of knobs) expect(knob.read(first) >= knob.min && knob.read(first) <= knob.max, `${model}: ${knob.key}`).toBe(true);
      }
    }
  });

  it('are for synths only', () => {
    expect(patchOf({ synth: null, instrument: 'gm:0' })).toBeNull();
    expect(patchOf({ synth: START, instrument: 'gm:0' })).toBe(START);
  });
});
