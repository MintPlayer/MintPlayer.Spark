import type { Clef, Pitch, Syllable } from '@mintplayer/music-model';
import { fromMidi, withTab } from '@mintplayer/music-model';
import type { ScoreMeasure, ScorePart } from '../assemble';
import { assemble, newMeasure } from '../assemble';
import type { Draft } from '../draft';
import { FormatError, within } from '../errors';
import { DRUM_KIT, gmInstrument } from '../instruments';
import { shift, shiftFifths, stepsOf } from '../intervals';
import { LIMITS } from '../limits';
import type { LeftCode, Tally } from '../report';
import { isPlain, QUARTER, WHOLE } from '../ticks';
import { drumAt } from './drums';
import { stringsOf, stringsOfNote, withoutTab } from './strings';
import type { XmlElement } from './xml';
import { child, children, numberOf, parseXml, textOf } from './xml';

// MusicXML and MXL. Pitches in <pitch> are written ones: <transpose> says how they sound.

interface PartInfo {
  readonly name: string;
  readonly program: number;
  readonly channel: number | undefined;
  readonly volume: number;
  readonly pan: number;
  /** The drum key of each instrument id of a percussion part. */
  readonly drumKeys: ReadonlyMap<string, number>;
}

const STEPS = 'CDEFGAB';

function partInfo(element: XmlElement | undefined): PartInfo {
  const instruments = element === undefined ? [] : children(element, 'midi-instrument');
  const first = instruments[0];
  const drumKeys = new Map<string, number>();
  for (const instrument of instruments) {
    const key = numberOf(instrument, 'midi-unpitched');
    if (key !== undefined && key >= 1 && key <= 128) drumKeys.set(instrument.attributes['id'] ?? '', key - 1);
  }
  const program = (first === undefined ? undefined : numberOf(first, 'midi-program')) ?? 1;
  const volume = first === undefined ? undefined : numberOf(first, 'volume');
  const pan = first === undefined ? undefined : numberOf(first, 'pan');
  return {
    name: (element === undefined ? undefined : textOf(element, 'part-name')) ?? '',
    program: Math.min(127, Math.max(0, Math.round(program) - 1)),
    channel: first === undefined ? undefined : numberOf(first, 'midi-channel'),
    volume: volume === undefined ? 0.8 : Math.round(volume * 100) / 10_000,
    pan: pan === undefined ? 0 : Math.round((pan / 90) * 10_000) / 10_000,
    drumKeys,
  };
}

const CLEFS: Readonly<Record<string, Clef>> = { G2: 'treble', F4: 'bass', C3: 'alto', C4: 'tenor' };

function clefOf(element: XmlElement, tally: Tally): Clef {
  const sign = textOf(element, 'sign') ?? 'G';
  if (sign === 'percussion') return 'percussion';
  const line = numberOf(element, 'line') ?? (sign === 'F' ? 4 : sign === 'C' ? 3 : 2);
  const known = CLEFS[`${sign}${line}`];
  if (known !== undefined) return known;
  tally.changed('clefSubstituted');
  return sign === 'F' ? 'bass' : sign === 'C' ? (line > 3 ? 'tenor' : 'alto') : 'treble';
}

/** Elements under <notations> and <direction-type> that the song has no place for. */
const UNKEPT: Readonly<Record<string, LeftCode>> = {
  dynamics: 'dynamics',
  wedge: 'dynamics',
  articulations: 'articulations',
  fermata: 'articulations',
  technical: 'articulations',
  ornaments: 'ornaments',
  arpeggiate: 'ornaments',
  glissando: 'ornaments',
  slide: 'ornaments',
  words: 'texts',
  rehearsal: 'texts',
  pedal: 'pedal',
  segno: 'jumps',
  coda: 'jumps',
};

const UNIT_TICKS: Readonly<Record<string, number>> = { whole: WHOLE, half: WHOLE / 2, quarter: QUARTER, eighth: WHOLE / 8, '16th': WHOLE / 16 };

