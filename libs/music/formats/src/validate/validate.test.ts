import { addTrack, apply, emptySong, insertBars, NO_EFFECTS, removeTrack, SONG_MIX } from '@mintplayer/music-model';
import { counter } from '@mintplayer/music-model/src/testing';
import { readFragment, writeFragment } from '../fragment';
import { randomSong } from '../testing';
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

  it('opens a song from before there were effects', () => {
    const { mix: _, tracks, ...old } = copy(randomSong(3));
    const before = Object.fromEntries(Object.values(tracks).map(({ effects: _effects, ...track }) => [track.id, track]));
    const result = validateSong({ ...old, tracks: before });
    expect(result.ok && result.value.mix).toEqual(SONG_MIX);
    expect(result.ok && Object.values(result.value.tracks).every((t) => t.effects === NO_EFFECTS)).toBe(true);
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
