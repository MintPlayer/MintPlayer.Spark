import type { BendPoint } from '@mintplayer/music-model';
import type { Annotation, StaveNote } from 'vexflow/core';
import type { BarGeometry, Ink, SystemLayout } from '../geometry';
import { heightOf, SPACE, TAB_FONT, yOfString } from '../geometry';
import type { Glyph, Head, Score, StaffInfo, TabPlace } from '../score';
import type { BuiltGlyph } from './bar';
import { Room } from './words-drawing';

// Tablature (docs/mintbeats_PRD.md D71), drawn by us: VexFlow only says where the moments of a bar lie, so that a fret stands under its note. A line has a
// gap where a fret stands on it, because nothing knows what colour lies behind the drawing.

const SMALL = 'italic 10px Georgia, serif';
const DIGIT_HEIGHT = 9;
/** From the lines to a stem, and to its end. */
const STEM_FROM = 0.7 * SPACE;
const STEM_TO = 3.2 * SPACE;
const BEAM = 0.45 * SPACE;

export interface TabGlyph extends BuiltGlyph {
  readonly bar: number;
}

interface At {
  readonly placed: TabGlyph;
  readonly head: Head;
  readonly place: TabPlace;
  readonly x: number;
  readonly y: number;
  /** Half the width of its fret. */
  readonly half: number;
}

/** The room behind a fret for the line of its bend, so that it doesn't run through what comes next. */
export function roomForBend(glyph: Glyph): readonly Annotation[] {
  const steps = glyph.tieFrom ? 0 : Math.max(0, ...glyph.heads.map((h) => h.fretted?.technique?.bend?.length ?? 0));
  return steps === 0 ? [] : [new Room('', (1.4 + 0.8 * steps) * SPACE, true)];
}

const centre = (note: StaveNote): number => (note.getNoteHeadBeginX() + note.getNoteHeadEndX()) / 2;

/** What stands for a head: a note that is tied from before is not struck, so it has no fret, but where the tab is alone it is shown between brackets. */
export const fretText = (head: Head, isTied: boolean): string => {
  const fret = head.fretted === null ? '?' : `${head.fretted.fret}`;
  return isTied ? `(${fret})` : fret;
};

/** As players write it: a half, full, one and a half. */
export function bendText(semitones: number): string {
  const quarters = Math.round(semitones * 2);
  if (quarters === 4) return 'full';
  const whole = Math.floor(quarters / 4);
  return `${whole === 0 ? '' : whole}${['', '¼', '½', '¾'][quarters % 4]}`;
}

/** The frets, lines and signs of every tab staff in one line of music. */
export function drawTabs(
  raw: CanvasRenderingContext2D,
  score: Score,
  system: SystemLayout,
  all: readonly TabGlyph[],
  beams: readonly (readonly StaveNote[])[],
  bars: readonly BarGeometry[],
  ink: Ink,
): void {
  score.staves.forEach((info, row) => {
    if (info.tab === null) return;
    raw.save();
    raw.fillStyle = ink.ink;
    raw.strokeStyle = ink.ink;
    drawTab(raw, info, system.staffTops[row], all.filter((p) => p.staff === row), beams, bars, ink, score);
    raw.restore();
  });
}

