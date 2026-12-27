import type { Clef, Key, Meter, Syllable } from '@mintplayer/music-model';
import { fromMidi } from '@mintplayer/music-model';
import type { MidiData, MidiEvent } from 'midi-file';
import { parseMidi } from 'midi-file';
import type { Draft, DraftNote, DraftStaff, DraftTempo, DraftTrack } from '../draft';
import { FormatError, within } from '../errors';
import { DRUM_KIT, gmInstrument } from '../instruments';
import type { LeftCode, Tally } from '../report';
import { meterTicks, QUARTER, WHOLE } from '../ticks';
import { checkMidi } from './check';
import type { Grid, Placed } from './quantise';
import { DEFAULT_GRID, quantise } from './quantise';
import { spell } from './spell';
import { syllablesOfMidi } from './words';

// A MIDI file holds what was played, not what was written: times are quantised, lengths guessed, notes spelled and hands told apart.

interface Note {
  readonly tick: number;
  duration: number;
  readonly key: number;
  readonly velocity: number;
}

/** What one channel plays in one track of the file. */
interface Part {
  readonly channel: number;
  name: string;
  program: number;
  volume: number | undefined;
  pan: number | undefined;
  readonly notes: Note[];
}

/** A syllable of a track, at the time at which the file has it. */
interface Word {
  readonly tick: number;
  readonly text: string;
}

interface Times {
  readonly tempos: { readonly tick: number; readonly bpm: number }[];
  readonly meters: { readonly tick: number; readonly beats: number; readonly unit: number }[];
  readonly keys: { readonly tick: number; readonly fifths: number; readonly mode: 'major' | 'minor' }[];
  /** Where the longest track ends: a song may close with silence. */
  end: number;
}

/** Text in a MIDI file has no encoding of its own. Most hold UTF-8; an older one is read as the western European set. */
function textOf(latin1: string): string {
  const bytes = Uint8Array.from(latin1, (c) => c.charCodeAt(0));
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes).replace(/\0/g, '');
  } catch {
    return new TextDecoder('windows-1252').decode(bytes).replace(/\0/g, '');
  }
}

/** The events about what the song has no place for. */
const UNKEPT: Readonly<Record<string, LeftCode>> = {
  pitchBend: 'pitchBends',
  sysEx: 'systemExclusive',
  endSysEx: 'systemExclusive',
  marker: 'texts',
  cuePoint: 'texts',
  text: 'texts',
  noteAftertouch: 'controllers',
  channelAftertouch: 'controllers',
};

function readTrack(events: readonly MidiEvent[], times: Times, tally: Tally, first: boolean): { readonly parts: readonly Part[]; readonly words: readonly Word[] } {
  let tick = 0;
  let name = '';
  const words: Word[] = [];
  const parts = new Map<number, Part>();
  /** Notes that are held, by channel and key. */
  const held = new Map<number, Note>();
  const part = (channel: number): Part => {
    let found = parts.get(channel);
    if (found === undefined) parts.set(channel, (found = { channel, name: '', program: 0, volume: undefined, pan: undefined, notes: [] }));
    return found;
  };
  const release = (id: number): void => {
    const note = held.get(id);
    if (note === undefined) return;
    note.duration = tick - note.tick;
    held.delete(id);
  };

  for (const event of events) {
    tick += event.deltaTime;
    switch (event.type) {
      case 'trackName':
        name ||= textOf(event.text);
        break;
      case 'lyrics':
        words.push({ tick, text: textOf(event.text) });
        break;
      case 'copyrightNotice':
        tally.meta('rights', textOf(event.text));
        break;
      case 'setTempo':
        if (event.microsecondsPerBeat > 0) times.tempos.push({ tick, bpm: 60_000_000 / event.microsecondsPerBeat });
        break;
      case 'timeSignature':
        if (event.numerator > 0 && event.numerator <= 64 && event.denominator <= 64) {
          times.meters.push({ tick, beats: event.numerator, unit: event.denominator });
        }
        break;
      case 'keySignature':
        if (Math.abs(event.key) <= 7) times.keys.push({ tick, fifths: event.key, mode: event.scale === 1 ? 'minor' : 'major' });
        break;
      case 'programChange': {
        const own = part(event.channel);
        if (own.notes.length > 0 && own.program !== event.programNumber) tally.left('programChanges');
        else own.program = event.programNumber;
        break;
      }
      case 'controller': {
        const own = part(event.channel);
        // Volume and pan as they stand before the first note are the mixer's; later ones are automation.
        if (event.controllerType === 7 && own.notes.length === 0) own.volume = event.value / 127;
        else if (event.controllerType === 10 && own.notes.length === 0) own.pan = Math.max(-1, (event.value - 64) / 63);
        else tally.left(event.controllerType === 64 ? 'pedal' : 'controllers');
        break;
      }
      case 'noteOn':
      case 'noteOff': {
        const id = event.channel * 128 + event.noteNumber;
        release(id);
        if (event.type === 'noteOff') break;
        const note = { tick, duration: 0, key: event.noteNumber & 127, velocity: event.velocity };
        part(event.channel).notes.push(note);
        held.set(id, note);
        break;
      }
      default: {
        const code = UNKEPT[event.type];
        if (code !== undefined) tally.left(code);
      }
    }
  }
  for (const id of [...held.keys()]) release(id);
  times.end = Math.max(times.end, tick);
  const result = [...parts.values()].filter((p) => p.notes.length > 0);
  for (const own of result) own.name = name;
  // The first track of a file without notes carries its title.
  if (first && result.length === 0) tally.meta('title', name);
  return { parts: result, words };
}

