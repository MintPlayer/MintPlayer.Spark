import type { Song, Syllable } from '@mintplayer/music-model';
import { compare, tracksOf } from '@mintplayer/music-model';
import { describe, expect, it } from 'vitest';
import { writeAbc } from './abc/write';
import { syllablesOfMidi } from './midi/words';
import { writeMidi } from './midi/write';
import { writeMusicXml } from './musicxml/write';
import { read } from './read';

let next = 0;
const newId = () => `id${next++}`;

const WORDS = 'X:1\nT:Made up\nM:4/4\nL:1/4\nK:C\nC z D (E F)|G- G A2|c2 z2|\nw: Hal-le-lu-jah__ a~b now\nw: one two * well\\-known we * sing\n';

const wordsOf = (song: Song): readonly (readonly string[])[] => {
  const say = (s: Syllable) => `${s.verse}${s.text}${s.hyphen === true ? '-' : ''}${s.extend === true ? '_' : ''}`;
  return tracksOf(song).flatMap((t) =>
    Object.values(t.clips).flatMap((clip) =>
      Object.values(clip.events)
        .sort((a, b) => compare(a.at, b.at))
        .map((e) => (e.lyrics ?? []).map(say)),
    ),
  );
};

const abc = () => read(WORDS, { newId });

describe('words in files', () => {
  it('are read from the w: lines of ABC, and a rest takes none', () => {
    expect(wordsOf(abc().song)).toEqual([['1Hal-', '2one'], ['1le-', '2two'], ['1lu-'], ['1jah_', '2well-known'], ['2we'], ['1a b', '2sing'], ['1now']]);
  });

  it('are counted when they stand under the second piece of a tied note that has its own', () => {
    expect(read('X:1\nL:1/4\nK:C\nC- C D2|\nw: one two three\n', { newId }).report.left).toEqual({ lyrics: 1 });
  });

  it('are the same after writing and reading MusicXML', () => {
    const { song } = abc();
    const { text } = writeMusicXml(song);
    expect(text).toContain('<syllabic>begin</syllabic><text>Hal</text>');
    const again = read(text, { newId });
    expect(wordsOf(again.song)).toEqual(wordsOf(song));
    expect(again.report.left).toEqual({});
  });

  it('are the same after writing and reading MIDI, of the first verse', () => {
    const { song } = abc();
    const again = read(writeMidi(song).bytes, { newId });
    const first = wordsOf(song).map((words) => words.filter((w) => w.startsWith('1')).map((w) => w.replace('_', '')));
    expect(wordsOf(again.song)).toEqual(first);
  });

  it('are the same after writing and reading ABC', () => {
    const { song } = abc();
    const [clip] = tracksOf(song).flatMap((t) => Object.values(t.clips));
    const text = writeAbc({ length: [3, 1], events: Object.values(clip.events), tuplets: [], slurs: [] }) ?? '';
    expect(wordsOf(read(text, { newId }).song)).toEqual(wordsOf(song));
  });

  it('are told apart in MIDI files with hyphens, and in files that only have spaces', () => {
    const at = (texts: readonly string[]) => syllablesOfMidi(texts.map((text, tick) => ({ tick, text }))).map((s) => s.text + (s.hyphen === true ? '-' : ''));
    expect(at(['Hal-', 'le-', 'lu ', '+', 'jah'])).toEqual(['Hal-', 'le-', 'lu', 'jah']);
    expect(at(['Hal', 'le', 'lu ', 'jah', '\\we ', 'sing\r', 'now'])).toEqual(['Hal-', 'le-', 'lu', 'jah', 'we', 'sing', 'now']);
    expect(at(['one', 'two'])).toEqual(['one', 'two']);
  });
});
