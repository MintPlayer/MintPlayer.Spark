import * as commands from './commands';
import type { Op } from './ops';
import { apply } from './ops';
import type { Pitch } from './pitch';
import { fromMidi, toMidi } from './pitch';
import type { Song } from './song';
import type { TrackTab } from './tab';
import { cleanTechnique, fingeringOf, fretOf, GUITAR, tabOf, withTab } from './tab';
import { clipOf, guitarSong } from './testing';

const TAB: TrackTab = { tuning: GUITAR, capo: 0, view: 'both' };

/** Each note as "fret@string" from its lowest pitch, in time. */
function placesIn({ song, ref }: { readonly song: Song; readonly ref: Parameters<typeof clipOf>[1] }): readonly string[] {
  const clip = clipOf(song, ref);
  const fingering = fingeringOf(clip, song.tracks[ref.track].tab ?? TAB);
  return Object.values(clip.events)
    .sort((a, b) => a.at[0] / a.at[1] - b.at[0] / b.at[1])
    .map((e) => (fingering.get(e.id) ?? []).map((p) => (p === null ? '-' : `${p.fret}@${p.string}`)).join(' '));
}

/** A song, and what a command makes of the notes at these places in it. */
function edited(chords: readonly (readonly (number | Pitch)[])[], tab: TrackTab = TAB) {
  const { song, ref, events } = guitarSong(chords, tab);
  const pick = (...at: number[]) => ({ track: ref.track, clip: ref.clip, events: new Set(at.map((i) => events[i])) });
  const after = (ops: readonly Op[]) => {
    const next = apply(song, ops);
    return { song: next, ref, places: placesIn({ song: next, ref }), notes: events.map((id) => clipOf(next, ref).events[id]) };
  };
  return { song, ref, pick, after, places: placesIn({ song, ref }) };
}

describe('the frets of a tab', () => {
  it('hold an open chord as every player does', () => {
    expect(edited([[40, 47, 52, 55, 59, 64]]).places).toEqual(['0@6 2@5 2@4 0@3 0@2 0@1']);
  });

  it('keep a string that somebody chose, and give no string to what is out of reach', () => {
    expect(edited([[withTab(fromMidi(64), { string: 3 })]]).places).toEqual(['9@3']);
    expect(edited([[30], [95]]).places).toEqual(['-', '-']);
  });

  it('count from the capo, which leaves fewer of them', () => {
    const tab = { ...TAB, capo: 2 };
    expect(fretOf(tab, 6, 42)).toBe(0);
    expect(fretOf(tab, 6, 41)).toBeNull();
    expect(fretOf(tab, 6, 64)).toBe(22);
    expect(fretOf(tab, 6, 65)).toBeNull();
  });

  it('stay where the hand is', () => {
    // Up the neck, the open E would be a jump back: it stays on its neighbours' side only as long as that is cheaper.
    const [first, , last] = edited([[72], [74], [76]]).places;
    expect(first.endsWith('@1')).toBe(true);
    expect(last.endsWith('@1')).toBe(true);
  });

  it('are for an instrument on one staff only', () => {
    expect(tabOf({ clefs: ['treble'], tab: TAB })).toBe(TAB);
    expect(tabOf({ clefs: ['treble', 'bass'], tab: TAB })).toBeNull();
    expect(tabOf({ clefs: ['percussion'], tab: TAB })).toBeNull();
  });
});