/** The hands of one staff each that a track written by us, or by a notation program, is split into: same channel, program and name. */
function hands(parts: readonly Part[]): readonly (readonly Part[])[] {
  const groups: Part[][] = [];
  for (const part of parts) {
    const last = groups.at(-1);
    const first = last?.[0];
    if (last?.length === 1 && first && part.name !== '' && first.name === part.name && first.channel === part.channel && first.program === part.program) {
      last.push(part);
    } else groups.push([part]);
  }
  return groups;
}

const DRUMS = 9;
/** Pianos, organs and harp are written on two staves. */
const onTwoStaves = (program: number): boolean => program < 8 || (program >= 16 && program < 24) || program === 46;
const MIDDLE_C = 60;

const median = (keys: readonly number[]): number => [...keys].sort((a, b) => a - b)[keys.length >> 1] ?? MIDDLE_C;
const clefFor = (keys: readonly number[]): Clef => (median(keys) < 57 ? 'bass' : 'treble');

interface Signatures {
  readonly meters: readonly Meter[];
  readonly keys: readonly Key[];
  /** Where each bar starts, in the song's ticks, and one more for the end. */
  readonly starts: readonly number[];
}

/** Bars from the time signatures, as far as the music goes; a change that falls inside a bar moves to the next one. */
function signatures(times: Times, scale: number, end: number, tally: Tally): Signatures {
  const meterMarks = [...times.meters].sort((a, b) => a.tick - b.tick);
  const keyMarks = [...times.keys].sort((a, b) => a.tick - b.tick);
  const meters: Meter[] = [];
  const keys: Key[] = [];
  const starts = [0];
  let meter = { beats: 4, unit: 4 };
  let key: Omit<Key, 'bar'> = { fifths: 0, mode: 'major' };
  let nextMeter = 0;
  let nextKey = 0;
  for (let bar = 0, at = 0; at < end || bar === 0; bar++) {
    within('bars', bar + 1);
    for (; nextMeter < meterMarks.length && meterMarks[nextMeter].tick * scale <= at + 1; nextMeter++) {
      if (meterMarks[nextMeter].tick * scale < at - 1) tally.changed('meterMoved');
      meter = meterMarks[nextMeter];
    }
    for (; nextKey < keyMarks.length && keyMarks[nextKey].tick * scale <= at + 1; nextKey++) {
      if (keyMarks[nextKey].tick * scale < at - 1) tally.changed('keyMoved');
      key = keyMarks[nextKey];
    }
    const lastMeter = meters.at(-1);
    if (lastMeter?.beats !== meter.beats || lastMeter.unit !== meter.unit) meters.push({ bar, beats: meter.beats, unit: meter.unit });
    const lastKey = keys.at(-1);
    if (lastKey?.fifths !== key.fifths || lastKey.mode !== key.mode) keys.push({ bar, fifths: key.fifths, mode: key.mode });
    at += meterTicks(meter);
    starts.push(at);
  }
  return { meters, keys, starts };
}

/** Puts syllables on the notes of the part that begins the most notes with them. */
function sing(words: readonly (Word & Pick<Syllable, 'hyphen'>)[], parts: readonly Part[], near: number, sung: Map<Note, Syllable>, tally: Tally): void {
  let best: readonly (Note | undefined)[] = [];
  let most = -1;
  for (const part of parts) {
    if (part.channel === DRUMS) continue;
    const notes = [...part.notes].sort((a, b) => a.tick - b.tick || b.key - a.key);
    let i = 0;
    // A syllable is on the first note that begins with it: of a chord, the highest one.
    const found = words.map(({ tick }) => {
      while (i < notes.length && notes[i].tick < tick - near) i++;
      return notes[i] !== undefined && notes[i].tick <= tick + near && !sung.has(notes[i]) ? notes[i] : undefined;
    });
    const count = new Set(found.filter((n) => n !== undefined)).size;
    if (count > most) [best, most] = [found, count];
  }
  words.forEach(({ text, hyphen }, i) => {
    const note = best[i];
    if (note === undefined || sung.has(note)) tally.left('lyrics');
    else sung.set(note, { verse: 1, text, ...(hyphen === true ? { hyphen } : {}) });
  });
}

