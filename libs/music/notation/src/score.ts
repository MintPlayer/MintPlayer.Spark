import type { Clef, Clip, Fraction, Fretted, Meter, NoteEvent, Pitch, Song, TabLink, Technique, Track, TrackTab, Tuplet, Written } from '@mintplayer/music-model';
import {
  add,
  barLength,
  barStart,
  compare,
  earliest,
  equals,
  fingeringOf,
  fromDiatonic,
  keyAlter,
  keyAt,
  meterAt,
  subtract,
  toDiatonic,
  toMidi,
  tracksOf,
  writeBar,
  ZERO,
} from '@mintplayer/music-model';
import type { NoteHeadShape } from './drums';
import { drumOfKey } from './drums';
import { diatonicAt, staffStep, toWritten, writtenFifths } from './pitches';
import type { BarWords, PlacedSyllable, SungSyllable } from './words';
import { placedSyllables, withWords } from './words';

// The song as it is written on the page, bar by bar: what every staff shows, with no size or place yet.

export interface StaffInfo {
  readonly track: string;
  /** The staff within its track. */
  readonly staff: number;
  /** Its place among the staves that the track is written on, and how many there are: a tab can stand under the staff that it says again. */
  readonly place: number;
  readonly staves: number;
  readonly clef: Clef;
  readonly transpose: number;
  readonly name: string;
  /** The strings, when this staff is a tab. */
  readonly tab: TrackTab | null;
  /** A tab without a staff above it: it says itself how long the notes are. */
  readonly isAlone: boolean;
}

/** Where a head is played, and how. */
export interface TabPlace extends Fretted {
  readonly technique?: Technique;
  /** To which note it goes on, on the same string. */
  readonly link?: { readonly kind: TabLink; readonly to: string; readonly isUp: boolean };
}

export interface Head {
  /** As stored. */
  readonly sounding: Pitch;
  /** As on the page. */
  readonly written: Pitch;
  /** The accidental that is drawn: null when the key and the bar already say it. */
  readonly accidental: number | null;
  readonly shape: NoteHeadShape;
  /** Its place in the stored chord. */
  readonly index: number;
  /** On a tab; null there for a pitch that is on no free string. */
  readonly fretted: TabPlace | null;
}

/** One chord or rest on the page. A stored note can be several of these, tied. */
export interface Glyph {
  readonly event: string | null;
  /** From the start of the bar. */
  readonly at: Fraction;
  readonly length: Fraction;
  readonly value: number;
  readonly dots: number;
  readonly wholeBar: boolean;
  readonly tieFrom: boolean;
  readonly tieTo: boolean;
  readonly tuplet: Tuplet | null;
  /** From low to high on the page. Empty for a rest. */
  readonly heads: readonly Head[];
  readonly syllables: readonly SungSyllable[];
}

export interface BarStaff {
  /** The written key. */
  readonly fifths: number;
  readonly previousFifths: number;
  /** One or two. */
  readonly voices: readonly (readonly Glyph[])[];
  readonly words: BarWords;
}

export type VoltaKind = 'begin' | 'middle' | 'end' | 'beginEnd';

export interface Volta {
  readonly kind: VoltaKind;
  readonly label: string;
}

export interface Bar {
  readonly index: number;
  readonly start: Fraction;
  readonly length: Fraction;
  readonly meter: Meter;
  readonly meterChanged: boolean;
  /** The song's key, as it sounds. */
  readonly concertFifths: number;
  readonly keyChanged: boolean;
  readonly repeatStart: boolean;
  /** How often the stretch that ends here is played; null when none ends here. */
  readonly repeatEnd: number | null;
  readonly volta: Volta | null;
  readonly last: boolean;
  /** Tempo marks in the bar, from its start. */
  readonly tempos: readonly { readonly at: Fraction; readonly bpm: number }[];
  readonly staves: readonly BarStaff[];
  /** Equal for bars that look the same, so that measurements and drawings are kept. */
  readonly content: string;
}

