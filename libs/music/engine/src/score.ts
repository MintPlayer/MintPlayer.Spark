import type { Compressor, LinePoint, Meter, Performance, Song, SynthPatch } from '@mintplayer/music-model';
import { AUTOMATED, beatLength, meterAt, perform, playedBars, toNumber, tracksOf } from '@mintplayer/music-model';
import type { CountIn, Curves, EngineClick, EngineNote, EngineSound, EngineTimeline, EngineTrack, ScoreUpdate, TrackCurves, TrackNotes, TrackSounds } from './protocol';
import { recordingId, synthId } from './protocol';

// From the song to what the engine plays, and from two versions of it to the smallest change.

export interface Score {
  readonly tracks: readonly EngineTrack[];
  readonly timeline: EngineTimeline;
  readonly notes: ReadonlyMap<string, readonly EngineNote[]>;
  readonly sounds: ReadonlyMap<string, readonly EngineSound[]>;
  readonly curves: ReadonlyMap<string, Curves>;
}

/** Each track keeps its output for as long as it is in the song. A track beyond the last output has none and is not heard. */
export function assignOutputs(song: Song, maxTracks: number, before: ReadonlyMap<string, number> = new Map()): Map<string, number> {
  const tracks = tracksOf(song);
  const outputs = new Map<string, number>();
  for (const track of tracks) {
    const output = before.get(track.id);
    if (output !== undefined) outputs.set(track.id, output);
  }
  const taken = new Set(outputs.values());
  let free = 0;
  for (const track of tracks) {
    if (outputs.has(track.id)) continue;
    while (taken.has(free)) free++;
    if (free >= maxTracks) break;
    outputs.set(track.id, free);
    taken.add(free);
  }
  return outputs;
}

export function scoreOf(song: Song, outputs: ReadonlyMap<string, number>, performance: Performance = perform(song)): Score {
  const tracks: EngineTrack[] = [];
  const notes = new Map<string, EngineNote[]>();
  const sounds = new Map<string, EngineSound[]>();
  for (const track of tracksOf(song)) {
    const output = outputs.get(track.id);
    if (output === undefined) continue;
    const compressor = track.effects.compressor;
    if (track.synth === null) tracks.push({ id: track.id, output, instrument: track.instrument, compressor });
    else tracks.push({ id: track.id, output, instrument: synthId(track.id), compressor, synth: track.synth });
    notes.set(track.id, []);
    sounds.set(track.id, []);
  }
  for (const note of performance.notes) {
    // A note that a hammer-on or a slide leads to is heard in the one before it.
    if (note.heard === null) continue;
    const { length, velocity, bend } = note.heard ?? { ...note, bend: [] };
    notes.get(note.track)?.push({ event: note.event, key: note.midi, at: note.at, length, velocity, ...(bend.length > 0 && { bend }) });
  }
  for (const { track, file, at, length, from, volume } of performance.sounds) sounds.get(track)?.push({ recording: recordingId(file), at, length, from, volume });
  const curves = new Map<string, Curves>(tracks.map(({ id }) => [id, {}]));
  for (const { track, what, points } of performance.curves) {
    const own = curves.get(track);
    if (own !== undefined) curves.set(track, { ...own, [what]: points });
  }
  const { tempos, sections, length } = performance;
  return { tracks, timeline: { tempos, sections, length, clicks: clicksOf(song) }, notes, sounds, curves };
}

/** What has to be sent to get from one score to the next; everything when there is none yet. */
export function changes(before: Score | undefined, after: Score): ScoreUpdate {
  const tracks = before !== undefined && sameList(before.tracks, after.tracks, sameTrack) ? undefined : after.tracks;
  const timeline = before !== undefined && sameTimeline(before.timeline, after.timeline) ? undefined : after.timeline;
  const notes: TrackNotes[] = [];
  for (const [track, list] of after.notes) {
    const old = before?.notes.get(track);
    if (old === undefined || !sameList(old, list, sameNote)) notes.push({ track, notes: list });
  }
  const sounds: TrackSounds[] = [];
  for (const [track, list] of after.sounds) {
    const old = before?.sounds.get(track) ?? [];
    if (!sameList(old, list, sameSound)) sounds.push({ track, sounds: list });
  }
  const curves: TrackCurves[] = [];
  for (const [track, own] of after.curves) if (!sameCurves(before?.curves.get(track) ?? {}, own)) curves.push({ track, curves: own });
  return {
    ...(tracks && { tracks }), ...(timeline && { timeline }), ...(notes.length > 0 && { notes }), ...(sounds.length > 0 && { sounds }), ...(curves.length > 0 && { curves }),
  };
}