/** Quarters per minute that a direction or a sound asks for. */
function tempoOf(element: XmlElement, tally: Tally): number | undefined {
  const sound = element.name === 'sound' ? element : child(element, 'sound');
  if (sound !== undefined) {
    if (['dacapo', 'dalsegno', 'fine', 'tocoda'].some((name) => sound.attributes[name] !== undefined)) tally.left('jumps');
    const tempo = Number(sound.attributes['tempo']);
    if (tempo > 0) return tempo;
  }
  for (const type of children(element, 'direction-type')) {
    const metronome = child(type, 'metronome');
    if (metronome === undefined) continue;
    const perMinute = numberOf(metronome, 'per-minute');
    if (perMinute === undefined) continue;
    const unit = UNIT_TICKS[textOf(metronome, 'beat-unit') ?? 'quarter'] ?? QUARTER;
    return (perMinute * unit * (child(metronome, 'beat-unit-dot') === undefined ? 1 : 1.5)) / QUARTER;
  }
  return undefined;
}

interface OpenTuplet {
  readonly at: number;
  readonly actual: number;
  readonly normal: number;
  length: number;
  /** The file marks where it starts and stops. */
  readonly marked: boolean;
}

interface SlurMark {
  readonly voice: string;
  readonly number: string;
  readonly start: boolean;
  readonly measure: number;
  readonly at: number;
  /** The list of the note that the slur's id goes into. */
  readonly into: string[];
}

/** Gives the two ends of each slur an id of their own. */
function pairSlurs(marks: readonly SlurMark[], partIndex: number): void {
  let count = 0;
  const pair = (list: readonly SlurMark[], name: (mark: SlurMark) => string): SlurMark[] => {
    const open = new Map<string, SlurMark>();
    const left: SlurMark[] = [];
    for (const mark of list) {
      const key = name(mark);
      const from = open.get(key);
      if (mark.start) {
        if (from !== undefined) left.push(from);
        open.set(key, mark);
      } else if (from === undefined) left.push(mark);
      else {
        const id = `${partIndex}:${++count}`;
        from.into.push(id);
        mark.into.push(id);
        open.delete(key);
      }
    }
    return [...left, ...open.values()];
  };
  // A note can end one slur and start the next with the same number, so the ends come first.
  const inTime = (a: SlurMark, b: SlurMark) => a.measure - b.measure || a.at - b.at || Number(a.start) - Number(b.start);
  const left = pair([...marks].sort(inTime), (m) => `${m.voice}/${m.number}`);
  // What is left runs from one voice into another.
  pair(left.sort(inTime), (m) => m.number);
}

/** The verses of a part by their names, for the files that don't number them. */
class Verses {
  private readonly names = new Map<string, number>();

  of(name: string): number {
    const number = Number(name);
    if (Number.isInteger(number) && number >= 1) return number;
    const known = this.names.get(name) ?? this.names.size + 1;
    this.names.set(name, known);
    return known;
  }
}

function lyricsOf(note: XmlElement, verses: Verses): readonly Syllable[] {
  return children(note, 'lyric').flatMap((lyric): Syllable[] => {
    // Two syllables on one note are joined by an elision.
    const text = children(lyric, 'text').map((t) => t.text.trim()).filter((t) => t !== '').join(' ');
    if (text === '') return [];
    const syllabic = children(lyric, 'syllabic').at(-1)?.text.trim();
    const extend = child(lyric, 'extend');
    const isHeld = extend !== undefined && extend.attributes['type'] !== 'stop';
    return [{ verse: verses.of(lyric.attributes['number'] ?? '1'), text, ...(syllabic === 'begin' || syllabic === 'middle' ? { hyphen: true } : isHeld ? { extend: true } : {}) }];
  });
}

