import type { Fraction } from './fraction';
import { add, compare } from './fraction';
import type { Pitch } from './pitch';
import { toMidi } from './pitch';
import type { Clip, NoteEvent, Track } from './song';

// Tablature (docs/mintbeats_PRD.md D71): which string and fret each pitch of a fretted instrument is played on. A string is stored only when somebody chose
// it; a fret never is, because it follows from the pitch. Strings count from 1, the highest one, as players do.

export type TabView = 'staff' | 'tab' | 'both';

/** What a track with a fretted instrument has. */
export interface TrackTab {
  /** The keys of the open strings without the capo, from the lowest string to the highest. */
  readonly tuning: readonly number[];
  readonly capo: number;
  readonly view: TabView;
}

/** How a note goes on in the next one on its string: struck by the other hand (also a pull-off), slid to, or slid to and struck again. */
export const TAB_LINKS = ['hammer', 'slide', 'shift'] as const;
export type TabLink = (typeof TAB_LINKS)[number];

export const VIBRATOS = ['slight', 'wide'] as const;
export const SLIDES_IN = ['below', 'above'] as const;
export const SLIDES_OUT = ['down', 'up'] as const;

/** A point of a bend, straight lines between them. */
export interface BendPoint {
  /** The share of the note that has passed, 0 to 1. */
  readonly at: number;
  /** 2 is a full bend. */
  readonly semitones: number;
}

export interface Technique {
  readonly link?: TabLink;
  /** In order of time. */
  readonly bend?: readonly BendPoint[];
  readonly vibrato?: (typeof VIBRATOS)[number];
  /** Muted with the palm: true, or it is left out. */
  readonly mute?: boolean;
  readonly slideIn?: (typeof SLIDES_IN)[number];
  readonly slideOut?: (typeof SLIDES_OUT)[number];
}

export const MAX_FRET = 24;
export const MAX_STRINGS = 12;
export const MAX_BEND = 12;
export const MAX_BEND_POINTS = 16;

export const GUITAR: readonly number[] = [40, 45, 50, 55, 59, 64];

/** The tunings to choose from; any other one can be made. */
export const TUNINGS: Readonly<Record<string, readonly number[]>> = {
  guitar: GUITAR,
  dropD: [38, 45, 50, 55, 59, 64],
  halfDown: [39, 44, 49, 54, 58, 63],
  dadgad: [38, 45, 50, 55, 57, 62],
  openG: [38, 43, 50, 55, 59, 62],
  guitar7: [35, 40, 45, 50, 55, 59, 64],
  bass: [28, 33, 38, 43],
  bass5: [23, 28, 33, 38, 43],
  ukulele: [67, 60, 64, 69],
  banjo: [67, 50, 55, 59, 62],
  mandolin: [55, 62, 69, 76],
};

/** Where a pitch is played. */
export interface Fretted {
  /** From 1, the highest string. */
  readonly string: number;
  /** From the capo; 0 is the open string. */
  readonly fret: number;
}

/** The strings of a track; null when it has none, or can't show them: they are for an instrument that is written on one staff. */
export const tabOf = ({ clefs, tab }: Pick<Track, 'clefs' | 'tab'>): TrackTab | null => (clefs.length === 1 && clefs[0] !== 'percussion' ? tab : null);

/** What an open string sounds like, with the capo. */
export const openString = (tab: TrackTab, string: number): number | undefined => {
  const key = tab.tuning[tab.tuning.length - string];
  return key === undefined ? undefined : key + tab.capo;
};

/** The fret for a key on a string; null when it is not there. */
export function fretOf(tab: TrackTab, string: number, midi: number): number | null {
  const open = openString(tab, string);
  if (open === undefined) return null;
  const fret = midi - open;
  return fret >= 0 && fret <= MAX_FRET - tab.capo ? fret : null;
}

/** The frets of each note of a clip, in the order of its pitches; null for one that no string is left for. */
export type Fingering = ReadonlyMap<string, readonly (Fretted | null)[]>;

/** How many ways to hold a chord are weighed against those of the next one. */
const WAYS = 8;
/** What a hand reaches without moving. */
const REACH = 4;
const NO_STRING = 1000;

/** One way to play everything that begins at a moment. */
interface Way {
  readonly places: readonly (Fretted | null)[];
  readonly used: number;
  /** The lowest and highest fret that a finger is on; 0 when every string is open. */
  readonly low: number;
  readonly high: number;
  readonly cost: number;
}

interface Moment {
  readonly at: Fraction;
  readonly notes: readonly { readonly event: NoteEvent; readonly pitch: Pitch }[];
}

const bit = (string: number): number => 1 << string;

