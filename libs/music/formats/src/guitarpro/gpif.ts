import type { BendPoint, Clef, Pitch, Syllable, Technique } from '@mintplayer/music-model';
import { fromMidi, MAX_STRINGS, toMidi } from '@mintplayer/music-model';
import type { ScoreMeasure, ScorePart } from '../assemble';
import { assemble, newMeasure } from '../assemble';
import type { Draft } from '../draft';
import { FormatError, within } from '../errors';
import { DRUM_KIT, gmInstrument, isFretted } from '../instruments';
import { LIMITS } from '../limits';
import type { LeftCode, Tally } from '../report';
import { isPlain, meterTicks, WHOLE } from '../ticks';
import type { XmlElement } from '../musicxml/xml';
import { child, children, fileOf, numberOf, parseXml, textOf } from '../musicxml/xml';
import { bendOf, techniqueOfSlide, VELOCITIES } from './common';

// Guitar Pro 7 and 8 (.gp): a zip with one XML file. Written from files that Guitar Pro 8 saved, and from nobody's code (docs/mintbeats_PRD.md, S19).
//
// The file is a set of tables: a bar of a staff names its voices, a voice its beats, a beat its notes and its rhythm. What is equal is stored once.

const SCORE = 'Content/score.gpif';

/** Properties that say again what others say, and are most of a file. */
const UNREAD = ['<Property name="TransposedPitch">', '<Property name="PrimaryPickupVolume">', '<Property name="PrimaryPickupTone">'];

function without(text: string, start: string, end: string): string {
  const parts: string[] = [];
  let from = 0;
  for (let at = text.indexOf(start); at >= 0; at = text.indexOf(start, from)) {
    const stop = text.indexOf(end, at);
    if (stop < 0) break;
    parts.push(text.slice(from, at));
    from = stop + end.length;
  }
  return parts.join('') + text.slice(from);
}

type Table = ReadonlyMap<string, XmlElement>;

const table = (root: XmlElement, name: string): Table => new Map((child(root, name)?.children ?? []).map((e) => [e.attributes['id'] ?? '', e]));
const ids = (element: XmlElement | undefined, name: string): readonly string[] => (element === undefined ? [] : (textOf(element, name) ?? '').split(/\s+/).filter(Boolean));
const at = (element: XmlElement | undefined, ...path: readonly string[]): XmlElement | undefined => path.reduce<XmlElement | undefined>((e, name) => (e === undefined ? undefined : child(e, name)), element);

const propertiesOf = (element: XmlElement): Table => new Map((child(element, 'Properties')?.children ?? []).map((p) => [p.attributes['name'] ?? '', p]));
const valueOf = (properties: Table, name: string, tag: string): number | undefined => {
  const property = properties.get(name);
  return property === undefined ? undefined : numberOf(property, tag);
};

const VALUES: Readonly<Record<string, number>> = { Whole: 1, Half: 2, Quarter: 4, Eighth: 8, '16th': 16, '32nd': 32, '64th': 64, '128th': 128 };
const CLEFS: Readonly<Record<string, Clef>> = { G2: 'treble', F4: 'bass', C3: 'alto', C4: 'tenor', Neutral: 'percussion' };

interface Rhythm {
  readonly ticks: number;
  readonly actual: number;
  readonly normal: number;
}

function rhythmOf(element: XmlElement | undefined): Rhythm {
  const value = element === undefined ? undefined : VALUES[textOf(element, 'NoteValue') ?? ''];
  if (element === undefined || value === undefined) throw new FormatError('invalid');
  const dots = Math.min(4, Math.max(0, Math.round(Number(child(element, 'AugmentationDot')?.attributes['count'] ?? 0)) || 0));
  let [actual, normal] = [1, 1];
  for (const name of ['PrimaryTuplet', 'SecondaryTuplet']) {
    const tuplet = child(element, name);
    if (tuplet === undefined) continue;
    const [num, den] = [Number(tuplet.attributes['num']), Number(tuplet.attributes['den'])];
    if (!(Number.isInteger(num) && Number.isInteger(den) && num > 0 && den > 0 && num <= 64 && den <= 64)) throw new FormatError('invalid');
    actual *= num;
    normal *= den;
  }
  return { ticks: Math.round(((WHOLE / value) * (2 - 1 / 2 ** dots) * normal) / actual), actual, normal };
}

