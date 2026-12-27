import type { Fragment, Key, Meter, NoteEvent, Pitch, Tuplet, Written } from '@mintplayer/music-model';
import { keyAlter, toMidi, writeBar } from '@mintplayer/music-model';
import { eventsPerBar } from '../flatten';
import { fromTicks, meterTicks, ticksOf, WHOLE } from '../ticks';

// A selection as ABC text for other programs (PRD D26). Null when ABC cannot say it as it is: then only our own form is put on the clipboard.

const MAJOR = ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
const MINOR = ['Abm', 'Ebm', 'Bbm', 'Fm', 'Cm', 'Gm', 'Dm', 'Am', 'Em', 'Bm', 'F#m', 'C#m', 'G#m', 'D#m', 'A#m'];
const ACCIDENTALS: Readonly<Record<number, string>> = { [-2]: '__', [-1]: '_', 0: '=', 1: '^', 2: '^^' };

export interface AbcOptions {
  readonly meter?: Pick<Meter, 'beats' | 'unit'>;
  readonly key?: Pick<Key, 'fifths' | 'mode'>;
}

/** The value of a piece as written, in ticks: a triplet eighth is an eighth. */
const writtenTicks = (piece: Written): number => (WHOLE / piece.value) * (2 - 1 / 2 ** piece.dots);

/** A length in eighths, which is the unit of the text. */
function lengthText(ticks: number): string {
  let [n, d] = [ticks, WHOLE / 8];
  let [a, b] = [n, d];
  while (b !== 0) [a, b] = [b, a % b];
  [n, d] = [n / a, d / a];
  return d === 1 ? (n === 1 ? '' : `${n}`) : `${n === 1 ? '' : n}/${d}`;
}

function pitchText(pitch: Pitch, fifths: number, bar: Map<string, number>): string {
  const name = `${pitch.step}/${pitch.octave}`;
  const usual = bar.get(name) ?? keyAlter(pitch.step, fifths);
  bar.set(name, pitch.alter);
  const accidental = pitch.alter === usual ? '' : ACCIDENTALS[pitch.alter];
  const letter = 'CDEFGAB'[pitch.step];
  const octave = pitch.octave >= 5 ? letter.toLowerCase() + "'".repeat(pitch.octave - 5) : letter + ','.repeat(4 - pitch.octave);
  return accidental + octave;
}

interface Line {
  readonly staff: number;
  readonly voice: number;
  readonly events: readonly NoteEvent[];
  readonly tuplets: readonly Tuplet[];
}

function lineText(line: Line, fragment: Fragment, bars: number, meter: Meter, fifths: number): readonly string[] | null {
  const length = meterTicks(meter);
  const grid = Array.from({ length: bars }, (_, i) => ({ at: i * length, length, meter }));
  const perBar = eventsPerBar(line.events, grid);
  const starts = new Set<string>();
  const stops = new Set<string>();
  const slurs = new Map<string, number>();
  for (const slur of fragment.slurs) {
    if (!line.events.some((e) => e.id === slur.from) || !line.events.some((e) => e.id === slur.to)) continue;
    starts.add(slur.from);
    stops.add(slur.to);
    slurs.set(`(${slur.from}`, (slurs.get(`(${slur.from}`) ?? 0) + 1);
    slurs.set(`)${slur.to}`, (slurs.get(`)${slur.to}`) ?? 0) + 1);
  }

  /** How much of each note has been written. */
  const written = new Map<string, number>();
  const texts: string[] = [];
  /** The notes that are written, each tied piece on its own: every one of them takes a syllable. */
  const heads: (NoteEvent | null)[] = [];
  const lastNote = line.events.reduce((end, e) => Math.max(end, ticksOf(e.at) + ticksOf(e.length)), 0);
  for (let i = 0; i < bars; i++) {
    const pieces = writeBar(perBar[i], line.tuplets, fromTicks(i * length), meter, 0);
    const inBar = new Map<string, number>();
    let text = '';
    for (const [n, piece] of pieces.entries()) {
      const ticks = writtenTicks(piece);
      const { tuplet, event } = piece;
      const sounds = tuplet === null ? ticks : (ticks * tuplet.normal) / tuplet.actual;
      // A rest that fills a bar has the bar's length, whatever its value says.
      if (!piece.wholeBar && Math.abs(ticksOf(piece.length) - sounds) > 0.001) return null;
      // Rests after the last note are not written, unless a tuplet counts them.
      if (event === null && tuplet === null && i * length + ticksOf(piece.at) >= lastNote) continue;
      if (tuplet !== null && pieces[n - 1]?.tuplet !== tuplet) {
        const count = pieces.filter((p) => p.tuplet === tuplet).length;
        text += `(${tuplet.actual}:${tuplet.normal}:${count}`;
      }
      if (event === null) {
        text += `z${lengthText(piece.wholeBar ? length : ticks)}`;
      } else {
        written.set(event.id, (written.get(event.id) ?? 0) + ticksOf(piece.length));
        const pitches = event.pitches.map((p) => pitchText(p, fifths, inBar));
        if (starts.has(event.id) && !piece.tieFrom) text += '('.repeat(slurs.get(`(${event.id}`) ?? 0);
        text += `${pitches.length > 1 ? `[${pitches.join('')}]` : pitches[0]}${lengthText(ticks)}`;
        if (piece.tieTo) text += '-';
        heads.push(piece.tieFrom ? null : event);
        if (stops.has(event.id) && !piece.tieTo) text += ')'.repeat(slurs.get(`)${event.id}`) ?? 0);
      }
      text += ' ';
    }
    texts.push(text.trim());
  }
  // A note that was left out or cut short, as two that overlap in one voice would be, makes the text untrue.
  if (line.events.some((e) => written.get(e.id) !== ticksOf(e.length))) return null;
  return [`${texts.join(' | ')} |`, ...wordLines(heads)];
}

