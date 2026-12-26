import type { Song } from '@mintplayer/music-model';
import { copyNotes, perform, tracksOf } from '@mintplayer/music-model';
import { writeAbc } from './abc/write';
import { writeMidi } from './midi/write';
import { writeMusicXml } from './musicxml/write';
import { read } from './read';
import { canonical, randomSong } from './testing';
import { validateSong } from './validate/validate';

const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);

/** What sounds, by track: MIDI keeps no spelling, and gives a chord one velocity. */
function sounding(song: Song): readonly string[] {
  const order = tracksOf(song).map((t) => t.id);
  return perform(song)
    .notes.map((n) => `${order.indexOf(n.track)} ${n.at.toFixed(4)} ${n.length.toFixed(4)} ${n.midi}`)
    .sort();
}

describe('round trips of random songs', () => {
  it.each(SEEDS)('gives the same song back from MusicXML (seed %i)', (seed) => {
    const song = randomSong(seed);
    const back = read(writeMusicXml(song).text).song;
    expect(canonical(back)).toEqual(canonical(song));
    expect(validateSong(JSON.parse(JSON.stringify(back))).ok).toBe(true);
  });

  it.each(SEEDS)('sounds the same after MIDI (seed %i)', (seed) => {
    const song = randomSong(seed);
    const back = read(writeMidi(song).bytes).song;
    expect(sounding(back)).toEqual(sounding(song));
    // Repeats are played out, so only a song without them keeps its bars.
    if (song.repeats.length === 0) {
      expect(back.bars).toBe(song.bars);
      expect(canonical(back).meters).toEqual(canonical(song).meters);
    }
  });

  it.each(SEEDS)('gives the notes of a selection back from ABC, or no ABC at all (seed %i)', (seed) => {
    const song = randomSong(seed);
    const [track] = tracksOf(song);
    // ABC fragments do not know about drums.
    if (track.instrument.startsWith('drums')) return;
    const [clip] = Object.values(track.clips);
    const fragment = copyNotes(song, { track: track.id, clip: clip.id, events: new Set(Object.keys(clip.events)) });
    if (fragment === null) return;
    const text = writeAbc(fragment, { meter: song.meters[0], key: song.keys[0] });
    if (text === null) return;
    const back = read(text).song;
    const notes = (events: typeof fragment.events) =>
      events.map((e) => `${e.at} ${e.length} ${e.pitches.map((p) => `${p.step}:${p.alter}:${p.octave}`).sort()}`).sort();
    const found = tracksOf(back).flatMap((t) => Object.values(t.clips).flatMap((c) => Object.values(c.events)));
    expect(notes(found)).toEqual(notes(fragment.events));
  });
});