function drawTab(
  raw: CanvasRenderingContext2D,
  info: StaffInfo,
  top: number,
  glyphs: readonly TabGlyph[],
  beams: readonly (readonly StaveNote[])[],
  bars: readonly BarGeometry[],
  ink: Ink,
  score: Score,
): void {
  const strings = info.tab?.tuning.length ?? 0;
  const left = bars[0].x;
  const right = bars[bars.length - 1].x + bars[bars.length - 1].width;
  raw.font = TAB_FONT;
  const frets = glyphs.flatMap((placed) =>
    (placed.glyph.tieFrom && !info.isAlone ? [] : placed.glyph.heads).map((head) => {
      const text = fretText(head, placed.glyph.tieFrom);
      return { placed, head, text, x: centre(placed.note), y: yOfString(top, head.fretted?.string ?? 0), half: raw.measureText(text).width / 2 };
    }),
  );
  for (const fret of frets) raw.fillText(fret.text, fret.x - fret.half, fret.y + DIGIT_HEIGHT / 2);

  // The lines, around the frets.
  raw.strokeStyle = ink.staffLine;
  raw.lineWidth = 1;
  for (let string = 1; string <= strings; string++) {
    const y = yOfString(top, string);
    let from = left;
    for (const fret of frets.filter((f) => f.y === y).sort((a, b) => a.x - b.x)) {
      line(raw, from, y, Math.max(from, fret.x - fret.half - 1.5), y);
      from = Math.max(from, fret.x + fret.half + 1.5);
    }
    line(raw, from, y, right, y);
  }
  raw.strokeStyle = ink.ink;

  const middle = top + heightOf(info) / 2;
  raw.font = `bold ${Math.min(15, heightOf(info) / 3.6)}px Georgia, serif`;
  ['T', 'A', 'B'].forEach((letter, i) => {
    const step = Math.min(15, heightOf(info) / 3.4);
    raw.fillText(letter, left + 1.3 * SPACE - raw.measureText(letter).width / 2, middle + (i - 1) * step + 0.36 * step);
  });

  const two = score.bars.slice(bars[0].bar, bars[bars.length - 1].bar + 1).some((b) => b.staves[glyphs[0]?.staff ?? 0].voices.length > 1);
  // Where the tab is alone, the stems of the upper of two voices stand above the lines, and what is written there goes over them.
  const lift = info.isAlone && two ? STEM_TO : 0;
  const placed = frets.flatMap(({ placed: p, head, x, y, half }): At[] => (head.fretted === null || p.glyph.tieFrom ? [] : [{ placed: p, head, place: head.fretted, x, y, half }]));
  for (const voice of [0, 1]) {
    const own = placed.filter((p) => p.placed.voice === voice);
    signs(raw, own, glyphs.filter((g) => g.voice === voice), top - lift, bars);
  }
  if (info.isAlone) for (const voice of [0, 1]) rhythm(raw, glyphs.filter((g) => g.voice === voice), beams, top, top + heightOf(info), two && voice === 0);
}

function line(raw: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number): void {
  if (x1 === x2 && y1 === y2) return;
  raw.beginPath();
  raw.moveTo(x1, y1);
  raw.lineTo(x2, y2);
  raw.stroke();
}

function arrow(raw: CanvasRenderingContext2D, x: number, y: number, up: boolean): void {
  const back = up ? 5 : -5;
  raw.beginPath();
  raw.moveTo(x, y);
  raw.lineTo(x - 2.6, y + back);
  raw.lineTo(x + 2.6, y + back);
  raw.closePath();
  raw.fill();
}

const small = (raw: CanvasRenderingContext2D, text: string, x: number, y: number): void => {
  raw.font = SMALL;
  raw.fillText(text, x - raw.measureText(text).width / 2, y);
};