/** What has to be loaded to hear a song: its instruments and its recordings. A track's own sound comes with the track. */
export const loadsOf = (score: Score): ReadonlySet<string> =>
  new Set([...score.tracks.filter((t) => t.synth === undefined).map((t) => t.instrument), ...[...score.sounds.values()].flatMap((list) => list.map((s) => s.recording))]);

/** A click on every beat, stronger on the first of a bar, in played time. */
export function clicksOf(song: Song): readonly EngineClick[] {
  const clicks: EngineClick[] = [];
  let at = 0;
  for (const bar of playedBars(song)) {
    const meter = meterAt(song, bar);
    const beat = toNumber(beatLength(meter)) * 4;
    const beats = beatsPerBar(meter);
    for (let i = 0; i < beats; i++) clicks.push({ at: at + i * beat, accent: i === 0 });
    at += beats * beat;
  }
  return clicks;
}

/** So many bars of clicks in the meter of the bar at a played time. */
export function countInAt(song: Song, quarter: number, bars: number): CountIn {
  const order = playedBars(song);
  let at = 0;
  let meter = song.meters[0];
  for (const bar of order) {
    meter = meterAt(song, bar);
    at += (meter.beats * 4) / meter.unit;
    if (at > quarter) break;
  }
  const perBar = beatsPerBar(meter);
  return { beats: bars * perBar, beatsPerBar: perBar, beatQuarters: toNumber(beatLength(meter)) * 4 };
}

const beatsPerBar = (meter: Meter): number => {
  const beat = beatLength(meter);
  return Math.round((meter.beats * beat[1]) / (meter.unit * beat[0]));
};

function sameList<T>(a: readonly T[], b: readonly T[], same: (x: T, y: T) => boolean): boolean {
  return a.length === b.length && a.every((x, i) => same(x, b[i]));
}

const sameTrack = (a: EngineTrack, b: EngineTrack): boolean =>
  a.id === b.id && a.output === b.output && a.instrument === b.instrument && sameCompressor(a.compressor, b.compressor) && sameSynth(a.synth, b.synth);

/** A sound is replaced as a whole, so the same one is nearly always the same object. */
const sameSynth = (a: SynthPatch | undefined, b: SynthPatch | undefined): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

function sameCompressor(a: Compressor | null, b: Compressor | null): boolean {
  if (a === null || b === null) return a === b;
  return a.threshold === b.threshold && a.ratio === b.ratio && a.attack === b.attack && a.release === b.release && a.gain === b.gain && a.key === b.key;
}

const sameNote = (a: EngineNote, b: EngineNote): boolean =>
  a.event === b.event && a.key === b.key && a.at === b.at && a.length === b.length && a.velocity === b.velocity && sameList(a.bend ?? [], b.bend ?? [], samePoint);

const sameSound = (a: EngineSound, b: EngineSound): boolean =>
  a.recording === b.recording && a.at === b.at && a.length === b.length && a.from === b.from && a.volume === b.volume;

const samePoint = (a: LinePoint, b: LinePoint): boolean => a.at === b.at && a.value === b.value;
const sameCurves = (a: Curves, b: Curves): boolean => AUTOMATED.every((what) => sameList(a[what] ?? [], b[what] ?? [], samePoint));

const sameTimeline = (a: EngineTimeline, b: EngineTimeline): boolean =>
  a.length === b.length &&
  sameList(a.tempos, b.tempos, (x, y) => x.at === y.at && x.bpm === y.bpm) &&
  sameList(a.sections, b.sections, (x, y) => x.from === y.from && x.to === y.to && x.at === y.at) &&
  sameList(a.clicks, b.clicks, (x, y) => x.at === y.at && x.accent === y.accent);