/** The name that the file gives a pitch, when it is that key. */
function spelled(properties: Table, midi: number, fifths: number): Pitch {
  const pitch = child(properties.get('ConcertPitch') ?? { name: '', attributes: {}, children: [], text: '' }, 'Pitch');
  const step = 'CDEFGAB'.indexOf((pitch === undefined ? undefined : textOf(pitch, 'Step')) || '-');
  if (pitch !== undefined && step >= 0) {
    const sign = textOf(pitch, 'Accidental') ?? '';
    const alter = [...sign].reduce((sum, c) => sum + (c === '#' ? 1 : c === 'b' ? -1 : c === 'x' ? 2 : 0), 0);
    if (Math.abs(alter) <= 2) {
      const lowest = toMidi({ step, alter, octave: 0 });
      if ((midi - lowest) % 12 === 0) return { step, alter, octave: (midi - lowest) / 12 };
    }
  }
  return fromMidi(midi, fifths);
}

function techniqueOf(note: XmlElement, properties: Table, tally: Tally): Technique {
  const slides = valueOf(properties, 'Slide', 'Flags') ?? 0;
  // The scrape of a pick along a string.
  if ((slides & 192) !== 0) tally.left('ornaments');
  const number = (name: string): number | undefined => valueOf(properties, name, 'Float');
  let bend: readonly BendPoint[] | undefined;
  if (properties.has('Bended')) {
    const middle = number('BendMiddleValue');
    bend = bendOf([
      [number('BendOriginOffset') ?? 0, number('BendOriginValue') ?? 0],
      ...(middle === undefined ? [] : [[number('BendMiddleOffset1') ?? 50, middle] as const, [number('BendMiddleOffset2') ?? 50, middle] as const]),
      [number('BendDestinationOffset') ?? 100, number('BendDestinationValue') ?? 0],
    ]);
  }
  const vibrato = textOf(note, 'Vibrato');
  return {
    ...techniqueOfSlide(slides),
    ...(properties.has('HopoOrigin') && { link: 'hammer' as const }),
    ...(bend !== undefined && { bend }),
    ...(vibrato !== undefined && { vibrato: vibrato === 'Wide' ? ('wide' as const) : ('slight' as const) }),
    ...((properties.has('PalmMuted') || properties.has('Muted')) && { mute: true }),
  };
}

/** What a song has no place for, by the element of a note or a beat. */
const UNKEPT_ON_NOTE: Readonly<Record<string, LeftCode>> = { Accent: 'articulations', AntiAccent: 'articulations', LetRing: 'letRing', Trill: 'ornaments', Ornament: 'ornaments' };
const UNKEPT_ON_BEAT: Readonly<Record<string, LeftCode>> = {
  Tremolo: 'ornaments',
  Arpeggio: 'ornaments',
  Fadding: 'dynamics',
  Hairpin: 'dynamics',
  Whammy: 'pitchBends',
  FreeText: 'texts',
  Chord: 'chordSymbols',
};

interface Staff {
  readonly track: number;
  readonly tuning: readonly number[];
  readonly capo: number;
}

interface TrackInfo {
  readonly element: XmlElement;
  readonly drums: boolean;
  /** The drum of each articulation, by its place in the kit. */
  readonly kit: readonly (number | undefined)[];
  readonly staves: readonly number[];
}

/** One beat of the words: Guitar Pro has up to five lines of them. */
function wordsOf(beat: XmlElement): readonly Syllable[] {
  return children(child(beat, 'Lyrics') ?? beat, 'Line').flatMap((line, verse): Syllable[] => {
    const text = line.text.trim();
    const hyphen = text.length > 1 && text.endsWith('-');
    return text === '' ? [] : [{ verse: verse + 1, text: hyphen ? text.slice(0, -1) : text, ...(hyphen && { hyphen }) }];
  });
}