/** The signs of one voice: what is played with a technique. */
function signs(raw: CanvasRenderingContext2D, own: readonly At[], glyphs: readonly TabGlyph[], above: number, bars: readonly BarGeometry[]): void {
  raw.lineWidth = 1.2;
  const right = bars[bars.length - 1].noteEndX;
  /** Where the next chord of the voice begins, or the bar ends in which the note does. */
  const until = (at: At): number => {
    const { event } = at.placed.glyph;
    const last = glyphs.findLastIndex((g) => g.glyph.event === event);
    const next = glyphs[last + 1];
    const end = bars.find((b) => b.bar === glyphs[last].bar)?.noteEndX ?? right;
    return next === undefined ? end : Math.min(end, centre(next.note) - SPACE);
  };
  for (const [i, at] of own.entries()) {
    const { place, x, y, half } = at;
    const { link, technique } = place;
    const end = until(at);
    if (link !== undefined) {
      const to = own.find((o, j) => j > i && o.placed.glyph.event === link.to && o.place.string === place.string);
      const from = x + half + 2;
      const stop = to === undefined ? right : to.x - to.half - 2;
      if (link.kind !== 'shift') {
        raw.beginPath();
        raw.moveTo(x, y - 6);
        raw.quadraticCurveTo((x + stop) / 2, y - 14, to?.x ?? right, y - 6);
        raw.stroke();
      }
      if (link.kind === 'hammer') small(raw, link.isUp ? 'H' : 'P', (x + stop) / 2, y - 12);
      else line(raw, from, y + (link.isUp ? 3.5 : -3.5), stop, y + (link.isUp ? -3.5 : 3.5));
    }
    if (technique?.slideIn !== undefined) {
      const rises = technique.slideIn === 'below' ? 1 : -1;
      line(raw, x - half - 10, y + 4 * rises, x - half - 2, y - 2 * rises);
    }
    if (technique?.slideOut !== undefined) {
      const rises = technique.slideOut === 'up' ? 1 : -1;
      line(raw, x + half + 2, y + 2 * rises, x + half + 10, y - 4 * rises);
    }
    if (technique?.bend !== undefined) bend(raw, technique.bend, at, end, above - 0.9 * SPACE);
  }

  // Once for each chord.
  const chords = glyphs.flatMap((g) => {
    const heads = own.filter((o) => o.placed === g);
    return heads.length === 0 ? [] : [{ at: heads[0], heads }];
  });
  const has = (chord: (typeof chords)[number], test: (place: TabPlace) => boolean): boolean => chord.heads.some((h) => test(h.place));
  for (const chord of chords) {
    const wide = has(chord, (p) => p.technique?.vibrato === 'wide');
    if (!wide && !has(chord, (p) => p.technique?.vibrato !== undefined)) continue;
    const height = wide ? 3.4 : 2;
    const y = above - 0.8 * SPACE;
    const stop = Math.max(chord.at.x + 2 * SPACE, until(chord.at));
    raw.beginPath();
    raw.moveTo(chord.at.x, y);
    for (let x = chord.at.x, k = 0; x + 5 <= stop; x += 5, k++) raw.quadraticCurveTo(x + 2.5, y + (k % 2 === 0 ? -2 : 2) * height, x + 5, y);
    raw.stroke();
  }
  for (let i = 0; i < chords.length; i++) {
    const isMuted = (chord: (typeof chords)[number] | undefined): boolean => chord !== undefined && has(chord, (p) => p.technique?.mute === true);
    if (!isMuted(chords[i])) continue;
    const from = chords[i].at.x - 0.5 * SPACE;
    while (isMuted(chords[i + 1])) i++;
    const y = above - 0.6 * SPACE;
    raw.font = SMALL;
    raw.fillText('P.M.', from, y);
    const stop = chords[i].at.x + 0.6 * SPACE;
    for (let x = from + raw.measureText('P.M.').width + 4; x + 4 <= stop; x += 8) line(raw, x, y - 3, x + 4, y - 3);
  }
}

