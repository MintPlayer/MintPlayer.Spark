import type { Meter, NoteEvent, Slur, Song, Track, Tuplet } from '@mintplayer/music-model';
import { meterAt } from '@mintplayer/music-model';
import { meterTicks, ticksOf, fromTicks } from './ticks';

// A track as one row of notes in the song's time, whatever clips it is made of, and the bars they stand in: what the writers of notation walk.

export interface Bar {
  /** In ticks. */
  readonly at: number;
  readonly length: number;
  readonly meter: Meter;
}

/** The bars of a song, and more of them when notes run past the last. */
export function barsOf(song: Song, until = 0): readonly Bar[] {
  const bars: Bar[] = [];
  for (let at = 0; bars.length < song.bars || at < until; ) {
    const meter = meterAt(song, bars.length);
    const length = meterTicks(meter);
    bars.push({ at, length, meter });
    at += length;
  }
  return bars;
}

export interface FlatTrack {
  /** In the order in which they start. Times are from the start of the song. */
  readonly events: readonly NoteEvent[];
  readonly tuplets: readonly Tuplet[];
  readonly slurs: readonly Slur[];
  /** Where the last note ends, in ticks. */
  readonly end: number;
}

export function flatten(track: Track): FlatTrack {
  const events: NoteEvent[] = [];
  const tuplets: Tuplet[] = [];
  const slurs: Slur[] = [];
  let end = 0;
  for (const placement of Object.values(track.placements)) {
    const clip = track.clips[placement.clip];
    if (clip === undefined) continue;
    const start = ticksOf(placement.at);
    const stop = clip.length === null ? Infinity : start + ticksOf(clip.length);
    // A clip that is placed twice has its notes twice, each with an id of its own.
    const own = (id: string) => `${placement.id}/${id}`;
    for (const event of Object.values(clip.events)) {
      const at = start + ticksOf(event.at);
      if (at >= stop) continue;
      const length = Math.min(ticksOf(event.length), stop - at);
      end = Math.max(end, at + length);
      const { lyrics, ...rest } = event;
      // Where a clip names its verse, that one is all that is written there.
      const words = placement.verse === undefined ? lyrics : lyrics?.filter((s) => s.verse === placement.verse).map((s) => ({ ...s, verse: 1 }));
      events.push({ ...rest, id: own(event.id), at: fromTicks(at), length: fromTicks(length), ...(words === undefined || words.length === 0 ? {} : { lyrics: words }) });
    }
    for (const tuplet of Object.values(clip.tuplets)) {
      const at = start + ticksOf(tuplet.at);
      if (at < stop) tuplets.push({ ...tuplet, at: fromTicks(at) });
    }
    const isIn = (id: string): boolean => clip.events[id] !== undefined && start + ticksOf(clip.events[id].at) < stop;
    for (const slur of Object.values(clip.slurs)) if (isIn(slur.from) && isIn(slur.to)) slurs.push({ id: own(slur.id), from: own(slur.from), to: own(slur.to) });
  }
  events.sort((a, b) => ticksOf(a.at) - ticksOf(b.at));
  return { events, tuplets, slurs, end };
}

/** For each bar, the notes that sound in it, in the order in which they start. */
export function eventsPerBar(events: readonly NoteEvent[], bars: readonly Bar[]): readonly (readonly NoteEvent[])[] {
  const result: NoteEvent[][] = bars.map(() => []);
  let first = 0;
  for (const event of events) {
    const at = ticksOf(event.at);
    const end = at + ticksOf(event.length);
    while (first < bars.length - 1 && bars[first].at + bars[first].length <= at) first++;
    for (let i = first; i < bars.length && bars[i].at < end; i++) result[i].push(event);
  }
  return result;
}
