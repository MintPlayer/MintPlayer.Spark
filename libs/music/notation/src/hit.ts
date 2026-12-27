import type { Fraction, Pitch, Tuplet } from '@mintplayer/music-model';
import { add, compare, divide, fraction, fromDiatonic, fromMidi, isMultiple, keyAlter, multiply, toDiatonic, toNumber } from '@mintplayer/music-model';
import { drumAtStep } from './drums';
import type { BarGeometry, Box, Item, SystemGeometry, SystemLayout, WordBox } from './geometry';
import { heightOf, SPACE, STAFF_HEIGHT, STRING_SPACE } from './geometry';
import { diatonicAt, toSounding, toWritten } from './pitches';
import type { Bar, Score } from './score';

// From a point to the music there, and back. Points are in drawing units, from the top left of the score.

/** The lines of a score, and their geometry once drawn. */
export interface Lines {
  readonly score: Score;
  readonly systems: readonly SystemLayout[];
  geometry(system: number): SystemGeometry;
}

export interface HitOptions {
  /** Times are snapped to this, or to the slots of a tuplet. */
  readonly grid: Fraction;
  /** The voice to write in when no note is under the pointer. */
  readonly voice?: number;
  /** How far beside something still counts, in drawing units: more for a finger. */
  readonly tolerance?: number;
}

