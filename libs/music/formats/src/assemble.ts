import type { Clef, Ending, Key, Meter, Repeat, TrackTab } from '@mintplayer/music-model';
import type { Draft, DraftNote, DraftStaff, DraftTempo, DraftTrack, DraftTuplet } from './draft';
import { FormatError, within } from './errors';
import { LIMITS } from './limits';
import type { Tally } from './report';
import type { MeterShape } from './ticks';
import { meterOfLength, meterTicks } from './ticks';

// A score that is written bar by bar (MusicXML, ABC): finds how long each bar is, where the repeats are, and puts the notes in time.

export interface ScoreNote extends DraftNote {
  readonly staff: number;
}

export interface ScoreTuplet extends DraftTuplet {
  readonly staff: number;
}

export interface ScoreMeasure {
  /** How far its content reaches. */
  length: number;
  implicit: boolean;
  /** Time without a meter. */
  unmeasured?: boolean;
  meter?: MeterShape;
  /** As it sounds, not as a transposing part writes it. */
  key?: { readonly fifths: number; readonly mode: 'major' | 'minor' };
  /** Times are from the start of the bar, here and below. */
  readonly tempos: DraftTempo[];
  readonly notes: ScoreNote[];
  readonly tuplets: ScoreTuplet[];
  repeatStart?: boolean;
  /** How often the repeat that ends here is played. */
  repeatEnd?: number;
  /** The passes of an ending that starts here. */
  endingStart?: readonly number[];
  endingStop?: boolean;
}

export const newMeasure = (): ScoreMeasure => ({ length: 0, implicit: false, tempos: [], notes: [], tuplets: [] });

export interface ScorePart {
  readonly name: string;
  readonly instrument: string;
  readonly drums: boolean;
  readonly transpose: number;
  readonly volume: number;
  readonly pan: number;
  readonly clefs: readonly Clef[];
  readonly measures: readonly ScoreMeasure[];
  readonly tab?: TrackTab;
}

interface Layout {
  /** Where each measure of the file starts, and one more for the end. */
  readonly starts: readonly number[];
  /** The bar of the song at which each starts: a very long one is several. */
  readonly bars: readonly number[];
  readonly meters: readonly Meter[];
}

function layOut(parts: readonly ScorePart[], tally: Tally): Layout {
  const count = Math.max(0, ...parts.map((p) => p.measures.length));
  within('bars', count);
  const starts = [0];
  const bars = [0];
  const meters: Meter[] = [];
  let declared: MeterShape = { beats: 4, unit: 4 };
  for (let i = 0; i < count; i++) {
    const here = parts.flatMap((p) => p.measures[i] ?? []);
    declared = here.find((m) => m.meter !== undefined)?.meter ?? declared;
    const content = here.reduce((longest, m) => Math.max(longest, m.length), 0);
    const nominal = meterTicks(declared);
    const pickup = content < nominal && ((i === 0 && count > 1) || here.some((m) => m.implicit));
    const odd = content > 0 && (here.some((m) => m.unmeasured) || pickup || content > nominal);
    let meter = odd ? meterOfLength(content) : declared;
    let pieces = 1;
    // A bar too long for a meter, such as a whole tune without bar lines, is cut into bars of the declared one.
    if (meter.beats > 64) {
      meter = declared;
      pieces = Math.ceil(content / nominal);
    }
    if (odd && meterTicks(meter) !== nominal) tally.changed('irregularBars');
    const bar = bars[i];
    within('bars', bar + pieces);
    const last = meters.at(-1);
    if (last === undefined || last.beats !== meter.beats || last.unit !== meter.unit) meters.push({ bar, beats: meter.beats, unit: meter.unit });
    bars.push(bar + pieces);
    starts.push(starts[i] + pieces * meterTicks(meter));
  }
  within('marks', meters.length);
  return { starts, bars, meters };
}

/** Whether a sign that repeats follows before another ending or repeat starts. */
function repeatsLater(measures: readonly ScoreMeasure[], after: number): boolean {
  for (let i = after + 1; i < measures.length; i++) {
    if (measures[i].endingStart !== undefined || measures[i].repeatStart) return false;
    if (measures[i].repeatEnd !== undefined) return true;
  }
  return false;
}