export function readGuitarPro(input: Uint8Array, tally: Tally): Draft {
  const data = fileOf(input, SCORE);
  if (data === undefined) throw new FormatError('invalid');
  const text = UNREAD.reduce((all, start) => without(all, start, '</Property>'), new TextDecoder().decode(data));
  const root = parseXml(text);
  if (root.name !== 'GPIF') throw new FormatError('invalid');

  const score = child(root, 'Score');
  if (score !== undefined) {
    const both = textOf(score, 'WordsAndMusic');
    tally.meta('title', textOf(score, 'Title'));
    tally.meta('composer', textOf(score, 'Music') || both);
    tally.meta('lyricist', textOf(score, 'Words') || both);
    tally.meta('rights', textOf(score, 'Copyright'));
  }

  const [bars, voices, beats, notes, rhythms] = ['Bars', 'Voices', 'Beats', 'Notes', 'Rhythms'].map((name) => table(root, name));
  const masterBars = children(child(root, 'MasterBars') ?? root, 'MasterBar');
  within('bars', masterBars.length);

  const staves: Staff[] = [];
  const tracks = children(child(root, 'Tracks') ?? root, 'Track').map((element, track): TrackInfo => {
    const set = child(element, 'InstrumentSet');
    const drums = (set !== undefined && textOf(set, 'Type') === 'drumKit') || numberOf(child(element, 'MidiConnection') ?? element, 'PrimaryChannel') === 9;
    const kit = children(at(set, 'Elements') ?? element, 'Element').flatMap((e) => children(child(e, 'Articulations') ?? e, 'Articulation').map((a) => numberOf(a, 'OutputMidiNumber')));
    const own = children(child(element, 'Staves') ?? element, 'Staff').map((staff) => {
      const properties = propertiesOf(staff);
      const tuning = ids(properties.get('Tuning'), 'Pitches').map(Number);
      const isTuning = !drums && tuning.length >= 3 && tuning.length <= MAX_STRINGS && tuning.every((k) => Number.isInteger(k) && k > 0 && k < 128);
      return staves.push({ track, tuning: isTuning ? tuning : [], capo: Math.min(24, Math.max(0, Math.round(valueOf(properties, 'CapoFret', 'Fret') ?? 0))) }) - 1;
    });
    const words = child(element, 'Lyrics');
    // Words that Guitar Pro has not spread over the notes yet.
    if (words !== undefined && words.attributes['dispatched'] !== 'true') tally.left('lyrics', children(words, 'Line').filter((l) => textOf(l, 'Text')).length);
    return { element, drums, kit, staves: own };
  });
  if (tracks.length === 0) throw new FormatError('empty');
  within('tracks', tracks.length);

  const tempos = children(at(root, 'MasterTrack', 'Automations') ?? root, 'Automation').filter((a) => textOf(a, 'Type') === 'Tempo');
  let budget: number = LIMITS.notes;
  let fifths = 0;
  let meter = { beats: 4, unit: 4 };
  let endings = '';

  /** The bars of each staff. */
  const written = staves.map((): ScoreMeasure[] => []);
  const clefs = staves.map((): Clef | undefined => undefined);
  masterBars.forEach((master, index) => {
    const key = child(master, 'Key');
    const time = /^(\d+)\/(\d+)$/.exec(textOf(master, 'Time') ?? '');
    if (time !== null) meter = { beats: Number(time[1]), unit: Number(time[2]) };
    const isMeter = meter.beats > 0 && meter.beats <= 64 && [1, 2, 4, 8, 16, 32, 64].includes(meter.unit);
    if (!isMeter) throw new FormatError('invalid');
    if (key !== undefined) fifths = Math.max(-7, Math.min(7, Math.round(numberOf(key, 'AccidentalCount') ?? 0)));
    if (child(master, 'Directions') !== undefined) tally.left('jumps');
    if (child(master, 'Section') !== undefined) tally.left('texts');
    if ((textOf(master, 'TripletFeel') ?? 'NoTripletFeel') !== 'NoTripletFeel') tally.left('swing');
    const repeat = child(master, 'Repeat');
    const passes = textOf(master, 'AlternateEndings') ?? '';
    const follows = masterBars[index + 1];
    const barIds = ids(master, 'Bars');

    staves.forEach((_, s) => {
      const measure = newMeasure();
      written[s].push(measure);
      measure.meter = meter;
      if (key !== undefined) measure.key = { fifths, mode: textOf(key, 'Mode') === 'Minor' ? 'minor' : 'major' };
      if (repeat?.attributes['start'] === 'true') measure.repeatStart = true;
      if (repeat?.attributes['end'] === 'true') measure.repeatEnd = Math.max(2, Math.round(Number(repeat.attributes['count'])) || 2);
      if (passes !== '' && passes !== endings) measure.endingStart = passes.split(/\s+/).map(Number);
      if (passes !== '' && (follows === undefined || (textOf(follows, 'AlternateEndings') ?? '') !== passes)) measure.endingStop = true;
      if (s === 0) {
        for (const tempo of tempos) {
          if (numberOf(tempo, 'Bar') !== index) continue;
          const [value, unit] = (textOf(tempo, 'Value') ?? '').split(/\s+/).map(Number);
          // The unit: an eighth, a quarter, a dotted quarter, a half, a dotted half.
          const bpm = value * ([0.5, 1, 1.5, 2, 3][(unit || 2) - 1] ?? 1);
          if (bpm > 0) measure.tempos.push({ at: Math.round(Math.min(1, Math.max(0, numberOf(tempo, 'Position') ?? 0)) * meterTicks(meter)), bpm });
        }
      }
      readBar(barIds[s], s, index, measure);
    });
    endings = repeat?.attributes['end'] === 'true' ? '' : passes;
  });

  function readBar(id: string | undefined, s: number, index: number, measure: ScoreMeasure): void {
    const bar = bars.get(id ?? '');
    if (bar === undefined) return;
    const clef = CLEFS[textOf(bar, 'Clef') ?? 'G2'];
    if (clef === undefined) tally.changed('clefSubstituted');
    if (clefs[s] === undefined) clefs[s] = clef ?? 'treble';
    else if (clef !== undefined && clef !== clefs[s]) tally.left('clefChanges');

    // "As the bar before", or the two before.
    const simile = textOf(bar, 'SimileMark');
    const back = simile === 'Simple' ? 1 : simile === 'FirstOfDouble' || simile === 'SecondOfDouble' ? 2 : 0;
    const own = ids(bar, 'Voices');
    const source = back > 0 && own.every((v) => v === '-1') ? written[s][index - back] : undefined;
    if (source !== undefined) {
      budget -= source.notes.length;
      if (budget < 0) throw new FormatError('limit', 'notes');
      measure.length = source.length;
      measure.notes.push(...source.notes.map((n) => ({ ...n, slurStarts: [], slurStops: [] })));
      measure.tuplets.push(...source.tuplets);
      return;
    }
    own.forEach((voiceId, voice) => {
      let time = 0;
      let open: { readonly at: number; readonly actual: number; readonly normal: number; length: number } | null = null;
      const close = (): void => {
        if (open !== null) measure.tuplets.push({ staff: 0, voice, ...open });
        open = null;
      };
      for (const beatId of ids(voices.get(voiceId), 'Beats')) {
        const beat = beats.get(beatId);
        if (beat === undefined) throw new FormatError('invalid');
        const noteIds = ids(beat, 'Notes');
        budget -= 1 + noteIds.length;
        if (budget < 0) throw new FormatError('limit', 'notes');
        if (child(beat, 'GraceNotes') !== undefined) {
          tally.left('graceNotes', noteIds.length);
          continue;
        }
        const { ticks, actual, normal } = rhythmOf(rhythms.get(child(beat, 'Rhythm')?.attributes['ref'] ?? ''));
        const current = open as { readonly at: number; readonly actual: number; readonly normal: number; length: number } | null;
        if (current !== null && (current.actual !== actual || current.normal !== normal)) close();
        if (actual > 1 && actual <= 64) {
          open ??= { at: time, actual, normal, length: 0 };
          open.length += ticks;
          if (isPlain(open.length)) close();
        }
        readBeat(beat, noteIds, { s, voice, time, ticks }, measure);
        time += ticks;
      }
      close();
      measure.length = Math.max(measure.length, time);
    });
  }

  function readBeat(beat: XmlElement, noteIds: readonly string[], place: { readonly s: number; readonly voice: number; readonly time: number; readonly ticks: number }, measure: ScoreMeasure): void {
    const { s, voice, time, ticks } = place;
    const { track, tuning, capo } = staves[s];
    const { drums, kit } = tracks[track];
    for (const element of beat.children) {
      const code = UNKEPT_ON_BEAT[element.name];
      if (code !== undefined) tally.left(code);
    }
    const ofBeat = propertiesOf(beat);
    for (const name of ['Slapped', 'Popped']) if (ofBeat.has(name)) tally.left('articulations');
    for (const name of ['Brush', 'Rasgueado', 'VibratoWTremBar']) if (ofBeat.has(name)) tally.left('ornaments');
    let words: readonly Syllable[] = child(beat, 'Lyrics') === undefined ? [] : wordsOf(beat);
    if (noteIds.length === 0) tally.left('lyrics', words.length);
    for (const noteId of noteIds) {
      const note = notes.get(noteId);
      if (note === undefined) throw new FormatError('invalid');
      const properties = propertiesOf(note);
      const row = valueOf(properties, 'String', 'String');
      const fret = valueOf(properties, 'Fret', 'Fret');
      const open = row === undefined ? undefined : tuning[row];
      const midi =
        (drums ? kit[numberOf(note, 'InstrumentArticulation') ?? -1] : undefined) ??
        valueOf(properties, 'Midi', 'Number') ??
        (open === undefined || fret === undefined ? undefined : open + capo + fret);
      if (midi === undefined || !Number.isInteger(midi) || midi < 0 || midi > 127) {
        tally.left('parserWarnings');
        continue;
      }
      for (const element of note.children) {
        const code = UNKEPT_ON_NOTE[element.name];
        if (code !== undefined) tally.left(code);
      }
      if (properties.has('Harmonic')) tally.left('harmonics');
      if (properties.has('Tapped') || properties.has('LeftHandTapped')) tally.left('tapping');
      if (properties.has('Muted')) tally.changed('deadNotes');
      const technique = drums ? {} : techniqueOf(note, properties, tally);
      const string = row === undefined || open === undefined ? undefined : tuning.length - row;
      const pitch = drums ? fromMidi(midi) : spelled(properties, midi, fifths);
      measure.notes.push({
        staff: 0,
        voice,
        at: time,
        length: ticks,
        pitch: { ...pitch, ...(string !== undefined && { string }), ...(Object.keys(technique).length > 0 && { technique }) },
        velocity: VELOCITIES[textOf(beat, 'Dynamic') ?? ''] ?? 80,
        tie: child(note, 'Tie')?.attributes['origin'] === 'true',
        slurStarts: [],
        slurStops: [],
        ...(words.length > 0 && { lyrics: words }),
      });
      words = [];
    }
  }

  return assemble(
    tracks.map(({ element, drums, staves: own }): ScorePart => {
      const program = Math.min(127, Math.max(0, Math.round(numberOf(at(element, 'Sounds', 'Sound', 'MIDI') ?? element, 'Program') ?? 0)));
      const type = textOf(child(element, 'InstrumentSet') ?? element, 'Type') ?? '';
      const [first] = own;
      const strings = own.length === 1 && (isFretted(program) || /guitar|electricBass|acousticBass|banjo|ukulele|mandolin/i.test(type)) ? staves[first] : undefined;
      const move = child(element, 'Transpose');
      return {
        name: textOf(element, 'Name') ?? '',
        instrument: drums ? DRUM_KIT : gmInstrument(program),
        drums,
        transpose: drums || move === undefined ? 0 : (numberOf(move, 'Chromatic') ?? 0) + 12 * (numberOf(move, 'Octave') ?? 0),
        volume: 0.8,
        pan: 0,
        clefs: own.map((s) => (drums ? 'percussion' : clefs[s] === 'percussion' ? 'treble' : (clefs[s] ?? 'treble'))),
        measures: masterBars.map((_, i) => joined(own.map((s) => written[s][i]))),
        ...(strings !== undefined && strings.tuning.length > 0 && { tab: { tuning: strings.tuning, capo: strings.capo, view: 'both' as const } }),
      };
    }),
    tally,
  );
}

/** The bar of a track of all its staves. */
function joined(staves: readonly ScoreMeasure[]): ScoreMeasure {
  return {
    ...(staves[0] ?? newMeasure()),
    length: Math.max(0, ...staves.map((m) => m.length)),
    tempos: staves.flatMap((m) => m.tempos),
    notes: staves.flatMap((m, staff) => m.notes.map((n) => ({ ...n, staff }))),
    tuplets: staves.flatMap((m, staff) => m.tuplets.map((t) => ({ ...t, staff }))),
  };
}