describe('writing on strings', () => {
  it('puts a fret in a chord, and changes the one that is on the string', () => {
    const { song, pick, after } = edited([[64]]);
    const more = after(commands.setFret(song, pick(0), 2, 1, (midi) => fromMidi(midi)));
    expect(more.places).toEqual(['1@2 0@1']);
    expect(after(commands.setFret(song, pick(0), 1, 3, (midi) => fromMidi(midi))).places).toEqual(['3@1']);
  });

  it('writes no fret that the neck does not have', () => {
    const { song, pick } = edited([[64]]);
    expect(commands.setFret(song, pick(0), 1, 25, (midi) => fromMidi(midi))).toEqual([]);
    expect(commands.setFret(song, pick(0), 7, 1, (midi) => fromMidi(midi))).toEqual([]);
  });

  it('takes a fret out of a chord, and the note away with its last one', () => {
    const { song, ref, pick, after } = edited([[60, 64]]);
    expect(after(commands.removeFret(song, pick(0), 2)).places).toEqual(['0@1']);
    expect(commands.removeFret(song, pick(0), 6)).toEqual([]);
    const one = edited([[64]]);
    expect(Object.keys(clipOf(apply(one.song, commands.removeFret(one.song, one.pick(0), 1)), ref).events)).toEqual([]);
  });

  it('moves a sound to another string, as a whole chord or not at all', () => {
    const { song, pick, after } = edited([[64], [60, 64]]);
    expect(after(commands.moveString(song, pick(0), 1)).places[0]).toBe('5@2');
    expect(commands.moveString(song, pick(0), -1)).toEqual([]);
    expect(after(commands.moveString(song, pick(1), 1)).places[1]).toBe('5@3 5@2');
  });

  it('lets two pitches trade strings', () => {
    const { song, pick, after } = edited([[withTab(fromMidi(64), { string: 2 }), withTab(fromMidi(67), { string: 1 })]]);
    const { notes } = after(commands.setString(song, pick(0), 67, 2));
    expect(notes[0].pitches.map((p) => p.string)).toEqual([undefined, 2]);
  });

  it('keeps a string while a note moves, for as long as it is there', () => {
    const { song, pick, after } = edited([[withTab(fromMidi(64), { string: 2, technique: { vibrato: 'wide' } })]]);
    expect(after(commands.moveSemitones(song, pick(0), 1)).notes[0].pitches[0]).toMatchObject({ string: 2, technique: { vibrato: 'wide' } });
    const down = after(commands.moveSemitones(song, pick(0), -12)).notes[0].pitches[0];
    expect(down.string).toBeUndefined();
    expect(down.technique).toEqual({ vibrato: 'wide' });
  });
});

describe('techniques', () => {
  it('are left out when there is nothing in them', () => {
    expect(cleanTechnique({ mute: false, bend: [{ at: 0, semitones: 0 }] })).toBeUndefined();
    expect(cleanTechnique({ link: 'slide', slideOut: 'up' })).toEqual({ link: 'slide' });
  });

  it('link two notes on one string that both can be played on', () => {
    // An open E goes to the A below it: not on the first string.
    const { song, pick, after } = edited([[64], [59]]);
    const { notes } = after(commands.setTechnique(song, pick(0), { link: 'hammer' }));
    expect(notes[0].pitches[0]).toMatchObject({ string: 2, technique: { link: 'hammer' } });
    expect(notes[1].pitches[0].string).toBe(2);
  });

  it('link nothing without another note right after it', () => {
    const { song, pick } = edited([[64], [64]]);
    expect(commands.setTechnique(song, pick(1), { link: 'slide' })).toEqual([]);
    expect(commands.setTechnique(song, pick(0), { link: 'slide' })).toEqual([]);
  });

  it('change one string of a chord when that is what is meant', () => {
    const { song, pick, after } = edited([[60, 64]]);
    const { notes } = after(commands.setTechnique(song, pick(0), { vibrato: 'slight' }, 1));
    expect(notes[0].pitches.map((p) => p.technique)).toEqual([undefined, { vibrato: 'slight' }]);
    const all = after(commands.setTechnique(song, pick(0), { mute: true })).notes[0];
    expect(all.pitches.map((p) => p.technique)).toEqual([{ mute: true }, { mute: true }]);
    expect(all.pitches.map(toMidi)).toEqual([60, 64]);
  });

  it('are taken away with null', () => {
    const { song, pick, after } = edited([[withTab(fromMidi(64), { technique: { mute: true, vibrato: 'wide' } })]]);
    expect(after(commands.setTechnique(song, pick(0), { mute: null })).notes[0].pitches[0].technique).toEqual({ vibrato: 'wide' });
  });
});