/** The repeats and their endings, from the marks of one part. */
function repeatsOf(measures: readonly ScoreMeasure[], bars: readonly number[], tally: Tally): readonly Repeat[] {
  const repeats: Repeat[] = [];
  let from = 0;
  let times = 0;
  let endings: Ending[] = [];
  let open: { readonly from: number; readonly passes: readonly number[] } | null = null;
  let to = -1;

  const close = () => {
    if (to >= 0) {
      const passes = endings.flatMap((e) => e.passes);
      repeats.push({ from: bars[from], to: bars[to], times: Math.min(LIMITS.repeatTimes, Math.max(times, ...passes, 2)), endings });
      from = to;
    } else tally.left('endings', endings.length);
    times = 0;
    endings = [];
    to = -1;
  };

  measures.forEach((measure, i) => {
    if (measure.repeatStart) {
      if (to >= 0 || endings.length > 0) close();
      from = i;
    }
    if (measure.endingStart !== undefined) {
      const passes = [...new Set(measure.endingStart)].filter((p) => p >= 1 && p <= LIMITS.repeatTimes);
      if (passes.length > 0) open = { from: i, passes };
    }
    if (measure.repeatEnd !== undefined) {
      times = Math.max(times, measure.repeatEnd);
      to = i + 1;
    }
    // An ending without an end of its own stops at the sign that repeats, at the next ending or at the next repeat.
    const next = measures[i + 1];
    // A first ending whose bracket stops before the sign that repeats runs on to that sign.
    const stops = measure.endingStop === true && (to >= 0 || !repeatsLater(measures, i));
    const ends = stops || measure.repeatEnd !== undefined || next === undefined || next.endingStart !== undefined || next.repeatStart === true;
    if (open !== null && ends) {
      endings.push({ from: bars[open.from], to: bars[i + 1], passes: open.passes });
      if (to >= 0) to = i + 1;
      open = null;
    }
    // A repeat is over when no ending follows.
    if (to >= 0 && open === null && next?.endingStart === undefined) close();
  });
  if (endings.length > 0) close();
  within('repeats', repeats.length);
  return repeats;
}

export function assemble(parts: readonly ScorePart[], tally: Tally): Draft {
  if (parts.length === 0) throw new FormatError('empty');
  const { starts, bars, meters } = layOut(parts, tally);
  const count = starts.length - 1;
  if (count === 0) throw new FormatError('empty');

  const declares = (p: ScorePart) => p.measures.some((m) => m.key !== undefined);
  // A drum part has no key of its own, so it only counts when there is nothing else.
  const keyed = parts.find((p) => !p.drums && declares(p)) ?? parts.find(declares);
  const keys: Key[] = [];
  keyed?.measures.forEach((measure, i) => {
    const { key } = measure;
    const last = keys.at(-1);
    if (key === undefined || (last !== undefined && last.fifths === key.fifths && last.mode === key.mode)) return;
    keys.push({ bar: bars[i], fifths: key.fifths, mode: key.mode });
  });
  if (keys[0]?.bar !== 0) keys.unshift({ bar: 0, fifths: 0, mode: 'major' });

  const tempos = parts.flatMap((p) => p.measures.flatMap((m, i) => m.tempos.map((t) => ({ at: starts[i] + t.at, bpm: t.bpm }))));

  const marked = parts.find((p) => p.measures.some((m) => m.repeatStart || m.repeatEnd !== undefined || m.endingStart !== undefined));
  const repeats = marked === undefined ? [] : repeatsOf(marked.measures, bars, tally);

  const tracks = parts.flatMap((part): DraftTrack[] => {
    const staves = part.clefs.map((clef): DraftStaff => ({ clef, notes: [], tuplets: [] }));
    part.measures.forEach((measure, i) => {
      for (const note of measure.notes) staves[note.staff]?.notes.push({ ...note, at: starts[i] + note.at });
      for (const tuplet of measure.tuplets) staves[tuplet.staff]?.tuplets.push({ ...tuplet, at: starts[i] + tuplet.at });
    });
    // A track has one staff or two.
    const groups: DraftStaff[][] = [];
    for (let i = 0; i < staves.length; i += 2) groups.push(staves.slice(i, i + 2));
    if (groups.length > 1) tally.changed('partSplit');
    return groups.map((group, i) => ({
      name: i === 0 ? part.name : `${part.name} ${i + 1}`,
      instrument: part.instrument,
      transpose: part.transpose,
      volume: part.volume,
      pan: part.pan,
      staves: group,
      ...(part.tab !== undefined && staves.length === 1 && { tab: part.tab }),
    }));
  });

  return { bars: bars[count], meters, keys, tempos, repeats, tracks };
}
