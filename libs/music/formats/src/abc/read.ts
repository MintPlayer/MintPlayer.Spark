/// <reference path="./abcjs.d.ts" />
import type { Clef, Pitch, Syllable } from '@mintplayer/music-model';
import { fromMidi, toMidi } from '@mintplayer/music-model';
// The parser modules only: the rest of abcjs needs a page.
import Parse from 'abcjs/src/parse/abc_parse';
import type { AbcClef, AbcElement, AbcKey, AbcMeter, AbcPitch, AbcStaff, AbcTune } from 'abcjs/src/parse/abc_parse_book';
import parseBook from 'abcjs/src/parse/abc_parse_book';
import type { ScoreMeasure, ScorePart } from '../assemble';
import { assemble, newMeasure } from '../assemble';
import type { Draft } from '../draft';
import { FormatError, within } from '../errors';
import { DRUM_KIT, gmInstrument } from '../instruments';
import { LIMITS } from '../limits';
import { drumAt } from '../musicxml/drums';
import type { LeftCode, Tally } from '../report';
import type { MeterShape } from '../ticks';
import { meterTicks, QUARTER, WHOLE } from '../ticks';

// ABC 2.1 through the parser of abcjs. It gives only the accidental that is written: the key, the bar and the ties are ours (spike S6).

const ACCIDENTALS: Readonly<Record<string, number>> = { sharp: 1, flat: -1, natural: 0, dblsharp: 2, dblflat: -2 };
const STEPS = 'CDEFGAB';

interface KeyOf {
  readonly fifths: number;
  readonly mode: 'major' | 'minor';
  readonly alters: ReadonlyMap<number, number>;
}

function keyOf(key: AbcKey | undefined, tally: Tally): KeyOf {
  const alters = new Map<number, number>();
  let fifths = 0;
  for (const accidental of key?.accidentals ?? []) {
    const alter = ACCIDENTALS[accidental.acc];
    if (alter === undefined) continue;
    alters.set(STEPS.indexOf(accidental.note.toUpperCase()), alter);
    fifths += alter;
  }
  const mode = (key?.mode ?? '').toLowerCase();
  const minor = mode === 'm' || mode.startsWith('min') || mode.startsWith('aeo');
  if (!minor && mode !== '' && !mode.startsWith('maj') && !mode.startsWith('ion')) tally.changed('modeSimplified');
  return { fifths: Math.max(-7, Math.min(7, fifths)), mode: minor ? 'minor' : 'major', alters };
}

function meterOf(meter: AbcMeter | AbcElement): MeterShape | null {
  if (meter.type === 'common_time') return { beats: 4, unit: 4 };
  if (meter.type === 'cut_time') return { beats: 2, unit: 2 };
  const value = meter.value?.[0];
  if (value === undefined) return null;
  const beats = value.num.split('+').reduce((sum, b) => sum + Number(b), 0);
  const unit = Number(value.den ?? 1);
  return Number.isInteger(beats) && beats > 0 && beats <= 64 && [1, 2, 4, 8, 16, 32, 64].includes(unit) ? { beats, unit } : null;
}

/** The clef, and by how many octaves what is written sounds. */
function clefOf(clef: AbcClef | undefined, tally: Tally): { readonly clef: Clef; readonly octaves: number } {
  const type = clef?.type ?? 'treble';
  const octaves = type.endsWith('-8') ? -1 : type.endsWith('+8') ? 1 : 0;
  const name = type.replace(/[+-]8$/, '');
  if (name === 'treble' || name === 'none') return { clef: 'treble', octaves };
  if (name === 'bass' || name === 'alto' || name === 'tenor') return { clef: name, octaves };
  if (name === 'perc') return { clef: 'percussion', octaves: 0 };
  tally.changed('clefSubstituted');
  return { clef: 'treble', octaves };
}

/** The passes of an ending: "1", "1,3" or "1-3". */
function passesOf(text: string): readonly number[] {
  const passes: number[] = [];
  for (const part of text.split(',')) {
    const found = /^\s*(\d+)(?:-(\d+))?/.exec(part);
    if (found === null) continue;
    const from = Number(found[1]);
    for (let n = from; n <= Math.min(Number(found[2] ?? from), LIMITS.repeatTimes); n++) passes.push(n);
  }
  return passes;
}

const DYNAMICS = /^(p+|f+|m[pf]|sfz|crescendo.*|diminuendo.*|[<>][()])$/;
const JUMPS = /^(D\.|segno|coda|fine)/i;
const ARTICULATIONS = /^(accent|emphasis|>|tenuto|staccato|fermata|invertedfermata|marcato|breath|upbow|downbow|open|thumb|snap|\+|wedge|[0-5])$/;

