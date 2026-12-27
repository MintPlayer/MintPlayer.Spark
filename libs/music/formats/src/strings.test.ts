import type { Pitch, Technique, TrackTab } from '@mintplayer/music-model';
import { fingeringOf, fromMidi, GUITAR, perform, tracksOf, TUNINGS, withTab } from '@mintplayer/music-model';
import { guitarSong } from '@mintplayer/music-model/src/testing';
import { parseMidi } from 'midi-file';
import { writeMidi } from './midi/write';
import { writeMusicXml } from './musicxml/write';
import { read } from './read';
import { validateSong } from './validate/validate';

// Strings, frets and playing techniques in the files that go out and come back (docs/mintbeats_PRD.md D71).

const on = (midi: number, string: number, technique?: Technique): Pitch => withTab(fromMidi(midi), { string, technique });
const TAB: TrackTab = { tuning: GUITAR, capo: 0, view: 'both' };

/** What stands on the tab of the first track, with how it is played. */
function tabIn(song: ReturnType<typeof read>['song']) {
  const [track] = tracksOf(song);
  const [clip] = Object.values(track.clips);
  const fingering = track.tab === null ? null : fingeringOf(clip, track.tab);
  return Object.values(clip.events)
    .sort((a, b) => a.at[0] / a.at[1] - b.at[0] / b.at[1])
    .map((e) => e.pitches.map((p, i) => ({ place: fingering?.get(e.id)?.[i], technique: p.technique })));
}

describe('MusicXML', () => {
  const back = (chords: readonly (readonly Pitch[])[], tab = TAB) => {
    const { song } = guitarSong(chords, tab, 'gm:25');
    const result = read(writeMusicXml(song).text).song;
    expect(validateSong(JSON.parse(JSON.stringify(result))).ok).toBe(true);
    return { song, result };
  };

  it.each<TrackTab>([
    TAB,
    { ...TAB, view: 'tab' },
    { ...TAB, view: 'staff' },
    { tuning: TUNINGS['dadgad'], capo: 3, view: 'both' },
    { tuning: TUNINGS['guitar7'], capo: 0, view: 'tab' },
  ])('keeps the strings, the capo and what is shown: %j', (tab) => {
    const { song, result } = back([[fromMidi(60), fromMidi(67)], [fromMidi(64)]], tab);
    expect(tracksOf(result)).toHaveLength(1);
    expect(tracksOf(result)[0].tab).toEqual(tab);
    expect(tabIn(result)).toEqual(tabIn(song));
  });

  it('keeps every technique', () => {
    const { song, result } = back([
      [on(64, 1, { link: 'hammer' })],
      [on(67, 1, { link: 'slide' })],
      [on(69, 1)],
      [on(59, 2, { mute: true })],
      [on(62, 2, { vibrato: 'wide' })],
      [on(62, 2, { slideOut: 'down' })],
      [on(62, 2, { bend: [{ at: 0, semitones: 0 }, { at: 0.5, semitones: 2 }] })],
    ]);
    const kinds = (list: ReturnType<typeof tabIn>) => list.map(([p]) => Object.keys(p.technique ?? {}));
    expect(kinds(tabIn(result))).toEqual(kinds(tabIn(song)));
    expect(tabIn(result)[0][0].technique?.link).toBe('hammer');
    expect(Math.max(...(tabIn(result)[6][0].technique?.bend ?? []).map((p) => p.semitones))).toBe(2);
  });
});

describe('MIDI', () => {
  const events = (chords: readonly (readonly Pitch[])[]) => {
    const { song } = guitarSong(chords, TAB, 'gm:25');
    const { bytes, report } = writeMidi(song);
    return { song, report, events: parseMidi(bytes).tracks.flat() };
  };

  it('bends with the wheel, and puts it back', () => {
    const { events: all } = events([[on(64, 1, { bend: [{ at: 0, semitones: 0 }, { at: 0.5, semitones: 2 }] })]]);
    const wheel = all.flatMap((e) => (e.type === 'pitchBend' ? [e.value] : []));
    // The wheel reaches 24 semitones.
    expect(Math.max(...wheel)).toBe(Math.round((2 / 24) * 8192));
    expect(wheel.at(-1)).toBe(0);
  });

  it('strikes a hammer-on once', () => {
    const { events: all, song } = events([[on(64, 1, { link: 'hammer' })], [on(67, 1)]]);
    expect(perform(song).notes).toHaveLength(2);
    expect(all.filter((e) => e.type === 'noteOn' && e.velocity > 0)).toHaveLength(1);
  });

  it('strikes every note where the wheel would bend a chord along', () => {
    const { events: all } = events([[on(59, 2), on(64, 1, { link: 'hammer' })], [on(60, 2), on(67, 1)]]);
    expect(all.filter((e) => e.type === 'noteOn' && e.velocity > 0)).toHaveLength(4);
    expect(all.some((e) => e.type === 'pitchBend' && e.value !== 0)).toBe(false);
  });
});
