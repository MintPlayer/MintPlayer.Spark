import type { NoteEvent, Syllable } from '@mintplayer/music-model';
import type { Glyph } from './score';

// Which words stand under which note, and on which line (docs/mintbeats_PRD.md D72). No sizes: words-drawing.ts gives them their place.

/** A syllable under a note on the page. */
export interface SungSyllable {
  /** The line below its staff, from 0. */
  readonly line: number;
  /** Null when only one verse is written here: then it is sung each time. */
  readonly verse: number | null;
  readonly text: string;
  readonly hyphen: boolean;
  readonly extend: boolean;
}

/** What a line of words brings along over a bar line: a word that goes on, or a syllable that is held. */
export type Carry = 'hyphen' | 'extend' | null;

/** Per line of words, what comes into a bar and what goes on after it. */
export interface BarWords {
  /** The voice that sings the line. */
  readonly voices: readonly number[];
  readonly into: readonly Carry[];
  readonly out: readonly Carry[];
}

/** A line of words belongs to a voice. A clip that names its verse shows that one alone, on the line of the first verse. */
interface Line {
  readonly voice: number;
  readonly verse: number;
}

/** A note's words as they are written in one place of its clip. */
export interface PlacedSyllable extends Syllable {
  readonly sung: number | null;
}

export function placedSyllables(event: NoteEvent, only: number | undefined): readonly PlacedSyllable[] {
  if (event.lyrics === undefined) return [];
  if (only === undefined) return event.lyrics.map((s) => ({ ...s, sung: s.verse }));
  return event.lyrics.filter((s) => s.verse === only).map((s) => ({ ...s, verse: 1, sung: null }));
}

const NO_WORDS: BarWords = { voices: [], into: [], out: [] };

/**
 * Gives the notes of one staff their words. `syllables` says what a note carries; it is asked for the first piece of a tied note only. The voices come back
 * in the order in which they went in, bar by bar.
 */
export function withWords(
  bars: readonly (readonly (readonly Glyph[])[])[],
  syllables: (glyph: Glyph, bar: number) => readonly PlacedSyllable[],
): readonly { readonly voices: readonly (readonly Glyph[])[]; readonly words: BarWords }[] {
  const own = bars.map((voices, bar) => voices.map((glyphs) => glyphs.map((g) => (g.event === null || g.tieFrom ? [] : syllables(g, bar)))));
  const lines: Line[] = [];
  for (const voices of own) {
    voices.forEach((glyphs, voice) => {
      for (const { verse } of glyphs.flat()) if (!lines.some((l) => l.voice === voice && l.verse === verse)) lines.push({ voice, verse });
    });
  }
  if (lines.length === 0) return bars.map((voices) => ({ voices, words: NO_WORDS }));
  lines.sort((a, b) => a.voice - b.voice || a.verse - b.verse);

  const into: Carry[][] = bars.map(() => []);
  const out: Carry[][] = bars.map(() => []);
  const last = lines.map(({ voice, verse }) => own.findLastIndex((voices) => voices[voice]?.some((s) => s.some((x) => x.verse === verse))));
  lines.forEach(({ voice, verse }, line) => {
    let carry: Carry = null;
    bars.forEach((voices, bar) => {
      const glyphs = voices[voice] ?? [];
      const found = own[bar][voice] ?? [];
      const at = (i: number) => found[i]?.find((s) => s.verse === verse);
      // A syllable is held up to the next one, or up to a rest.
      if (carry === 'extend' && (glyphs.length === 0 || glyphs[0].heads.length === 0 || at(0) !== undefined)) {
        carry = null;
        out[bar - 1][line] = null;
      }
      into[bar][line] = carry;
      glyphs.forEach((glyph, i) => {
        const syllable = at(i);
        if (syllable !== undefined) carry = syllable.hyphen === true ? 'hyphen' : syllable.extend === true ? 'extend' : null;
        else if (carry === 'extend' && glyph.heads.length === 0) carry = null;
      });
      // A word that nothing follows any more does not go on to the end of the song.
      if (carry === 'hyphen' && bar >= last[line]) carry = null;
      out[bar][line] = bar === bars.length - 1 ? null : carry;
    });
  });

  return bars.map((voices, bar) => ({
    voices: voices.map((glyphs, voice) =>
      glyphs.map((glyph, i): Glyph => {
        const list = own[bar][voice][i];
        if (list.length === 0) return glyph;
        return {
          ...glyph,
          syllables: list.map((s) => ({
            line: lines.findIndex((l) => l.voice === voice && l.verse === s.verse),
            verse: s.sung,
            text: s.text,
            hyphen: s.hyphen === true,
            extend: s.extend === true,
          })),
        };
      }),
    ),
    words: { voices: lines.map((l) => l.voice), into: into[bar], out: out[bar] },
  }));
}

/** How many lines of words a bar needs under a staff. */
export function linesOfWords(voices: readonly (readonly Glyph[])[], words: BarWords): number {
  const used = voices.flatMap((glyphs) => glyphs.flatMap((g) => g.syllables.map((s) => s.line + 1)));
  const carried = words.into.map((carry, line) => (carry === null ? 0 : line + 1));
  return Math.max(0, ...used, ...carried);
}
