import type { Automated, AutomationPoint, LinePoint } from './automation';
import { AUTOMATED, lineAt } from './automation';
import type { Fraction } from './fraction';
import { add, compare, earliest, latest, toNumber } from './fraction';
import type { StringNote } from './bending';
import { soundsOf } from './bending';
import { toMidi } from './pitch';
import type { Clip, Song, SongProps, Syllable, Track } from './song';
import { barAt, barLength, barStart, meterAt, tracksOf } from './song';
import { fingeringOf } from './tab';

// What sounds, and when: repeats played out, tied notes as one, tempo marks along the way. Times are in quarter notes, as the engine counts them.

export interface PlayNote {
  readonly track: string;
  /** The stored note, so that the staff can light up what sounds. */
  readonly event: string;
  readonly midi: number;
  readonly at: number;
  readonly length: number;
  readonly velocity: number;
  /** How it is heard, when that is otherwise: a string that is bent, or that sounds on in the next note (bending.ts). Null: it is heard in the note before it. */
  readonly heard?: Heard | null;
}

export interface Heard {
  readonly length: number;
  readonly velocity: number;
  /** In semitones from its key, in quarter notes from its start. Empty when it stays there. */
  readonly bend: readonly LinePoint[];
}

/** A syllable that is sung. */
export interface PlayWord {
  readonly track: string;
  readonly event: string;
  readonly at: number;
  /** Up to the next one, when it is held or its word goes on. */
  readonly length: number;
  readonly syllable: Syllable;
}

/** A recording, or as much of it as is played without a jump. */
export interface PlaySound {
  readonly track: string;
  readonly placement: string;
  readonly file: string;
  readonly at: number;
  readonly length: number;
  /** The second of the file at which it begins. */
  readonly from: number;
  readonly volume: number;
}

/** A line of a track in played time. */
export interface PlayCurve {
  readonly track: string;
  readonly what: Automated;
  readonly points: readonly LinePoint[];
}

/** A stretch of the song that is played from start to end. */
export interface PlaySection {
  /** Where it is in the score. */
  readonly from: number;
  readonly to: number;
  /** When it is played. */
  readonly at: number;
}

export interface Performance {
  readonly notes: readonly PlayNote[];
  /** Sorted by `at`. */
  readonly words: readonly PlayWord[];
  /** Sorted by `at`. */
  readonly sounds: readonly PlaySound[];
  readonly curves: readonly PlayCurve[];
  readonly tempos: readonly { readonly at: number; readonly bpm: number }[];
  readonly sections: readonly PlaySection[];
  /** From when on the bars are played for the how manieth time: the verse that is sung. In order, and the first one is at 0. */
  readonly passes: readonly { readonly at: number; readonly pass: number }[];
  readonly length: number;
}

const quarters = (time: Fraction): number => toNumber(time) * 4;

interface PlayedBar {
  readonly bar: number;
  /** From 1, inside a repeat; 1 outside of one. */
  readonly pass: number;
}

/** The bars in the order in which they are played. */
export const playedBars = (song: Song): readonly number[] => barsAndPasses(song).map((b) => b.bar);

function barsAndPasses(song: Song): readonly PlayedBar[] {
  const order: PlayedBar[] = [];
  const repeats = [...song.repeats].sort((a, b) => a.from - b.from);
  let bar = 0;
  for (const repeat of repeats) {
    if (repeat.from < bar) continue;
    while (bar < repeat.from) order.push({ bar: bar++, pass: 1 });
    for (let pass = 1; pass <= repeat.times; pass++) {
      for (bar = repeat.from; bar < Math.min(repeat.to, song.bars); bar++) {
        const ending = repeat.endings.find((e) => bar >= e.from && bar < e.to);
        if (ending === undefined || ending.passes.includes(pass)) order.push({ bar, pass });
      }
    }
  }
  while (bar < song.bars) order.push({ bar: bar++, pass: 1 });
  return order;
}

function sectionsOf(song: Song): readonly PlaySection[] {
  const bars = playedBars(song);
  const sections: PlaySection[] = [];
  let at = 0;
  for (let i = 0; i < bars.length; ) {
    let next = i + 1;
    while (next < bars.length && bars[next] === bars[next - 1] + 1) next++;
    const from = quarters(barStart(song, bars[i]));
    const to = quarters(barStart(song, bars[next - 1] + 1));
    sections.push({ from, to, at });
    at += to - from;
    i = next;
  }
  return sections;
}

function passesOf(song: Song): Performance['passes'] {
  const passes: { at: number; pass: number }[] = [];
  let at = 0;
  for (const { bar, pass } of barsAndPasses(song)) {
    if (passes.at(-1)?.pass !== pass) passes.push({ at, pass });
    at += quarters(barLength(meterAt(song, bar)));
  }
  return passes;
}

/** Each section begins and ends at the height that the line has there, so a jump in the score is one in the line. */
function curveOf(points: readonly AutomationPoint[], sections: readonly PlaySection[]): readonly LinePoint[] {
  const line = points.map((p) => ({ at: quarters(p.at), value: p.value }));
  return sections.flatMap(({ from, to, at }) => [
    { at, value: lineAt(line, from) },
    ...line.filter((p) => p.at > from && p.at < to).map((p) => ({ at: at + p.at - from, value: p.value })),
    { at: at + to - from, value: lineAt(line, to) },
  ]);
}