export interface ScoreSlur {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  /** The staff and bars of its ends. */
  readonly staff: number;
  readonly fromBar: number;
  readonly toBar: number;
  /** Where in those bars its first and last note begin: a clip that is played twice has two notes of that name (PRD S9). */
  readonly fromAt: Fraction;
  readonly toAt: Fraction;
  readonly voice: number;
  /** -1 above the notes, 1 below: the same on every line that it crosses. */
  readonly side: number;
}

export interface Score {
  readonly staves: readonly StaffInfo[];
  readonly bars: readonly Bar[];
  readonly slurs: readonly ScoreSlur[];
}

/** A note in song time, with the words that are written at this place of its clip. */
interface LaneNote extends NoteEvent {
  /** On a tab, for each of its pitches. */
  readonly places: readonly (TabPlace | null)[];
  readonly sung: readonly PlacedSyllable[];
}

interface Lane {
  readonly events: LaneNote[][];
  readonly tuplets: Tuplet[][];
}

/** The last bar that starts at or before a time (or before it, when `strictly`). */
function barIndex(starts: readonly Fraction[], time: Fraction, strictly = false): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    const difference = compare(starts[middle], time);
    if (strictly ? difference < 0 : difference <= 0) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Where the notes of a clip are played, with what they go on in. */
function placesOf(clip: Clip, tab: TrackTab): ReadonlyMap<string, readonly (TabPlace | null)[]> {
  const fingering = fingeringOf(clip, tab);
  const starting = new Map<string, NoteEvent[]>();
  for (const event of Object.values(clip.events)) starting.set(event.at.join('/'), [...(starting.get(event.at.join('/')) ?? []), event]);
  return new Map(
    Object.values(clip.events).map((event) => [
      event.id,
      (fingering.get(event.id) ?? []).map((place, i): TabPlace | null => {
        const { technique } = event.pitches[i];
        if (place === null || technique === undefined) return place;
        const next = technique.link === undefined ? undefined
          : starting.get(add(event.at, event.length).join('/'))?.flatMap((e) => (fingering.get(e.id) ?? []).map((p) => ({ event: e.id, place: p }))).find((n) => n.place?.string === place.string);
        const link = technique.link === undefined || next === undefined ? {} : { link: { kind: technique.link, to: next.event, isUp: (next.place?.fret ?? 0) >= place.fret } };
        return { ...place, technique, ...link };
      }),
    ]),
  );
}

/** The notes and tuplets of one staff voice of a track, in song time and sorted into the bars they sound in. */
function laneOf(track: Track, { staff, tab, isAlone }: StaffInfo, voice: number, starts: readonly Fraction[], end: Fraction): Lane {
  const bars = starts.length;
  const events: LaneNote[][] = Array.from({ length: bars }, () => []);
  const tuplets: Tuplet[][] = Array.from({ length: bars }, () => []);
  for (const placement of Object.values(track.placements)) {
    const clip = track.clips[placement.clip];
    if (clip === undefined) continue;
    const limit = clip.length === null ? end : add(placement.at, clip.length);
    const places = tab === null ? null : placesOf(clip, tab);
    for (const event of Object.values(clip.events)) {
      if (Math.min(event.staff, track.clefs.length - 1) !== staff || event.voice !== voice) continue;
      const at = add(placement.at, event.at);
      if (compare(at, limit) >= 0 || compare(at, end) >= 0) continue;
      const full = add(at, event.length);
      const stop = compare(full, limit) > 0 ? limit : full;
      const shifted = { ...event, at, length: subtract(stop, at), sung: tab === null || isAlone ? placedSyllables(event, placement.verse) : [], places: places?.get(event.id) ?? [] };
      for (let bar = barIndex(starts, at); bar <= barIndex(starts, stop, true); bar++) events[bar].push(shifted);
    }
    for (const tuplet of Object.values(clip.tuplets)) {
      if (tuplet.staff !== staff || tuplet.voice !== voice) continue;
      const at = add(placement.at, tuplet.at);
      if (compare(at, limit) < 0 && compare(at, end) < 0) tuplets[barIndex(starts, at)].push({ ...tuplet, at });
    }
  }
  for (const list of events) list.sort((a, b) => compare(a.at, b.at));
  return { events, tuplets };
}

