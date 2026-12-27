import type { GpBeat, GpDocument, GpNote, GpStaff, GpTrack } from '@mintplayer/music-guitarpro';
import { readGuitarPro as parse } from '@mintplayer/music-guitarpro';
import type { Clef, Pitch, Syllable, Technique } from '@mintplayer/music-model';
import { fromMidi, MAX_STRINGS, toMidi } from '@mintplayer/music-model';
import type { ScoreMeasure, ScorePart } from '../assemble';
import { assemble, newMeasure } from '../assemble';
import type { Draft } from '../draft';
import { FormatError, within } from '../errors';
import { DRUM_KIT, gmInstrument, isFretted } from '../instruments';
import { LIMITS } from '../limits';
import type { LeftCode, Tally } from '../report';
import { isPlain, meterTicks, WHOLE } from '../ticks';
import { bendOf, techniqueOfSlide } from './common';

// What a Guitar Pro file says (the package reads all its versions, docs/mintbeats_PRD.md D71), as a song.

const CLEFS: readonly string[] = ['treble', 'bass', 'alto', 'tenor', 'percussion'] satisfies readonly Clef[];

const MARKS: Readonly<Record<string, LeftCode>> = {
  articulation: 'articulations',
  ornament: 'ornaments',
  dynamic: 'dynamics',
  whammy: 'pitchBends',
  text: 'texts',
  chord: 'chordSymbols',
  program: 'programChanges',
  mix: 'controllers',
};

/** The limits of the package are wider than those of a song, or the same thing by another name. */
function documentOf(input: Uint8Array): GpDocument {
  try {
    return parse(input);
  } catch (error) {
    const [code, what] = (error instanceof Error ? error.message : '').split(':');
    if (code === 'limit') throw new FormatError('limit', what === 'bars' || what === 'tracks' || what === 'notes' ? what : 'xmlBytes');
    if (code === 'unsupported') throw new FormatError('unsupportedGuitarPro');
    throw new FormatError(code === 'truncated' ? 'truncated' : 'invalid');
  }
}

export function readGuitarPro(input: Uint8Array, tally: Tally): Draft {
  const document = documentOf(input);
  tally.meta('title', document.title);
  tally.meta('composer', document.music);
  tally.meta('lyricist', document.words);
  tally.meta('rights', document.copyright);
  if (document.tracks.length === 0) throw new FormatError('empty');
  within('tracks', document.tracks.length);
  within('bars', document.bars.length);
  for (const bar of document.bars) {
    if (bar.hasJump) tally.left('jumps');
    if (bar.section !== '') tally.left('texts');
    if (bar.isSwung) tally.left('swing');
  }
  const budget = { left: LIMITS.notes as number };
  return assemble(document.tracks.map((track, i) => partOf(document, track, i === 0, budget, tally)), tally);
}

function partOf(document: GpDocument, track: GpTrack, isFirst: boolean, budget: { left: number }, tally: Tally): ScorePart {
  tally.left('lyrics', track.looseWords.length);
  const { isDrums: drums, staves } = track;
  const measures = document.bars.map((_, i) => measureOf(document, i, isFirst));
  staves.forEach((staff, s) => readStaff(document, staff, s, drums, measures, budget, tally));
  const program = Math.min(127, Math.max(0, track.program));
  const [first] = staves;
  const isTab =
    !drums &&
    staves.length === 1 &&
    first.tuning.length >= 3 &&
    first.tuning.length <= MAX_STRINGS &&
    first.tuning.every((key) => key > 0 && key < 128) &&
    (isFretted(program) || /guitar|electricBass|acousticBass|banjo|ukulele|mandolin/i.test(track.instrument));
  return {
    name: track.name,
    instrument: drums ? DRUM_KIT : gmInstrument(program),
    drums,
    transpose: drums ? 0 : track.transpose,
    volume: track.hasMix ? track.volume : 0.8,
    pan: track.hasMix ? track.pan : 0,
    clefs: staves.map((staff) => clefOf(staff, drums, tally)),
    measures,
    ...(isTab && { tab: { tuning: [...first.tuning], capo: Math.min(24, Math.max(0, first.capo)), view: 'both' as const } }),
  };
}

function clefOf(staff: GpStaff, drums: boolean, tally: Tally): Clef {
  if (drums) return 'percussion';
  const clefs = staff.bars.map((b) => b.clef).filter((c) => CLEFS.includes(c));
  tally.left('clefChanges', clefs.filter((c, i) => i > 0 && c !== clefs[i - 1]).length);
  // A file without clefs: a bass is what has a string below the low E of a bass guitar's octave.
  const clef = clefs[0] ?? (staff.tuning.length > 0 && staff.tuning[0] < 35 ? 'bass' : 'treble');
  return clef === 'percussion' ? 'treble' : (clef as Clef);
}

