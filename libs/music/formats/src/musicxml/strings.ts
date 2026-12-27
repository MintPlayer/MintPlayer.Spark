import type { BendPoint, Fretted, Technique, Track, TrackTab } from '@mintplayer/music-model';
import { cleanTechnique, fingeringOf, fromMidi, GUITAR, MAX_BEND, MAX_BEND_POINTS, MAX_FRET, MAX_STRINGS, toMidi, TUNINGS } from '@mintplayer/music-model';
import type { FlatTrack } from '../flatten';
import { isFretted } from '../instruments';
import type { ScoreMeasure, ScoreNote } from '../assemble';
import { ticksOf } from '../ticks';
import type { XmlElement } from './xml';
import { child, children, numberOf, textOf } from './xml';

// Strings, frets and playing techniques in MusicXML, both ways (docs/mintbeats_PRD.md D71).

const STEPS = 'CDEFGAB';

/** What a part says about its strings, before its notes are read. */
export interface PartStrings {
  /** Which staff is a tab, from 0. */
  readonly tabStaff: number | null;
  readonly tab: TrackTab;
}

/** Null for a part without frets: a violin has strings too, and numbers for them. */
export function stringsOf(measures: readonly XmlElement[], program: number, staves: number): PartStrings | null {
  let tabStaff: number | null = null;
  let tuning: readonly number[] | undefined;
  let capo = 0;
  let hasFrets = false;
  let hasStrings = false;
  for (const measure of measures) {
    for (const item of measure.children) {
      if (item.name === 'attributes') {
        for (const clef of children(item, 'clef')) if (textOf(clef, 'sign') === 'TAB') tabStaff ??= Math.max(0, Number(clef.attributes['number'] ?? 1) - 1);
        for (const details of children(item, 'staff-details')) {
          const strings = children(details, 'staff-tuning')
            .map((t) => ({
              line: Number(t.attributes['line']),
              key: toMidi({ step: STEPS.indexOf(textOf(t, 'tuning-step') ?? '-'), alter: Math.round(numberOf(t, 'tuning-alter') ?? 0), octave: numberOf(t, 'tuning-octave') ?? -9 }),
            }))
            .sort((a, b) => a.line - b.line)
            .map((s) => s.key);
          if (tuning === undefined && strings.length > 0 && strings.length <= MAX_STRINGS && strings.every((k) => Number.isInteger(k) && k >= 0 && k <= 127)) tuning = strings;
          capo = Math.min(MAX_FRET, Math.max(capo, Math.round(numberOf(details, 'capo') ?? 0)));
        }
      } else if (item.name === 'note') {
        for (const notations of children(item, 'notations')) {
          for (const technical of children(notations, 'technical')) {
            hasFrets ||= child(technical, 'fret') !== undefined;
            hasStrings ||= child(technical, 'string') !== undefined;
          }
        }
      }
    }
  }
  if (tabStaff === null && tuning === undefined && !hasFrets && !(hasStrings && isFretted(program))) return null;
  // Strings are for one staff, with or without a tab that says the same again.
  if (staves > 2 || (staves === 2 && tabStaff !== 1)) return null;
  const view = tabStaff !== null ? (staves === 1 ? 'tab' : 'both') : tuning !== undefined ? 'staff' : 'both';
  return { tabStaff, tab: { tuning: tuning ?? (program >= 32 && program < 40 ? TUNINGS['bass'] : GUITAR), capo, view } };
}

export interface NoteStrings {
  readonly string?: number;
  readonly technique?: Technique;
  /** The notations that are kept as a whole. */
  readonly kept: ReadonlySet<XmlElement>;
}

const KEPT_TECHNICAL = new Set(['string', 'fret', 'hammer-on', 'pull-off', 'bend']);
const SLIDES: Readonly<Record<string, Technique>> = { scoop: { slideIn: 'below' }, plop: { slideIn: 'above' }, falloff: { slideOut: 'down' }, doit: { slideOut: 'up' } };
const WIDE = 'wide vibrato';

