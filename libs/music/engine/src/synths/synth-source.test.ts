import type { OscillatorPatch, Song, SynthPatch } from '@mintplayer/music-model';
import { apply, changeTrack } from '@mintplayer/music-model';
import { counter, songWithTracks, withNotes } from '@mintplayer/music-model/src/testing';
import { HeadlessEngine } from '../headless';
import { assignOutputs, changes, loadsOf, scoreOf } from '../score';
import { SYNTH_PATCHES } from './patches';
import { SynthSource } from './synth-source';

const RATE = 48_000;
/** A steady sine without a filter in the way. */
const SINE: OscillatorPatch = {
  kind: 'oscillators',
  gain: 0.2,
  oscillators: [{ wave: 'sine', level: 1, semitones: 0, detune: 0, pan: 0 }],
  noise: 0,
  amp: { attack: 0.001, decay: 0.001, sustain: 1, release: 0.01 },
  filter: { cutoff: 16_000, keyTrack: 0, envelope: 0, resonance: 0.7 },
  filterEnvelope: { attack: 0.001, decay: 0.1, sustain: 1, release: 0.1 },
};

/** A track that holds one note for a bar. */
function song(synth: SynthPatch | null): Song {
  const { song: empty, voices } = songWithTracks(1);
  const written = withNotes(empty, voices[0], [[[0, 1], [1, 1]]], counter());
  return apply(written, changeTrack(written, 't1', { synth }));
}

function playing(what: Song): HeadlessEngine {
  const engine = new HeadlessEngine({ sampleRate: RATE, sources: [new SynthSource(RATE)] });
  engine.setSong(what);
  engine.send({ type: 'play' });
  return engine;
}

const loudness = (samples: Float32Array): number => Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);

describe('the sound that a track has of its own', () => {
  it('is played without loading anything, and instead of the instrument', () => {
    const own = song(SINE);
    expect([...loadsOf(scoreOf(own, assignOutputs(own, 32)))]).toEqual([]);
    expect(loudness(playing(own).record(4800, 0)[0])).toBeGreaterThan(0.05);
    expect(loudness(playing(song(null)).record(4800, 0)[0])).toBe(0);
  });

  it('is the same as that of an instrument with the same numbers', () => {
    const own = playing(song(SYNTH_PATCHES['pad-newage'])).record(9600, 0);
    const named = playing(song(null));
    named.load('piano', { kind: 'synth', patch: 'pad-newage' });
    expect(named.record(9600, 0)).toEqual(own);
  });

  it('changes in the note that sounds, while a slider is dragged and when it is let go', () => {
    const before = song(SINE);
    const engine = playing(before);
    engine.record(4800, 0);
    const loud = loudness(engine.record(4800, 0)[0]);
    engine.send({ type: 'synth', track: 't1', patch: { ...SINE, gain: 0.1 } });
    expect(loudness(engine.record(4800, 0)[0]) / loud).toBeCloseTo(0.5, 1);
    engine.setSong(apply(before, changeTrack(before, 't1', { synth: { ...SINE, gain: 0.05 } })));
    expect(loudness(engine.record(4800, 0)[0]) / loud).toBeCloseTo(0.25, 1);
    expect(engine.core.voiceCount).toBe(1);
  });

  it('is not given to a track that plays its instrument, and goes when it is taken back', () => {
    const engine = playing(song(null));
    engine.send({ type: 'synth', track: 't1', patch: SINE });
    expect(loudness(engine.record(4800, 0)[0])).toBe(0);
    const own = playing(song(SINE));
    own.record(4800, 0);
    own.setSong(song(null));
    expect(own.core.voiceCount).toBe(0);
  });

  it('is sent only when it changed', () => {
    const [before, same, other] = [song(SINE), song({ ...SINE }), song({ ...SINE, noise: 0.1 })];
    const outputs = assignOutputs(before, 32);
    expect(changes(scoreOf(before, outputs), scoreOf(same, outputs))).toEqual({});
    expect(Object.keys(changes(scoreOf(before, outputs), scoreOf(other, outputs)))).toEqual(['tracks']);
  });

  it('plays the ends of every slider without a sample that is not a number', () => {
    const extremes: SynthPatch[] = [
      { ...SINE, oscillators: [{ wave: 'saw', level: 1, semitones: 48, detune: 100, pan: 1 }], filter: { cutoff: 20_000, keyTrack: 1, envelope: 8, resonance: 20 } },
      { ...SINE, amp: { attack: 0, decay: 0, sustain: 0, release: 0 }, filter: { cutoff: 20, keyTrack: 0, envelope: -8, resonance: 0.5 } },
      { ...SINE, fm: { ratio: 32, index: 32, decay: 0, sustainIndex: 32 }, vibrato: { rate: 20, cents: 200, delay: 0 }, sweep: { rate: 20, octaves: 6 } },
    ];
    for (const patch of extremes) for (const channel of playing(song(patch)).record(9600, 0)) expect(channel.every(Number.isFinite)).toBe(true);
  });
});
