import type { AutomationPoint, ModelPatch, OscillatorPatch } from '@mintplayer/music-model';
import { addTrack, apply, changeTrack, emptySong, insertBars, MAX_POINTS, NO_AUTOMATION, NO_EFFECTS, removeTrack, setPoint, SONG_MIX } from '@mintplayer/music-model';
import { counter } from '@mintplayer/music-model/src/testing';
import { readFragment, writeFragment } from '../fragment';
import { randomSong } from '../testing';
import { pitch } from './fields';
import { validateOps, validateSong } from './validate';

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

describe('validating what comes from the server', () => {
  it('passes a real song and real edits as they are', () => {
    const song = randomSong(3);
    const result = validateSong(copy(song));
    expect(result).toEqual({ ok: true, value: song });
    const added = addTrack(song, { name: 'a', instrument: 'gm:0', clefs: ['treble'], transpose: 0, volume: 1, pan: 0, mute: false, solo: false }, counter());
    const after = apply(song, added);
    const ops = [...added, ...insertBars(after, 1, 2, () => 'unused'), ...removeTrack(after, Object.keys(song.tracks)[0])];
    expect(validateOps(copy(ops))).toEqual({ ok: true, value: ops });
  });

  it('opens a song from before there were effects, lines and synths', () => {
    const { mix: _, tracks, ...old } = copy(randomSong(3));
    const before = Object.fromEntries(Object.values(tracks).map(({ effects: _effects, automation: _automation, synth: _synth, ...track }) => [track.id, track]));
    const result = validateSong({ ...old, tracks: before });
    expect(result.ok && result.value.mix).toEqual(SONG_MIX);
    expect(result.ok && Object.values(result.value.tracks).every((t) => t.effects === NO_EFFECTS && t.automation === NO_AUTOMATION && t.synth === null)).toBe(true);
  });

  it('takes the part of a chord that a key sounds only above nothing and up to all of it', () => {
    const passes = (part: number): boolean => pitch({ step: 0, alter: 0, octave: 4, part }, 'p').part === part;
    expect([0.001, 0.5, 1].every(passes)).toBe(true);
    for (const part of [0, -1, 1.1]) expect(() => passes(part)).toThrow();
  });

  it('takes a line only when its points are in order, in range and not too many', () => {
    const song = randomSong(3);
    const [id] = Object.keys(song.tracks);
    const drawn = apply(song, setPoint(song, id, 'pan', { at: [1, 1], value: -1 }));
    expect(validateSong(copy(drawn))).toEqual({ ok: true, value: drawn });
    const withVolume = (volume: readonly AutomationPoint[]): boolean => {
      const track = { ...song.tracks[id], automation: { ...NO_AUTOMATION, volume } };
      return validateSong(copy({ ...song, tracks: { ...song.tracks, [id]: track } })).ok;
    };
    expect(withVolume([{ at: [0, 1], value: 0 }, { at: [1, 2], value: 1 }])).toBe(true);
    expect(withVolume([{ at: [1, 2], value: 0 }, { at: [1, 2], value: 1 }])).toBe(false);
    expect(withVolume([{ at: [0, 1], value: -0.1 }])).toBe(false);
    expect(withVolume(Array.from({ length: MAX_POINTS + 1 }, (_, i): AutomationPoint => ({ at: [i, 1], value: 0 })))).toBe(false);
  });

  it('takes the sound of a synth only within what the engine plays', () => {
    const song = randomSong(3);
    const [id] = Object.keys(song.tracks);
    const envelope = { attack: 0.01, decay: 0.2, sustain: 0.5, release: 0.1 };
    const patch: OscillatorPatch = {
      kind: 'oscillators',
      gain: 0.1,
      oscillators: [{ wave: 'saw', level: 1, semitones: 0, detune: 5, pan: 0 }],
      noise: 0,
      fm: { ratio: 2, index: 1, decay: 0.5, sustainIndex: 0 },
      amp: envelope,
      filter: { cutoff: 1000, keyTrack: 0.5, envelope: 1, resonance: 1 },
      filterEnvelope: envelope,
    };
    const own = apply(song, changeTrack(song, id, { synth: patch }));
    expect(validateSong(copy(own))).toEqual({ ok: true, value: own });
    const passes = (synth: object): boolean => validateSong(copy({ ...song, tracks: { ...song.tracks, [id]: { ...song.tracks[id], synth } } })).ok;
    expect(passes({ ...patch, gain: 50 })).toBe(false);
    expect(passes({ ...patch, oscillators: [] })).toBe(false);
    expect(passes({ ...patch, oscillators: [{ ...patch.oscillators[0], wave: 'noise' }] })).toBe(false);
    expect(passes({ ...patch, filter: { ...patch.filter, resonance: 0 } })).toBe(false);

    const model: ModelPatch = {
      kind: 'model', model: 'string', gain: 0.4, harmonics: 0.2, timbre: 0.5, morph: 0.7, envelope: { pitch: -1, timbre: 0.5, morph: 0, decay: 0.3 }, amp: envelope, gate: 1,
    };
    const modelled = apply(song, changeTrack(song, id, { synth: model }));
    expect(validateSong(copy(modelled))).toEqual({ ok: true, value: modelled });
    expect(passes({ ...model, model: 'speech' })).toBe(false);
    expect(passes({ ...model, morph: 1.1 })).toBe(false);
    expect(passes({ ...model, envelope: { ...model.envelope, pitch: 2 } })).toBe(false);
    // Each kind has its own fields, and there is no third one.
    expect(passes({ ...model, kind: 'oscillators' })).toBe(false);
    expect(passes({ ...patch, kind: 'other' })).toBe(false);
  });

  it('drops fields it does not know', () => {
    const result = validateSong({ ...copy(emptySong()), owner: 'somebody' });
    expect(result.ok && 'owner' in result.value).toBe(false);
  });

  it.each([
    ['not an object', null],
    ['no bars', { ...emptySong(), bars: 0 }],
    ['too many bars', { ...emptySong(), bars: 1e9 }],
    ['a tempo map that starts late', { ...emptySong(), tempos: [{ at: [1, 1], bpm: 100 }] }],
    ['a reverb of a kind that we do not have', { ...emptySong(), mix: { ...SONG_MIX, reverb: { ...SONG_MIX.reverb, kind: 'cave' } } }],
    ['an echo that never ends', { ...emptySong(), mix: { ...SONG_MIX, delay: { ...SONG_MIX.delay, feedback: 1 } } }],
    ['endless repeats', { ...emptySong(), repeats: [{ from: 0, to: 1, times: 1e9, endings: [] }] }],
    ['a track under a name that every object has', JSON.parse('{"tracks": {"__proto__": {}}}')],
  ])('refuses %s with an error value', (_, value) => {
    const result = validateSong(value === null ? value : { ...copy(emptySong()), ...value });
    expect(result.ok).toBe(false);
  });

  it('does not throw on a value that throws when it is read', () => {
    const hostile = {
      get bars(): number {
        throw new Error('gotcha');
      },
    };
    expect(validateSong(hostile)).toEqual({ ok: false, error: { path: '', reason: 'unreadable' } });
  });

  it.each([
    [[{ type: 'unknown' }]],
    [[{ type: 'record', kind: 'event', track: 't', clip: 'c', id: 'constructor', before: null, after: null }]],
    [[{ type: 'bars', bar: 0, count: 0, at: [0, 1], length: [1, 1] }]],
    [[{ type: 'song', before: {}, after: { bars: 4 } }]],
    [{ length: 1 }],
  ])('refuses the edits %j', (ops) => {
    expect(validateOps(ops).ok).toBe(false);
  });

  it('reads back a fragment of the clipboard, and nothing else', () => {
    const fragment = {
      length: [1, 4] as const,
      events: [{ id: 'a', staff: 0, voice: 0, at: [0, 1] as const, length: [1, 4] as const, pitches: [{ step: 0, alter: 0, octave: 4 }], velocity: 80 }],
      tuplets: [],
      slurs: [],
    };
    expect(readFragment(writeFragment(fragment))).toEqual(fragment);
    expect(readFragment('X:1')).toBeNull();
    expect(readFragment('{"format":"mintbeats-fragment","version":2}')).toBeNull();
    expect(readFragment(writeFragment({ ...fragment, events: [{ ...fragment.events[0], velocity: 1000 }] }))).toBeNull();
  });
});
