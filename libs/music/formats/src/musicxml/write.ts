import type { Clef, Key, Meter, Pitch, Repeat, Song, Track, Written } from '@mintplayer/music-model';
import { keyAt, NO_AUTOMATION, NO_EFFECTS, toMidi, tracksOf, writeBar } from '@mintplayer/music-model';
import type { Bar, FlatTrack } from '../flatten';
import { barsOf, eventsPerBar, flatten } from '../flatten';
import { channelsOf, soundOf } from '../instruments';
import { shift, shiftFifths, stepsOf } from '../intervals';
import type { Metadata, Report } from '../report';
import { Tally } from '../report';
import { fromTicks, meterOfLength, meterTicks, ticksOf, WHOLE } from '../ticks';
import { placeOfDrum } from './drums';
import type { StringsXml } from './strings';
import { stringsXmlOf, tuningXml } from './strings';

// MusicXML 4.0 of a whole song, as the staff shows it: the values, ties and rests that writeBar works out, and repeats written as repeats.

const escape = (text: string): string =>
  // Control characters are not allowed in XML at all.
  text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

const tag = (name: string, body: string | number | undefined, attributes = ''): string =>
  body === undefined || body === '' ? '' : `<${name}${attributes}>${body}</${name}>`;

const CLEFS: Readonly<Record<Clef, readonly [string, number | undefined]>> = {
  treble: ['G', 2],
  bass: ['F', 4],
  alto: ['C', 3],
  tenor: ['C', 4],
  percussion: ['percussion', undefined],
};

const TYPES: Readonly<Record<number, string>> = { 1: 'whole', 2: 'half', 4: 'quarter', 8: 'eighth', 16: '16th', 32: '32nd', 64: '64th' };

const STEPS = 'CDEFGAB';

/** A first bar that is shorter than the second is a pickup: the file says so, and gives it the meter of what follows. */
export function isPickup(song: Song): boolean {
  const [first, second] = song.meters;
  if (first === undefined || second === undefined || second.bar !== 1) return false;
  const usual = meterOfLength(meterTicks(first));
  return meterTicks(first) < meterTicks(second) && usual.beats === first.beats && usual.unit === first.unit;
}

function barlines(repeats: readonly Repeat[], bar: number): { readonly left: string; readonly right: string } {
  let forward = '';
  let start = '';
  let stop = '';
  let backward = '';
  for (const repeat of repeats) {
    if (bar < repeat.from || bar >= repeat.to) continue;
    if (bar === repeat.from) forward = '<repeat direction="forward"/>';
    const times = repeat.times === 2 ? '' : ` times="${repeat.times}"`;
    for (const ending of repeat.endings) {
      const number = ` number="${ending.passes.join(',')}"`;
      if (bar === ending.from) start = `<ending${number} type="start"/>`;
      if (bar !== ending.to - 1) continue;
      // Every ending but that of the last pass goes back to the start.
      const back = !ending.passes.includes(repeat.times);
      stop = `<ending${number} type="${back ? 'stop' : 'discontinue'}"/>`;
      if (back) backward = `<repeat direction="backward"${times}/>`;
    }
    const without = repeat.endings.every((e) => e.passes.includes(repeat.times));
    if (without && bar === repeat.to - 1) backward = `<repeat direction="backward"${times}/>`;
  }
  return {
    left: forward || start ? `<barline location="left">${start}${forward}</barline>` : '',
    right: stop || backward ? `<barline location="right">${stop}${backward}</barline>` : '',
  };
}

interface Part {
  readonly id: string;
  readonly track: Track;
  readonly flat: FlatTrack;
  readonly drums: boolean;
  readonly channel: number;
  /** The drum keys that the track uses. */
  readonly keys: readonly number[];
  /** The staves of the part. A tab under a staff has the notes of that staff again. */
  readonly rows: readonly { readonly staff: number; readonly isTab: boolean }[];
  readonly strings: StringsXml;
}

function rowsOf({ tab, clefs }: Track): Part['rows'] {
  const isFretted = tab !== null && clefs.length === 1 && clefs[0] !== 'percussion';
  if (isFretted && tab.view !== 'staff') return [...(tab.view === 'both' ? [{ staff: 0, isTab: false }] : []), { staff: 0, isTab: true }];
  return clefs.map((_, staff) => ({ staff, isTab: false }));
}