function headsOf(written: Written, info: StaffInfo, concertFifths: number, places: readonly (TabPlace | null)[]): Head[] {
  const pitches = written.event?.pitches ?? [];
  const heads = pitches.map((sounding, index): Head => {
    if (info.clef === 'percussion') {
      const drum = drumOfKey(toMidi(sounding));
      return { sounding, written: fromDiatonic(diatonicAt(drum.step, 'percussion'), 0), accidental: null, shape: drum.head, index, fretted: null };
    }
    return { sounding, written: toWritten(sounding, info.transpose, concertFifths), accidental: null, shape: 'normal', index, fretted: places[index] ?? null };
  });
  return heads.sort((a, b) => toDiatonic(a.written) - toDiatonic(b.written) || toMidi(a.written) - toMidi(b.written));
}

/**
 * Says which heads need an accidental: one holds for its line or space until the bar ends, across both voices. A note tied from
 * the bar before shows none, and leaves the next one of its pitch to say it again.
 */
function withAccidentals(voices: readonly (readonly Glyph[])[], fifths: number): readonly (readonly Glyph[])[] {
  const all = voices.flatMap((glyphs, voice) => glyphs.map((glyph, index) => ({ glyph, voice, index })));
  all.sort((a, b) => compare(a.glyph.at, b.glyph.at) || a.voice - b.voice);
  const holds = new Map<number, number>();
  const result = voices.map((glyphs) => [...glyphs]);
  for (let i = 0; i < all.length; ) {
    let next = i + 1;
    while (next < all.length && compare(all[next].glyph.at, all[i].glyph.at) === 0) next++;
    const together = all.slice(i, next);
    const alters = new Map<number, Set<number>>();
    for (const { glyph } of together) {
      for (const head of glyph.heads) {
        const place = toDiatonic(head.written);
        alters.set(place, (alters.get(place) ?? new Set()).add(head.written.alter));
      }
    }
    const drawn = new Set<string>();
    for (const { glyph, voice, index } of together) {
      if (glyph.tieFrom) continue;
      result[voice][index] = {
        ...glyph,
        heads: glyph.heads.map((head) => {
          if (head.shape !== 'normal') return head;
          const place = toDiatonic(head.written);
          const now = holds.get(place) ?? keyAlter(head.written.step, fifths);
          // Two spellings of one line at once both need their sign.
          const needed = now !== head.written.alter || (alters.get(place)?.size ?? 0) > 1;
          const key = `${place}:${head.written.alter}`;
          if (!needed || drawn.has(key)) return head;
          drawn.add(key);
          return { ...head, accidental: head.written.alter };
        }),
      };
    }
    for (const { glyph } of together) {
      if (!glyph.tieFrom) for (const head of glyph.heads) holds.set(toDiatonic(head.written), head.written.alter);
    }
    i = next;
  }
  return result;
}

function voltaOf(song: Song, bar: number): Volta | null {
  for (const repeat of song.repeats) {
    const ending = repeat.endings.find((e) => bar >= e.from && bar < e.to);
    if (ending === undefined) continue;
    const first = bar === ending.from;
    const last = bar === ending.to - 1;
    const kind = first && last ? 'beginEnd' : first ? 'begin' : last ? 'end' : 'middle';
    return { kind, label: first ? `${ending.passes.join(', ')}.` : '' };
  }
  return null;
}

/** An ending before the last pass holds the repeat sign; otherwise the stretch's last bar does. */
function repeatEndOf(song: Song, bar: number): number | null {
  for (const repeat of song.repeats) {
    const jumps = repeat.endings.filter((e) => !e.passes.includes(repeat.times));
    if (jumps.length > 0 ? jumps.some((e) => e.to - 1 === bar) : repeat.to - 1 === bar) return repeat.times;
  }
  return null;
}

