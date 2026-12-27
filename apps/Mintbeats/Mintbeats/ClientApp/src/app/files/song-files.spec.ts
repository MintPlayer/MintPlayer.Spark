import type { NewId, NoteEvent, Song, Track } from '@mintplayer/music-model';
import { apply, emptySong, fraction, invert, NO_AUTOMATION, NO_EFFECTS, ZERO } from '@mintplayer/music-model';
import { describe, expect, it } from 'vitest';
import { abcFile, abcObstacle, fileName, type ImportPlan, noteCount, partOf, planImport, SERVER_LIMITS, trackFragment, webLink, withNames } from './song-files';

const counter = (prefix: string): NewId => {
  let n = 0;
  return () => `${prefix}${++n}`;
};

const note = (id: string, at: number, pitchStep = 0): NoteEvent => ({
  id,
  staff: 0,
  voice: 0,
  at: fraction(at, 4),
  length: fraction(1, 4),
  pitches: [{ step: pitchStep, alter: 0, octave: 4 } as NoteEvent['pitches'][number]],
  velocity: 80,
});

function track(id: string, order: number, events: readonly NoteEvent[]): Track {
  return {
    id, order, name: id, instrument: 'gm:73', clefs: ['treble'], transpose: 0, volume: 0.8, pan: 0, effects: NO_EFFECTS, automation: NO_AUTOMATION, synth: null, tab: null, mute: false, solo: false,
    clips: {
      c: { id: 'c', length: null, events: Object.fromEntries(events.map((e) => [e.id, e])), tuplets: {}, slurs: {} },
    },
    placements: { p: { id: 'p', clip: 'c', at: ZERO } },
  };
}

const songWith = (bars: number, ...tracks: Track[]): Song => ({ ...emptySong(bars), tracks: Object.fromEntries(tracks.map((t) => [t.id, t])) });

const opsOf = (plan: ImportPlan) => {
  if (!('ops' in plan)) throw new Error(`refused: ${plan.refusal.code}`);
  return plan.ops;
};

describe('withNames', () => {
  it('calls a track without a name after its instrument, and leaves the others', () => {
    const song: Song = { ...emptySong(), tracks: { a: { ...track('a', 0, []), name: ' ' }, b: track('b', 1, []) } };
    expect(Object.values(withNames(song, (id) => `the ${id}`).tracks).map((t) => t.name)).toEqual(['the gm:73', 'b']);
  });
});

describe('planImport', () => {
  const imported: Song = { ...songWith(2, track('in', 0, [note('a', 0), note('b', 1, 2)])), meters: [{ bar: 0, beats: 3, unit: 4 }] };

  it('takes over the whole song when the open one has no notes, and can be undone', () => {
    const open = songWith(16, track('empty', 0, []));
    const ops = opsOf(planImport(open, imported, counter('n')));
    const next = apply(open, ops);

    expect(next.bars).toBe(2);
    expect(next.meters).toEqual(imported.meters);
    expect(Object.keys(next.tracks)).toEqual(['n1']);
    expect(noteCount(next)).toBe(2);
    expect(apply(next, invert(ops))).toEqual(open);
  });

  it('adds tracks to a song with notes and leaves what is shared', () => {
    const open = songWith(4, track('mine', 0, [note('x', 0)]));
    const next = apply(open, opsOf(planImport(open, imported, counter('n'))));

    expect(next.meters).toEqual(open.meters);
    expect(next.bars).toBe(4);
    expect(Object.values(next.tracks).map((t) => t.order)).toEqual([0, 1]);
    expect(noteCount(next)).toBe(3);
  });

  it('grows the song when what comes in is longer', () => {
    const open = songWith(1, track('mine', 0, [note('x', 0)]));
    const long = songWith(3, track('in', 0, [note('a', 9)]));
    expect(apply(open, opsOf(planImport(open, long, counter('n')))).bars).toBe(3);
  });

  it('gives new ids, so that the same file goes in twice', () => {
    const open = songWith(4, track('mine', 0, [note('x', 0)]));
    const newId = counter('n');
    const once = apply(open, opsOf(planImport(open, imported, newId)));
    const twice = apply(once, opsOf(planImport(once, imported, newId)));
    expect(Object.keys(twice.tracks)).toHaveLength(3);
    expect(noteCount(twice)).toBe(5);
  });

  it('refuses more tracks than a song may have', () => {
    const many = songWith(1, ...Array.from({ length: SERVER_LIMITS.tracks }, (_, i) => track(`t${i}`, i, [note(`e${i}`, 0)])));
    expect(planImport(many, imported, counter('n'))).toEqual({ refusal: { code: 'tooManyTracks', limit: SERVER_LIMITS.tracks } });
  });

  it('refuses more bars than the server takes', () => {
    const long = { ...imported, bars: SERVER_LIMITS.bars + 1 };
    expect(planImport(emptySong(), long, counter('n'))).toEqual({ refusal: { code: 'tooManyBars', limit: SERVER_LIMITS.bars } });
  });
});

describe('fileName', () => {
  it('keeps a title that any system takes', () => {
    expect(fileName('Scale exercise', 'midi')).toBe('Scale exercise.mid');
    expect(fileName('../a:b*c?', 'abc')).toBe('a b c.abc');
    expect(fileName('  ', 'wav')).toBe('song.wav');
    expect(fileName('a/b', 'opus')).toBe('a b.opus');
    expect(fileName('a/b', 'mp3')).toBe('a b.mp3');
    expect(fileName('a/b', 'pdf')).toBe('a b.pdf');
    expect(fileName('CON', 'musicxml')).toBe('song.musicxml');
    expect(fileName('x'.repeat(300), 'wav')).toHaveLength(84);
  });
});

describe('ABC', () => {
  it('takes a track from the start of the song', () => {
    const fragment = trackFragment(track('t', 0, [note('a', 2)]));
    expect(fragment?.events[0].at).toEqual(fraction(1, 2));
    expect(fragment?.length).toEqual(fraction(3, 4));
    expect(trackFragment(track('t', 0, []))).toBeNull();
  });

  it('says why a song with changes can not be written', () => {
    const song = emptySong();
    expect(abcObstacle(song)).toBeNull();
    expect(abcObstacle({ ...song, keys: [...song.keys, { bar: 2, fifths: 1, mode: 'major' }] })).toBe('keys');
  });

  it('puts the title and tempo in the header and the credits in comments', () => {
    const text = abcFile('X:1\nM:4/4\nL:1/8\nK:C\nC2 |\n', { title: 'A\nB', composer: '', bpm: 90, comments: ['Sounds by somebody'] });
    expect(text).toBe('X:1\nT:A B\nM:4/4\nL:1/8\nQ:1/4=90\nK:C\nC2 |\n% Sounds by somebody\n');
  });
});

describe('webLink', () => {
  it('links to the web only', () => {
    expect(webLink('https://example.org/tune')).toBe('https://example.org/tune');
    expect(webLink('javascript:alert(1)')).toBeNull();
    expect(webLink('a book')).toBeNull();
    expect(webLink(null)).toBeNull();
  });
});

it('prints one part of a song, or all of them', () => {
  const track = (id: string) => ({ id }) as Song['tracks'][string];
  const song = { ...emptySong(), tracks: { a: track('a'), b: track('b') } };
  expect(Object.keys(partOf(song, 'b').tracks)).toEqual(['b']);
  expect(partOf(song, '')).toBe(song);
  expect(partOf(song, undefined)).toBe(song);
});