function partList(parts: readonly Part[]): string {
  return parts
    .map(({ id, track, drums, channel, keys }) => {
      const instruments = drums && keys.length > 0 ? keys.map((key) => [`${id}-I${key + 1}`, key] as const) : [[`${id}-I1`, null] as const];
      const names = instruments.map(([instrument]) => `<score-instrument id="${instrument}">${tag('instrument-name', escape(track.name) || id)}</score-instrument>`);
      const midi = instruments.map(
        ([instrument, key]) =>
          `<midi-instrument id="${instrument}">${tag('midi-channel', channel + 1)}${tag('midi-program', soundOf(track.instrument).program + 1)}` +
          `${key === null ? '' : tag('midi-unpitched', key + 1)}${tag('volume', Math.round(track.volume * 10_000) / 100)}` +
          `${tag('pan', Math.round(track.pan * 9000) / 100)}</midi-instrument>`,
      );
      return `<score-part id="${id}"><part-name>${escape(track.name)}</part-name>${names.join('')}${midi.join('')}</score-part>`;
    })
    .join('\n');
}

/** How a track is written: moved for a transposing instrument, or only shown an octave away. */
function transposition(part: Part): { readonly semitones: number; readonly steps: number; readonly clefOctave: number } {
  const { transpose, clefs } = part.track;
  if (part.drums || transpose === 0) return { semitones: 0, steps: 0, clefOctave: 0 };
  // Guitar and tenor: the pitches stay as they sound, and the clef says that they are written an octave away.
  if (transpose % 12 === 0 && Math.abs(transpose) <= 24 && clefs[0] !== 'percussion') return { semitones: 0, steps: 0, clefOctave: transpose / 12 };
  return { semitones: transpose, steps: stepsOf(transpose), clefOctave: 0 };
}

interface Divisions {
  /** Divisions per quarter note. */
  readonly per: number;
  readonly units: (ticks: number) => number;
}

/** The fewest divisions per quarter that make every time of the score a whole number. */
function divisionsOf(times: readonly number[]): Divisions {
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const quarter = WHOLE / 4;
  const unit = times.reduce((found, ticks) => gcd(found, ticks), quarter);
  return { per: quarter / unit, units: (ticks) => ticks / unit };
}

interface Slurred {
  /** The numbers of the slurs that start and stop at each note. */
  readonly starts: ReadonlyMap<string, readonly number[]>;
  readonly stops: ReadonlyMap<string, readonly number[]>;
}

/** Slurs that run at the same time need numbers of their own. */
function slurNumbers(flat: FlatTrack, bars: readonly Bar[]): Slurred {
  const at = new Map(flat.events.map((e) => [e.id, ticksOf(e.at)]));
  const spans = flat.slurs.flatMap((s) => {
    const [from, to] = [at.get(s.from), at.get(s.to)];
    if (from === undefined || to === undefined) return [];
    // Voices are written one after another within a bar, so a number stays taken for whole bars.
    const start = bars.findLast((b) => b.at <= from)?.at ?? 0;
    const last = bars.findLast((b) => b.at <= to);
    return [{ ...s, start, end: last === undefined ? to : last.at + last.length }];
  });
  const starts = new Map<string, number[]>();
  const stops = new Map<string, number[]>();
  const busy: number[] = [];
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    let number = busy.findIndex((end) => end <= span.start);
    if (number < 0) number = busy.length;
    busy[number] = span.end;
    const add = (map: Map<string, number[]>, id: string) => map.set(id, [...(map.get(id) ?? []), number + 1]);
    add(starts, span.from);
    add(stops, span.to);
  }
  return { starts, stops };
}

/** The words of each note. A syllable says where in its word it stands, so it has to know the one that goes before it. */
function wordsXml(flat: FlatTrack): ReadonlyMap<string, string> {
  const result = new Map<string, string>();
  const open = new Set<string>();
  for (const event of flat.events) {
    if (event.lyrics === undefined) continue;
    const xml = event.lyrics.map(({ verse, text, hyphen, extend }) => {
      const line = `${event.staff}:${event.voice}:${verse}`;
      const inside = open.has(line);
      if (hyphen === true) open.add(line);
      else open.delete(line);
      const syllabic = hyphen === true ? (inside ? 'middle' : 'begin') : inside ? 'end' : 'single';
      return `<lyric number="${verse}">${tag('syllabic', syllabic)}${tag('text', text)}${extend === true ? '<extend/>' : ''}</lyric>`;
    });
    result.set(event.id, xml.join(''));
  }
  return result;
}

