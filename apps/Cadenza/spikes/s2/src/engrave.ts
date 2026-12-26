// Turns one bar column (every staff of one bar) into VexFlow objects. Measuring and drawing share this code.
import {
  Accidental, Beam, ClefNote, Dot, Formatter, Fraction, Stave, StaveNote, Tuplet, Voice,
} from 'vexflow/bravura';
import {
  add, cmp, frac, lineOf, noteLength, staffList,
  type Clef, type Frac, type Note, type Pitch, type Song,
} from './model';

export const SPACE = 10; // VexFlow's distance between two staff lines, in units

export interface Context {
  /** Per staff, the clef in force when the bar starts. */
  clefs: Clef[];
  previousClefs: Clef[];
  key: string;
  previousKey: string;
  time: string;
  timeChanged: boolean;
}

/** The clef, key and time in force at every bar. Cheap, so it is rebuilt on every layout. */
export function contexts(song: Song): Context[] {
  const staves = staffList(song);
  let clefs = staves.map((s) => s.staff.clef);
  return song.measures.map((m, i) => {
    const previousClefs = clefs;
    const start = staves.map((s, k) => s.staff.bars[i].clef ?? clefs[k]);
    clefs = staves.map((s, k) => s.staff.bars[i].voices[0].reduce((c, n) => n.clef ?? c, start[k]));
    const previous = song.measures[i - 1];
    const time = `${m.time[0]}/${m.time[1]}`;
    return {
      clefs: start,
      previousClefs,
      key: m.key,
      previousKey: previous?.key ?? 'C',
      time,
      timeChanged: !previous || `${previous.time[0]}/${previous.time[1]}` !== time,
    };
  });
}

const ACCIDENTAL: Record<number, string> = { [-2]: 'bb', [-1]: 'b', 0: '', 1: '#', 2: '##' };
const keyOf = (p: Pitch, clef: Clef) =>
  `${p.step.toLowerCase()}${ACCIDENTAL[p.alter]}/${p.octave}${clef === 'percussion' && p.step === 'G' && p.octave === 5 ? '/x2' : ''}`;

export function addBarModifiers(stave: Stave, context: Context, staff: number, systemStart: boolean) {
  const clef = context.clefs[staff];
  if (systemStart) stave.addClef(clef);
  else if (clef !== context.previousClefs[staff]) stave.addClef(clef, 'small');
  const keyChanged = context.key !== context.previousKey;
  if (keyChanged && clef !== 'percussion') stave.addKeySignature(context.key, context.previousKey);
  else if (systemStart && context.key !== 'C' && clef !== 'percussion') stave.addKeySignature(context.key);
  if (context.timeChanged) stave.addTimeSignature(context.time);
}

export const newStave = (x: number, y: number, width: number, systemStart: boolean) => {
  // No head or foot room: stave.y is the top line, and the space between staves is ours.
  const stave = new Stave(x, y, width, { spaceAboveStaffLn: 0, spaceBelowStaffLn: 0, leftBar: systemStart });
  return stave;
};

export interface BuiltNote { note: Note; vex: StaveNote; clef: Clef; staff: number; voice: number }
export interface Built {
  voices: Voice[];
  perStaff: Voice[][];
  beams: Beam[];
  tuplets: Tuplet[];
  notes: BuiltNote[];
}

function restKey(clef: Clef, voiceCount: number, voice: number): string {
  if (voiceCount > 1) return voice === 0 ? (clef === 'bass' ? 'g/3' : 'e/5') : (clef === 'bass' ? 'a/2' : 'f/4');
  return clef === 'bass' ? 'd/3' : 'b/4';
}

