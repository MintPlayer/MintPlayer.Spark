import { SPACE, STAFF_HEIGHT, WORD_LINE } from './geometry';
import { staffStep } from './pitches';
import type { Bar, BarStaff, StaffInfo } from './score';
import { linesOfWords } from './words';

// How far the music of a bar reaches above and below each staff: ledger lines, stems, brackets and marks.

const STEM = 3.5 * SPACE;
/** Always kept free, for the other people's names and the playhead. */
const MARGIN = 2 * SPACE;
const TUPLET = 2 * SPACE;
const SLUR = 2.5 * SPACE;
const TEMPO = 3 * SPACE;
const VOLTA = 3 * SPACE;
const NUMBER = 1.5 * SPACE;

/** How far the notes and stems of the first staff reach above its top line: what marks above it have to clear. */
export function reachAbove(staves: readonly StaffInfo[], bar: Bar): number {
  if (staves.length === 0) return 0;
  const bare = { ...bar, tempos: [], volta: null };
  const above = roomOf(staves, bare).above[0] - NUMBER;
  // roomOf keeps a margin even where nothing reaches out; that margin is not ink.
  return above <= MARGIN ? 0 : above;
}

/** What stands above the strings: the height of a bend, or a line of signs. Below them are the stems, where no staff has them. */
function tabRoom({ voices }: BarStaff, { isAlone }: StaffInfo): { readonly above: number; readonly below: number } {
  const places = voices.flat().flatMap((g) => g.heads.map((h) => h.fretted));
  const isBent = places.some((p) => p?.technique?.bend !== undefined);
  const isSigned = places.some((p) => p === null || p.technique?.vibrato !== undefined || p.technique?.mute === true || p.link !== undefined);
  const above = isBent ? 3 * SPACE : isSigned ? 2 * SPACE : SPACE;
  return { above: above + (isAlone && voices.length > 1 ? STEM : 0), below: isAlone ? STEM + (voices.flat().some((g) => g.tuplet !== null) ? TUPLET : SPACE) : MARGIN };
}

export interface Room {
  readonly above: readonly number[];
  readonly below: readonly number[];
  readonly words: readonly number[];
}

/** `slurred`: the staves that have a slur somewhere in the bar. */
export function roomOf(staves: readonly StaffInfo[], bar: Bar, slurred: ReadonlySet<number> = new Set()): Room {
  const above: number[] = [];
  const below: number[] = [];
  bar.staves.forEach((staff, k) => {
    if (staves[k].tab !== null) {
      const room = tabRoom(staff, staves[k]);
      above.push(room.above + (k > 0 ? 0 : (bar.tempos.length > 0 ? TEMPO : 0) + (bar.volta !== null ? VOLTA : 0) + NUMBER));
      below.push(room.below);
      return;
    }
    let top = STAFF_HEIGHT;
    let bottom = 0;
    let tuplet = false;
    staff.voices.forEach((glyphs, voice) => {
      for (const glyph of glyphs) {
        tuplet ||= glyph.tuplet !== null;
        if (glyph.heads.length === 0) continue;
        // Heights above the bottom line.
        const heights = glyph.heads.map((h) => (staffStep(h.written, staves[k].clef) * SPACE) / 2);
        const low = Math.min(...heights);
        const high = Math.max(...heights);
        const stemmed = glyph.value > 1;
        const up = staff.voices.length > 1 ? voice === 0 : (low + high) / 2 < STAFF_HEIGHT / 2;
        // A beam can turn a stem the other way, so a single voice keeps a little room on the other side too.
        const spare = staff.voices.length > 1 || !stemmed ? 0 : SPACE;
        top = Math.max(top, high + SPACE / 2 + (stemmed && up ? STEM : spare));
        bottom = Math.min(bottom, low - SPACE / 2 - (stemmed && !up ? STEM : spare));
      }
    });
    const extra = (tuplet ? TUPLET : 0) + (slurred.has(k) ? SLUR : 0);
    let up = top - STAFF_HEIGHT + extra;
    if (k === 0) up += (bar.tempos.length > 0 ? TEMPO : 0) + (bar.volta !== null ? VOLTA : 0) + NUMBER;
    above.push(Math.max(MARGIN, up));
    below.push(Math.max(MARGIN, -bottom + extra));
  });
  return { above, below, words: bar.staves.map((staff) => linesOfWords(staff.voices, staff.words) * WORD_LINE) };
}
