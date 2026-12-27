import type { PlayNote, PlayWord, Song, Track } from '@mintplayer/music-model';
import { keyAt, lineAt, perform, tracksOf } from '@mintplayer/music-model';
import type { MidiData, MidiEvent } from 'midi-file';
import { writeMidi as serialise } from 'midi-file';
import { barsOf, flatten } from '../flatten';
import { channelsOf, soundOf } from '../instruments';
import type { Metadata, Report } from '../report';
import { Tally } from '../report';
import { QUARTER } from '../ticks';

// A Standard MIDI File of what is heard: repeats played out, tied notes as one. A track with two staves is two tracks with one name and one channel,
// which the reader joins again.

/** Every time of a song is a whole number of these. */
const PER_QUARTER = QUARTER;

interface Timed {
  readonly tick: number;
  readonly event: MidiEvent;
}

/** midi-file writes each character as one byte. */
const bytesOf = (text: string): string => Array.from(new TextEncoder().encode(text), (b) => String.fromCharCode(b)).join('');

/** Events with times become events with the time since the one before. Notes are released ahead of the ones that start at the same moment. */
function toTrack(events: readonly Timed[], end = 0): MidiEvent[] {
  const order = (e: MidiEvent) => (e.type === 'noteOff' ? 0 : e.type === 'noteOn' ? 2 : 1);
  const sorted = [...events].sort((a, b) => a.tick - b.tick || order(a.event) - order(b.event));
  let last = 0;
  const track = sorted.map(({ tick, event }) => {
    const deltaTime = tick - last;
    last = tick;
    return { ...event, deltaTime };
  });
  track.push({ deltaTime: Math.max(0, end - last), meta: true, type: 'endOfTrack' });
  return track;
}

/** Tempo, meter and key in the order in which they are played. */
function conductor(song: Song, metadata: Metadata, performance: ReturnType<typeof perform>): MidiEvent[] {
  const events: Timed[] = [];
  const meta = (tick: number, event: object) => events.push({ tick, event: { deltaTime: 0, meta: true, ...event } as MidiEvent });
  if (metadata.title) meta(0, { type: 'trackName', text: bytesOf(metadata.title) });
  if (metadata.rights) meta(0, { type: 'copyrightNotice', text: bytesOf(metadata.rights) });
  for (const tempo of performance.tempos) {
    meta(Math.round(tempo.at * PER_QUARTER), { type: 'setTempo', microsecondsPerBeat: Math.round(60_000_000 / tempo.bpm) });
  }
  const bars = barsOf(song);
  let meter = '';
  let key = '';
  for (const section of performance.sections) {
    const from = Math.round(section.from * PER_QUARTER);
    const to = Math.round(section.to * PER_QUARTER);
    bars.forEach((bar, i) => {
      if (bar.at < from || bar.at >= to) return;
      const tick = Math.round(section.at * PER_QUARTER) + bar.at - from;
      const { beats, unit } = bar.meter;
      if (meter !== `${beats}/${unit}`) {
        meter = `${beats}/${unit}`;
        meta(tick, { type: 'timeSignature', numerator: beats, denominator: unit, metronome: 24, thirtyseconds: 8 });
      }
      const here = keyAt(song, i);
      if (key !== `${here.fifths} ${here.mode}`) {
        key = `${here.fifths} ${here.mode}`;
        meta(tick, { type: 'keySignature', key: here.fifths, scale: here.mode === 'minor' ? 1 : 0 });
      }
    });
  }
  return toTrack(events, Math.round(performance.length * PER_QUARTER));
}

/** How far the pitch wheel goes, in semitones. Told to the instrument, because its own is 2. */
const WHEEL = 24;
/** How often the wheel moves. */
const WHEEL_STEP = PER_QUARTER / 48;

interface Heard {
  readonly note: PlayNote;
  readonly length: number;
  readonly velocity: number;
  readonly bend: NonNullable<NonNullable<PlayNote['heard']>['bend']>;
}

/**
 * What a channel can say of strings that are bent and slid. Its wheel moves every note that sounds, so it is only used where one note sounds alone; else the
 * notes are written as they stand in the score.
 */
function heardOnChannel(notes: readonly PlayNote[], tally: Tally): readonly Heard[] {
  const heads = notes.filter((n) => n.heard !== null).map((n): Heard => ({ note: n, length: n.heard?.length ?? n.length, velocity: n.heard?.velocity ?? n.velocity, bend: n.heard?.bend ?? [] }));
  const end = (h: Heard): number => h.note.at + h.length;
  const sorted = [...heads].sort((a, b) => a.note.at - b.note.at);
  const alone = new Set<Heard>();
  let reached = -Infinity;
  sorted.forEach((head, i) => {
    const next = sorted[i + 1];
    if (reached <= head.note.at + 1e-6 && (next === undefined || next.note.at >= end(head) - 1e-6)) alone.add(head);
    reached = Math.max(reached, end(head));
  });
  const bent = sorted.filter((h) => h.bend.length > 0);
  const kept = bent.filter((h) => alone.has(h));
  tally.left('pitchBends', bent.length - kept.length);
  // A note that is hammered or slid to is heard in the one before it, if that one could be bent.
  let k = 0;
  const own = notes
    .filter((n) => n.heard === null)
    .sort((a, b) => a.at - b.at)
    .filter((n) => {
      while (k < kept.length && end(kept[k]) <= n.at) k++;
      return !(k < kept.length && kept[k].note.at < n.at);
    })
    .map((note): Heard => ({ note, length: note.length, velocity: note.velocity, bend: [] }));
  return [...heads.map((h) => (h.bend.length > 0 && !alone.has(h) ? { ...h, length: h.note.length, bend: [] } : h)), ...own].sort((a, b) => a.note.at - b.note.at);
}

