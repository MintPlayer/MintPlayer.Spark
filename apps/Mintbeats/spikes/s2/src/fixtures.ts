// 20 hard cases within D16's notation set.
// A voice is a string: "C4.E4:q" note or chord, "r:8" rest, ":q." dotted, "~" tie, "3[a b c]" triplet,
// "(" / ")" slur, "!bass" clef change before the next note. Bars are separated by "|".
import {
  frac, nextId, nextRev, pitch, place, sortPitches, noteLength, num,
  type Base, type Clef, type Frac, type Measure, type Note, type Slur, type Song, type Staff,
} from './model';

export interface Fixture {
  name: string;
  /** Narrow widths force line breaks. */
  width?: number;
  song: Song;
}

interface StaffSpec {
  clef: Clef;
  voices: string[];
  barClefs?: Record<number, Clef>;
  beamGroup?: Frac;
}
interface Spec { keys?: string[]; times?: [number, number][]; staves: StaffSpec[]; grand?: boolean; width?: number }

function parseVoice(text: string, slurs: Slur[]): Note[] {
  const notes: Note[] = [];
  let clef: Clef | undefined;
  let tuplet: string | undefined;
  const open: string[] = [];
  for (let token of text.trim().split(/\s+/)) {
    if (token.startsWith('!')) { clef = token.slice(1) as Clef; continue; }
    if (token.startsWith('3[')) { tuplet = nextId('t'); token = token.slice(2); }
    let closes = false;
    if (token.endsWith(']')) { closes = true; token = token.slice(0, -1); }
    let slurStart = false;
    let slurEnd = false;
    if (token.startsWith('(')) { slurStart = true; token = token.slice(1); }
    if (token.endsWith(')')) { slurEnd = true; token = token.slice(0, -1); }
    const tie = token.endsWith('~');
    if (tie) token = token.slice(0, -1);
    const [what, how] = token.split(':');
    const base = how.replaceAll('.', '') as Base;
    const note: Note = {
      id: nextId(),
      pos: frac(0),
      base,
      dots: (how.length - base.length) as Note['dots'],
      pitches: what === 'r' ? [] : sortPitches(what.split('.').map(pitch)),
      tie: tie || undefined,
      clef,
      tuplet,
    };
    clef = undefined;
    if (closes) tuplet = undefined;
    if (slurStart) open.push(note.id);
    if (slurEnd) slurs.push({ from: open.pop()!, to: note.id });
    notes.push(note);
  }
  // Slurs may start in one bar and end in a later one: hand the open ones back to the caller.
  for (const from of open) slurs.push({ from, to: '' });
  return place(notes);
}

function build(spec: Spec): Song {
  const slurs: Slur[] = [];
  const staves: Staff[] = spec.staves.map((s) => {
    const perVoice = s.voices.map((v) => v.split('|').map((bar) => parseVoice(bar, slurs)));
    return {
      clef: s.clef,
      bars: perVoice[0].map((_, i) => ({
        rev: nextRev(),
        clef: s.barClefs?.[i],
        beamGroup: s.beamGroup,
        voices: perVoice.map((bars) => bars[i]),
      })),
    };
  });
  // "((" opened in one bar and "))" closed in a later one.
  const open = slurs.filter((s) => s.to === '');
  const closed = slurs.filter((s) => s.from === undefined);
  const resolved = slurs.filter((s) => s.to !== '' && s.from !== undefined);
  open.forEach((s, i) => closed[i] && resolved.push({ from: s.from, to: closed[i].to }));
  const measures: Measure[] = staves[0].bars.map((_, i) => ({
    time: spec.times?.[i] ?? spec.times?.at(-1) ?? [4, 4],
    key: spec.keys?.[i] ?? spec.keys?.at(-1) ?? 'C',
  }));
  const tracks = spec.grand
    ? [{ name: 'Piano', staves }]
    : staves.map((staff, i) => ({ name: `Track ${i + 1}`, staves: [staff] }));
  return { tracks, measures, slurs: resolved };
}