function measureOf(document: GpDocument, index: number, isFirst: boolean): ScoreMeasure {
  const [before, bar, after] = [document.bars[index - 1], document.bars[index], document.bars[index + 1]];
  const meter = { beats: bar.beats, unit: bar.unit };
  if (!(meter.beats > 0 && meter.beats <= 64 && [1, 2, 4, 8, 16, 32, 64].includes(meter.unit))) throw new FormatError('invalid');
  const measure = newMeasure();
  measure.meter = meter;
  measure.key = { fifths: Math.max(-7, Math.min(7, bar.fifths)), mode: bar.isMinor ? 'minor' : 'major' };
  if (bar.repeatStart) measure.repeatStart = true;
  if (bar.repeatEnd > 0) measure.repeatEnd = bar.repeatEnd;
  const passes = bar.endings.join();
  if (passes !== '' && (before === undefined || before.repeatEnd > 0 || before.endings.join() !== passes)) measure.endingStart = [...bar.endings];
  if (passes !== '' && after?.endings.join() !== passes) measure.endingStop = true;
  if (isFirst) {
    for (const tempo of bar.tempos) {
      if (tempo.bpm > 0) measure.tempos.push({ at: Math.round(Math.min(1, Math.max(0, tempo.position)) * meterTicks(meter)), bpm: tempo.bpm });
    }
  }
  return measure;
}

function readStaff(document: GpDocument, staff: GpStaff, index: number, drums: boolean, measures: readonly ScoreMeasure[], budget: { left: number }, tally: Tally): void {
  staff.bars.forEach((bar, i) => {
    // "As the bar before", or the two before: what is played is there.
    const source = bar.sameAs > 0 && bar.voices.every((v) => v.beats.length === 0) ? staff.bars[i - bar.sameAs] : bar;
    if (source !== bar && source !== undefined) {
      // The one before may be such a bar itself.
      bar.voices.splice(0, bar.voices.length, ...source.voices);
    }
    const { fifths } = document.bars[i];
    const measure = measures[i];
    bar.voices.forEach((voice, v) => {
      let time = 0;
      let group: { readonly at: number; readonly actual: number; readonly normal: number; length: number } | undefined;
      const close = (): void => {
        if (group !== undefined) measure.tuplets.push({ staff: index, voice: v, ...group });
        group = undefined;
      };
      for (const beat of voice.beats) {
        budget.left -= 1 + beat.notes.length;
        if (budget.left < 0) throw new FormatError('limit', 'notes');
        if (beat.isGrace) {
          tally.left('graceNotes', beat.notes.length);
          continue;
        }
        const { actual, normal } = beat;
        const ticks = Math.round(((WHOLE / beat.value) * (2 - 1 / 2 ** beat.dots) * normal) / actual);
        if (group !== undefined && (group.actual !== actual || group.normal !== normal)) close();
        if (actual > 1 && actual <= 64) {
          group ??= { at: time, actual, normal, length: 0 };
          group.length += ticks;
          if (isPlain(group.length)) close();
        }
        readBeat(beat, { staff: index, voice: v, at: time, length: ticks }, drums, fifths, measure, tally);
        time += ticks;
      }
      close();
      measure.length = Math.max(measure.length, time);
    });
  });
}

function readBeat(
  beat: GpBeat,
  place: { readonly staff: number; readonly voice: number; readonly at: number; readonly length: number },
  drums: boolean,
  fifths: number,
  measure: ScoreMeasure,
  tally: Tally,
): void {
  for (const mark of beat.marks) {
    const code = MARKS[mark];
    if (code !== undefined) tally.left(code);
  }
  let words = beat.words.flatMap((line, verse): Syllable[] => {
    const text = line.trim();
    const hyphen = text.length > 1 && text.endsWith('-');
    return text === '' ? [] : [{ verse: verse + 1, text: hyphen ? text.slice(0, -1) : text, ...(hyphen && { hyphen }) }];
  });
  if (beat.notes.length === 0) tally.left('lyrics', words.length);
  for (const note of beat.notes) {
    count(note, tally);
    const technique = drums ? {} : techniqueOf(note);
    const pitch = drums ? fromMidi(note.midi) : spelled(note, fifths);
    measure.notes.push({
      ...place,
      pitch: { ...pitch, ...(note.string > 0 && { string: note.string }), ...(Object.keys(technique).length > 0 && { technique }) },
      velocity: beat.velocity,
      tie: note.isTied,
      slurStarts: [],
      slurStops: [],
      ...(words.length > 0 && { lyrics: words }),
    });
    words = [];
  }
}

/** What a song has no place for. */
function count(note: GpNote, tally: Tally): void {
  if (note.isAccented) tally.left('articulations');
  if (note.isGhost) tally.left('articulations');
  if (note.isLetRing) tally.left('letRing');
  if (note.hasOrnament) tally.left('ornaments');
  // The scrape of a pick along a string.
  if ((note.slides & 192) !== 0) tally.left('ornaments');
  if (note.isHarmonic) tally.left('harmonics');
  if (note.isTapped) tally.left('tapping');
  if (note.isDead) tally.changed('deadNotes');
}

/** The name that the file gives a pitch, when it has one. */
function spelled(note: GpNote, fifths: number): Pitch {
  if (note.step < 0) return fromMidi(note.midi, fifths);
  const { step, alter } = note;
  return { step, alter, octave: (note.midi - toMidi({ step, alter, octave: 0 })) / 12 };
}

function techniqueOf(note: GpNote): Technique {
  const bend = bendOf(note.bend);
  return {
    ...techniqueOfSlide(note.slides),
    ...(note.isHammered && { link: 'hammer' as const }),
    ...(bend !== undefined && { bend }),
    ...(note.vibrato > 0 && { vibrato: note.vibrato === 2 ? ('wide' as const) : ('slight' as const) }),
    ...((note.isPalmMuted || note.isDead) && { mute: true }),
  };
}