/** The verses that have words in each bar of a track. In a refrain that is written once, every pass sings the same words. */
function versesPerBar(song: Song, track: Track): ReadonlyMap<number, ReadonlySet<number>> {
  const verses = new Map<number, Set<number>>();
  for (const placement of Object.values(track.placements)) {
    if (placement.verse !== undefined) continue;
    for (const event of Object.values(track.clips[placement.clip]?.events ?? {})) {
      if (event.lyrics === undefined) continue;
      const bar = barAt(song, add(placement.at, event.at));
      const there = verses.get(bar) ?? new Set();
      verses.set(bar, there);
      for (const { verse } of event.lyrics) there.add(verse);
    }
  }
  return verses;
}

/** The syllables of a track in the order in which they are sung. */
function wordsOf(song: Song, track: Track, sections: readonly PlaySection[], passes: Performance['passes']): readonly PlayWord[] {
  const words: (PlayWord & { readonly voice: string })[] = [];
  const verses = versesPerBar(song, track);
  for (const placement of Object.values(track.placements)) {
    const clip = track.clips[placement.clip] as Clip | undefined;
    if (clip === undefined) continue;
    const start = quarters(placement.at);
    const end = clip.length === null ? Infinity : start + quarters(clip.length);
    for (const event of Object.values(clip.events)) {
      const written = start + quarters(event.at);
      if (event.lyrics === undefined || written >= end) continue;
      const here = verses.get(barAt(song, add(placement.at, event.at)));
      for (const section of sections) {
        if (written < section.from || written >= section.to) continue;
        const at = section.at + written - section.from;
        const pass = passes.findLast((p) => p.at <= at)?.pass ?? 1;
        const verse = placement.verse ?? (here?.has(pass) === true ? pass : Math.min(...(here ?? [1])));
        const syllable = event.lyrics.find((s) => s.verse === verse);
        if (syllable !== undefined) words.push({ track: track.id, event: event.id, at, length: quarters(event.length), syllable, voice: `${event.staff}:${event.voice}` });
      }
    }
  }
  words.sort((a, b) => a.at - b.at);
  const next = new Map<string, number>();
  return words.reduceRight<PlayWord[]>((list, { voice, ...word }) => {
    const until = next.get(voice);
    next.set(voice, word.at);
    const goesOn = word.syllable.extend === true || word.syllable.hyphen === true;
    list.push(until === undefined ? word : { ...word, length: goesOn ? until - word.at : Math.min(word.length, until - word.at) });
    return list;
  }, []).reverse();
}

/** The tempo marks as they are met while it is played. */
function temposOf(song: Song, sections: readonly PlaySection[]): Performance['tempos'] {
  const tempos: { at: number; bpm: number }[] = [];
  for (const section of sections) {
    const marks = song.tempos.map((t) => ({ at: quarters(t.at), bpm: t.bpm }));
    const first = marks.findLast((m) => m.at <= section.from) ?? marks[0];
    tempos.push({ at: section.at, bpm: first.bpm });
    for (const mark of marks) if (mark.at > section.from && mark.at < section.to) tempos.push({ at: section.at + mark.at - section.from, bpm: mark.bpm });
  }
  if (tempos.length === 0) tempos.push({ at: 0, bpm: song.tempos[0].bpm });
  return tempos.filter((t, i) => i === 0 || t.bpm !== tempos[i - 1].bpm);
}

