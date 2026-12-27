import type { Clef, Fraction, NoteEvent, Pitch, Slur, Song, Track, TrackTab, Tuplet } from '@mintplayer/music-model';
import { add, emptySong, fraction, fromMidi, NO_AUTOMATION, NO_EFFECTS, ZERO } from '@mintplayer/music-model';

// Songs written as text, for the specs.
//
// A voice is a string; "|" separates bars. "C4.E4:q" is a note or chord, "r:8" a rest, "k36:q" a drum key, ":q." dotted,
// "~" ties to the next note, "3[a b c]" is a triplet, "(" and ")" are a slur. An empty bar leaves the voice out.

export interface StaffSpec {
  readonly clef: Clef;
  readonly voices: readonly string[];
}

export interface TrackSpec {
  readonly staves: readonly StaffSpec[];
  readonly transpose?: number;
  readonly name?: string;
  readonly tab?: TrackTab;
}

export interface SongSpec {
  readonly tracks: readonly TrackSpec[];
  /** Sharps per bar; the last one holds. */
  readonly keys?: readonly number[];
  readonly times?: readonly (readonly [number, number])[];
}

const STEPS = 'CDEFGAB';
const BASES: Readonly<Record<string, number>> = { w: 1, h: 2, q: 4, '8': 8, '16': 16, '32': 32, '64': 64 };