function waysOf(moment: Moment, tab: TrackTab): readonly Way[] {
  const strings = tab.tuning.length;
  let ways: Way[] = [{ places: [], used: 0, low: 0, high: 0, cost: 0 }];
  // The strings that were chosen come first, so that no other note takes them; `order` puts the places back.
  const order = moment.notes.map((_, i) => i).sort((a, b) => Number(moment.notes[b].pitch.string !== undefined) - Number(moment.notes[a].pitch.string !== undefined));
  for (const index of order) {
    const { pitch } = moment.notes[index];
    const midi = toMidi(pitch);
    const next: Way[] = [];
    for (const way of ways) {
      const isFree = (string: number): boolean => (way.used & bit(string)) === 0;
      const chosen = pitch.string !== undefined && isFree(pitch.string) && fretOf(tab, pitch.string, midi) !== null ? pitch.string : null;
      let found = false;
      for (let string = chosen ?? 1; string <= (chosen ?? strings); string++) {
        const fret = isFree(string) ? fretOf(tab, string, midi) : null;
        if (fret === null) continue;
        found = true;
        const low = fret === 0 ? way.low : way.low === 0 ? fret : Math.min(way.low, fret);
        const high = Math.max(way.high, fret);
        const wide = Math.max(0, high - low - REACH + 1) - Math.max(0, way.high - way.low - REACH + 1);
        next.push({ places: [...way.places, { string, fret }], used: way.used | bit(string), low, high, cost: way.cost + fret * 0.15 + wide * 12 });
      }
      if (!found) next.push({ ...way, places: [...way.places, null], cost: way.cost + NO_STRING });
    }
    ways = next.sort((a, b) => a.cost - b.cost).slice(0, 4 * WAYS);
  }
  return ways.slice(0, WAYS).map((way) => {
    const places: (Fretted | null)[] = [];
    order.forEach((index, i) => (places[index] = way.places[i]));
    return { ...way, places };
  });
}

function momentsOf(clip: Clip): readonly Moment[] {
  const events = Object.values(clip.events).sort((a, b) => compare(a.at, b.at) || a.staff - b.staff || a.voice - b.voice || (a.id < b.id ? -1 : 1));
  const moments: { at: Fraction; notes: { event: NoteEvent; pitch: Pitch }[] }[] = [];
  for (const event of events) {
    const last = moments.at(-1);
    const notes = event.pitches.map((pitch) => ({ event, pitch }));
    if (last !== undefined && compare(last.at, event.at) === 0) last.notes.push(...notes);
    else moments.push({ at: event.at, notes });
  }
  return moments;
}

interface Step {
  readonly way: Way;
  readonly total: number;
  /** Where the hand is: a moment of open strings leaves it where it was. */
  readonly hand: number;
  readonly before: Step | null;
}

/** What it takes to get from one moment to the next. */
function moveCost(from: Moment, step: Step, to: Moment, way: Way): number {
  let cost = way.low === 0 || step.hand === 0 ? 0 : Math.abs(way.low - step.hand);
  step.way.places.forEach((place, i) => {
    if (place === null) return;
    const { event, pitch } = from.notes[i];
    // A string that still sounds is left alone.
    if ((way.used & bit(place.string)) !== 0 && compare(add(event.at, event.length), to.at) > 0) cost += 5;
    // What a hammer-on or a slide goes to is on the same string.
    if (pitch.technique?.link !== undefined && (way.used & bit(place.string)) === 0 && compare(add(event.at, event.length), to.at) === 0) cost += 40;
  });
  return cost;
}

function fingered(clip: Clip, tab: TrackTab): Fingering {
  const moments = momentsOf(clip);
  let steps: readonly Step[] = [];
  moments.forEach((moment, i) => {
    steps = waysOf(moment, tab).map((way): Step => {
      let before: Step | null = null;
      let total = way.cost;
      for (const step of steps) {
        const sum = step.total + way.cost + moveCost(moments[i - 1], step, moment, way);
        if (before === null || sum < total) [before, total] = [step, sum];
      }
      return { way, total, hand: way.low === 0 ? (before?.hand ?? 0) : way.low, before };
    });
  });
  const places = new Map<string, (Fretted | null)[]>();
  let step = steps.reduce<Step | null>((best, s) => (best === null || s.total < best.total ? s : best), null);
  for (let i = moments.length - 1; i >= 0 && step !== null; i--, step = step.before) {
    for (const [k, { event }] of moments[i].notes.entries()) {
      const list = places.get(event.id) ?? [];
      places.set(event.id, list);
      list.push(step.way.places[k]);
    }
  }
  return places;
}

const known = new WeakMap<Clip, { readonly name: string; readonly fingering: Fingering }>();

/** The frets of a clip, by the least movement of the hand. The strings that somebody chose are kept. */
export function fingeringOf(clip: Clip, tab: TrackTab): Fingering {
  const name = `${tab.capo}:${tab.tuning.join()}`;
  const before = known.get(clip);
  if (before?.name === name) return before.fingering;
  const fingering = fingered(clip, tab);
  known.set(clip, { name, fingering });
  return fingering;
}

/** Without what is empty, so that a note without techniques has none. */
export function cleanTechnique(technique: Technique): Technique | undefined {
  const { link, bend, vibrato, mute, slideIn, slideOut } = technique;
  const result: Technique = {
    ...(link !== undefined && { link }),
    ...(bend !== undefined && bend.some((p) => p.semitones !== 0) && { bend }),
    ...(vibrato !== undefined && { vibrato }),
    ...(mute === true && { mute }),
    ...(slideIn !== undefined && { slideIn }),
    // A note goes on in the next one or slides away, not both.
    ...(slideOut !== undefined && link === undefined && { slideOut }),
  };
  return Object.keys(result).length === 0 ? undefined : result;
}

/** The same pitch with another string or other techniques; `null` takes them away. */
export function withTab(pitch: Pitch, change: { readonly string?: number | null; readonly technique?: Technique | null }): Pitch {
  const { step, alter, octave } = pitch;
  const string = change.string === undefined ? pitch.string : change.string;
  const technique = cleanTechnique((change.technique === undefined ? pitch.technique : change.technique) ?? {});
  return { step, alter, octave, ...(string == null ? {} : { string }), ...(technique === undefined ? {} : { technique }), ...(pitch.part === undefined ? {} : { part: pitch.part }) };
}