function readPart(part: XmlElement, info: PartInfo, partIndex: number, tally: Tally, budget: { notes: number }): ScorePart {
  const measureElements = children(part, 'measure');
  within('bars', measureElements.length);

  // The voices of each staff, numbered from the top, and whether it is a drum part, have to be known before the notes are read.
  let staves = 1;
  let drums = info.channel === 10 || info.drumKeys.size > 0;
  const voiceNumbers: Set<string>[] = [];
  for (const measure of measureElements) {
    for (const element of measure.children) {
      if (element.name === 'attributes') {
        staves = Math.max(staves, numberOf(element, 'staves') ?? 1);
        if (children(element, 'clef').some((c) => textOf(c, 'sign') === 'percussion')) drums = true;
      } else if (element.name === 'note') {
        const staff = numberOf(element, 'staff') ?? 1;
        staves = Math.max(staves, staff);
        if (child(element, 'unpitched') !== undefined) drums = true;
        (voiceNumbers[staff - 1] ??= new Set()).add(textOf(element, 'voice') ?? '1');
      }
    }
  }
  staves = Math.min(8, Math.max(1, Math.round(staves)));
  const strings = drums ? null : stringsOf(measureElements, info.program, staves);
  /** A tab under the staff that it says again. */
  const again = strings !== null && staves === 2 ? strings.tabStaff : null;
  const ranks = Array.from({ length: staves }, (_, staff) => {
    const names = [...(voiceNumbers[staff] ?? [])].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
    return new Map(names.map((name, rank) => [name, rank]));
  });

  const clefs: (Clef | undefined)[] = Array.from({ length: staves }, () => undefined);
  let clefOctave = 0;
  let divisions = 1;
  let semitones = 0;
  let steps = 0;
  let firstTranspose: number | undefined;
  const slurMarks: SlurMark[] = [];
  const verses = new Verses();
  const tuplets = new Map<string, OpenTuplet>();

  const measures = measureElements.map((element, index): ScoreMeasure => {
    const measure = newMeasure();
    measure.implicit = element.attributes['implicit'] === 'yes';
    let at = 0;
    let previous = 0;
    const reach = () => (measure.length = Math.max(measure.length, at));
    const ticks = (duration: number | undefined) => {
      const value = Math.round(((duration ?? 0) * QUARTER) / divisions);
      if (!(value >= 0 && value <= WHOLE * 1000)) throw new FormatError('invalid');
      return value;
    };
    const closeTuplet = (name: string, staff: number, voice: number) => {
      const open = tuplets.get(name);
      tuplets.delete(name);
      if (open !== undefined && open.length > 0) {
        measure.tuplets.push({ staff, voice, at: open.at, length: open.length, actual: open.actual, normal: open.normal });
      }
    };

    for (const item of element.children) {
      if (item.name === 'attributes') {
        divisions = numberOf(item, 'divisions') || divisions;
        if (!(divisions > 0)) throw new FormatError('invalid');
        const transpose = child(item, 'transpose');
        if (transpose !== undefined) {
          const chromatic = Math.round(numberOf(transpose, 'chromatic') ?? 0);
          const octaves = Math.round(numberOf(transpose, 'octave-change') ?? 0);
          semitones = Math.max(-48, Math.min(48, chromatic + 12 * octaves));
          const diatonic = numberOf(transpose, 'diatonic');
          steps = diatonic === undefined ? stepsOf(semitones) : Math.round(diatonic) + 7 * octaves;
        }
        for (const key of children(item, 'key')) {
          const staff = Number(key.attributes['number'] ?? 1);
          const fifths = numberOf(key, 'fifths');
          const mode = textOf(key, 'mode');
          if (fifths === undefined || Math.abs(fifths) > 7) tally.changed('modeSimplified');
          const value = {
            fifths: shiftFifths(fifths === undefined || Math.abs(fifths) > 7 ? 0 : Math.round(fifths), semitones, steps),
            mode: mode === 'minor' ? ('minor' as const) : ('major' as const),
          };
          if (mode !== undefined && mode !== 'major' && mode !== 'minor') tally.changed('modeSimplified');
          // A key has one value for all staves: a different one for a later staff is not kept.
          if (measure.key === undefined || staff === 1) {
            if (at > 0) tally.changed('keyMoved');
            measure.key = value;
          } else if (value.fifths !== measure.key.fifths) tally.changed('staffKeyIgnored');
        }
        const time = child(item, 'time');
        if (time !== undefined) {
          const beats = (textOf(time, 'beats') ?? '').split('+').reduce((sum, b) => sum + Number(b), 0);
          const unit = numberOf(time, 'beat-type') ?? 0;
          if (Number.isInteger(beats) && beats > 0 && beats <= 64 && [1, 2, 4, 8, 16, 32, 64].includes(unit)) measure.meter = { beats, unit };
          else measure.unmeasured = true;
        }
        for (const clef of children(item, 'clef')) {
          const staff = Number(clef.attributes['number'] ?? 1) - 1;
          if (staff < 0 || staff >= staves) continue;
          const value = textOf(clef, 'sign') === 'TAB' ? 'treble' : clefOf(clef, tally);
          if (clefs[staff] === undefined) {
            clefs[staff] = value;
            if (staff === 0) clefOctave = Math.max(-2, Math.min(2, Math.round(numberOf(clef, 'clef-octave-change') ?? 0)));
          } else if (clefs[staff] !== value) tally.left('clefChanges');
        }
      } else if (item.name === 'backup') {
        at = Math.max(0, at - ticks(numberOf(item, 'duration')));
      } else if (item.name === 'forward') {
        at += ticks(numberOf(item, 'duration'));
        reach();
      } else if (item.name === 'note') {
        if (--budget.notes < 0) throw new FormatError('limit', 'notes');
        if (child(item, 'grace') !== undefined) {
          tally.left('graceNotes');
          continue;
        }
        const chord = child(item, 'chord') !== undefined;
        const length = ticks(numberOf(item, 'duration'));
        const onset = chord ? previous : at;
        if (!chord) {
          previous = at;
          at += length;
          reach();
        }
        if (child(item, 'cue') !== undefined) {
          tally.left('cueNotes');
          continue;
        }
        const staff = Math.min(staves, Math.max(1, Math.round(numberOf(item, 'staff') ?? 1))) - 1;
        const voiceName = textOf(item, 'voice') ?? '1';
        const voice = ranks[staff].get(voiceName) ?? 0;
        const name = `${staff}:${voiceName}`;
        const notations = children(item, 'notations').flatMap((n) => n.children);
        const played = strings === null ? null : stringsOfNote(item, notations);
        for (const notation of notations) {
          const code = UNKEPT[notation.name];
          if (code !== undefined && staff !== again && played?.kept.has(notation) !== true) tally.left(code);
        }

        const modification = child(item, 'time-modification');
        const marks = notations.filter((n) => n.name === 'tuplet').map((n) => n.attributes['type']);
        if (!chord) {
          const actual = modification === undefined ? 0 : Math.round(numberOf(modification, 'actual-notes') ?? 0);
          const normal = modification === undefined ? 0 : Math.round(numberOf(modification, 'normal-notes') ?? 0);
          let current = tuplets.get(name);
          if (current !== undefined && (current.actual !== actual || current.normal !== normal || marks.includes('start'))) {
            closeTuplet(name, staff, voice);
            current = undefined;
          }
          if (actual >= 2 && actual <= 64 && normal >= 1 && normal <= 64) {
            if (current === undefined) tuplets.set(name, (current = { at: onset, actual, normal, length: 0, marked: marks.includes('start') }));
            current.length += length;
            if (marks.includes('stop') || (!current.marked && isPlain(current.length))) closeTuplet(name, staff, voice);
          }
        }

        const words = lyricsOf(item, verses);
        const written = child(item, 'rest') !== undefined || length === 0 ? null : pitchOf(item, info, drums);
        if (written === null) {
          tally.left('lyrics', words.length);
          continue;
        }
        const pitch = drums ? written : shift(written, semitones, steps);
        firstTranspose ??= semitones;

        const ties = children(item, 'tie').map((t) => t.attributes['type']);
        const tied = ties.length > 0 ? ties : notations.filter((n) => n.name === 'tied').map((n) => n.attributes['type']);
        const slurStarts: string[] = [];
        const slurStops: string[] = [];
        for (const slur of notations.filter((n) => n.name === 'slur')) {
          const type = slur.attributes['type'];
          if (type !== 'start' && type !== 'stop') continue;
          const number = slur.attributes['number'] ?? '1';
          if (staff === again) continue;
          const start = type === 'start';
          slurMarks.push({ voice: name, number, start, measure: index, at: onset, into: start ? slurStarts : slurStops });
        }
        const dynamics = Number(item.attributes['dynamics']);
        measure.notes.push({
          staff,
          voice,
          at: onset,
          length,
          pitch: played === null ? pitch : withTab(pitch, played),
          velocity: dynamics > 0 ? Math.round(dynamics * 0.9) : 80,
          tie: tied.includes('start'),
          slurStarts,
          slurStops,
          ...(words.length === 0 ? {} : { lyrics: words }),
        });
      } else if (item.name === 'direction' || item.name === 'sound') {
        const bpm = tempoOf(item, tally);
        const offset = Math.round(((numberOf(item, 'offset') ?? 0) * QUARTER) / divisions);
        if (bpm !== undefined) measure.tempos.push({ at: Math.max(0, at + offset), bpm });
        for (const type of children(item, 'direction-type')) {
          for (const mark of type.children) {
            const code = UNKEPT[mark.name];
            if (code !== undefined) tally.left(code);
          }
        }
      } else if (item.name === 'harmony') {
        tally.left('chordSymbols');
      } else if (item.name === 'barline') {
        const repeat = child(item, 'repeat');
        if (repeat?.attributes['direction'] === 'forward') measure.repeatStart = true;
        if (repeat?.attributes['direction'] === 'backward') measure.repeatEnd = Math.round(Number(repeat.attributes['times'] ?? 2)) || 2;
        const ending = child(item, 'ending');
        if (ending?.attributes['type'] === 'start') {
          measure.endingStart = (ending.attributes['number'] ?? '1').split(/[^0-9]+/).filter(Boolean).map(Number);
        } else if (ending !== undefined) measure.endingStop = true;
        if (child(item, 'segno') !== undefined || child(item, 'coda') !== undefined) tally.left('jumps');
      }
    }
    // A tuplet does not cross a bar line.
    for (const name of [...tuplets.keys()]) {
      const [staff, voiceName] = [Number(name.slice(0, name.indexOf(':'))), name.slice(name.indexOf(':') + 1)];
      closeTuplet(name, staff, ranks[staff].get(voiceName) ?? 0);
    }
    return measure;
  });

  pairSlurs(slurMarks, partIndex);
  const transpose = drums ? 0 : (firstTranspose ?? semitones) + 12 * clefOctave;
  const isLow = strings !== null && strings.tab.view === 'tab' && strings.tab.tuning[0] < 48;

  return {
    name: info.name,
    instrument: drums ? DRUM_KIT : gmInstrument(info.program),
    drums,
    // A tab says nothing about the octave that a guitar is written in.
    transpose: transpose === 0 && isLow ? -12 : transpose,
    volume: info.volume,
    pan: info.pan,
    clefs: clefs.slice(0, again === null ? undefined : 1).map((clef) => clef ?? (drums ? 'percussion' : 'treble')),
    measures: again === null ? measures : measures.map((m) => withoutTab(m, again)),
    ...(strings !== null && { tab: strings.tab }),
  };
}

