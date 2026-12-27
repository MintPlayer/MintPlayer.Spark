import { findInstrument } from '@mintplayer/music-bank';
import type { Track, TrackTab } from '@mintplayer/music-model';
import { GUITAR, TUNINGS } from '@mintplayer/music-model';
import { describe, expect, it } from 'vitest';
import { newTrack, onTrack } from './editor.service';
import { BENDS, bendOf, has, keyName, mayHaveTab, shapeOf, tabAfter, tabFor, toggled, tuningName, typedFret, withString, withStrings } from './tablature';

const instrument = (id: string) => {
  const found = findInstrument(id);
  if (found === undefined) throw new Error(`No instrument ${id}`);
  return found;
};
const TAB: TrackTab = { tuning: GUITAR, capo: 0, view: 'both' };

describe('the strings of a track', () => {
  it('come with a guitar, a bass and a banjo, and not with a piano or drums', () => {
    expect(tabFor(instrument('gm:25'))).toEqual(TAB);
    expect(tabFor(instrument('gm:33'))?.tuning).toEqual(TUNINGS['bass']);
    expect(tabFor(instrument('gm:0'))).toBeNull();
    expect(tabFor({ program: 25, drums: true, clefs: ['percussion'] })).toBeNull();
    expect(newTrack(instrument('gm:25'), 'Guitar').tab).toEqual(TAB);
  });

  it('follow another instrument, but not when somebody tuned them', () => {
    const [guitar, bass, piano] = ['gm:25', 'gm:33', 'gm:0'].map(instrument);
    const capo: TrackTab = { ...TAB, capo: 2, view: 'tab' };
    expect(tabAfter(capo, guitar, bass)).toEqual({ ...capo, tuning: TUNINGS['bass'] });
    const own: TrackTab = { ...TAB, tuning: TUNINGS['dadgad'] };
    expect(tabAfter(own, guitar, instrument('gm:27'))).toBe(own);
    expect(tabAfter(TAB, guitar, piano)).toBeNull();
    expect(tabAfter(null, piano, guitar)).toEqual(TAB);
  });

  it('are for one staff', () => {
    expect([mayHaveTab({ clefs: ['treble'] }), mayHaveTab({ clefs: ['treble', 'bass'] }), mayHaveTab({ clefs: ['percussion'] })]).toEqual([true, false, false]);
  });

  it('are added and taken away at the low side, and tuned one by one', () => {
    expect(withStrings(TAB, 7).tuning).toEqual(TUNINGS['guitar7']);
    expect(withStrings(withStrings(TAB, 7), 6)).toEqual(TAB);
    expect([withStrings(TAB, 0), withStrings(TAB, 13)]).toEqual([TAB, TAB]);
    expect(tuningName(withString(TAB, 6, 38).tuning)).toBe('dropD');
    expect(tuningName(withString(TAB, 1, 65).tuning)).toBeNull();
    expect(GUITAR.map(keyName)).toEqual(['E2', 'A2', 'D3', 'G3', 'B3', 'E4']);
  });
});

describe('the caret', () => {
  const on = (tab: TrackTab | null, string: number | null, clefs: Track['clefs'] = ['treble']) => onTrack({ clefs, tab } as Track, { track: 't', staff: 0, string, time: [0, 1] }).string;

  it('stands on a string only where there is one', () => {
    expect([on(TAB, null), on(TAB, 4), on(TAB, 9)]).toEqual([null, 4, 6]);
    expect([on({ ...TAB, view: 'tab' }, null), on({ ...TAB, view: 'staff' }, 4), on(null, 4)]).toEqual([1, null, null]);
    expect(on(TAB, 4, ['treble', 'bass'])).toBeNull();
  });
});

describe('typing a fret', () => {
  it('makes one of two digits, as long as the neck goes', () => {
    expect([typedFret(null, 1, 24), typedFret(1, 2, 24), typedFret(2, 5, 24), typedFret(1, 9, 17), typedFret(0, 5, 24)]).toEqual([1, 12, 5, 9, 5]);
  });
});

describe('the ways to play', () => {
  it('tells every bend that it makes', () => {
    for (const shape of BENDS) for (const semitones of [1, 2, 3, 4]) expect(shapeOf(bendOf(shape, semitones))).toEqual({ shape, semitones });
    expect(shapeOf(undefined)).toBeNull();
  });

  it('goes on with a button, and off with it again', () => {
    expect(toggled({}, 'hammer')).toEqual({ link: 'hammer', slideOut: null });
    expect(toggled({ link: 'hammer' }, 'hammer')).toEqual({ link: null });
    expect(toggled({ link: 'hammer' }, 'slide')).toMatchObject({ link: 'slide' });
    expect([toggled({}, 'vibrato'), toggled({ vibrato: 'slight' }, 'vibrato'), toggled({ vibrato: 'wide' }, 'vibrato')]).toEqual([
      { vibrato: 'slight' }, { vibrato: 'wide' }, { vibrato: null },
    ]);
    expect([has({ mute: true }, 'mute'), has({ link: 'slide' }, 'shift')]).toEqual([true, false]);
  });
});