export function buildBar(song: Song, context: Context, bar: number, staves: Stave[]): Built {
  const built: Built = { voices: [], perStaff: [], beams: [], tuplets: [], notes: [] };
  const [numBeats, beatValue] = song.measures[bar].time;
  staffList(song).forEach(({ staff }, k) => {
    const staffBar = staff.bars[bar];
    const clefChanges = staffBar.voices[0].filter((n) => n.clef).map((n) => ({ pos: n.pos, clef: n.clef! }));
    const clefAt = (pos: Frac) => clefChanges.reduce((c, ch) => (cmp(ch.pos, pos) <= 0 ? ch.clef : c), context.clefs[k]);
    const two = staffBar.voices.length > 1;
    const voices = staffBar.voices.map((notes, v) => {
      const tickables: (StaveNote | ClefNote)[] = [];
      const own: StaveNote[] = [];
      const tuplets = new Map<string, StaveNote[]>();
      for (const note of notes) {
        const clef = clefAt(note.pos);
        if (v === 0 && note.clef) {
          const change = new ClefNote(note.clef, 'small');
          change.setStave(staves[k]);
          tickables.push(change);
        }
        const rest = note.pitches.length === 0;
        const vex = new StaveNote({
          clef,
          keys: rest ? [restKey(clef, staffBar.voices.length, v)] : note.pitches.map((p) => keyOf(p, clef)),
          duration: note.base + (rest ? 'r' : ''),
          dots: note.dots,
          autoStem: !two,
          stemDirection: two ? (v === 0 ? 1 : -1) : undefined,
          alignCenter: rest && note.base === 'w',
        });
        vex.setAttribute('id', note.id);
        for (let d = 0; d < note.dots; d++) Dot.buildAndAttach([vex], { all: true });
        vex.setStave(staves[k]);
        tickables.push(vex);
        own.push(vex);
        built.notes.push({ note, vex, clef, staff: k, voice: v });
        if (note.tuplet) {
          const group = tuplets.get(note.tuplet) ?? [];
          group.push(vex);
          tuplets.set(note.tuplet, group);
        }
      }
      // A tuplet must exist before the voice counts the ticks.
      for (const group of tuplets.values()) built.tuplets.push(new Tuplet(group, { numNotes: 3, notesOccupied: 2 }));
      const voice = new Voice({ numBeats, beatValue }).setMode(Voice.Mode.SOFT).addTickables(tickables);
      voice.setStave(staves[k]);
      const group = staffBar.beamGroup ?? (beatValue === 8 ? frac(3, 8) : frac(1, 4));
      built.beams.push(...Beam.generateBeams(own, {
        groups: [new Fraction(group.n, group.d)],
        stemDirection: two ? (v === 0 ? 1 : -1) : undefined,
        beamRests: true,
        beamMiddleOnly: true,
      }));
      return voice;
    });
    if (staff.clef !== 'percussion') Accidental.applyAccidentals(voices, context.key);
    built.perStaff.push(voices);
    built.voices.push(...voices);
  });
  return built;
}

/** One formatter for the whole column, so equal moments line up across every staff. */
export function formatter(built: Built): Formatter {
  const f = new Formatter();
  for (const voices of built.perStaff) f.joinVoices(voices);
  return f;
}

export interface Measurement {
  /** Smallest width of the bar in the middle of a system, and the extra it needs at the start of one. */
  width: number;
  startExtra: number;
  /** Room needed above the top line and below the bottom line, per staff. */
  above: number[];
  below: number[];
}

export function measureBar(song: Song, context: Context, bar: number): Measurement {
  const list = staffList(song);
  const modifierWidth = (systemStart: boolean) => {
    const staves = list.map((_, k) => {
      const stave = newStave(0, 0, 600, systemStart);
      addBarModifiers(stave, context, k, systemStart);
      return stave;
    });
    Stave.formatBegModifiers(staves);
    return Math.max(...staves.map((s) => s.getNoteStartX()));
  };
  const built = buildBar(song, context, bar, list.map(() => newStave(0, 0, 600, false)));
  const f = formatter(built);
  const notes = f.preCalculateMinTotalWidth(built.voices);
  const middle = modifierWidth(false);
  const above: number[] = [];
  const below: number[] = [];
  list.forEach(({ staff }, k) => {
    let high = 5;
    let low = 1;
    let clef = context.clefs[k];
    staff.bars[bar].voices.forEach((voice) => {
      for (const note of voice) {
        clef = note.clef ?? clef;
        for (const p of note.pitches) {
          high = Math.max(high, lineOf(p, clef));
          low = Math.min(low, lineOf(p, clef));
        }
      }
    });
    // A tuplet's number and bracket go beyond the stems.
    const tuplet = staff.bars[bar].voices.some((voice) => voice.some((n) => n.tuplet)) ? 20 : 0;
    above.push((high - 5) * SPACE + 40 + tuplet);
    below.push((1 - low) * SPACE + 40 + tuplet);
  });
  return {
    width: Math.ceil(notes + middle + Stave.defaultPadding),
    startExtra: Math.ceil(modifierWidth(true) - middle),
    above,
    below,
  };
}

export const endOf = (note: Note) => add(note.pos, noteLength(note));
