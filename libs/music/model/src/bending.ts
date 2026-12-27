import type { LinePoint } from './automation';
import { lineAt } from './automation';
import type { TabLink, Technique } from './tab';

// How the techniques of a fretted instrument sound: one line per note that is struck, in semitones from its key. A hammer-on, a pull-off and a slide don't
// strike the string again, so the notes that they lead to are heard in the one before them.

/** In seconds. */
const GLIDE = 0.12;
const HAMMER = 0.004;
const SLIDE_IN = 0.09;
const SLIDE_OUT = 0.18;
const VIBRATO_AFTER = 0.12;
/** A muted string dies away quickly. */
const MUTED = 0.16;
const MUTED_VELOCITY = 0.8;

/** In semitones. */
const SLIDE_IN_FROM = 3;
const SLIDE_OUT_TO = 7;
const VIBRATO_DEPTH = { slight: 0.25, wide: 0.7 } as const;
const VIBRATO_RATE = 5.5;
/** Points for each swing. */
const PER_SWING = 8;

/** A note of a track with strings, in played time. */
export interface StringNote {
  readonly midi: number;
  /** In quarter notes. */
  readonly at: number;
  readonly length: number;
  /** Where it is written, to find what it leads to. */
  readonly written: number;
  readonly writtenEnd: number;
  readonly string: number;
  readonly technique: Technique | undefined;
}

/** What is heard of a note, when that is not simply the note. */
export interface Sounded {
  readonly length: number;
  /** In quarter notes from its start; empty when it stays at its key. */
  readonly bend: readonly LinePoint[];
  /** What its velocity is multiplied by. */
  readonly force: number;
}

const SAME = 1e-6;
const goesOn = (link: TabLink | undefined): boolean => link === 'hammer' || link === 'slide';

/** For each note, in the order given: how it sounds, or null when it is heard in the one before it. `perSecond`: quarter notes in a second at a time. */
export function soundsOf(notes: readonly StringNote[], perSecond: (at: number) => number): readonly (Sounded | null)[] {
  const byString = new Map<number, number[]>();
  notes.forEach((note, i) => byString.set(note.string, [...(byString.get(note.string) ?? []), i]));
  const next = new Map<number, number>();
  for (const list of byString.values()) {
    list.sort((a, b) => notes[a].written - notes[b].written);
    list.forEach((index, i) => {
      const after = list[i + 1];
      if (after !== undefined && notes[index].technique?.link !== undefined && Math.abs(notes[after].written - notes[index].writtenEnd) < SAME) next.set(index, after);
    });
  }
  const inside = new Set([...next].filter(([index]) => goesOn(notes[index].technique?.link)).map(([, after]) => after));
  return notes.map((_, index) => (inside.has(index) ? null : sounded(notes, index, next, perSecond)));
}

function sounded(notes: readonly StringNote[], head: number, next: ReadonlyMap<number, number>, perSecond: (at: number) => number): Sounded {
  const first = notes[head];
  const points: LinePoint[] = [];
  /** Points come in order of time; two at one time are a jump. */
  const put = (at: number, value: number): void => {
    const last = points.at(-1);
    points.push({ at: last === undefined ? Math.max(0, at) : Math.max(last.at, at), value });
  };
  let end = first.at + first.length;
  for (let index = head; ; ) {
    const note = notes[index];
    const { technique } = note;
    const after = next.get(index);
    const speed = perSecond(note.at);
    const start = note.at - first.at;
    const stop = after === undefined ? start + note.length : Math.max(start, notes[after].at - first.at);
    const own = note.midi - first.midi;
    const target = after === undefined ? own : notes[after].midi - first.midi;
    const leaves = after === undefined ? (technique?.slideOut === undefined ? 0 : SLIDE_OUT) : technique?.link === 'hammer' ? 0 : GLIDE;
    // Neither end of a note takes more than half of it.
    const leave = stop - Math.min(leaves * speed, (stop - start) / 2);

    const line = lineOf(technique, start, stop, own, index === head, speed);
    for (const point of line) if (point.at < leave - SAME || leaves === 0) put(point.at, point.value);
    if (leaves > 0) {
      put(leave, lineAt(line, leave));
      put(stop, after === undefined ? own + (technique?.slideOut === 'up' ? SLIDE_OUT_TO : -SLIDE_OUT_TO) : target);
    }
    end = Math.max(end, note.at + note.length);
    if (after === undefined || !goesOn(technique?.link)) break;
    if (technique?.link === 'hammer') {
      put(stop, lineAt(line, stop));
      put(stop + HAMMER * speed, target);
    }
    index = after;
  }
  const muted = first.technique?.mute === true;
  return {
    length: muted ? Math.min(end - first.at, MUTED * perSecond(first.at)) : end - first.at,
    bend: points.some((p) => p.value !== 0) ? points : [],
    force: muted ? MUTED_VELOCITY : 1,
  };
}

/** One note's own line: its bend, how it is slid into, and its vibrato on top. */
function lineOf(technique: Technique | undefined, start: number, stop: number, own: number, isStruck: boolean, speed: number): readonly LinePoint[] {
  const length = stop - start;
  const bend = technique?.bend;
  const line: LinePoint[] = bend === undefined || bend.length === 0
    ? [{ at: start, value: own }]
    : bend.map((p) => ({ at: start + p.at * length, value: own + p.semitones }));
  if (technique?.slideIn !== undefined && isStruck) {
    const until = start + Math.min(SLIDE_IN * speed, length / 2);
    const there = lineAt(line, until);
    line.splice(0, line.filter((p) => p.at <= until).length);
    line.unshift({ at: start, value: own + (technique.slideIn === 'below' ? -SLIDE_IN_FROM : SLIDE_IN_FROM) }, { at: until, value: there });
  }
  if (technique?.vibrato === undefined) return line;
  const depth = VIBRATO_DEPTH[technique.vibrato];
  const from = start + Math.min(VIBRATO_AFTER * speed, length / 4);
  const step = speed / (VIBRATO_RATE * PER_SWING);
  const swings: LinePoint[] = [];
  for (let i = 0; from + i * step < stop; i++) {
    const at = from + i * step;
    swings.push({ at, value: lineAt(line, at) + depth * Math.sin((2 * Math.PI * i) / PER_SWING) });
  }
  return [...line.filter((p) => p.at < from), ...swings];
}