export function stringsOfNote(note: XmlElement, notations: readonly XmlElement[]): NoteStrings {
  const kept = new Set<XmlElement>();
  let technique: Technique = {};
  let string: number | undefined;
  const isLegato = notations.some((n) => n.name === 'slur' && n.attributes['type'] === 'start');
  for (const notation of notations) {
    if (notation.name === 'technical') {
      if (notation.children.every((c) => KEPT_TECHNICAL.has(c.name))) kept.add(notation);
      const number = numberOf(notation, 'string');
      if (number !== undefined && Number.isInteger(number) && number >= 1 && number <= MAX_STRINGS) string = number;
      if (notation.children.some((c) => (c.name === 'hammer-on' || c.name === 'pull-off') && c.attributes['type'] === 'start')) technique = { ...technique, link: 'hammer' };
      const bend = readBend(children(notation, 'bend'));
      if (bend !== undefined) technique = { ...technique, bend };
    } else if (notation.name === 'slide' || notation.name === 'glissando') {
      kept.add(notation);
      if (notation.attributes['type'] === 'start') technique = { ...technique, link: isLegato || /^sl/i.test(notation.text) ? 'slide' : 'shift' };
    } else if (notation.name === 'articulations') {
      if (notation.children.every((c) => SLIDES[c.name] !== undefined)) kept.add(notation);
      for (const mark of notation.children) technique = { ...technique, ...SLIDES[mark.name] };
    } else if (notation.name === 'ornaments') {
      const waves = notation.children.filter((c) => c.name === 'wavy-line');
      const isWide = notation.children.some((c) => c.name === 'other-ornament' && c.text === WIDE);
      if (waves.length + Number(isWide) === notation.children.length) kept.add(notation);
      if (waves.some((w) => w.attributes['type'] !== 'stop')) technique = { ...technique, vibrato: isWide ? 'wide' : 'slight' };
    }
  }
  if (children(note, 'play').some((p) => textOf(p, 'mute') === 'palm')) technique = { ...technique, mute: true };
  const clean = cleanTechnique(technique);
  return { ...(string !== undefined && { string }), ...(clean !== undefined && { technique: clean }), kept };
}

/** Each bend says where it goes to; a release how far down, as a number below zero, or 0 for all the way. */
function readBend(bends: readonly XmlElement[]): readonly BendPoint[] | undefined {
  if (bends.length === 0) return undefined;
  const isEarly = child(bends[0], 'pre-bend') !== undefined;
  const heights = bends.map((b) => numberOf(b, 'bend-alter') ?? 0);
  const clamp = (value: number, high: number): number => Math.min(high, Math.max(0, value));
  let level = isEarly ? clamp(heights[0], MAX_BEND) : 0;
  const points: BendPoint[] = [{ at: 0, semitones: level }];
  const moves = bends.slice(isEarly ? 1 : 0);
  moves.forEach((bend, i) => {
    const amount = heights[i + bends.length - moves.length];
    const before = points[points.length - 1].at;
    const percent = (name: string): number | undefined => (bend.attributes[name] === undefined || !Number.isFinite(Number(bend.attributes[name])) ? undefined : clamp(Number(bend.attributes[name]) / 100, 1));
    const from = percent('first-beat');
    if (from !== undefined && from > before) points.push({ at: from, semitones: level });
    const isDown = child(bend, 'release') !== undefined || amount < 0;
    level = clamp(isDown ? (amount === 0 ? 0 : level - Math.abs(amount)) : amount > level ? amount : level + amount, MAX_BEND);
    points.push({ at: Math.max(from ?? before, percent('last-beat') ?? (i + 1) / moves.length), semitones: level });
  });
  return points.slice(0, MAX_BEND_POINTS);
}

/** Of a part with a staff and a tab that says the same: the notes of the staff, with what only the tab says about them. */
export function withoutTab(measure: ScoreMeasure, tabStaff: number): ScoreMeasure {
  const nameOf = (n: ScoreNote): string => `${n.at}/${toMidi(n.pitch)}`;
  const onTab = new Map(measure.notes.filter((n) => n.staff === tabStaff).map((n) => [nameOf(n), n.pitch]));
  return {
    ...measure,
    notes: measure.notes
      .filter((n) => n.staff !== tabStaff)
      .map((note) => {
        const other = onTab.get(nameOf(note));
        if (other === undefined) return note;
        const string = note.pitch.string ?? other.string;
        const technique = note.pitch.technique ?? other.technique;
        return { ...note, pitch: { ...note.pitch, ...(string !== undefined && { string }), ...(technique !== undefined && { technique }) } };
      }),
    tuplets: measure.tuplets.filter((t) => t.staff !== tabStaff),
  };
}

const round = (value: number): number => Math.round(value * 100) / 100;

function bendXml(points: readonly BendPoint[]): string {
  const xml: string[] = [];
  if (points[0].semitones > 0) xml.push(`<bend><bend-alter>${round(points[0].semitones)}</bend-alter><pre-bend/></bend>`);
  for (const [i, { at, semitones }] of points.entries()) {
    const before = points[i - 1];
    if (before === undefined || before.semitones === semitones) continue;
    const isDown = semitones < before.semitones;
    const amount = isDown ? semitones - before.semitones : semitones;
    xml.push(`<bend first-beat="${round(before.at * 100)}" last-beat="${round(at * 100)}"><bend-alter>${round(amount)}</bend-alter>${isDown ? '<release/>' : ''}</bend>`);
  }
  return xml.join('');
}

