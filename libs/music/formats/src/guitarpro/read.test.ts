import { readFileSync } from 'node:fs';
import type { Pitch, Song } from '@mintplayer/music-model';
import { toMidi, tracksOf } from '@mintplayer/music-model';
import { describe, expect, it } from 'vitest';
import { detect } from '../detect';
import { FormatError } from '../errors';
import { writeMidi } from '../midi/write';
import { writeMusicXml } from '../musicxml/write';
import { read } from '../read';
import { validateSong } from '../validate/validate';
import { bendOf, techniqueOfSlide } from './common';

// The files are exercises of our own that Guitar Pro 8 saved (libs/music/guitarpro/test-files).
const file = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../../../guitarpro/test-files/${name}.gp5`, import.meta.url)));
const pitchesOf = (song: Song): Pitch[] =>
  Object.values(tracksOf(song)[0].clips)
    .flatMap((c) => Object.values(c.events))
    .sort((a, b) => a.at[0] / a.at[1] - b.at[0] / b.at[1])
    .flatMap((e) => e.pitches);
/** Without the names of the pitches, which a MusicXML file has and a .gp5 file hasn't. */
const played = (song: Song) => pitchesOf(song).map((p) => [toMidi(p), p.string, p.technique ?? null]);

describe('a Guitar Pro file', () => {
  it.each(['bends', 'drums', 'techniques', 'words'])('%s makes a valid song', (name) => {
    const { song, format } = read(file(name));
    expect(format).toBe('gp');
    expect(validateSong(JSON.parse(JSON.stringify(song)))).toMatchObject({ ok: true });
  });

  it('is known by what is in it', () => {
    expect(detect(file('words'), 'song.mid')).toBe('gp');
    expect(detect(new TextEncoder().encode('BCFZ....'))).toBe('gp');
    expect(detect(new Uint8Array([1, 2, 3]), 'song.gp4')).toBe('gp');
  });

  it('gives the track its strings', () => {
    const [track] = tracksOf(read(file('techniques')).song);
    expect(track.tab).toEqual({ tuning: [40, 45, 50, 55, 59, 64], capo: 0, view: 'both' });
    expect(track.transpose).toBe(-12);
    expect(track.clefs).toEqual(['treble']);
  });

  it('leaves drums without strings', () => {
    const [guitar, drums] = tracksOf(read(file('drums')).song);
    expect(guitar.tab).not.toBeNull();
    expect(drums.tab).toBeNull();
    expect(drums.clefs).toEqual(['percussion']);
  });

  it('keeps strings and techniques through MusicXML', () => {
    for (const name of ['bends', 'techniques']) {
      const { song } = read(file(name));
      expect(played(read(writeMusicXml(song).text).song)).toEqual(played(song));
    }
  });

  it('can be written as MIDI with its bends', () => {
    const { bytes, report } = writeMidi(read(file('bends')).song);
    expect(report.left).toEqual({});
    expect(Object.keys(read(bytes).song.tracks)).toHaveLength(1);
  });

  it('says what a song has no place for', () => {
    const { report } = read(file('techniques'));
    expect(report.changed.deadNotes).toBe(3);
  });

  it('is refused with a reason', () => {
    const reasonOf = (data: Uint8Array): string => {
      try {
        read(data, { format: 'gp' });
        return 'read';
      } catch (error) {
        return error instanceof FormatError ? error.code : 'another error';
      }
    };
    expect(reasonOf(file('bends').slice(0, -100))).toBe('truncated');
    expect(reasonOf(new TextEncoder().encode('BCFZ....'))).toBe('unsupportedGuitarPro');
  });
});

describe('techniques', () => {
  it('takes slides from their sum', () => {
    expect(techniqueOfSlide(1 | 16)).toEqual({ link: 'shift', slideIn: 'below' });
    expect(techniqueOfSlide(2 | 8)).toEqual({ link: 'slide', slideOut: 'up' });
    expect(techniqueOfSlide(0)).toEqual({});
  });

  it('leaves out the points of a bend that say nothing', () => {
    const bend = [[0, 0], [0.25, 1], [0.5, 2], [1, 2]].map(([at, semitones]) => ({ at, semitones }));
    expect(bendOf(bend)).toEqual([{ at: 0, semitones: 0 }, { at: 0.5, semitones: 2 }]);
    expect(bendOf([{ at: 0, semitones: 0 }, { at: 1, semitones: 0 }])).toBeUndefined();
    // A string that is bent before it is struck.
    expect(bendOf([{ at: 0, semitones: 2 }, { at: 1, semitones: 2 }])).toEqual([{ at: 0, semitones: 2 }]);
  });
});