interface NoteContext {
  readonly part: Part;
  readonly divisions: Divisions;
  readonly slurs: Slurred;
  readonly words: ReadonlyMap<string, string>;
  readonly staff: number;
  readonly voice: number;
  readonly interval: ReturnType<typeof transposition>;
}

/** Where a tuplet starts and stops among the pieces of a bar. */
function tupletMark(written: readonly Written[], index: number): string {
  const { tuplet } = written[index];
  if (tuplet === null) return '';
  const start = written[index - 1]?.tuplet !== tuplet ? '<tuplet type="start"/>' : '';
  const stop = written[index + 1]?.tuplet !== tuplet ? '<tuplet type="stop"/>' : '';
  return start + stop;
}

function notesXml(piece: Written, mark: string, context: NoteContext): string {
  const { part, divisions, slurs, words, staff, voice, interval } = context;
  const duration = tag('duration', divisions.units(ticksOf(piece.length)));
  const head = tag('voice', staff * 4 + voice + 1) + tag('type', TYPES[piece.value]) + '<dot/>'.repeat(piece.dots);
  const time =
    piece.tuplet === null
      ? ''
      : `<time-modification>${tag('actual-notes', piece.tuplet.actual)}${tag('normal-notes', piece.tuplet.normal)}</time-modification>`;
  const on = tag('staff', part.rows.length > 1 ? staff + 1 : undefined);
  const { event } = piece;
  if (event === null) {
    const rest = piece.wholeBar ? '<rest measure="yes"/>' : '<rest/>';
    const type = piece.wholeBar ? tag('voice', staff * 4 + voice + 1) : head;
    return `<note>${rest}${duration}${type}${time}${on}${mark ? `<notations>${mark}</notations>` : ''}</note>`;
  }

  const dynamics = ` dynamics="${Math.round((event.velocity / 90) * 10_000) / 100}"`;
  return event.pitches
    .map((sounding: Pitch, i) => {
      let pitch: string;
      let instrument = '';
      if (part.drums) {
        const key = toMidi(sounding);
        const [step, octave] = placeOfDrum(key);
        pitch = `<unpitched>${tag('display-step', STEPS[step])}${tag('display-octave', octave)}</unpitched>`;
        instrument = `<instrument id="${part.id}-I${key + 1}"/>`;
      } else {
        const written = shift(sounding, -interval.semitones, -interval.steps);
        pitch = `<pitch>${tag('step', STEPS[written.step])}${tag('alter', written.alter || undefined)}<octave>${written.octave}</octave></pitch>`;
      }
      const ties = (piece.tieFrom ? '<tie type="stop"/>' : '') + (piece.tieTo ? '<tie type="start"/>' : '');
      let notations = (piece.tieFrom ? '<tied type="stop"/>' : '') + (piece.tieTo ? '<tied type="start"/>' : '');
      if (i === 0) {
        // A slur goes from the first piece of its first note to the last piece of its last one.
        if (!piece.tieTo) notations += (slurs.stops.get(event.id) ?? []).map((n) => `<slur type="stop" number="${n}"/>`).join('');
        if (!piece.tieFrom) notations += (slurs.starts.get(event.id) ?? []).map((n) => `<slur type="start" number="${n}"/>`).join('');
        notations += mark;
      }
      const played = part.strings(event.id, i, piece);
      notations += played.notations;
      return (
        `<note${dynamics}>${i > 0 ? '<chord/>' : ''}${pitch}${duration}${ties}${instrument}${head}${time}${on}` +
        `${notations ? `<notations>${notations}</notations>` : ''}${i === 0 && !piece.tieFrom ? (words.get(event.id) ?? '') : ''}${played.play}</note>`
      );
    })
    .join('');
}

interface Measured {
  /** For each bar, each staff and voice that is written in it. */
  readonly voices: readonly (readonly { readonly staff: number; readonly voice: number; readonly written: readonly Written[] }[])[];
}

