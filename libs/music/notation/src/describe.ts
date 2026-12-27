import type { Clef, Fraction, Fretted, Pitch } from '@mintplayer/music-model';
import { add, divide, fraction, toNumber } from '@mintplayer/music-model';
import type { Hit } from './hit';
import type { Glyph, Score } from './score';

// What is at a place, as data for a screen reader (PRD D18). The app says it in its own languages.

export interface Where {
  readonly track: string;
  readonly trackName: string;
  readonly staff: number;
  readonly staves: number;
  /** Counted from 1, as on the page. */
  readonly bar: number;
}

export interface SpokenPitch {
  /** As it stands on the page. */
  readonly written: Pitch;
  /** As it sounds: the same unless the instrument transposes. */
  readonly sounding: Pitch;
  /** On a tab. */
  readonly fretted?: Fretted;
}

export type Description = Where &
  (
    | {
        readonly kind: 'note' | 'chord' | 'rest';
        readonly event: string | null;
        readonly voice: number;
        /** Counted from 1; 2.5 is halfway the second beat. */
        readonly beat: number;
        readonly pitches: readonly SpokenPitch[];
        /** 1 is a whole note, 4 a quarter. */
        readonly value: number;
        readonly dots: number;
        readonly wholeBar: boolean;
        readonly tied: { readonly from: boolean; readonly to: boolean };
        readonly tuplet: { readonly actual: number; readonly normal: number } | null;
      }
    | { readonly kind: 'empty'; readonly voice: number; readonly beat: number; readonly pitch: SpokenPitch }
    | { readonly kind: 'barline'; readonly repeatEnd: number | null; readonly last: boolean }
    | { readonly kind: 'clef'; readonly clef: Clef }
    | { readonly kind: 'key'; readonly fifths: number }
    | { readonly kind: 'meter'; readonly beats: number; readonly unit: number }
  );

function whereOf(score: Score, row: number, bar: number): Where {
  const info = score.staves[row];
  // A tab under its staff is not another staff.
  const staves = score.staves.filter((s) => s.track === info.track && s.tab === info.tab).length;
  return { track: info.track, trackName: info.name, staff: info.staff, staves, bar: bar + 1 };
}

const beatOf = (score: Score, bar: number, at: Fraction): number => 1 + toNumber(divide(at, fraction(1, score.bars[bar].meter.unit)));

function describeGlyph(score: Score, row: number, bar: number, voice: number, glyph: Glyph): Description {
  return {
    ...whereOf(score, row, bar),
    kind: glyph.heads.length === 0 ? 'rest' : glyph.heads.length === 1 ? 'note' : 'chord',
    event: glyph.event,
    voice,
    beat: beatOf(score, bar, glyph.at),
    pitches: glyph.heads.map((h) => ({ written: h.written, sounding: h.sounding, ...(h.fretted !== null && { fretted: { string: h.fretted.string, fret: h.fretted.fret } }) })),
    value: glyph.value,
    dots: glyph.dots,
    wholeBar: glyph.wholeBar,
    tied: { from: glyph.tieFrom, to: glyph.tieTo },
    tuplet: glyph.tuplet === null ? null : { actual: glyph.tuplet.actual, normal: glyph.tuplet.normal },
  };
}

export function describeHit(score: Score, hit: Hit): Description {
  const { item, row, bar } = hit;
  const content = score.bars[bar];
  switch (item?.kind) {
    case 'head':
    case 'rest':
      return describeGlyph(score, row, bar, item.voice, content.staves[row].voices[item.voice][item.glyph]);
    case 'barline':
      return { ...whereOf(score, row, bar), kind: 'barline', repeatEnd: content.repeatEnd, last: content.last };
    case 'clef':
      return { ...whereOf(score, row, bar), kind: 'clef', clef: score.staves[row].clef };
    case 'key':
      return { ...whereOf(score, row, bar), kind: 'key', fifths: content.staves[row].fifths };
    case 'meter':
      return { ...whereOf(score, row, bar), kind: 'meter', beats: content.meter.beats, unit: content.meter.unit };
    default:
      return {
        ...whereOf(score, row, bar),
        kind: 'empty',
        voice: hit.voice,
        beat: beatOf(score, bar, hit.barTime),
        pitch: { written: hit.written, sounding: hit.pitch },
      };
  }
}

/** A glyph of one staff voice, in reading order. */
export interface Step {
  readonly bar: number;
  readonly time: Fraction;
  readonly event: string | null;
  readonly description: Description;
}

/** Everything in one staff voice from the start to the end, so that the keyboard can walk through it. */
export function readingOrder(score: Score, row: number, voice = 0): readonly Step[] {
  return score.bars.flatMap((bar) =>
    (bar.staves[row]?.voices[voice] ?? []).map((glyph) => ({
      bar: bar.index,
      time: add(bar.start, glyph.at),
      event: glyph.event,
      description: describeGlyph(score, row, bar.index, voice, glyph),
    })),
  );
}