const decorationCode = (name: string): LeftCode =>
  DYNAMICS.test(name) ? 'dynamics' : JUMPS.test(name) ? 'jumps' : ARTICULATIONS.test(name) ? 'articulations' : 'ornaments';

function countLeft(element: AbcElement, tally: Tally): void {
  for (const decoration of element.decoration ?? []) tally.left(decorationCode(decoration));
  tally.left('graceNotes', element.gracenotes?.length ?? 0);
  if (element.rest !== undefined) tally.left('lyrics', element.lyric?.filter((l) => l.syllable.trim() !== '').length ?? 0);
  for (const chord of element.chord ?? []) {
    tally.left((chord as { position?: string }).position === 'default' ? 'chordSymbols' : 'texts');
  }
}

/** Slur marks sit on the chord and on its pitches. */
const slurLabels = (element: AbcElement, side: 'startSlur' | 'endSlur'): readonly string[] =>
  [element[side], ...(element.pitches ?? []).map((p) => p[side])].flatMap((marks) =>
    Array.isArray(marks) ? marks.map((m: unknown) => String(typeof m === 'object' && m !== null ? (m as { label: number }).label : m)) : [],
  );

/** Where one voice is while its lines are read. */
interface Voice {
  measure: number;
  at: number;
  key: KeyOf;
  meter: MeterShape;
  /** What accidentals have made of a pitch, until the next bar line. */
  readonly accidentals: Map<number, number>;
  /** What an open tie carries over. */
  readonly tied: Map<number, number>;
  readonly slurs: Map<string, string>;
  tuplet: { readonly at: number; readonly actual: number; readonly normal: number } | null;
}

interface Staff {
  clef: Clef;
  octaves: number;
  readonly voices: (Voice | undefined)[];
}

interface Context {
  readonly tally: Tally;
  readonly source: string;
  readonly measures: ScoreMeasure[];
  /** The staff within its part. */
  readonly staffIndex: number;
  readonly staff: Staff;
  readonly rank: number;
  readonly drums: boolean;
}

function measureAt(measures: ScoreMeasure[], index: number): ScoreMeasure {
  within('bars', index + 1);
  while (measures.length <= index) measures.push(newMeasure());
  return measures[index];
}

function readBar(element: AbcElement, voice: Voice, context: Context): void {
  const { measures } = context;
  const type = element.type;
  // A line that stands where nothing has been played yet belongs to the bar that is coming.
  const ended = voice.at > 0;
  const last = ended ? voice.measure : voice.measure - 1;
  if (last >= 0) {
    const measure = measureAt(measures, last);
    if (type === 'bar_right_repeat' || type === 'bar_dbl_repeat') measure.repeatEnd = 2;
    if (element.endEnding) measure.endingStop = true;
  }
  if (ended) {
    voice.measure++;
    voice.at = 0;
  }
  voice.accidentals.clear();
  if (type === 'bar_left_repeat' || type === 'bar_dbl_repeat') measureAt(measures, voice.measure).repeatStart = true;
  if (element.startEnding) measureAt(measures, voice.measure).endingStart = passesOf(element.startEnding);
}

function readPitch(written: AbcPitch, voice: Voice, context: Context): { readonly pitch: Pitch; readonly tie: boolean } {
  const step = ((written.pitch % 7) + 7) % 7;
  const octave = 4 + Math.floor(written.pitch / 7);
  let alter: number;
  if (written.accidental !== undefined) {
    alter = ACCIDENTALS[written.accidental] ?? 0;
    voice.accidentals.set(written.pitch, alter);
  } else {
    alter = (written.endTie ? voice.tied.get(written.pitch) : undefined) ?? voice.accidentals.get(written.pitch) ?? voice.key.alters.get(step) ?? 0;
  }
  const tie = written.startTie !== undefined;
  if (tie) voice.tied.set(written.pitch, alter);
  else voice.tied.delete(written.pitch);
  const sounding = octave + context.staff.octaves;
  if (sounding < -1 || sounding > 9) throw new FormatError('invalid');
  const pitch = { step, alter, octave: sounding };
  if (context.drums) return { pitch: fromMidi(drumAt(step, sounding)), tie };
  if (toMidi(pitch) < 0 || toMidi(pitch) > 127) throw new FormatError('invalid');
  return { pitch, tie };
}