function measure(part: Part, bars: readonly Bar[]): Measured {
  const rows = part.rows.flatMap((row, staff) =>
    [0, 1].map((voice) => {
      const mine = (r: { readonly staff: number; readonly voice: number }) => r.staff === row.staff && r.voice === voice;
      return {
        staff,
        voice,
        perBar: eventsPerBar(part.flat.events.filter(mine), bars),
        tuplets: part.flat.tuplets.filter(mine),
      };
    }),
  );
  return {
    voices: bars.map((bar, i) =>
      rows.flatMap(({ staff, voice, perBar, tuplets }) => {
        const written = writeBar(perBar[i], tuplets, fromTicks(bar.at), bar.meter, voice);
        return written.length === 0 ? [] : [{ staff, voice, written }];
      }),
    ),
  };
}

const keyXml = (key: Key, interval: ReturnType<typeof transposition>): string =>
  `<key>${tag('fifths', String(shiftFifths(key.fifths, -interval.semitones, -interval.steps)))}${tag('mode', key.mode)}</key>`;

const timeXml = (meter: Meter): string => `<time>${tag('beats', meter.beats)}${tag('beat-type', meter.unit)}</time>`;

function firstAttributes(part: Part, key: Key, withKey: boolean, meter: Meter, per: number): string {
  const interval = transposition(part);
  const staves = part.rows.length;
  const { tab } = part.track;
  const clefs = part.rows
    .map((row, staff) => {
      const [sign, line] = row.isTab ? ['TAB', 5] : CLEFS[part.track.clefs[row.staff]];
      const octave = staff === 0 ? tag('clef-octave-change', interval.clefOctave || undefined) : '';
      return `<clef${staves > 1 ? ` number="${staff + 1}"` : ''}>${tag('sign', sign)}${tag('line', line)}${octave}</clef>`;
    })
    .join('');
  const last = part.rows[staves - 1];
  const isFretted = tab !== null && part.track.clefs.length === 1 && !part.drums;
  const details = isFretted ? tuningXml(tab, staves > 1 ? staves : null, last.isTab ? tab.tuning.length : 5) : '';
  let transpose = '';
  if (interval.semitones !== 0) {
    const octaves = Math.trunc(interval.semitones / 12);
    const chromatic = interval.semitones - 12 * octaves;
    transpose =
      `<transpose>${tag('diatonic', String(interval.steps - 7 * octaves))}${tag('chromatic', String(chromatic))}` +
      `${tag('octave-change', octaves || undefined)}</transpose>`;
  }
  return `${tag('divisions', per)}${withKey ? keyXml(key, interval) : ''}${timeXml(meter)}${tag('staves', staves > 1 ? staves : undefined)}${clefs}${details}${transpose}`;
}

export interface XmlResult {
  readonly text: string;
  /** What the file could not hold. */
  readonly report: Report;
}

