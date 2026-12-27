// Turns one bar column (every staff of one bar) into VexFlow objects. Measuring and drawing share this code.
import { beatLength, type Clef } from '@mintplayer/music-model';
import { Accidental, Barline, Beam, Dot, Formatter, Fraction, Stave, StaveNote, Tuplet, Volta, Voice } from 'vexflow/core';
import { SPACE } from '../geometry';
import { staffStep } from '../pitches';
import type { Bar, Glyph, Head, StaffInfo } from '../score';
import { roomForBend } from './tab-drawing';
import { roomsFor } from './words-drawing';

const ACCIDENTALS: Readonly<Record<number, string>> = { [-2]: 'bb', [-1]: 'b', 0: 'n', 1: '#', 2: '##' };
const SHAPES: Readonly<Record<Head['shape'], string>> = { normal: '', x: '/x2', circleX: '/x3', diamond: '/d2' };
const MAJOR = ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
const keyName = (fifths: number): string => MAJOR[Math.max(0, Math.min(14, fifths + 7))];

const keyOf = (head: Head): string => `${'cdefgab'[head.written.step]}/${head.written.octave}${SHAPES[head.shape]}`;

/** Where a rest stands: the middle, or out of the other voice's way. */
function restKey(clef: Clef, voices: number, voice: number, value: number): string {
  // Note names by step above the bottom line of the clef. A whole rest hangs a line higher.
  const step = voices > 1 ? (voice === 0 ? 8 : 0) : value === 1 ? 6 : 4;
  const bottom = { treble: 30, bass: 18, alto: 24, tenor: 22, percussion: 30 }[clef];
  const place = bottom + step;
  return `${'cdefgab'[place % 7]}/${Math.floor(place / 7)}`;
}

/** The room for the word TAB, where a staff has its clef. */
export const TAB_SIGN = 3 * SPACE;

/** The clef, key and meter at the start of a bar. */
export function addSigns(stave: Stave, bar: Bar, staff: number, info: StaffInfo, lineStart: boolean): void {
  if (info.tab !== null) {
    if (bar.meterChanged && info.isAlone) stave.addTimeSignature(`${bar.meter.beats}/${bar.meter.unit}`);
    return;
  }
  const { fifths, previousFifths } = bar.staves[staff];
  if (lineStart) stave.addClef(info.clef);
  if (info.clef !== 'percussion') {
    if (bar.keyChanged && fifths !== previousFifths) stave.addKeySignature(keyName(fifths), keyName(previousFifths));
    else if (lineStart && fifths !== 0) stave.addKeySignature(keyName(fifths));
  }
  if (bar.meterChanged) stave.addTimeSignature(`${bar.meter.beats}/${bar.meter.unit}`);
}

/** `reach`: how far the notes reach above the staff, for the bracket of an ending to clear. */
export function addBarlines(stave: Stave, bar: Bar, top: boolean, reach = 0): void {
  if (bar.repeatStart) stave.setBegBarType(Barline.type.REPEAT_BEGIN);
  if (bar.repeatEnd !== null) stave.setEndBarType(Barline.type.REPEAT_END);
  else if (bar.last) stave.setEndBarType(Barline.type.END);
  if (top && bar.volta !== null) {
    const type = { begin: Volta.type.BEGIN, middle: Volta.type.MID, end: Volta.type.END, beginEnd: Volta.type.BEGIN_END }[bar.volta.kind];
    stave.setVoltaType(type, bar.volta.label, 15 - Math.max(0, reach - 10));
  }
}

export interface BuiltGlyph {
  readonly glyph: Glyph;
  readonly note: StaveNote;
  readonly staff: number;
  readonly voice: number;
  /** Its place among the voice's glyphs in the bar. */
  readonly index: number;
}

export interface Built {
  readonly voices: Voice[];
  readonly perStaff: Voice[][];
  readonly beams: Beam[];
  readonly tuplets: Tuplet[];
  readonly glyphs: BuiltGlyph[];
  /** The notes that belong under one beam in a tab that stands alone. */
  readonly tabBeams: StaveNote[][];
}