export interface Hit {
  readonly track: string;
  /** The staff within the track, and its place on the page. */
  readonly staff: number;
  readonly row: number;
  readonly voice: number;
  readonly bar: number;
  /** From the start of the bar, snapped. */
  readonly barTime: Fraction;
  /** From the start of the song. */
  readonly time: Fraction;
  /** Steps above the bottom line: 0 to 8 are on the staff. */
  readonly step: number;
  /** On a tab: the string there, from 1, the highest one. */
  readonly string: number | null;
  /** The pitch there as the key and the bar have it, as it would be stored. */
  readonly pitch: Pitch;
  /** The same as it stands on the page. */
  readonly written: Pitch;
  readonly tuplet: Tuplet | null;
  /** What is under the pointer. */
  readonly item: Item | null;
  /** The syllable under the pointer. */
  readonly word: WordBox | null;
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

function lineAt(systems: readonly SystemLayout[], y: number): number {
  const found = systems.findIndex((s) => y < s.y + s.height);
  return found < 0 ? systems.length - 1 : found;
}

const barOf = (geometry: SystemGeometry, x: number): BarGeometry =>
  geometry.bars.find((b) => x < b.x + b.width) ?? geometry.bars[geometry.bars.length - 1];

/** The moments of a bar with its two edges, so that every x has a time. */
function points(bar: BarGeometry, length: number): readonly { readonly time: number; readonly x: number }[] {
  const inside = bar.anchors.filter((a) => a.time < length);
  const start = inside.length > 0 && inside[0].time === 0 ? [] : [{ time: 0, x: bar.noteStartX }];
  return [...start, ...inside, { time: length, x: bar.noteEndX }];
}

function between(list: readonly { readonly time: number; readonly x: number }[], from: 'x' | 'time', value: number): number {
  const to = from === 'x' ? 'time' : 'x';
  let i = 0;
  while (i < list.length - 2 && value >= list[i + 1][from]) i++;
  const [a, b] = [list[i], list[i + 1]];
  const share = b[from] === a[from] ? 0 : clamp((value - a[from]) / (b[from] - a[from]), 0, 1);
  return a[to] + share * (b[to] - a[to]);
}

/** The x of a time in a drawn bar, in whole notes from its start. */
export const xInBar = (bar: BarGeometry, content: Bar, time: number): number => between(points(bar, toNumber(content.length)), 'time', time);

function itemAt(geometry: SystemGeometry, x: number, y: number, tolerance: number): Item | null {
  let best: Item | null = null;
  let distance = Infinity;
  for (const item of geometry.items) {
    if (x < item.x - tolerance || x > item.x + item.w + tolerance || y < item.y - tolerance || y > item.y + item.h + tolerance) continue;
    // Notes and rests go before the signs and bar lines behind them.
    const rank = item.kind === 'head' ? 0 : item.kind === 'rest' ? 1 : 2;
    const d = Math.hypot(x - item.x - item.w / 2, y - item.y - item.h / 2) + rank * 1000;
    if (d < distance) [best, distance] = [item, d];
  }
  return best;
}

/** The slot of a time: on the grid, or on the tuplet's own division when it falls in one. */
function snap(content: Bar, row: number, voice: number, time: number, grid: Fraction): { readonly at: Fraction; readonly tuplet: Tuplet | null } {
  const tuplet = content.staves[row].voices[voice]?.find((g) => {
    if (g.tuplet === null) return false;
    return time >= toNumber(g.tuplet.at) && time < toNumber(add(g.tuplet.at, g.tuplet.length));
  })?.tuplet ?? null;
  const origin = tuplet === null ? fraction(0) : tuplet.at;
  const length = tuplet === null ? content.length : tuplet.length;
  let slot = grid;
  if (tuplet !== null) {
    slot = multiply(grid, fraction(tuplet.normal, tuplet.actual));
    if (!isMultiple(tuplet.length, slot)) slot = divide(tuplet.length, fraction(tuplet.actual));
  }
  const last = Math.max(0, Math.ceil(toNumber(divide(length, slot)) - 1e-9) - 1);
  const count = clamp(Math.round((time - toNumber(origin)) / toNumber(slot)), 0, last);
  return { at: add(origin, multiply(slot, fraction(count))), tuplet };
}

/** The accidental in force at a place on the staff: the last one before it in the bar, else the key's. */
function alterAt(content: Bar, row: number, diatonic: number, at: Fraction): number {
  const staff = content.staves[row];
  const earlier = staff.voices
    .flat()
    .filter((g) => !g.tieFrom && compare(g.at, at) <= 0)
    .sort((a, b) => compare(a.at, b.at));
  let alter = keyAlter(((diatonic % 7) + 7) % 7, staff.fifths);
  for (const glyph of earlier) for (const head of glyph.heads) if (toDiatonic(head.written) === diatonic) alter = head.written.alter;
  return alter;
}

export function hitTest(lines: Lines, x: number, y: number, options: HitOptions): Hit | null {
  const { score, systems } = lines;
  if (systems.length === 0 || score.staves.length === 0) return null;
  const index = lineAt(systems, y);
  const system = systems[index];
  const geometry = lines.geometry(index);
  const local = y - system.y;
  const item = itemAt(geometry, x, local, options.tolerance ?? 3);
  const tolerance = options.tolerance ?? 3;
  const word =
    item !== null
      ? null
      : (geometry.words.find((w) => x >= w.x - tolerance && x <= w.x + w.w + tolerance && local >= w.y - 2 && local <= w.y + w.h + 4) ?? null);
  const bar = item === null ? barOf(geometry, x) : (geometry.bars.find((b) => b.bar === item.bar) ?? barOf(geometry, x));
  const content = score.bars[bar.bar];

  // The staff of the note under the pointer, else the nearest one.
  const middle = (row: number) => system.staffTops[row] + heightOf(score.staves[row]) / 2;
  let row = item?.staff ?? 0;
  if (item === null) {
    system.staffTops.forEach((_, k) => {
      if (Math.abs(local - middle(k)) < Math.abs(local - middle(row))) row = k;
    });
  }
  if (word !== null) row = word.staff;
  const info = score.staves[row];
  const note = item?.kind === 'head' || item?.kind === 'rest' ? item : null;
  const voice = note?.voice ?? options.voice ?? 0;
  const time = note === null ? between(points(bar, toNumber(content.length)), 'x', x) : note.time;
  const snapped = snap(content, row, voice, time, options.grid);
  // A note under the pointer has its own place, whatever the grid.
  const barTime = item?.kind === 'head' ? (content.staves[row].voices[item.voice][item.glyph]?.at ?? snapped.at) : snapped.at;

  const step = Math.round((system.staffTops[row] + STAFF_HEIGHT - local) / (SPACE / 2));
  const diatonic = diatonicAt(step, info.clef);
  let written: Pitch = fromDiatonic(diatonic, 0);
  let pitch: Pitch;
  let string: number | null = null;
  if (info.tab !== null) {
    // A fret that is there; else the open string.
    const head = item?.kind === 'head' ? content.staves[row].voices[item.voice][item.glyph]?.heads.find((h) => h.index === item.head) : undefined;
    string = clamp(head?.fretted?.string ?? Math.round((local - system.staffTops[row]) / STRING_SPACE) + 1, 1, info.tab.tuning.length);
    pitch = head?.sounding ?? fromMidi(info.tab.tuning[info.tab.tuning.length - string] + info.tab.capo, content.concertFifths);
    written = head?.written ?? toWritten(pitch, info.transpose, content.concertFifths);
  } else if (info.clef === 'percussion') {
    const drum = drumAtStep(step);
    pitch = drum === null ? written : fromMidi(drum.key);
  } else {
    written = { ...written, alter: alterAt(content, row, diatonic, barTime) };
    pitch = toSounding(written, info.transpose, content.concertFifths);
  }
  return {
    track: info.track,
    staff: info.staff,
    row,
    voice,
    bar: bar.bar,
    barTime,
    time: add(content.start, barTime),
    step,
    string,
    pitch,
    written,
    tuplet: snapped.tuplet,
    item,
    word,
  };
}

const lineOfBar = (systems: readonly SystemLayout[], bar: number): number => systems.findIndex((s) => bar >= s.first && bar < s.end);

export function boxOfSystem(systems: readonly SystemLayout[], system: number): Box | null {
  const found = systems[system];
  return found === undefined ? null : { x: 0, y: found.y, w: found.width, h: found.height };
}

/** Needs no drawing, so it can be asked for a bar that is off screen. */
export function boxOfBar(systems: readonly SystemLayout[], bar: number): Box | null {
  const system = systems[lineOfBar(systems, bar)];
  if (system === undefined) return null;
  const before = system.widths.slice(0, bar - system.first).reduce((sum, w) => sum + w, 0);
  return { x: system.x + before, y: system.y, w: system.widths[bar - system.first], h: system.height };
}

const barsByEvent = new WeakMap<Score, Map<string, number[]>>();

/** The bars that a stored note is written in. */
export function barsOfEvent(score: Score, event: string): readonly number[] {
  let index = barsByEvent.get(score);
  if (index === undefined) {
    index = new Map();
    for (const bar of score.bars) {
      for (const glyph of bar.staves.flatMap((s) => s.voices.flat())) {
        if (glyph.event === null) continue;
        const bars = index.get(glyph.event);
        if (bars === undefined) index.set(glyph.event, [bar.index]);
        else if (bars.at(-1) !== bar.index) bars.push(bar.index);
      }
    }
    barsByEvent.set(score, index);
  }
  return index.get(event) ?? [];
}

/** The heads of a stored note: of every tied piece. `only`: the lines to look at, so that no other one has to be drawn. */
export function boxesOfEvent(
  lines: Lines,
  event: string,
  only?: ReadonlySet<number>,
): readonly (Box & { readonly system: number; readonly item: Item })[] {
  const indexes = new Set(barsOfEvent(lines.score, event).map((bar) => lineOfBar(lines.systems, bar)));
  return [...indexes].filter((system) => only?.has(system) ?? true).flatMap((system) =>
    lines
      .geometry(system)
      .items.filter((i) => i.event === event)
      .map((item) => ({ system, item, x: item.x, y: item.y + lines.systems[system].y, w: item.w, h: item.h })),
  );
}

export interface Selected {
  readonly track: string;
  readonly events: ReadonlySet<string>;
}

/** The notes whose heads or rests touch a rectangle, per track. */
export function selectRectangle(lines: Lines, rectangle: Box): readonly Selected[] {
  const left = Math.min(rectangle.x, rectangle.x + rectangle.w);
  const top = Math.min(rectangle.y, rectangle.y + rectangle.h);
  const right = left + Math.abs(rectangle.w);
  const bottom = top + Math.abs(rectangle.h);
  const found = new Map<string, Set<string>>();
  lines.systems.forEach((system, index) => {
    if (system.y > bottom || system.y + system.height < top) return;
    for (const item of lines.geometry(index).items) {
      const y = item.y + system.y;
      if (item.event === null || item.x > right || item.x + item.w < left || y > bottom || y + item.h < top) continue;
      const { track } = lines.score.staves[item.staff];
      found.set(track, (found.get(track) ?? new Set()).add(item.event));
    }
  });
  return [...found].map(([track, events]) => ({ track, events }));
}

export interface Place {
  readonly system: number;
  readonly x: number;
}

/** Where a time of the song is, in whole notes from its start: for the playhead and for other people's places. */
export function placeOfTime(lines: Lines, time: number, only?: ReadonlySet<number>): Place | null {
  const { score, systems } = lines;
  if (systems.length === 0) return null;
  const bar = score.bars.findLast((b) => toNumber(b.start) <= time) ?? score.bars[0];
  const system = lineOfBar(systems, bar.index);
  if (system < 0 || only?.has(system) === false) return null;
  const geometry = lines.geometry(system).bars[bar.index - systems[system].first];
  return { system, x: xInBar(geometry, bar, clamp(time - toNumber(bar.start), 0, toNumber(bar.length))) };
}

/** The time at a place, in whole notes from the start of the song. */
export function timeAt(lines: Lines, x: number, y: number): number {
  const index = lineAt(lines.systems, y);
  const bar = barOf(lines.geometry(index), x);
  const content = lines.score.bars[bar.bar];
  return toNumber(content.start) + between(points(bar, toNumber(content.length)), 'x', x);
}