export function writeMusicXml(song: Song, metadata: Metadata = {}): XmlResult {
  const tally = new Tally();
  const tracks = tracksOf(song);
  const flats = tracks.map(flatten);
  const bars = barsOf(
    song,
    flats.reduce((end, f) => Math.max(end, f.end), 0),
  );
  const channels = channelsOf(tracks.map((t) => soundOf(t.instrument).drums));
  const parts = tracks.map((track, i): Part => {
    const drums = soundOf(track.instrument).drums;
    tally.left('mute', track.mute ? 1 : 0);
    tally.left('solo', track.solo ? 1 : 0);
    tally.left('playedTiming', flats[i].events.filter((e) => e.played !== undefined).length);
    const keys = drums ? [...new Set(flats[i].events.flatMap((e) => e.pitches.map(toMidi)))].sort((a, b) => a - b) : [];
    return { id: `P${i + 1}`, track, flat: flats[i], drums, channel: channels[i], keys, rows: rowsOf(track), strings: stringsXmlOf(track, flats[i]) };
  });
  // A score has at least one part.
  if (parts.length === 0) {
    const track: Track = {
      id: 'none',
      order: 0,
      name: '',
      instrument: 'gm:0',
      clefs: ['treble'],
      transpose: 0,
      volume: 0.8,
      pan: 0,
      mute: false,
      solo: false,
      effects: NO_EFFECTS,
      automation: NO_AUTOMATION,
      synth: null,
      tab: null,
      clips: {},
      placements: {},
    };
    parts.push({ id: 'P1', track, flat: flatten(track), drums: false, channel: 0, keys: [], rows: rowsOf(track), strings: () => ({ notations: '', play: '' }) });
  }

  const measured = parts.map((part) => measure(part, bars));
  const tempos = song.tempos.map((t) => ({ at: ticksOf(t.at), bpm: t.bpm }));
  const times = bars.map((b) => b.length).concat(tempos.map((t) => t.at));
  for (const { voices } of measured) {
    for (const rows of voices) for (const { written } of rows) for (const piece of written) times.push(ticksOf(piece.length));
  }
  const divisions = divisionsOf(times);
  const pickup = isPickup(song);

  const body = parts.map((part, p) => {
    const slurs = slurNumbers(part.flat, bars);
    const words = wordsXml(part.flat);
    const interval = transposition(part);
    // Drums have no key, unless there is no other part to say it.
    const withKey = !part.drums || parts.every((other) => other.drums);
    let nextTempo = 0;
    const measures = bars.map((bar, i) => {
      const lines: string[] = [];
      const lineBars = barlines(song.repeats, i);
      lines.push(lineBars.left);
      const key = keyAt(song, i);
      const meter = pickup && i === 0 ? song.meters[1] : bar.meter;
      if (i === 0) lines.push(`<attributes>${firstAttributes(part, key, withKey, meter, divisions.per)}</attributes>`);
      else {
        const before = pickup && i === 1 ? song.meters[1] : bars[i - 1].meter;
        const newKey = withKey && key !== keyAt(song, i - 1);
        const newMeter = meter.beats !== before.beats || meter.unit !== before.unit;
        if (newKey || newMeter) lines.push(`<attributes>${newKey ? keyXml(key, interval) : ''}${newMeter ? timeXml(meter) : ''}</attributes>`);
      }
      // Tempo marks are written once, in the first part, ahead of the notes: an offset puts them in their place.
      while (p === 0 && nextTempo < tempos.length && tempos[nextTempo].at < bar.at + bar.length) {
        const tempo = tempos[nextTempo++];
        const offset = tempo.at > bar.at ? tag('offset', divisions.units(tempo.at - bar.at), ' sound="yes"') : '';
        lines.push(
          `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit>${tag('per-minute', tempo.bpm)}</metronome></direction-type>` +
            `${offset}<sound tempo="${tempo.bpm}"/></direction>`,
        );
      }
      measured[p].voices[i].forEach(({ staff, voice, written }, row) => {
        if (row > 0) lines.push(`<backup>${tag('duration', divisions.units(bar.length))}</backup>`);
        // A tab doesn't say the slurs and the words again.
        const isAgain = staff > 0 && part.rows[staff].isTab;
        const context: NoteContext = { part, divisions, slurs: isAgain ? { starts: new Map(), stops: new Map() } : slurs, words: isAgain ? new Map() : words, staff, voice, interval };
        written.forEach((piece, n) => lines.push(notesXml(piece, tupletMark(written, n), context)));
      });
      lines.push(lineBars.right);
      const implicit = pickup && i === 0 ? ' implicit="yes"' : '';
      return `<measure number="${pickup ? i : i + 1}"${implicit}>${lines.join('')}</measure>`;
    });
    return `<part id="${part.id}">\n${measures.join('\n')}\n</part>`;
  });

  const creators = (['composer', 'lyricist', 'arranger'] as const)
    .map((type) => (metadata[type] ? tag('creator', escape(metadata[type]), ` type="${type}"`) : ''))
    .join('');
  const identification = creators + tag('rights', escape(metadata.rights ?? '')) + tag('source', escape(metadata.source ?? ''));
  const text = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<score-partwise version="4.0">',
    metadata.title ? tag('work', tag('work-title', escape(metadata.title))) : '',
    tag('identification', identification),
    `<part-list>\n${partList(parts)}\n</part-list>`,
    ...body,
    '</score-partwise>',
    '',
  ]
    .filter((line, i, all) => line !== '' || i === all.length - 1)
    .join('\n');
  return { text, report: tally.report() };
}