const contentOf = (bar: Omit<Bar, 'content' | 'index' | 'start'>): string =>
  JSON.stringify([
    bar.meter.beats,
    bar.meter.unit,
    bar.meterChanged,
    bar.concertFifths,
    bar.keyChanged,
    bar.repeatStart,
    bar.repeatEnd,
    bar.volta,
    bar.last,
    bar.tempos,
    bar.staves.map((staff) => [
      staff.fifths,
      staff.previousFifths,
      staff.words,
      staff.voices.map((glyphs) =>
        glyphs.map((g) => [
          g.event,
          g.at,
          g.value,
          g.dots,
          g.wholeBar,
          g.tieFrom,
          g.tieTo,
          g.tuplet === null ? 0 : [g.tuplet.id, g.tuplet.actual, g.tuplet.normal],
          g.heads.map((h) => [h.written.octave * 7 + h.written.step, h.accidental, h.shape, h.fretted, h.fretted === null ? 0 : h.index]),
          g.syllables,
        ]),
      ),
    ]),
  ]);

export function buildScore(song: Song): Score {
  const tracks = tracksOf(song);
  const staves: StaffInfo[] = tracks.flatMap((track) => {
    // Strings are for an instrument that is written on one staff.
    const tab = track.clefs.length === 1 && track.clefs[0] !== 'percussion' ? track.tab : null;
    const plain = tab?.view === 'tab' ? [] : track.clefs.map((clef, staff) => ({ clef, staff, tab: null, isAlone: false }));
    const tabs = tab === null || tab.view === 'staff' ? [] : [{ clef: track.clefs[0], staff: 0, tab, isAlone: tab.view === 'tab' }];
    const rows = [...plain, ...tabs];
    return rows.map((row, place) => ({ track: track.id, ...row, place, staves: rows.length, transpose: track.transpose, name: track.name }));
  });
  const starts = Array.from({ length: song.bars }, (_, bar) => barStart(song, bar));
  const end = barStart(song, song.bars);
  const lanes = staves.map((info) => [0, 1].map((voice) => laneOf(song.tracks[info.track], info, voice, starts, end)));

  /** One staff in one bar, without its words. */
  const staffIn = (index: number, k: number): Omit<BarStaff, 'words'> => {
    const info = staves[k];
    const start = starts[index];
    const meter = meterAt(song, index);
    const concertFifths = keyAt(song, index).fifths;
    const previous = index === 0 ? concertFifths : keyAt(song, index - 1).fifths;
    const percussion = info.clef === 'percussion';
    const fifths = percussion ? 0 : writtenFifths(concertFifths, info.transpose);
    const voices = lanes[k].map((lane, voice) =>
      writeBar(lane.events[index], lane.tuplets[index], start, meter, voice).map(
        (written): Glyph => ({
          event: written.event?.id ?? null,
          at: written.at,
          length: written.length,
          value: written.value,
          dots: written.dots,
          wholeBar: written.wholeBar,
          tieFrom: written.tieFrom,
          tieTo: written.tieTo,
          tuplet: written.tuplet === null ? null : { ...written.tuplet, at: subtract(written.tuplet.at, start) },
          heads: headsOf(written, info, concertFifths, info.tab === null ? [] : (lane.events[index].find((e) => e.id === written.event?.id)?.places ?? [])),
          syllables: [],
        }),
      ),
    );
    return {
      fifths,
      previousFifths: percussion ? 0 : writtenFifths(previous, info.transpose),
      voices: withAccidentals(voices[1].length === 0 ? [voices[0]] : voices, fifths),
    };
  };

  const rows = staves.map((_, k) => {
    const row = starts.map((_start, index) => staffIn(index, k));
    const carried = withWords(row.map((bar) => bar.voices), (glyph, bar) => {
      const at = add(starts[bar], glyph.at);
      return lanes[k].flatMap((lane) => lane.events[bar]).find((e) => e.id === glyph.event && equals(e.at, at))?.sung ?? [];
    });
    return row.map((bar, index): BarStaff => ({ ...bar, ...carried[index] }));
  });

  const bars: Bar[] = starts.map((start, index) => {
    const meter = meterAt(song, index);
    const before = index === 0 ? null : meterAt(song, index - 1);
    const concertFifths = keyAt(song, index).fifths;
    const previous = index === 0 ? concertFifths : keyAt(song, index - 1).fifths;
    const length = barLength(meter);
    const stop = add(start, length);
    const bar = {
      meter,
      meterChanged: before === null || before.beats !== meter.beats || before.unit !== meter.unit,
      concertFifths,
      keyChanged: previous !== concertFifths,
      length,
      repeatStart: song.repeats.some((r) => r.from === index),
      repeatEnd: repeatEndOf(song, index),
      volta: voltaOf(song, index),
      last: index === song.bars - 1,
      tempos: song.tempos
        .filter((t) => compare(t.at, start) >= 0 && compare(t.at, stop) < 0)
        .map((t) => ({ at: compare(t.at, start) === 0 ? ZERO : subtract(t.at, start), bpm: t.bpm })),
      staves: rows.map((row) => row[index]),
    };
    return { ...bar, index, start, content: contentOf(bar) };
  });

  return { staves, bars, slurs: slursOf(tracks, staves, bars, starts, end) };
}

