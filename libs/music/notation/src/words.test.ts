import type { NoteEvent, Song, Syllable } from '@mintplayer/music-model';
import { compare } from '@mintplayer/music-model';
import { describe, expect, it } from 'vitest';
import { drawScore, type Drawn } from './drawing.testing';
import type { WordBox } from './geometry';
import { buildScore } from './score';
import { songOf } from './testing';

/** The notes of the first track, in time. */
const notesOf = (song: Song): readonly NoteEvent[] =>
  Object.values(song.tracks['t0'].clips['c0'].events).sort((a, b) => compare(a.at, b.at) || a.voice - b.voice);

/** Puts words under the first notes: "Hal- le- lu- jah_ x" is five notes, "." leaves one out. */
function sing(song: Song, words: string, verse = 1): Song {
  const parts = words.split(' ');
  const track = song.tracks['t0'];
  const events = { ...track.clips['c0'].events };
  notesOf(song).slice(0, parts.length).forEach((note, i) => {
    const word = parts[i];
    if (word === '.') return;
    const syllable: Syllable = {
      verse, text: word.replace(/[-_]$/, ''), ...(word.endsWith('-') ? { hyphen: true } : {}), ...(word.endsWith('_') ? { extend: true } : {}),
    };
    events[note.id] = { ...note, lyrics: [...(events[note.id].lyrics ?? []), syllable] };
  });
  return { ...song, tracks: { ...song.tracks, t0: { ...track, clips: { c0: { ...track.clips['c0'], events } } } } };
}

const tune = (bar: string, bars: number): Song => songOf({ tracks: [{ staves: [{ clef: 'treble', voices: [Array.from({ length: bars }, () => bar).join(' | ')] }] }] });
const wordsOf = (drawn: Drawn): readonly WordBox[] => drawn.layout.systems.flatMap((_, i) => drawn.layout.geometry(i).words);
const hyphensOf = (drawn: Drawn, line: number): number => drawn.calls[line].filter((c) => c.name === 'fillText' && c.args[0] === '-').length;

describe('words', () => {
  it('stand under their notes, a line for each verse, and never run into each other', () => {
    let song = tune('C4:8 D4:8 E4:q F4:8 G4:8 A4:q', 40);
    const long = Array.from({ length: 240 }, (_, i) => ['strength-', 'ening_', 'through', 'a', 'splen-', 'did-'][i % 6]);
    for (const verse of [1, 2, 3]) song = sing(song, long.map((_, i) => long[(i + verse) % long.length]).join(' '), verse);
    const drawn = drawScore(song);
    const words = wordsOf(drawn);
    expect(words).toHaveLength(720);
    drawn.layout.systems.forEach((system, i) => {
      const here = drawn.layout.geometry(i).words;
      for (const line of [0, 1, 2]) {
        const row = here.filter((w) => w.line === line);
        row.slice(1).forEach((word, n) => expect(word.x, `${row[n].text} ${word.text}`).toBeGreaterThan(row[n].x + row[n].w));
      }
      for (const word of here) {
        expect(word.y).toBeGreaterThanOrEqual(system.wordTops[0]);
        expect(word.y + word.h).toBeLessThanOrEqual(system.height);
      }
    });
  });

  it('have the middle of the syllable under the note', () => {
    const drawn = drawScore(sing(tune('C4:q D4:q E4:q F4:q', 1), 'one two three four'));
    const { items, words } = drawn.layout.geometry(0);
    for (const word of words) {
      const head = items.find((i) => i.kind === 'head' && i.event === word.event);
      expect(word.x + word.w / 2).toBeCloseTo((head?.x ?? 0) + (head?.w ?? 0) / 2, -1);
    }
  });

  it('take no room in a song without words', () => {
    const drawn = drawScore(tune('C4:q D4:q E4:q F4:q', 2));
    expect(drawn.layout.systems[0].wordTops[0]).toBeLessThan(drawn.layout.systems[0].height);
    expect(buildScore(tune('C4:w', 1)).bars[0].staves[0].words).toEqual({ voices: [], into: [], out: [] });
  });

  it('go on over a bar line, and are held up to a rest', () => {
    const { bars } = buildScore(sing(songOf({ tracks: [{ staves: [{ clef: 'treble', voices: ['C4:h D4:h | E4:w | F4:h r:h | G4:w'] }] }] }), 'Hal- le_ . . lu'));
    expect(bars.map((b) => b.staves[0].words.into[0])).toEqual([null, 'extend', 'extend', null]);
    expect(bars.map((b) => b.staves[0].words.out[0])).toEqual(['extend', 'extend', null, null]);
  });

  it('put a hyphen at the end of a line when the word goes on in the next one', () => {
    const song = tune('C4:q D4:q E4:q F4:q', 2);
    const drawn = drawScore(sing(song, 'one two three hal- le'), { width: 900, barsPerLine: 1 });
    expect(hyphensOf(drawn, 0)).toBeGreaterThan(0);
    expect(hyphensOf(drawn, 1)).toBe(0);
  });

  it('do not let a word without an end go on through the song', () => {
    const { bars } = buildScore(sing(tune('C4:w', 4), 'hal-'));
    expect(bars.map((b) => b.staves[0].words.into[0])).toEqual([null, null, null, null]);
  });

  it('show the one verse that a clip names, on the first line', () => {
    const song = sing(sing(tune('C4:w', 1), 'first'), 'second', 2);
    const track = song.tracks['t0'];
    const named = { ...song, tracks: { t0: { ...track, placements: { p: { ...track.placements['p'], verse: 2 } } } } };
    expect(buildScore(named).bars[0].staves[0].voices[0][0].syllables).toEqual([{ line: 0, verse: null, text: 'second', hyphen: false, extend: false }]);
    expect(buildScore(song).bars[0].staves[0].voices[0][0].syllables.map((s) => [s.line, s.verse, s.text])).toEqual([[0, 1, 'first'], [1, 2, 'second']]);
  });
});
