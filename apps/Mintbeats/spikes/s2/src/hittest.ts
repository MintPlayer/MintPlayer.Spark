// From a point to track, bar, beat, staff line and pitch; from a point to a note; and back.
import { contexts, SPACE } from './engrave';
import {
  diatonicOfLine, frac, pitchOfDiatonic, staffList, STEPS,
  type Clef, type Frac, type Pitch, type Song,
} from './model';
import type { NoteBox, ScoreView } from './view';

export interface Hit {
  track: number;
  staff: number;
  bar: number;
  /** Snapped to the grid, from the bar's start. */
  position: Frac;
  /** VexFlow's key line: 1 is the bottom line, 5 the top one, halves are spaces. */
  line: number;
  pitch: Pitch;
  note?: { id: string; head: number };
}

const SHARPS = 'FCGDAEB';
const KEY_SIZE: Record<string, number> = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5 };
export const keyAlter = (key: string, step: string): Pitch['alter'] => {
  const size = KEY_SIZE[key] ?? 0;
  if (size > 0 && SHARPS.slice(0, size).includes(step)) return 1;
  if (size < 0 && SHARPS.slice(7 + size).includes(step)) return -1;
  return 0;
};

export function noteAt(boxes: NoteBox[], x: number, y: number, slop = 3): NoteBox | undefined {
  let best: NoteBox | undefined;
  let distance = Infinity;
  for (const box of boxes) {
    if (x < box.x - slop || x > box.x + box.w + slop || y < box.y - slop || y > box.y + box.h + slop) continue;
    const d = Math.hypot(x - box.x - box.w / 2, y - box.y - box.h / 2);
    if (d < distance) [best, distance] = [box, d];
  }
  return best;
}

export function hitTest(view: ScoreView, song: Song, x: number, y: number, grid: Frac = frac(1, 8)): Hit | undefined {
  const s = view.systems.findIndex((sys) => y >= sys.y && y < sys.y + sys.height);
  const geometry = view.geometry(s);
  if (!geometry) return undefined;
  const localY = y - view.systems[s].y;
  const bar = geometry.bars.find((b) => x >= b.x && x < b.x + b.width);
  if (!bar) return undefined;

  const found = noteAt(geometry.notes, x, localY);
  // The nearest staff, or the one that owns the note under the pointer.
  let staff = 0;
  geometry.staffTops.forEach((top, k) => {
    if (Math.abs(localY - top - 2 * SPACE) < Math.abs(localY - geometry.staffTops[staff] - 2 * SPACE)) staff = k;
  });
  if (found) staff = found.staff;
  const { t } = staffList(song)[staff];

  // Beat: interpolate between the moments VexFlow has placed, up to the bar line, then snap.
  const [beats, value] = song.measures[bar.bar].time;
  const total = beats / value;
  const points = [...bar.anchors, { pos: total, x: bar.noteEndX }];
  if (points[0].pos > 0) points.unshift({ pos: 0, x: bar.noteStartX });
  let i = 0;
  while (i < points.length - 2 && x >= points[i + 1].x) i++;
  const [a, b] = [points[i], points[i + 1]];
  const at = a.pos + ((b.pos - a.pos) * Math.min(Math.max(x - a.x, 0), b.x - a.x)) / Math.max(b.x - a.x, 1);
  const step = grid.n / grid.d;
  const slots = Math.min(Math.max(Math.round(at / step), 0), Math.round(total / step) - 1);
  const position = frac(slots * grid.n, grid.d);

  // Line: VexFlow counts downwards from the top line; key lines count upwards with the top line at 5.
  const line = Math.round((5 - (localY - geometry.staffTops[staff]) / SPACE) * 2) / 2;
  const clef: Clef = bar.clefs[staff].reduce((c, change) => (x >= change.x ? change.clef : c), contexts(song)[bar.bar].clefs[staff]);
  const d = diatonicOfLine(line, clef);
  // The alteration: the last one of this staff line earlier in the bar, else the key's.
  const letter = STEPS[((d % 7) + 7) % 7];
  let alter = keyAlter(song.measures[bar.bar].key, letter);
  const earlier = staffList(song)[staff].staff.bars[bar.bar].voices.flat()
    .filter((n) => n.pos.n / n.pos.d < position.n / position.d)
    .sort((p, q) => p.pos.n / p.pos.d - q.pos.n / q.pos.d);
  for (const n of earlier) for (const p of n.pitches) if (p.step === letter && p.octave === Math.floor(d / 7)) alter = p.alter;

  return {
    track: t, staff, bar: bar.bar, position, line, pitch: pitchOfDiatonic(d, alter),
    note: found && { id: found.id, head: found.head },
  };
}

/** The way back: a drawn note's boxes, in score coordinates. */
export function boxesOf(view: ScoreView, id: string): NoteBox[] {
  return view.systems.flatMap((sys, s) =>
    view.geometry(s)?.notes.filter((n) => n.id === id).map((n) => ({ ...n, y: n.y + sys.y })) ?? []);
}