export function buildBar(bar: Bar, infos: readonly StaffInfo[], staves: readonly Stave[]): Built {
  const built: Built = { voices: [], perStaff: [], beams: [], tuplets: [], glyphs: [], tabBeams: [] };
  const beat = beatLength(bar.meter);
  bar.staves.forEach((staff, k) => {
    const { clef, tab, isAlone } = infos[k];
    const two = staff.voices.length > 1;
    const voices = staff.voices.map((glyphs, v) => {
      const notes: StaveNote[] = [];
      const tuplets = new Map<string, { readonly notes: StaveNote[]; readonly actual: number; readonly normal: number }>();
      glyphs.forEach((glyph, index) => {
        const rest = glyph.heads.length === 0;
        const note = new StaveNote({
          clef,
          // On a tab a note only keeps the place of its frets.
          keys: rest ? [restKey(clef, staff.voices.length, v, glyph.value)] : tab !== null ? ['b/4'] : glyph.heads.map(keyOf),
          duration: `${glyph.value === 1 ? 'w' : glyph.value === 2 ? 'h' : glyph.value === 4 ? 'q' : glyph.value}${rest ? 'r' : ''}`,
          dots: glyph.dots,
          autoStem: !two,
          stemDirection: two ? (v === 0 ? 1 : -1) : undefined,
          alignCenter: glyph.wholeBar,
        });
        for (let d = 0; d < glyph.dots; d++) Dot.buildAndAttach([note], { all: true });
        if (tab === null) glyph.heads.forEach((head, i) => {
          if (head.accidental !== null) note.addModifier(new Accidental(ACCIDENTALS[head.accidental]), i);
        });
        for (const room of roomsFor(glyph)) note.addModifier(room, 0);
        if (tab !== null) for (const room of roomForBend(glyph)) note.addModifier(room, 0);
        note.setStave(staves[k]);
        notes.push(note);
        built.glyphs.push({ glyph, note, staff: k, voice: v, index });
        if (glyph.tuplet !== null) {
          const { id, actual, normal } = glyph.tuplet;
          const group = tuplets.get(id) ?? { notes: [], actual, normal };
          group.notes.push(note);
          tuplets.set(id, group);
        }
      });
      // A tuplet must exist before the voice counts the ticks.
      for (const group of tuplets.values()) {
        const tuplet = new Tuplet(group.notes, { numNotes: group.actual, notesOccupied: group.normal, location: two && v === 1 ? -1 : 1 });
        if (tab === null) built.tuplets.push(tuplet);
      }
      const voice = new Voice({ numBeats: bar.meter.beats, beatValue: bar.meter.unit }).setMode(Voice.Mode.SOFT).addTickables(notes);
      voice.setStave(staves[k]);
      if (tab !== null && !isAlone) return voice;
      const beams = Beam.generateBeams(notes, {
        groups: [new Fraction(beat[0], beat[1])],
        stemDirection: two ? (v === 0 ? 1 : -1) : undefined,
        beamRests: true,
        beamMiddleOnly: true,
      });
      if (tab === null) built.beams.push(...beams);
      else built.tabBeams.push(...beams.map((b) => b.getNotes() as StaveNote[]));
      return voice;
    });
    built.perStaff.push(voices);
    built.voices.push(...voices);
  });
  return built;
}

/** One formatter for the whole column, so that equal moments line up on every staff. */
export function formatterFor(built: Built, infos: readonly StaffInfo[]): Formatter {
  const formatter = new Formatter();
  built.perStaff.forEach((voices, k) => {
    // The voices of a tab are on strings of their own, so neither makes room for the other.
    if (infos[k].tab === null) formatter.joinVoices(voices);
    else for (const voice of voices) formatter.joinVoices([voice]);
  });
  return formatter;
}

/**
 * VexFlow offsets two voices a second apart only when both are single notes. This moves the lower voice right wherever its
 * highest head would still run into the upper voice's lowest one.
 */
export function separateVoices(built: Built, infos: readonly StaffInfo[]): void {
  const upper = new Map<string, BuiltGlyph>();
  for (const item of built.glyphs) {
    if (item.voice === 0) upper.set(`${item.staff}:${item.glyph.at.join('/')}`, item);
  }
  for (const lower of built.glyphs) {
    if (lower.voice !== 1 || lower.glyph.heads.length === 0 || infos[lower.staff].tab !== null) continue;
    const over = upper.get(`${lower.staff}:${lower.glyph.at.join('/')}`);
    if (over === undefined || over.glyph.heads.length === 0) continue;
    const { clef } = infos[lower.staff];
    const top = Math.max(...lower.glyph.heads.map((h) => staffStep(h.written, clef)));
    const bottom = Math.min(...over.glyph.heads.map((h) => staffStep(h.written, clef)));
    // Equal pitches share a head; anything a second apart or crossing needs room.
    if (top < bottom - 1 || (top === bottom && lower.glyph.value === over.glyph.value)) continue;
    if (lower.note.getXShift() !== over.note.getXShift()) continue;
    lower.note.setXShift(lower.note.getXShift() + over.note.getGlyphWidth() + 2);
  }
}