const specs: [string, Spec][] = [
  ['chords with seconds', { staves: [{ clef: 'treble', voices: ['C4.D4:q D4.E4.F4:q B4.C5:q F5.G5.A5:q | C4.D4.E4.F4:h G4.A4.C5.D5:h'] }] }],
  ['seconds with accidentals', { staves: [{ clef: 'treble', voices: ['C#4.Db4:q F#4.G#4:q Bb4.C#5:q Eb5.E5.F#5:q | Abb4.Bbb4:h C##5.D##5:h'] }] }],
  ['dense accidental chords', { staves: [{ clef: 'treble', voices: ['C#4.E#4.G#4.B#4:q Db4.F4.Ab4.Cb5:q F#4.A#4.C#5.E#5.G#5:q Bb3.Db4.Fb4.Ab4.C5:q'] }] }],
  ['dense accidental run', { staves: [{ clef: 'treble', voices: ['C#5:16 C5:16 B4:16 Bb4:16 A4:16 Ab4:16 G#4:16 G4:16 F##4:16 F#4:16 F4:16 E#4:16 Eb4:16 Ebb4:16 D#4:16 D4:16'] }] }],
  ['two voices unison and second', { staves: [{ clef: 'treble', voices: ['E5:q D5:q C5:q B4:q | A4:h G4:h', 'E5:q C5:q B4:q B4:q | G4:h G4:h'] }] }],
  ['two voices crossing', { staves: [{ clef: 'treble', voices: ['C4:8 D4:8 E4:8 F4:8 A4:q. G4:8 | F#4.A4:h r:h', 'A4:8 G4:8 F4:8 E4:8 C#4:q. D4:8 | G4.Bb4:q r:q E4:h'] }] }],
  ['two voices with accidentals and dots', { staves: [{ clef: 'treble', voices: ['F#5:q. G#5:8 Bb4:q. Cb5:8', 'C#5:q. D#5:8 F4.Ab4:q. E4:8'] }] }],
  ['triplets with rests', { staves: [{ clef: 'treble', voices: ['3[r:8 C5:8 D5:8] 3[E5:8 r:8 G5:8] 3[r:8 r:8 A4:8] 3[B4:q C5:q D5:q] | 3[r:q r:q C5:q] 3[C#5.E5:h D5:h r:h]'] }], times: [[5, 4], [6, 4]] }],
  ['triplet sixteenths beamed', { staves: [{ clef: 'treble', voices: ['3[C5:16 r:16 E5:16] 3[F5:16 G5:16 A5:16] 3[r:16 B4:16 C#5:16] 3[D5:16 C5:16 r:16] C5:h'] }] }],
  ['beams across beats', { staves: [{ clef: 'treble', beamGroup: { n: 1, d: 2 }, voices: ['C4:8 E4:8 A5:8 C6:8 B3:8 F4:16 G4:16 r:8 D5:8 | C5:16 r:16 E5:8 G4:8. A4:16 D6:8 D4:8 F5:8 F3:8'] }] }],
  ['thirty-seconds and dots', { staves: [{ clef: 'treble', voices: ['C5:32 D5:32 E5:32 F5:32 G5:32 A5:32 B5:32 C6:32 A4:8. A4:16 B4:8.. C5:32 G#4:q'] }] }],
  ['high ledger lines', { staves: [{ clef: 'treble', voices: ['A5.C6.E6:q F6:8 G#6:8 C7.E7:q Bb5.D6.F#6:q | E6.F6:h C6.C7:h'] }] }],
  ['low ledger lines', { staves: [{ clef: 'bass', voices: ['C2.E2:q D1:8 Eb1:8 A1.B1:q F#1.C2.E2:q | C1:h Bbb1.C2.D#2:h'] }] }],
  ['ties over a line break', { width: 380, staves: [{ clef: 'treble', voices: ['C5:h E4.G4:h~ | E4.G4:h A4:h~ | A4:w~ | A4:q r:q F#5:h~ | F#5:w'] }] }],
  ['slurs over notes and a line break', { width: 380, staves: [{ clef: 'treble', voices: ['(C5:8 D5:8 E5:8 F5:8) (G5:q E4:q) | (C4:q E4:q G4:q C5:q | E5:q G5:q C6:q) A5:q | (B3:8 A5:8 C4:8 G5:8 D4:8 F5:8 E4:8 E5:8)'] }] }],
  ['grand staff dense', { grand: true, staves: [
    { clef: 'treble', voices: ['E4.G4.C5:8 D5:8 C#5.E5:16 F5:16 r:8 3[G5:8 A5:8 B5:8] C6:q | F#4.G#4.C#5:h Bb4.C5.Eb5:h'] },
    { clef: 'bass', voices: ['C2.C3:q G3.B3:q 3[F3:8 E3:8 D3:8] C3.E3.G3.Bb3:q | D2:16 A2:16 D3:16 F#3:16 A3:8 D4:8 Db3.Eb3:h'] },
  ] }],
  ['percussion two voices', { staves: [{ clef: 'percussion', voices: [
    'G5:8 G5:8 G5.C5:8 G5:8 G5:16 G5:16 G5:8 G5.E5:8 A5:8 | 3[G5:8 G5:8 G5:8] G5.C5:q E5:16 E5:16 D5:16 D5:16 A5:q',
    'F4:q r:q F4:8 F4:8 r:q | F4:q F4:q r:q F4:q',
  ] }] }],
  ['clef changes', { staves: [{ clef: 'treble', barClefs: { 1: 'bass', 2: 'treble' }, voices: ['C5:q E5:q !bass C3:q E3:q | G3:q B3:q !treble G4:q !bass F2:q | C4:q D4:q E4:h'] }] }],
  ['key changes with naturals', { keys: ['E', 'Ab', 'C', 'Db'], grand: true, staves: [
    { clef: 'treble', voices: ['F#5:q F5:q F#5:q G#4.B4:q | Ab4:q A4:q Bb4.Db5:h | C5:w | Db5.F5.Ab5:h G4:h'] },
    { clef: 'bass', voices: ['E2:h B2:h | Ab2.C3:w | C3.E3.G3:w | Db2.Db3:w'] },
  ] }],
  ['time changes across tracks', { keys: ['G', 'F'], times: [[4, 4], [3, 4], [6, 8], [2, 4]], width: 700, staves: [
    { clef: 'treble', voices: ['G5:8 F#5:8 E5:q D5:q C5:q | A4:q Bb4:q B4:q | C5:8 D5:8 E5:8 F5:8 G5:8 A5:8 | F5:h'] },
    { clef: 'bass', voices: ['G2:w | F2:h. | F3:q. C3:q. | F2.A2.C3:h'] },
  ] }],
];

export const fixtures = (): Fixture[] => specs.map(([name, spec]) => ({ name, width: spec.width, song: build(spec) }));

/** A bar that does not add up would test the fixture, not VexFlow. */
export function badBars(): string[] {
  return fixtures().flatMap(({ name, song }) =>
    song.tracks.flatMap((t) => t.staves.flatMap((staff) => staff.bars.flatMap((bar, i) => bar.voices.flatMap((voice, v) => {
      const sum = voice.reduce((s, n) => s + num(noteLength(n)), 0);
      const [beats, value] = song.measures[i].time;
      return Math.abs(sum - beats / value) > 1e-9 ? [`${name}: bar ${i + 1} voice ${v + 1} is ${sum}, not ${beats}/${value}`] : [];
    })))));
}