interface SlurEnd {
  readonly event: string;
  readonly bar: number;
  readonly at: Fraction;
}

/** Whether this is the first piece of the note at one end of a slur. */
export const isSlurEnd = (glyph: Glyph, bar: number, end: SlurEnd): boolean => glyph.event === end.event && bar === end.bar && equals(glyph.at, end.at);

/** With two voices a slur takes the outside; else it goes below only when every stem under it points up. */
function sideOf(staves: readonly StaffInfo[], bars: readonly Bar[], staff: number, voice: number, first: SlurEnd, last: SlurEnd): number {
  if (bars.some((b) => b.staves[staff].voices.length > 1)) return voice === 0 ? -1 : 1;
  const glyphs = bars.flatMap((b) => (b.staves[staff].voices[voice] ?? []).map((glyph) => ({ glyph, bar: b.index })));
  const from = glyphs.findIndex((g) => isSlurEnd(g.glyph, g.bar, first));
  const to = glyphs.findIndex((g) => isSlurEnd(g.glyph, g.bar, last));
  const up = glyphs.slice(from, to + 1).every(({ glyph }) => {
    if (glyph.heads.length === 0) return true;
    const steps = glyph.heads.map((h) => staffStep(h.written, staves[staff].clef));
    // The middle line is step 4: a chord that lies lower has its stem up.
    return Math.min(...steps) + Math.max(...steps) < 8;
  });
  return up ? 1 : -1;
}

/** The slurs of every place where a clip is played. */
function slursOf(tracks: readonly Track[], staves: readonly StaffInfo[], bars: readonly Bar[], starts: readonly Fraction[], end: Fraction): ScoreSlur[] {
  return tracks.flatMap((track) => {
    const placements = Object.values(track.placements);
    return placements.flatMap((placement) => {
      const clip = track.clips[placement.clip];
      if (clip === undefined) return [];
      const limit = clip.length === null ? end : earliest(end, add(placement.at, clip.length));
      const place = (id: string): (SlurEnd & { readonly staff: number; readonly voice: number }) | null => {
        const event = clip.events[id] as NoteEvent | undefined;
        if (event === undefined) return null;
        const at = add(placement.at, event.at);
        if (compare(at, limit) >= 0) return null;
        const bar = barIndex(starts, at);
        const row = staves.findIndex((s) => s.track === track.id && s.staff === Math.min(event.staff, track.clefs.length - 1));
        return { event: id, bar, at: subtract(at, starts[bar]), staff: row, voice: event.voice };
      };
      return Object.values(clip.slurs).flatMap((slur): ScoreSlur[] => {
        const [from, to] = [place(slur.from), place(slur.to)];
        // A tab has the signs of its strings instead.
        if (from === null || to === null || staves[from.staff].tab !== null) return [];
        return [{
          // One name for each place, but the old one for a clip that is played once.
          id: placements.filter((p) => p.clip === clip.id).length > 1 ? `${placement.id}/${slur.id}` : slur.id,
          from: slur.from,
          to: slur.to,
          staff: from.staff,
          fromBar: from.bar,
          toBar: to.bar,
          fromAt: from.at,
          toAt: to.at,
          voice: from.voice,
          side: sideOf(staves, bars.slice(from.bar, to.bar + 1), from.staff, from.voice, from, to),
        }];
      });
    });
  });
}