/** The moves of the wheel for one note, and back to its middle. */
function wheelOf({ note, length, bend }: Heard, channel: number): Timed[] {
  const start = Math.round(note.at * PER_QUARTER);
  const end = Math.round((note.at + length) * PER_QUARTER);
  const events: Timed[] = [];
  let before = 0;
  const put = (tick: number, value: number): void => {
    if (value !== before) events.push({ tick, event: { deltaTime: 0, type: 'pitchBend', channel, value } });
    before = value;
  };
  for (let tick = start; tick < end; tick += WHEEL_STEP) {
    put(tick, Math.max(-8192, Math.min(8191, Math.round((lineAt(bend, (tick - start) / PER_QUARTER) / WHEEL) * 8192))));
  }
  put(end, 0);
  return events;
}

interface Sounding {
  readonly staff: number;
  readonly key: number;
  readonly at: number;
  length: number;
  readonly velocity: number;
}

/** A key cannot sound twice at once on a channel: the earlier note ends where the later one starts. */
function withoutUnisons(notes: readonly Sounding[], tally: Tally): readonly Sounding[] {
  const last = new Map<number, Sounding>();
  for (const note of notes) {
    const before = last.get(note.key);
    if (before !== undefined && before.at + before.length > note.at) {
      before.length = note.at - before.at;
      tally.changed('unisonCut');
    }
    last.set(note.key, note);
  }
  return notes.filter((n) => n.length > 0);
}

function instrumentTracks(track: Track, channel: number, notes: readonly PlayNote[], words: readonly PlayWord[], tally: Tally): MidiEvent[][] {
  const staffOf = new Map(Object.values(track.clips).flatMap((clip) => Object.values(clip.events).map((e) => [e.id, e.staff] as const)));
  const heard = heardOnChannel(notes, tally);
  const sounding = withoutUnisons(
    heard.map(({ note, length, velocity }) => ({
      staff: staffOf.get(note.event) ?? 0,
      key: Math.min(127, Math.max(0, note.midi)),
      at: Math.round(note.at * PER_QUARTER),
      length: Math.round(length * PER_QUARTER),
      velocity: Math.min(127, Math.max(1, Math.round(velocity))),
    })),
    tally,
  );
  const wheel = heard.filter((h) => h.bend.length > 0).flatMap((h) => wheelOf(h, channel));
  const { program, drums } = soundOf(track.instrument);
  // Two tracks are only joined again when they have a name.
  const name = track.name || (track.clefs.length > 1 ? 'Piano' : '');
  return track.clefs.map((_, staff) => {
    const events: Timed[] = [
      { tick: 0, event: { deltaTime: 0, meta: true, type: 'trackName', text: bytesOf(name) } },
      { tick: 0, event: { deltaTime: 0, type: 'programChange', channel, programNumber: drums ? 0 : program } },
      { tick: 0, event: { deltaTime: 0, type: 'controller', channel, controllerType: 7, value: Math.round(track.volume * 127) } },
      { tick: 0, event: { deltaTime: 0, type: 'controller', channel, controllerType: 10, value: Math.round(track.pan * 63) + 64 } },
    ];
    if (staff === 0 && wheel.length > 0) {
      for (const [controllerType, value] of [[101, 0], [100, 0], [6, WHEEL], [38, 0]]) events.push({ tick: 0, event: { deltaTime: 0, type: 'controller', channel, controllerType, value } });
      events.push(...wheel);
    }
    for (const { event, at, syllable } of words) {
      if ((staffOf.get(event) ?? 0) !== staff) continue;
      // As in the recommended practice for lyric events: a hyphen inside a word, a space after it.
      const text = `${syllable.text}${syllable.hyphen === true ? '-' : ' '}`;
      events.push({ tick: Math.round(at * PER_QUARTER), event: { deltaTime: 0, meta: true, type: 'lyrics', text: bytesOf(text) } });
    }
    for (const note of sounding) {
      if (note.staff !== staff) continue;
      events.push({ tick: note.at, event: { deltaTime: 0, type: 'noteOn', channel, noteNumber: note.key, velocity: note.velocity } });
      events.push({ tick: note.at + note.length, event: { deltaTime: 0, type: 'noteOff', channel, noteNumber: note.key, velocity: 0 } });
    }
    return toTrack(events);
  });
}

export interface MidiResult {
  readonly bytes: Uint8Array;
  readonly report: Report;
}

export function writeMidi(song: Song, metadata: Metadata = {}): MidiResult {
  const tally = new Tally();
  const performance = perform(song);
  const tracks = tracksOf(song);
  const channels = channelsOf(tracks.map((t) => soundOf(t.instrument).drums));
  if (tracks.filter((t) => !soundOf(t.instrument).drums).length > 15) tally.changed('channelsShared');
  const notes = new Map<string, PlayNote[]>(tracks.map((t) => [t.id, []]));
  for (const note of performance.notes) notes.get(note.track)?.push(note);

  const parts = tracks.flatMap((track, i) => {
    tally.left('mute', track.mute ? 1 : 0);
    tally.left('solo', track.solo ? 1 : 0);
    tally.left('slurs', flatten(track).slurs.length);
    return instrumentTracks(track, channels[i], notes.get(track.id) ?? [], performance.words.filter((w) => w.track === track.id), tally);
  });
  const all = [conductor(song, metadata, performance), ...parts];
  const data: MidiData = { header: { format: 1, numTracks: all.length, ticksPerBeat: PER_QUARTER }, tracks: all };
  return { bytes: Uint8Array.from(serialise(data)), report: tally.report() };
}