/** Everything that sounds. Muted tracks are in it: the mixer keeps them silent, so that muting works while it plays. */
export function perform(song: Song): Performance {
  const sections = sectionsOf(song);
  const passes = passesOf(song);
  const notes: PlayNote[] = [];
  const words: PlayWord[] = [];
  const sounds: PlaySound[] = [];
  const curves: PlayCurve[] = [];
  const tempos = temposOf(song, sections);
  const perSecond = (at: number): number => (tempos.findLast((t) => t.at <= at) ?? tempos[0]).bpm / 60;
  for (const track of tracksOf(song)) {
    const own: PlayNote[] = [];
    const strings: StringNote[] = [];
    words.push(...wordsOf(song, track, sections, passes));
    for (const what of AUTOMATED) {
      const points = track.automation[what];
      if (points.length > 0) curves.push({ track: track.id, what, points: curveOf(points, sections) });
    }
    for (const placement of Object.values(track.placements)) {
      const clip = track.clips[placement.clip];
      if (clip === undefined) continue;
      const start = quarters(placement.at);
      const end = clip.length === null ? Infinity : start + quarters(clip.length);
      if (clip.audio !== undefined) {
        const { file, start: from, volume } = clip.audio;
        for (const section of sections) {
          const first = Math.max(start, section.from);
          const length = Math.min(end, section.to) - first;
          if (length <= 0) continue;
          sounds.push({ track: track.id, placement: placement.id, file, at: section.at + first - section.from, length, from: from + scoreSeconds(song, start, first), volume });
        }
      }
      const fingering = track.tab === null ? null : fingeringOf(clip, track.tab);
      for (const event of Object.values(clip.events)) {
        const written = start + quarters(event.at);
        if (written >= end) continue;
        const length = Math.min(quarters(event.length), end - written);
        for (const section of sections) {
          if (written < section.from || written >= section.to) continue;
          const at = Math.max(0, section.at + written - section.from + (event.played?.offset ?? 0) * 4);
          // A jump cuts off what still sounds.
          const room = section.at + section.to - section.from - at;
          const sounds = Math.min(event.played === undefined ? length : event.played.length * 4, room);
          if (sounds <= 0) continue;
          for (const [i, pitch] of event.pitches.entries()) {
            const midi = toMidi(pitch);
            const lasts = sounds * (pitch.part ?? 1);
            own.push({ track: track.id, event: event.id, midi, at, length: lasts, velocity: event.velocity });
            const string = fingering?.get(event.id)?.[i]?.string;
            if (fingering === null) continue;
            const place = section.at + written - section.from;
            // One that is on no string has one to itself.
            strings.push({ midi, at, length: lasts, written: place, writtenEnd: place + length, string: string ?? -strings.length, technique: pitch.technique });
          }
        }
      }
    }
    if (strings.some((s) => s.technique !== undefined)) {
      const heard = soundsOf(strings, perSecond);
      for (const [i, note] of own.entries()) {
        const sound = heard[i];
        const isPlain = sound !== null && sound.bend.length === 0 && sound.force === 1 && sound.length === note.length;
        notes.push(isPlain ? note : { ...note, heard: sound === null ? null : { length: sound.length, velocity: note.velocity * sound.force, bend: sound.bend } });
      }
    } else for (const note of own) notes.push(note);
  }
  notes.sort((a, b) => a.at - b.at || a.midi - b.midi);
  sounds.sort((a, b) => a.at - b.at);
  words.sort((a, b) => a.at - b.at);

  const last = sections.at(-1);
  return {
    notes,
    words,
    sounds,
    curves,
    tempos,
    sections,
    passes,
    length: last === undefined ? 0 : last.at + last.to - last.from,
  };
}

/** Where in the score something is that is played at this time. */
export function scoreTime(performance: Performance, played: number): number {
  const section = performance.sections.findLast((s) => s.at <= played) ?? performance.sections[0];
  return section === undefined ? 0 : Math.min(section.to, section.from + played - section.at);
}

/** When a place in the score is played: the first time, or the first time from `after` on. */
export function playedTime(performance: Performance, score: number, after = 0): number {
  const times = performance.sections.filter((s) => score >= s.from && score < s.to).map((s) => s.at + score - s.from);
  return times.find((t) => t >= after) ?? times[0] ?? performance.length;
}

/** The seconds between two places in the score, in quarter notes, when it is played on without a jump. */
export function scoreSeconds(song: SongProps, from: number, to: number): number {
  let seconds = 0;
  for (const [i, tempo] of song.tempos.entries()) {
    const start = Math.max(from, quarters(tempo.at));
    const next = song.tempos[i + 1];
    const stop = next === undefined ? to : Math.min(to, quarters(next.at));
    if (stop > start) seconds += ((stop - start) * 60) / tempo.bpm;
  }
  return seconds;
}

/** How long a recording is in the song, in quarter notes, when it begins at this place. */
export function scoreQuarters(song: SongProps, from: number, seconds: number): number {
  let left = seconds;
  for (const [i, tempo] of song.tempos.entries()) {
    const start = Math.max(from, quarters(tempo.at));
    const next = song.tempos[i + 1];
    const stop = next === undefined ? Infinity : quarters(next.at);
    if (stop <= start) continue;
    const has = ((stop - start) * 60) / tempo.bpm;
    if (left <= has) return start + (left * tempo.bpm) / 60 - from;
    left -= has;
  }
  return 0;
}

/** The seconds from the start to a time in quarter notes. */
export function secondsAt(performance: Performance, time: number): number {
  let seconds = 0;
  for (const [i, tempo] of performance.tempos.entries()) {
    if (tempo.at >= time) break;
    const until = Math.min(time, performance.tempos[i + 1]?.at ?? time);
    seconds += ((until - tempo.at) * 60) / tempo.bpm;
  }
  return seconds;
}

/** The end of the last note or recording, in whole notes of the score: what an export plays up to. */
export function contentEnd(song: Song): number {
  let end: Fraction = [0, 1];
  for (const track of tracksOf(song)) {
    for (const placement of Object.values(track.placements)) {
      const clip = track.clips[placement.clip];
      const limit = clip === undefined || clip.length === null ? null : add(placement.at, clip.length);
      if (clip?.audio !== undefined && limit !== null) end = latest(end, limit);
      for (const event of Object.values(clip?.events ?? {})) {
        const start = add(placement.at, event.at);
        if (limit !== null && compare(start, limit) >= 0) continue;
        const stop = add(start, event.length);
        end = latest(end, limit === null ? stop : earliest(stop, limit));
      }
    }
  }
  return toNumber(end);
}