/** The pitch of a note as written; for a drum, the key that sounds. */
function pitchOf(note: XmlElement, info: PartInfo, drums: boolean): Pitch | null {
  const pitch = child(note, 'pitch');
  const unpitched = child(note, 'unpitched');
  const source = pitch ?? unpitched;
  if (source === undefined) return null;
  const step = STEPS.indexOf((textOf(source, pitch === undefined ? 'display-step' : 'step') ?? '').trim());
  const octave = numberOf(source, pitch === undefined ? 'display-octave' : 'octave');
  if (drums) {
    const instrument = child(note, 'instrument')?.attributes['id'] ?? '';
    const key = info.drumKeys.get(instrument) ?? (info.drumKeys.size === 1 ? [...info.drumKeys.values()][0] : undefined);
    return fromMidi(key ?? drumAt(step < 0 ? 0 : step, octave ?? 5));
  }
  if (step < 0 || octave === undefined || !Number.isInteger(octave) || octave < -1 || octave > 9) throw new FormatError('invalid');
  const alter = Math.round((pitch === undefined ? 0 : numberOf(source, 'alter')) ?? 0);
  return { step, alter: Math.max(-2, Math.min(2, alter)), octave };
}

function metadata(root: XmlElement, tally: Tally): void {
  const work = child(root, 'work');
  tally.meta('title', (work === undefined ? undefined : textOf(work, 'work-title')) || textOf(root, 'movement-title'));
  const identification = child(root, 'identification');
  if (identification === undefined) return;
  for (const creator of children(identification, 'creator')) {
    const type = creator.attributes['type'];
    if (type === 'composer') tally.meta('composer', creator.text);
    else if (type === 'lyricist' || type === 'poet') tally.meta('lyricist', creator.text);
    else if (type === 'arranger') tally.meta('arranger', creator.text);
    else tally.left('credits');
  }
  tally.meta('rights', children(identification, 'rights').map((r) => r.text).join('; '));
  tally.meta('source', textOf(identification, 'source'));
}

export function readMusicXml(input: Uint8Array | string, tally: Tally): Draft {
  const root = parseXml(input);
  if (root.name === 'score-timewise') throw new FormatError('unsupportedTimewise');
  if (root.name !== 'score-partwise') throw new FormatError('invalid');
  metadata(root, tally);
  const list = child(root, 'part-list');
  const infos = new Map((list === undefined ? [] : children(list, 'score-part')).map((p) => [p.attributes['id'], p]));
  const partElements = children(root, 'part');
  within('tracks', partElements.length);
  const budget = { notes: LIMITS.notes };
  return assemble(
    partElements.map((part, i) => readPart(part, partInfo(infos.get(part.attributes['id'])), i, tally, budget)),
    tally,
  );
}