/** The line of a bend: up to a height above the staff that is the same for each, and what it is worth beside its arrow. */
function bend(raw: CanvasRenderingContext2D, points: readonly BendPoint[], at: At, until: number, high: number): void {
  const heightAt = (semitones: number): number => (semitones === 0 ? at.y : high - Math.min(4, semitones));
  const first = points[0];
  let x = at.x + at.half + 2;
  let y = heightAt(first.semitones);
  if (first.semitones > 0) {
    // It is bent before it is struck.
    line(raw, at.x, at.y - 7, at.x, y + 4);
    arrow(raw, at.x, y, true);
    small(raw, bendText(first.semitones), at.x, y - 3);
    x = at.x;
  }
  const start = x;
  const width = Math.max(1.4 * SPACE, Math.min(7 * SPACE, until - start));
  let from = first;
  for (const [i, to] of points.entries()) {
    if (i === 0) continue;
    // Its arrow stands where it has arrived; no two of them on one place.
    const nextX = Math.max(x + 0.7 * SPACE, start + (points.length === 2 && to.at > 0.99 ? Math.min(width, 2.4 * SPACE) : to.at * width));
    const nextY = heightAt(to.semitones);
    if (to.semitones === from.semitones) {
      // Held at its height; a string that is not bent needs no line.
      if (to.semitones > 0) line(raw, x, y, nextX, y);
    } else {
      const isUp = to.semitones > from.semitones;
      raw.beginPath();
      raw.moveTo(x, y);
      raw.quadraticCurveTo(nextX, y, nextX, nextY + (isUp ? 4 : -4));
      raw.stroke();
      arrow(raw, nextX, nextY, isUp);
      if (isUp) small(raw, bendText(to.semitones), nextX, nextY - 3);
    }
    [x, y, from] = [nextX, nextY, to];
  }
}

/** Stems, beams, dots and the numbers of tuplets, where no staff above says how long a note is. */
function rhythm(raw: CanvasRenderingContext2D, glyphs: readonly TabGlyph[], beams: readonly (readonly StaveNote[])[], top: number, bottom: number, isAbove: boolean): void {
  const away = isAbove ? -1 : 1;
  const edge = isAbove ? top : bottom;
  const end = edge + away * STEM_TO;
  const levels = (value: number): number => Math.max(0, Math.log2(value) - 2);
  const byNote = new Map(glyphs.map((g) => [g.note, g]));
  const beamed = new Set<TabGlyph>();
  raw.lineWidth = 1.3;
  for (const beam of beams) {
    const group = beam.flatMap((note) => byNote.get(note) ?? []).filter((g) => g.glyph.heads.length > 0);
    if (group.length < 2) continue;
    group.forEach((g, i) => {
      beamed.add(g);
      const [x, next, before] = [centre(g.note), group[i + 1], group[i - 1]];
      for (let level = 0; level < levels(g.glyph.value); level++) {
        const y = end - away * level * (BEAM + 2) - BEAM / 2;
        const joins = (other: TabGlyph | undefined): boolean => other !== undefined && levels(other.glyph.value) > level;
        if (joins(next)) raw.fillRect(x - 0.6, y, centre(next.note) - x + 1.2, BEAM);
        else if (!joins(before)) raw.fillRect(before === undefined ? x : x - 0.8 * SPACE, y, 0.8 * SPACE, BEAM);
      }
    });
  }
  const tuplets = new Map<string, { readonly text: string; from: number; to: number }>();
  for (const g of glyphs) {
    const { glyph, note } = g;
    const x = centre(note);
    if (glyph.tuplet !== null) {
      const known = tuplets.get(glyph.tuplet.id);
      if (known === undefined) tuplets.set(glyph.tuplet.id, { text: `${glyph.tuplet.actual}`, from: x, to: x });
      else known.to = x;
    }
    if (glyph.heads.length === 0) continue;
    // A half has a short stem, to tell it from a quarter.
    if (glyph.value > 1) line(raw, x, edge + away * (glyph.value === 2 ? (STEM_FROM + STEM_TO) / 2 : STEM_FROM), x, end);
    for (let dot = 0; dot < glyph.dots; dot++) raw.fillRect(x + 4 + dot * 4, edge + away * STEM_FROM - 1, 2.2, 2.2);
    if (beamed.has(g)) continue;
    for (let level = 0; level < levels(glyph.value); level++) {
      const y = end - away * level * 5;
      line(raw, x, y, x + 0.7 * SPACE, y - away * 5);
    }
  }
  for (const { text, from, to } of tuplets.values()) small(raw, text, (from + to) / 2, end + (isAbove ? -4 : 11));
}