export function pitch(name: string): Pitch {
  if (name.startsWith('k')) return fromMidi(Number(name.slice(1)));
  const match = /^([A-G])(##|bb|#|b)?(-?\d)$/.exec(name);
  if (match === null) throw new Error(`Not a pitch: ${name}`);
  const alter = { '##': 2, '#': 1, b: -1, bb: -2 }[match[2] ?? ''] ?? 0;
  return { step: STEPS.indexOf(match[1]), alter, octave: Number(match[3]) };
}

interface Parsed {
  readonly events: NoteEvent[];
  readonly tuplets: Tuplet[];
  readonly slurs: Slur[];
}

function parseVoice(text: string, staff: number, voice: number, starts: readonly Fraction[], lengths: readonly Fraction[], id: () => string): Parsed {
  const events: NoteEvent[] = [];
  const tuplets: Tuplet[] = [];
  const slurs: Slur[] = [];
  const open: string[] = [];
  let tied: number | null = null;
  text.split('|').forEach((content, bar) => {
    let at = starts[bar];
    let tuplet: { readonly at: Fraction } | null = null;
    for (let token of content.trim().split(/\s+/).filter(Boolean)) {
      if (token.startsWith('3[')) {
        tuplet = { at };
        token = token.slice(2);
      }
      const closes = token.endsWith(']');
      if (closes) token = token.slice(0, -1);
      const slurStart = token.startsWith('(');
      if (slurStart) token = token.slice(1);
      const slurEnd = token.endsWith(')');
      if (slurEnd) token = token.slice(0, -1);
      const tie = token.endsWith('~');
      if (tie) token = token.slice(0, -1);
      const [what, how] = token.split(':');
      const base = how.replaceAll('.', '');
      const dots = how.length - base.length;
      let length = fraction(2 ** (dots + 1) - 1, BASES[base] * 2 ** dots);
      if (tuplet !== null) length = fraction(length[0] * 2, length[1] * 3);
      let note: NoteEvent | null = null;
      if (tied !== null) {
        note = { ...events[tied], length: add(events[tied].length, length) };
        events[tied] = note;
      } else if (what !== 'r') {
        note = { id: id(), staff, voice, at, length, pitches: what.split('.').map(pitch), velocity: 80 };
        events.push(note);
      }
      tied = tie && note !== null ? events.indexOf(note) : null;
      if (slurStart && note !== null) open.push(note.id);
      const from = slurEnd ? open.pop() : undefined;
      if (from !== undefined && note !== null) slurs.push({ id: id(), from, to: note.id });
      at = add(at, length);
      if (closes && tuplet !== null) {
        const span = add(at, fraction(-tuplet.at[0], tuplet.at[1]));
        tuplets.push({ id: id(), staff, voice, at: tuplet.at, length: span, actual: 3, normal: 2 });
        tuplet = null;
      }
    }
    const end = add(starts[bar], lengths[bar]);
    if (content.trim() !== '' && (at[0] !== end[0] || at[1] !== end[1])) throw new Error(`Bar ${bar + 1} of "${text}" does not add up`);
  });
  return { events, tuplets, slurs };
}

const byId = <T extends { readonly id: string }>(list: readonly T[]): Record<string, T> => Object.fromEntries(list.map((r) => [r.id, r]));

export function songOf(spec: SongSpec): Song {
  let next = 0;
  const id = () => `n${++next}`;
  const bars = Math.max(...spec.tracks.flatMap((t) => t.staves.flatMap((s) => s.voices.map((v) => v.split('|').length))));
  const times = Array.from({ length: bars }, (_, i) => spec.times?.[i] ?? spec.times?.at(-1) ?? ([4, 4] as const));
  const lengths = times.map(([beats, unit]) => fraction(beats, unit));
  const starts = lengths.map((_, i) => lengths.slice(0, i).reduce((sum, length) => add(sum, length), ZERO));
  const keys = Array.from({ length: bars }, (_, i) => spec.keys?.[i] ?? spec.keys?.at(-1) ?? 0);
  const changes = <T>(list: readonly T[], same: (a: T, b: T) => boolean) =>
    list.map((value, bar) => ({ value, bar })).filter((m, i) => i === 0 || !same(m.value, list[i - 1]));

  const tracks = spec.tracks.map((track, order): Track => {
    const parsed = track.staves.flatMap((staff, s) => staff.voices.map((text, v) => parseVoice(text, s, v, starts, lengths, id)));
    const clip = {
      id: `c${order}`,
      length: null,
      events: byId(parsed.flatMap((p) => p.events)),
      tuplets: byId(parsed.flatMap((p) => p.tuplets)),
      slurs: byId(parsed.flatMap((p) => p.slurs)),
    };
    return {
      id: `t${order}`,
      order,
      name: track.name ?? `Track ${order + 1}`,
      instrument: 'piano',
      clefs: track.staves.map((s) => s.clef),
      transpose: track.transpose ?? 0,
      volume: 1,
      pan: 0,
      mute: false,
      solo: false,
      effects: NO_EFFECTS,
      automation: NO_AUTOMATION,
      synth: null,
      tab: track.tab ?? null,
      clips: { [clip.id]: clip },
      placements: { p: { id: 'p', clip: clip.id, at: ZERO } },
    };
  });

  return {
    ...emptySong(bars),
    meters: changes(times, (a, b) => a[0] === b[0] && a[1] === b[1]).map(({ value: [beats, unit], bar }) => ({ bar, beats, unit })),
    keys: changes(keys, (a, b) => a === b).map(({ value, bar }) => ({ bar, fifths: value, mode: 'major' as const })),
    tracks: byId(tracks),
  };
}

const one = (clef: Clef, ...voices: string[]): TrackSpec => ({ staves: [{ clef, voices }] });
const piano = (upper: readonly string[], lower: readonly string[]): TrackSpec => ({
  staves: [
    { clef: 'treble', voices: upper },
    { clef: 'bass', voices: lower },
  ],
});

export interface Fixture {
  readonly name: string;
  readonly song: SongSpec;
  /** A narrow width forces line breaks. */
  readonly width?: number;
}

/** The hard cases of spike S2, within the first notation set (PRD D16). */
export const FIXTURES: readonly Fixture[] = [
  { name: 'chords with seconds', song: { tracks: [one('treble', 'C4.D4:q D4.E4.F4:q B4.C5:q F5.G5.A5:q | C4.D4.E4.F4:h G4.A4.C5.D5:h')] } },
  { name: 'seconds with accidentals', song: { tracks: [one('treble', 'C#4.Db4:q F#4.G#4:q Bb4.C#5:q Eb5.E5.F#5:q | Abb4.Bbb4:h C##5.D##5:h')] } },
  { name: 'dense accidental chords', song: { tracks: [one('treble', 'C#4.E#4.G#4.B#4:q Db4.F4.Ab4.Cb5:q F#4.A#4.C#5.E#5.G#5:q Bb3.Db4.Fb4.Ab4.C5:q')] } },
  { name: 'dense accidental run', song: { tracks: [one('treble', 'C#5:16 C5:16 B4:16 Bb4:16 A4:16 Ab4:16 G#4:16 G4:16 F##4:16 F#4:16 F4:16 E#4:16 Eb4:16 Ebb4:16 D#4:16 D4:16')] } },
  { name: 'two voices unison and second', song: { tracks: [one('treble', 'E5:q D5:q C5:q B4:q | A4:h G4:h', 'E5:q C5:q B4:q B4:q | G4:h G4:h')] } },
  { name: 'two voices crossing', song: { tracks: [one('treble', 'C4:8 D4:8 E4:8 F4:8 A4:q. G4:8 | F#4.A4:h r:h', 'A4:8 G4:8 F4:8 E4:8 C#4:q. D4:8 | G4.Bb4:q r:q E4:h')] } },
  { name: 'two voices with accidentals and dots', song: { tracks: [one('treble', 'F#5:q. G#5:8 Bb4:q. Cb5:8 r:h', 'C#5:q. D#5:8 F4.Ab4:q. E4:8 r:h')], times: [[6, 4]] } },
  { name: 'triplets with rests', song: { tracks: [one('treble', '3[r:8 C5:8 D5:8] 3[E5:8 r:8 G5:8] 3[r:8 r:8 A4:8] 3[B4:q C5:q D5:q] | 3[r:q r:q C5:q] 3[C#5.E5:h D5:h r:h]')], times: [[5, 4], [6, 4]] } },
  { name: 'triplet sixteenths beamed', song: { tracks: [one('treble', '3[C5:16 r:16 E5:16] 3[F5:16 G5:16 A5:16] 3[r:16 B4:16 C#5:16] 3[D5:16 C5:16 r:16] C5:h')] } },
  { name: 'beams across beats', song: { tracks: [one('treble', 'C4:8 E4:8 A5:8 C6:8 B3:8 F4:16 G4:16 r:8 D5:8 | C5:16 r:16 E5:8 G4:8. A4:16 D6:8 D4:8 F5:8 F3:8')] } },
  { name: 'thirty-seconds and dots', song: { tracks: [one('treble', 'C5:32 D5:32 E5:32 F5:32 G5:32 A5:32 B5:32 C6:32 A4:8. A4:16 B4:8.. C5:32 G#4:q')] } },
  { name: 'high ledger lines', song: { tracks: [one('treble', 'A5.C6.E6:q F6:8 G#6:8 C7.E7:q Bb5.D6.F#6:q | E6.F6:h C6.C7:h')] } },
  { name: 'low ledger lines', song: { tracks: [one('bass', 'C2.E2:q D1:8 Eb1:8 A1.B1:q F#1.C2.E2:q | C1:h Bbb1.C2.D#2:h')] } },
  { name: 'ties over a line break', width: 380, song: { tracks: [one('treble', 'C5:h E4.G4:h~ | E4.G4:h A4:h~ | A4:w~ | A4:q r:q F#5:h~ | F#5:w')] } },
  { name: 'slurs over notes and a line break', width: 380, song: { tracks: [one('treble', '(C5:8 D5:8 E5:8 F5:8) (G5:q E4:q) | (C4:q E4:q G4:q C5:q | E5:q G5:q C6:q A5:q) | (B3:8 A5:8 C4:8 G5:8 D4:8 F5:8 E4:8 E5:8)')] } },
  { name: 'grand staff dense', song: { tracks: [piano(
    ['E4.G4.C5:8 D5:8 C#5.E5:16 F5:16 r:8 3[G5:8 A5:8 B5:8] C6:q | F#4.G#4.C#5:h Bb4.C5.Eb5:h'],
    ['C2.C3:q G3.B3:q 3[F3:8 E3:8 D3:8] C3.E3.G3.Bb3:q | D2:16 A2:16 D3:16 F#3:16 A3:8 D4:8 Db3.Eb3:h'],
  )] } },
  { name: 'percussion two voices', song: { tracks: [one('percussion',
    'k42:8 k42:8 k42.k38:8 k42:8 k42:16 k42:16 k42:8 k42.k47:8 k49:8 | 3[k42:8 k42:8 k42:8] k42.k38:q k47:16 k47:16 k45:16 k45:16 k49:q',
    'k36:q r:q k36:8 k36:8 r:q | k36:q k36:q r:q k36:q',
  )] } },
  { name: 'every clef', song: { tracks: [one('treble', 'C5:q E5:q G4:h'), one('alto', 'C4:q E4:q G3:h'), one('tenor', 'A3:q C4:q E3:h'), one('bass', 'C3:q E3:q G2:h')] } },
  { name: 'key changes with naturals', song: { keys: [4, -4, 0, -5], tracks: [piano(
    ['F#5:q F5:q F#5:q G#4.B4:q | Ab4:q A4:q Bb4.Db5:h | C5:w | Db5.F5.Ab5:h G4:h'],
    ['E2:h B2:h | Ab2.C3:w | C3.E3.G3:w | Db2.Db3:w'],
  )] } },
  { name: 'time changes across tracks', width: 700, song: { keys: [1, -1], times: [[4, 4], [3, 4], [6, 8], [2, 4]], tracks: [
    one('treble', 'G5:8 F#5:8 E5:q D5:q C5:q | A4:q Bb4:q B4:q | C5:8 D5:8 E5:8 F5:8 G5:8 A5:8 | F5:h'),
    one('bass', 'G2:w | F2:h. | F3:q. C3:q. | F2.A2.C3:h'),
    { ...one('treble', 'E4:w | C4:h. | A4:h. | D4:h'), transpose: -2, name: 'Clarinet' },
  ] } },
];