/** The `w:` lines under a line of notes, one for each verse. */
function wordLines(heads: readonly (NoteEvent | null)[]): readonly string[] {
  const verses = Math.max(0, ...heads.flatMap((event) => event?.lyrics?.map((s) => s.verse) ?? []));
  return Array.from({ length: verses }, (_, i) => {
    let text = 'w:';
    let isHeld = false;
    for (const event of heads) {
      const syllable = event?.lyrics?.find((s) => s.verse === i + 1);
      if (syllable === undefined) {
        text += isHeld ? '_' : ' *';
        continue;
      }
      isHeld = syllable.extend === true;
      const word = syllable.text.replace(/[-_*|\\%~]/g, (c) => `\\${c}`).replaceAll(' ', '~');
      text += ` ${word}${syllable.hyphen === true ? '-' : ''}`;
    }
    return text;
  });
}

export function writeAbc(fragment: Fragment, options: AbcOptions = {}): string | null {
  const meter: Meter = { bar: 0, beats: options.meter?.beats ?? 4, unit: options.meter?.unit ?? 4 };
  const { fifths, mode } = options.key ?? { fifths: 0, mode: 'major' as const };
  if (fragment.events.length === 0) return null;
  // Only times that are a whole number of ticks can be checked for truth.
  const exact = (r: { readonly at: readonly [number, number]; readonly length: readonly [number, number] }) =>
    WHOLE % r.at[1] === 0 && WHOLE % r.length[1] === 0;
  if (!fragment.events.every(exact) || !fragment.tuplets.every(exact)) return null;

  const end = fragment.events.reduce((last, e) => Math.max(last, ticksOf(e.at) + ticksOf(e.length)), 0);
  const bars = Math.max(1, Math.ceil(end / meterTicks(meter)));
  if (bars > 1000) return null;

  const names = [...new Set(fragment.events.map((e) => `${e.staff}:${e.voice}`))].sort();
  const lines = names.map((name): Line => {
    const [staff, voice] = name.split(':').map(Number);
    const mine = (r: { readonly staff: number; readonly voice: number }) => r.staff === staff && r.voice === voice;
    return {
      staff,
      voice,
      events: fragment.events.filter(mine).sort((a, b) => ticksOf(a.at) - ticksOf(b.at)),
      tuplets: fragment.tuplets.filter(mine),
    };
  });
  const bodies = lines.map((line) => lineText(line, fragment, bars, meter, fifths));
  if (bodies.some((body) => body === null)) return null;

  const header = ['X:1', `M:${meter.beats}/${meter.unit}`, 'L:1/8'];
  const staffs = [...new Set(lines.map((l) => l.staff))];
  if (lines.length > 1) {
    // Round brackets put voices on one staff, curly ones join the staffs of one instrument.
    const groups = staffs.map((staff) => {
      const voices = lines.flatMap((l, i) => (l.staff === staff ? [i + 1] : []));
      return voices.length > 1 ? `(${voices.join(' ')})` : `${voices[0]}`;
    });
    header.push(`%%score ${staffs.length > 1 ? `{${groups.join(' ')}}` : groups.join(' ')}`);
  }
  lines.forEach((line, i) => {
    const keys = fragment.events.filter((e) => e.staff === line.staff).flatMap((e) => e.pitches.map(toMidi));
    const clef = keys.reduce((sum, k) => sum + k, 0) / keys.length < 57 ? 'bass' : 'treble';
    header.push(`V:${i + 1} clef=${clef}`);
  });
  header.push(`K:${(mode === 'minor' ? MINOR : MAJOR)[fifths + 7] ?? 'C'}`);
  return [...header, ...bodies.flatMap((body, i) => [`V:${i + 1}`, ...(body ?? [])])].join('\n') + '\n';
}
