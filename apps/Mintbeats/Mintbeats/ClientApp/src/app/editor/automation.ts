import type { Automated, Fraction, SongProps } from '@mintplayer/music-model';
import { barAt, barStart, beatLength, meterAt, subtract, toNumber } from '@mintplayer/music-model';

// How the lines of a track are said (docs/mintbeats_PRD.md D67).

/** The pan as left or right, the others as a percentage. */
export function valueText(what: Automated, value: number): string {
  const percent = Math.round(Math.abs(value) * 100);
  if (what !== 'pan') return `${percent}%`;
  return percent === 0 ? '0' : `${value < 0 ? '◀' : '▶'} ${percent}`;
}

/** The bar and the beat of a time, both from 1: a sixteenth further is a quarter of a beat. */
export function placeOf(song: SongProps, at: Fraction): { readonly bar: number; readonly beat: number } {
  const bar = barAt(song, at);
  const beats = toNumber(subtract(at, barStart(song, bar))) / toNumber(beatLength(meterAt(song, bar)));
  return { bar: bar + 1, beat: Math.round(beats * 100) / 100 + 1 };
}
