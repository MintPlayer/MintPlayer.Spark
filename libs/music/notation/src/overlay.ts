import type { Fraction, Pitch } from '@mintplayer/music-model';
import { keyAlter, toMidi, toNumber } from '@mintplayer/music-model';
import type { NoteHeadShape } from './drums';
import { drumOfKey } from './drums';
import type { Ink, WordBox } from './geometry';
import { heightOf, SPACE, STAFF_HEIGHT, STRING_SPACE, yOfString } from './geometry';
import type { Lines } from './hit';
import { boxesOfEvent, placeOfTime, xInBar } from './hit';
import { staffStep, toWritten } from './pitches';
import { fretText } from './vexflow/tab-drawing';

// What lies over the music and changes without a new layout: selection, sounding notes, ghost note, playhead, other people.

export interface Colors extends Ink {
  readonly selection: string;
  readonly sounding: string;
  readonly ghost: string;
  readonly playhead: string;
  /** Laid over a track that somebody else has; see-through. */
  readonly dimmed: string;
}

export const LIGHT: Colors = {
  ink: '#111111',
  staffLine: '#8a8a8a',
  selection: '#1565c0',
  sounding: '#d84315',
  ghost: '#1565c088',
  playhead: '#d84315',
  dimmed: '#ffffff80',
};

export const DARK: Colors = {
  ink: '#e8e8e8',
  staffLine: '#77777f',
  selection: '#64b5f6',
  sounding: '#ffab91',
  ghost: '#64b5f688',
  playhead: '#ffab91',
  dimmed: '#12121280',
};

/** Where a new note would land. */
export interface Ghost {
  readonly track: string;
  readonly staff: number;
  readonly bar: number;
  readonly barTime: Fraction;
  /** As it would be stored. */
  readonly pitch: Pitch;
  /** 1 is a whole note, 4 a quarter. */
  readonly value: number;
  /** On a tab, where a fret is typed. */
  readonly string?: number | null;
}

export interface Cursor {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly track: string;
  /** On one staff of the track; on all of them when left out. */
  readonly staff?: number;
  /** On this string of the tab, and not on the staff. */
  readonly string?: number | null;
  /** In whole notes from the start of the song. */
  readonly time: number;
  /** Their selected notes. */
  readonly events?: ReadonlySet<string>;
}

export interface OverlayState {
  readonly selection?: ReadonlySet<string>;
  readonly sounding?: ReadonlySet<string>;
  /** The syllables that are sung, as `wordKey` names them. */
  readonly sung?: ReadonlySet<string>;
  readonly ghost?: Ghost | null;
  /** In whole notes from the start of the song. */
  readonly playhead?: number | null;
  readonly cursors?: readonly Cursor[];
  /** Tracks that somebody else is writing in. */
  readonly dimmed?: ReadonlySet<string>;
}

export type Shape =
  | { readonly kind: 'rect'; readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly fill: string; readonly opacity?: number }
  | {
      readonly kind: 'text';
      readonly x: number;
      readonly y: number;
      readonly text: string;
      readonly fill: string;
      readonly font: 'music' | 'label' | 'word' | 'fret';
    };

/** A syllable by its note and its verse. */
export const wordKey = (event: string, verse: number): string => `${event}/${verse}`;

const HEADS: Readonly<Record<NoteHeadShape, string>> = { normal: '\uE0A4', x: '\uE0A9', circleX: '\uE0B3', diamond: '\uE0DB' };
const ACCIDENTALS: Readonly<Record<number, string>> = { [-2]: '\uE264', [-1]: '\uE260', 0: '\uE261', 1: '\uE262', 2: '\uE263' };
const HEAD_WIDTH = 11.8;

const headGlyph = (value: number, shape: NoteHeadShape): string =>
  shape !== 'normal' ? HEADS[shape] : value === 1 ? '\uE0A2' : value === 2 ? '\uE0A3' : HEADS.normal;

const text = (x: number, y: number, content: string, fill: string, font: 'music' | 'label' | 'word' | 'fret' = 'music'): Shape => ({
  kind: 'text', x, y, text: content, fill, font,
});