function readNote(element: AbcElement, voice: Voice, context: Context): void {
  const { tally, measures, rank, staffIndex } = context;
  countLeft(element, tally);
  if (element.rest?.type === 'spacer') return;

  if (element.startTriplet) {
    let normal = Math.round((element.tripletMultiplier ?? 1) * element.startTriplet);
    // abcjs 6.7.3 takes two for (5 (7 (9 without an explicit q; ABC 2.1 says three in compound time.
    const compound = voice.meter.beats % 3 === 0 && voice.meter.beats > 3;
    const written = context.source.slice(element.startChar, element.endChar);
    if (compound && [5, 7, 9].includes(element.startTriplet) && !/\(\d:\d/.test(written)) normal = 3;
    voice.tuplet = { at: voice.at, actual: element.startTriplet, normal: Math.max(1, normal) };
  }

  let measure = measureAt(measures, voice.measure);
  let length: number;
  if (element.rest !== undefined && element.rest.type.includes('multimeasure')) {
    const count = Math.max(1, Math.round(Number(element.rest.text ?? 1)) || 1);
    within('bars', voice.measure + count);
    length = meterTicks(voice.meter);
    // All but the last are whole bars of silence; the line that follows ends the last.
    for (let i = 1; i < count; i++) {
      measure.length = Math.max(measure.length, length);
      measure = measureAt(measures, ++voice.measure);
    }
  } else {
    const ratio = voice.tuplet === null ? 1 : voice.tuplet.normal / voice.tuplet.actual;
    length = Math.round((element.duration ?? 0) * WHOLE * ratio);
    if (!(length >= 0 && length <= WHOLE * 1000)) throw new FormatError('invalid');
  }

  const stops = slurLabels(element, 'endSlur').flatMap((label) => {
    const id = voice.slurs.get(label);
    voice.slurs.delete(label);
    return id === undefined ? [] : [id];
  });
  const starts = slurLabels(element, 'startSlur').map((label) => {
    const id = `${staffIndex}:${rank}:${label}:${voice.measure}:${voice.at}`;
    voice.slurs.set(label, id);
    return id;
  });

  const lyrics = (element.lyric ?? []).flatMap(({ syllable, divider }, i): Syllable[] =>
    syllable.trim() === '' ? [] : [{ verse: i + 1, text: syllable, ...(divider === '-' ? { hyphen: true } : {}), ...(divider === '_' ? { extend: true } : {}) }],
  );
  if (length > 0) {
    for (const written of element.pitches ?? []) {
      const { pitch, tie } = readPitch(written, voice, context);
      measure.notes.push({
        staff: staffIndex,
        voice: rank,
        at: voice.at,
        length,
        pitch,
        velocity: 80,
        tie,
        slurStarts: [...starts],
        slurStops: [...stops],
        ...(lyrics.length === 0 ? {} : { lyrics }),
      });
    }
  }
  voice.at += length;
  measure.length = Math.max(measure.length, voice.at);
  if (element.endTriplet && voice.tuplet !== null) {
    const { at, actual, normal } = voice.tuplet;
    if (voice.at > at) measure.tuplets.push({ staff: staffIndex, voice: rank, at, length: voice.at - at, actual, normal });
    voice.tuplet = null;
  }
}

/** The staffs of the tune that are joined by a brace make one part. */
function grouping(tune: AbcTune): readonly (readonly number[])[] {
  const staffs: AbcStaff[] = [];
  for (const line of tune.lines) line.staff?.forEach((staff, i) => (staffs[i] ??= staff));
  const groups: number[][] = [];
  let open = false;
  staffs.forEach((staff, i) => {
    if (open) groups[groups.length - 1].push(i);
    else groups.push([i]);
    if (staff.brace === 'start') open = true;
    if (staff.brace === 'end') open = false;
  });
  return groups;
}

/** The last number of `program 41` or `program 2 41` (with a channel), when it is an instrument of General MIDI. */
function programOf(params: readonly unknown[]): number | null {
  const program = Number(params[params.length - 1]);
  return Number.isInteger(program) && program >= 0 && program < 128 ? program : null;
}

/** The name of the first voice that has one: `V:1 name="Violin"`. */
function nameOf(tune: AbcTune, indices: readonly number[]): string | undefined {
  for (const line of tune.lines)
    for (const index of indices)
      for (const title of line.staff?.[index]?.title ?? []) if (typeof title === 'string' && title.trim() !== '') return title.trim();
  return undefined;
}

function readPart(tune: AbcTune, indices: readonly number[], source: string, tuneProgram: number, name: string, tally: Tally): ScorePart {
  const measures: ScoreMeasure[] = [];
  const staffs: Staff[] = indices.map(() => ({ clef: 'treble', octaves: 0, voices: [] }));
  let started = false;
  let drums = false;
  let program: number | null = null;

  for (const line of tune.lines) {
    indices.forEach((index, staffIndex) => {
      const abc = line.staff?.[index];
      if (abc === undefined) return;
      const staff = staffs[staffIndex];
      if (staff.voices.length === 0) {
        const found = clefOf(abc.clef, tally);
        staff.clef = found.clef;
        staff.octaves = found.octaves;
        drums ||= found.clef === 'percussion';
      }
      const key = keyOf(abc.key, tally);
      const meter = abc.meter === undefined ? undefined : meterOf(abc.meter);
      // A voice that starts later, such as an overlay, starts where the staff's first voice stands at this line.
      const lead = staff.voices[0];
      const from = lead === undefined ? 0 : lead.measure;
      abc.voices.forEach((elements, rank) => {
        const voice: Voice = (staff.voices[rank] ??= {
          measure: from,
          at: 0,
          key,
          meter: meter ?? { beats: 4, unit: 4 },
          accidentals: new Map(),
          tied: new Map(),
          slurs: new Map(),
          tuplet: null,
        });
        voice.key = key;
        if (meter) voice.meter = meter;
        const context: Context = { tally, source, measures, staffIndex, staff, rank, drums };
        const mark = () => {
          const measure = measureAt(measures, voice.measure);
          measure.key = { fifths: voice.key.fifths, mode: voice.key.mode };
          measure.meter = voice.meter;
        };
        for (const element of elements) {
          if (element.el_type === 'note') {
            mark();
            started = true;
            readNote(element, voice, context);
          } else if (element.el_type === 'bar') {
            readBar(element, voice, context);
          } else if (element.el_type === 'key') {
            voice.key = keyOf(element, tally);
            voice.accidentals.clear();
          } else if (element.el_type === 'meter') {
            const next = meterOf(element);
            if (next !== null) voice.meter = next;
            else measureAt(measures, voice.measure).unmeasured = true;
          } else if (element.el_type === 'tempo' && element.bpm !== undefined) {
            measureAt(measures, voice.measure).tempos.push({ at: voice.at, bpm: element.bpm });
          } else if (element.el_type === 'midi' && element.cmd === 'program') {
            program ??= programOf(element.params ?? []);
          } else if (element.el_type === 'clef') {
            tally.left('clefChanges');
          }
        }
      });
    });
  }
  if (!started) throw new FormatError('empty');
  // The bar lines of ABC are the truth: a bar with less in it than the meter asks, as around a repeat, is as short as it is written.
  for (const measure of measures) measure.implicit = true;
  return {
    name,
    instrument: drums ? DRUM_KIT : gmInstrument(program ?? tuneProgram),
    drums,
    transpose: drums ? 0 : 12 * staffs[0].octaves,
    volume: 0.8,
    pan: 0,
    clefs: staffs.map((s) => s.clef),
    measures,
  };
}

const textOf = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

export function readAbc(text: string, tally: Tally): Draft {
  within('abcBytes', new TextEncoder().encode(text).length);
  let tune: AbcTune;
  let source: string;
  let warnings: number;
  try {
    const book = parseBook(text);
    source = book.tunes[0].abc;
    // What stands before the first X: is not a tune.
    tally.left('otherTunes', Math.max(0, book.tunes.filter((t) => /^\s*X:/m.test(t.abc)).length - 1));
    const parser = new Parse();
    parser.parse(source, {}, 0);
    tune = parser.getTune();
    warnings = parser.getWarnings()?.length ?? 0;
  } catch {
    throw new FormatError('invalid');
  }
  tally.left('parserWarnings', warnings);
  const about = tune.metaText;
  tally.meta('title', textOf(about.title));
  tally.meta('composer', textOf(about.composer));
  tally.meta('source', textOf(about.source));
  if (about.transcription !== undefined) tally.left('credits');
  if (about.partOrder !== undefined) tally.left('jumps');
  if (about.unalignedWords !== undefined) tally.left('lyrics');

  // In the header it holds for all voices; after it, for the voice it stands in.
  const header = source.split(/^K:/m, 1)[0];
  const program = programOf([/^%%MIDI\s+program\s+(?:\d+\s+)?(\d+)\s*$/m.exec(header)?.[1]]) ?? 0;
  const groups = grouping(tune);
  if (groups.length === 0) throw new FormatError('empty');
  within('tracks', groups.length);
  const title = textOf(about.title) ?? '';
  const parts = groups.map((indices, i) =>
    readPart(tune, indices, source, program, nameOf(tune, indices) ?? (groups.length > 1 ? `${title} ${i + 1}`.trim() : title), tally),
  );

  const tempo = about.tempo;
  if (tempo?.bpm !== undefined) {
    const beat = (tempo.duration ?? []).reduce((sum, d) => sum + d, 0) * WHOLE || QUARTER;
    parts[0].measures[0]?.tempos.unshift({ at: 0, bpm: (tempo.bpm * beat) / QUARTER });
  }
  return assemble(parts, tally);
}