export function readMidi(bytes: Uint8Array, tally: Tally, grid: Grid = DEFAULT_GRID): Draft {
  checkMidi(bytes);
  let midi: MidiData;
  try {
    midi = parseMidi(bytes);
  } catch {
    // midi-file throws strings.
    throw new FormatError('invalid');
  }
  const perQuarter = midi.header.ticksPerBeat;
  if (!perQuarter) throw new FormatError('unsupportedSmpte');

  const times: Times = { tempos: [], meters: [], keys: [], end: 0 };
  const read = midi.tracks.map((events, i) => readTrack(events, times, tally, i === 0));
  const parts = read.flatMap((track) => track.parts);
  if (parts.length === 0) throw new FormatError('empty');
  within('tracks', parts.length);
  within(
    'notes',
    parts.reduce((sum, p) => sum + p.notes.length, 0),
  );

  // Words in a track without notes, as karaoke files have them, go to the part whose notes begin with them.
  const sung = new Map<Note, Syllable>();
  for (const track of read) {
    const words = syllablesOfMidi(track.words);
    if (words.length > 0) sing(words, track.parts.length > 0 ? track.parts : parts, perQuarter / 8, sung, tally);
  }

  const scale = QUARTER / perQuarter;
  let moved = 0;
  const placed = parts.map((part) => {
    const notes = [...part.notes].sort((a, b) => a.tick - b.tick || a.key - b.key);
    // A drum hit has no length worth keeping: it lasts until it is released, on the same grid.
    const result = quantise(notes, perQuarter, grid);
    moved += result.moved;
    return { part, notes: notes.map((note, i): [Note, Placed] => [note, result.notes[i]]) };
  });
  tally.changed('quantised', moved);

  const last = placed.reduce((end, p) => p.notes.reduce((e, [, n]) => Math.max(e, n.at + n.length), end), 0);
  // Silence after the last note counts, but a stray event far behind it does not make bars.
  const closing = Math.round(times.end * scale);
  const { meters, keys, starts } = signatures(times, scale, Math.max(last, closing <= last + 8 * WHOLE ? closing : 0), tally);

  const keyAtTick = (at: number): number => {
    let low = 0;
    let high = starts.length - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (starts[middle] <= at) low = middle;
      else high = middle;
    }
    return keys.findLast((k) => k.bar <= low)?.fifths ?? 0;
  };

  const byPart = new Map(placed.map((p) => [p.part, p.notes]));
  const tracks = hands(parts).map((group): DraftTrack => {
    const [first] = group;
    const drums = first.channel === DRUMS;
    const draftNote = ([note, place]: [Note, Placed]): DraftNote => ({
      at: place.at,
      length: place.length,
      pitch: drums ? fromMidi(note.key) : spell(note.key, keyAtTick(place.at)),
      velocity: note.velocity,
      voice: 0,
      tie: false,
      slurStarts: [],
      slurStops: [],
      ...(sung.has(note) ? { lyrics: [sung.get(note) as Syllable] } : {}),
    });
    const notes = group.map((part) => byPart.get(part) ?? []);
    const keysOf = (list: readonly [Note, Placed][]) => list.map(([note]) => note.key);
    let staves: DraftStaff[] = notes.map((list) => ({ clef: drums ? 'percussion' : clefFor(keysOf(list)), notes: list.map(draftNote), tuplets: [] }));

    // One track for both hands of a piano: split at middle C, when there is enough on both sides of it.
    if (!drums && group.length === 1 && onTwoStaves(first.program)) {
      const all = notes[0];
      const low = all.filter(([note]) => note.key < MIDDLE_C);
      if (low.length > all.length / 10 && all.length - low.length > all.length / 10) {
        staves = [
          { clef: 'treble', notes: all.filter(([note]) => note.key >= MIDDLE_C).map(draftNote), tuplets: [] },
          { clef: 'bass', notes: low.map(draftNote), tuplets: [] },
        ];
      }
    }
    return {
      name: first.name,
      instrument: drums ? DRUM_KIT : gmInstrument(first.program),
      transpose: 0,
      volume: first.volume ?? 0.8,
      pan: first.pan ?? 0,
      staves,
    };
  });

  // A file that says no tempo is played at 120: that is the standard's.
  const said = times.tempos.length > 0 ? times.tempos : [{ tick: 0, bpm: 120 }];
  const tempos: readonly DraftTempo[] = said.map((t) => {
    // On a 64th, so that the fraction stays readable.
    const step = WHOLE / 64;
    return { at: Math.round((t.tick * scale) / step) * step, bpm: t.bpm };
  });
  return { bars: starts.length - 1, meters, keys, tempos, repeats: [], tracks };
}