const rect = (x: number, y: number, w: number, h: number, fill: string, opacity?: number): Shape => ({
  kind: 'rect', x, y, w, h, fill, opacity,
});

/** The shapes of each line, in the line's own coordinates. Only lines in `visible` are worked out. */
export function overlayShapes(lines: Lines, state: OverlayState, colors: Colors, visible: ReadonlySet<number>): Map<number, Shape[]> {
  const shapes = new Map<number, Shape[]>([...visible].map((system) => [system, []]));
  const put = (system: number, ...added: Shape[]) => shapes.get(system)?.push(...added);
  const { score, systems } = lines;

  for (const system of visible) {
    const layout = systems[system];
    score.staves.forEach((info, row) => {
      if (!state.dimmed?.has(info.track)) return;
      put(system, rect(0, layout.staffTops[row] - 2 * SPACE, layout.width, heightOf(info) + 4 * SPACE, colors.dimmed));
    });
  }

  // Recolour the heads of notes: drawing them once more in another colour.
  // A clip that is played in more places has its notes there under the same names: the ones that sound are in the bar of the playhead.
  const playing = state.playhead == null ? null : score.bars.findLastIndex((b) => toNumber(b.start) <= (state.playhead ?? 0) + 1e-9);
  const recolor = (events: ReadonlySet<string> | undefined, color: string, halo: boolean) => {
    for (const event of events ?? []) {
      for (const box of boxesOfEvent(lines, event, visible)) {
        const { item } = box;
        if (!halo && playing !== null && item.bar !== playing) continue;
        const y = item.y;
        if (halo || item.kind === 'rest') put(box.system, rect(item.x - 3, y - 3, item.w + 6, item.h + 6, color, 0.22));
        if (item.kind !== 'head') continue;
        const glyph = score.bars[item.bar].staves[item.staff].voices[item.voice][item.glyph];
        const head = glyph.heads.find((h) => h.index === item.head);
        if (score.staves[item.staff].tab !== null) {
          if (head !== undefined) put(box.system, text(item.x, y + item.h / 2 + 4.5, fretText(head, glyph.tieFrom), color, 'fret'));
          continue;
        }
        put(box.system, text(item.x, y + item.h / 2, headGlyph(glyph.value, head?.shape ?? 'normal'), color));
      }
    }
  };
  for (const cursor of state.cursors ?? []) {
    for (const event of cursor.events ?? []) {
      for (const box of boxesOfEvent(lines, event, visible)) put(box.system, rect(box.item.x - 3, box.item.y - 3, box.w + 6, box.h + 6, cursor.color, 0.22));
    }
  }
  recolor(state.selection, colors.selection, true);
  recolor(state.sounding, colors.sounding, false);
  if (state.sung !== undefined && state.sung.size > 0 && playing !== null) {
    const names = [...state.sung];
    // Of a clip that is played in more places, the last place that has been reached.
    const last = new Map<string, { readonly system: number; readonly word: WordBox }>();
    for (const system of visible) {
      if (systems[system].first > playing) continue;
      for (const word of lines.geometry(system).words) {
        if (word.bar > playing) continue;
        const name = names.find((n) => (word.verse === null ? n.startsWith(`${word.event}/`) : n === wordKey(word.event, word.verse)));
        const before = name === undefined ? undefined : last.get(name);
        if (name !== undefined && (before === undefined || before.word.bar <= word.bar)) last.set(name, { system, word });
      }
    }
    for (const { system, word } of last.values()) {
      put(system, rect(word.x - 3, word.y - 1, word.w + 6, word.h + 5, colors.sounding, 0.18), text(word.x, word.y + 0.8 * word.h, word.text, colors.sounding, 'word'));
    }
  }

  const ghost = state.ghost;
  if (ghost) {
    const row = score.staves.findIndex((s) => s.track === ghost.track && s.staff === ghost.staff);
    const system = systems.findIndex((s) => ghost.bar >= s.first && ghost.bar < s.end);
    if (row >= 0 && visible.has(system)) put(system, ...ghostShapes(lines, ghost, row, system, colors.ghost));
  }

  const people = (state.cursors ?? []).map((cursor) => ({ cursor, place: placeOfTime(lines, cursor.time, visible) }));
  for (const { cursor, place } of people) {
    if (place === null) continue;
    const rows = score.staves.flatMap((s, k) => (s.track === cursor.track && (cursor.staff ?? s.staff) === s.staff && (cursor.string == null || s.tab !== null) ? [k] : []));
    if (rows.length === 0) continue;
    const tops = systems[place.system].staffTops;
    if (cursor.string != null) {
      // Around the fret, and no line: that would run through its digits.
      const y = yOfString(tops[rows[0]], cursor.string);
      put(place.system, rect(place.x - HEAD_WIDTH, y - STRING_SPACE / 2, 2 * HEAD_WIDTH, STRING_SPACE, cursor.color, 0.45));
      continue;
    }
    const top = tops[rows[0]] - SPACE;
    const height = tops[rows[rows.length - 1]] + heightOf(score.staves[rows[rows.length - 1]]) + SPACE - top;
    put(place.system, rect(place.x - 1, top, 2, height, cursor.color));
    if (cursor.name === '') continue;
    put(
      place.system,
      rect(place.x - 1, top - 1.4 * SPACE, cursor.name.length * 6 + 8, 1.4 * SPACE, cursor.color),
      text(place.x + 3, top - 0.35 * SPACE, cursor.name, '#ffffff', 'label'),
    );
  }

  if (state.playhead !== null && state.playhead !== undefined) {
    const place = placeOfTime(lines, state.playhead, visible);
    if (place !== null) {
      const tops = systems[place.system].staffTops;
      put(place.system, rect(place.x - 1, tops[0] - 2 * SPACE, 2, tops[tops.length - 1] + heightOf(score.staves[tops.length - 1]) + 4 * SPACE - tops[0], colors.playhead));
    }
  }
  return shapes;
}