export interface NoteXml {
  /** What goes in <notations>. */
  readonly notations: string;
  /** What goes at the end of the note. */
  readonly play: string;
}

export type StringsXml = (event: string, index: number, piece: { readonly tieFrom: boolean; readonly tieTo: boolean }) => NoteXml;

const NONE: NoteXml = { notations: '', play: '' };

/** Writes the strings and techniques of the notes of a track. */
export function stringsXmlOf(track: Track, flat: FlatTrack): StringsXml {
  const { tab } = track;
  if (tab === null || track.clefs.length !== 1) return () => NONE;
  const places = new Map<string, readonly (Fretted | null)[]>();
  for (const placement of Object.values(track.placements)) {
    const clip = track.clips[placement.clip];
    if (clip === undefined) continue;
    for (const [event, frets] of fingeringOf(clip, tab)) places.set(`${placement.id}/${event}`, frets);
  }
  const techniques = new Map(flat.events.map((e) => [e.id, e.pitches.map((p) => p.technique)]));
  // Where a hammer-on or a slide arrives.
  const starting = new Map<number, (typeof flat.events)[number][]>();
  for (const event of flat.events) starting.set(ticksOf(event.at), [...(starting.get(ticksOf(event.at)) ?? []), event]);
  const starts = new Map<string, string>();
  const stops = new Map<string, string>();
  for (const event of flat.events) {
    event.pitches.forEach((pitch, i) => {
      const link = pitch.technique?.link;
      const from = places.get(event.id)?.[i];
      if (link === undefined || from == null) return;
      for (const other of starting.get(ticksOf(event.at) + ticksOf(event.length)) ?? []) {
        const index = (places.get(other.id) ?? []).findIndex((p) => p?.string === from.string);
        if (index < 0) continue;
        const isUp = (places.get(other.id)?.[index]?.fret ?? 0) >= from.fret;
        const [name, text] = link === 'hammer' ? (isUp ? ['hammer-on', 'H'] : ['pull-off', 'P']) : ['slide', link === 'slide' ? 'sl.' : ''];
        const number = ` number="${((from.string - 1) % 6) + 1}"`;
        starts.set(`${event.id}#${i}`, `<${name} type="start"${number}>${text}</${name}>`);
        stops.set(`${other.id}#${index}`, `<${name} type="stop"${number}/>`);
        return;
      }
    });
  }
  return (event, index, { tieFrom, tieTo }) => {
    const place = places.get(event)?.[index];
    if (place == null) return NONE;
    const technique = techniques.get(event)?.[index];
    const marks = [tieFrom ? undefined : stops.get(`${event}#${index}`), tieTo ? undefined : starts.get(`${event}#${index}`)].filter((m) => m !== undefined);
    const slides = marks.filter((m) => m.startsWith('<slide')).join('');
    const technical = `${marks.filter((m) => !m.startsWith('<slide')).join('')}<string>${place.string}</string><fret>${place.fret}</fret>${!tieFrom && technique?.bend !== undefined ? bendXml(technique.bend) : ''}`;
    const ways = [
      !tieFrom && technique?.slideIn !== undefined ? (technique.slideIn === 'below' ? '<scoop/>' : '<plop/>') : '',
      !tieTo && technique?.slideOut !== undefined ? (technique.slideOut === 'down' ? '<falloff/>' : '<doit/>') : '',
    ].join('');
    const wave = tieFrom || technique?.vibrato === undefined ? '' : `<ornaments><wavy-line type="start"/><wavy-line type="stop"/>${technique.vibrato === 'wide' ? `<other-ornament>${WIDE}</other-ornament>` : ''}</ornaments>`;
    return {
      notations: `${slides}${wave}<technical>${technical}</technical>${ways === '' ? '' : `<articulations>${ways}</articulations>`}`,
      play: technique?.mute === true ? '<play><mute>palm</mute></play>' : '',
    };
  };
}

/** The strings in <staff-details>. */
export function tuningXml(tab: TrackTab, staff: number | null, lines: number): string {
  const strings = tab.tuning.map((key, i) => {
    const { step, alter, octave } = fromMidi(key);
    return `<staff-tuning line="${i + 1}"><tuning-step>${STEPS[step]}</tuning-step>${alter === 0 ? '' : `<tuning-alter>${alter}</tuning-alter>`}<tuning-octave>${octave}</tuning-octave></staff-tuning>`;
  });
  return `<staff-details${staff === null ? '' : ` number="${staff}"`}><staff-lines>${lines}</staff-lines>${strings.join('')}${tab.capo > 0 ? `<capo>${tab.capo}</capo>` : ''}</staff-details>`;
}