function ghostShapes(lines: Lines, ghost: Ghost, row: number, system: number, color: string): Shape[] {
  const { score, systems } = lines;
  const bar = score.bars[ghost.bar];
  const geometry = lines.geometry(system).bars[ghost.bar - systems[system].first];
  const x = xInBar(geometry, bar, toNumber(ghost.barTime)) - HEAD_WIDTH / 2;
  const tab = score.staves.findIndex((s) => s.track === ghost.track && s.tab !== null);
  if (tab >= 0 && ghost.string != null) {
    const y = yOfString(systems[system].staffTops[tab], ghost.string);
    return [rect(x, y - STRING_SPACE / 2, HEAD_WIDTH, STRING_SPACE, color, 0.5)];
  }
  const info = score.staves[row];
  if (info.tab !== null) return [];
  const percussion = info.clef === 'percussion';
  const drum = percussion ? drumOfKey(toMidi(ghost.pitch)) : null;
  const written = percussion ? ghost.pitch : toWritten(ghost.pitch, info.transpose, bar.concertFifths);
  const step = drum === null ? staffStep(written, info.clef) : drum.step;
  const top = systems[system].staffTops[row];
  const yOf = (s: number) => top + STAFF_HEIGHT - (s * SPACE) / 2;
  const shapes: Shape[] = [];
  for (let line = 10; line <= step; line += 2) shapes.push(rect(x - 3, yOf(line) - 0.75, HEAD_WIDTH + 6, 1.5, color));
  for (let line = -2; line >= step; line -= 2) shapes.push(rect(x - 3, yOf(line) - 0.75, HEAD_WIDTH + 6, 1.5, color));
  if (!percussion && written.alter !== keyAlter(written.step, bar.staves[row].fifths)) {
    shapes.push(text(x - 13, yOf(step), ACCIDENTALS[written.alter], color));
  }
  shapes.push(text(x, yOf(step), headGlyph(ghost.value, drum?.head ?? 'normal'), color));
  if (ghost.value > 1) {
    const up = step < 4;
    shapes.push(rect(up ? x + HEAD_WIDTH - 1.5 : x, up ? yOf(step) - 3.5 * SPACE : yOf(step), 1.5, 3.5 * SPACE, color));
  }
  return shapes;
}
