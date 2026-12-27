import type { LinePoint, PlaySection } from '@mintplayer/music-model';
import { lineAt } from '@mintplayer/music-model';
import type { CountIn, EngineClick, EngineNote, EngineSound, EngineTimeline, EngineTrack, Loop, TransportState } from './protocol';
import { TempoMap } from './tempo-map';

// The song's clock. The position is counted in frames; quarter notes become frames through the tempo map. The caller asks how far it may render
// before something has to happen (`step`), renders that far, and says so (`commit`). So every note starts and ends on its own frame.

/** A held note is started again after a jump only when this much of it is left, in seconds. */
const MIN_HELD = 0.03;
/** A shorter loop, in quarter notes, is not one. */
const MIN_LOOP = 1 / 16;
const SAME = 1e-6;

export interface SoundingNote {
  track: TrackState;
  event: string;
  key: number;
  at: number;
  off: number;
  velocity: number;
  bend: readonly LinePoint[] | undefined;
}

export interface TrackState {
  readonly id: string;
  output: number;
  instrument: string;
  notes: readonly EngineNote[];
  /** The first note that has not been started yet. */
  next: number;
  sounds: readonly EngineSound[];
}

export interface SequencerSink {
  noteOn(note: SoundingNote): void;
  /** `lastOfKey` is false while another note holds the same key on the same track. */
  noteOff(note: SoundingNote, lastOfKey: boolean): void;
  /** The same key is struck again while it is held. */
  retrigger(note: SoundingNote): void;
  click(accent: boolean): void;
}

export class Sequencer {
  state: TransportState = 'stopped';
  /** Where the song is, in frames from its start. */
  position = 0;
  /** The frame of the audio context that is rendered next; only for what is reported. */
  frame = 0;
  metronome = false;
  /** Set on a jump and on a change of state; whoever reports the position clears it. */
  changed = false;
  /** Set when the song has played to its end. */
  ended = false;
  private map = new TempoMap();
  private sections: readonly PlaySection[] = [];
  private clicks: readonly EngineClick[] = [];
  private nextClick = 0;
  private length = 0;
  private loop: Loop | null = null;
  private inLoop = false;
  /** Set on a jump and on a pause: notes that are held where playing goes on are started again. */
  private chase = false;
  private readonly tracks: TrackState[] = [];
  private readonly sounding: SoundingNote[] = [];
  private readonly spare: SoundingNote[] = [];
  private countIn: CountIn | null = null;
  private countBeat = 0;
  private countFrames = 0;
  private countLength = 0;
  private framesPerBeat = 0;

  constructor(
    readonly sampleRate: number,
    private readonly sink: SequencerSink,
  ) {}

  get quarter(): number {
    return this.map.quarter(this.position / this.sampleRate);
  }

  /** Where the song is after so many frames more. */
  quarterAfter(frames: number): number {
    return this.state === 'playing' ? this.map.quarter((this.position + frames) / this.sampleRate) : this.quarter;
  }

  /** How many notes are held now. */
  get held(): number {
    return this.sounding.length;
  }

  get moving(): boolean {
    return this.state === 'playing' || this.state === 'counting';
  }

  frameOf(quarter: number): number {
    return Math.round(this.map.seconds(quarter) * this.sampleRate);
  }

  setTracks(tracks: readonly EngineTrack[]): void {
    const before = this.tracks.splice(0);
    for (const track of before) {
      const after = tracks.find((t) => t.id === track.id);
      if (after === undefined || after.output !== track.output || after.instrument !== track.instrument) this.releaseTrack(track);
    }
    for (const track of tracks) {
      const state = before.find((t) => t.id === track.id) ?? { id: track.id, output: track.output, instrument: track.instrument, notes: [], next: 0, sounds: [] };
      state.output = track.output;
      state.instrument = track.instrument;
      this.tracks.push(state);
    }
  }

  setTimeline(timeline: EngineTimeline): void {
    const quarter = this.quarter;
    const moved = this.sections.length > 0 && !sameSections(this.sections, timeline.sections);
    // When the repeats or the bars changed, the same place in the score is somewhere else in the played song.
    const target = moved ? samePlace(this.sections, timeline.sections, quarter) : quarter;
    this.map = new TempoMap(timeline.tempos);
    this.sections = timeline.sections;
    this.length = timeline.length;
    this.clicks = timeline.clicks;
    this.position = this.frameOf(target);
    for (const note of this.sounding) {
      note.at += target - quarter;
      note.off += target - quarter;
    }
    this.reindex();
    this.changed = true;
  }

  setNotes(id: string, notes: readonly EngineNote[]): void {
    const track = this.tracks.find((t) => t.id === id);
    if (track === undefined) return;
    track.notes = notes;
    // A held note that is still there goes on, with its new length; one that moved, changed pitch or went is released.
    for (let i = this.sounding.length - 1; i >= 0; i--) {
      const held = this.sounding[i];
      if (held.track !== track) continue;
      const note = find(notes, held);
      if (note === undefined) this.release(i);
      else {
        held.at = note.at;
        held.off = note.at + note.length;
        held.bend = note.bend;
      }
    }
    track.next = this.firstNotStarted(notes);
  }

  setSounds(id: string, sounds: readonly EngineSound[]): void {
    const track = this.tracks.find((t) => t.id === id);
    if (track !== undefined) track.sounds = sounds;
  }

  /** The recordings that sound at this frame, each with the frame of its file. Whether one does never changes within what `step` answered. */
  eachSound(visit: (output: number, recording: string, index: number, volume: number) => void): void {
    if (this.state !== 'playing') return;
    for (const { output, sounds } of this.tracks) {
      for (const sound of sounds) {
        const start = this.frameOf(sound.at);
        if (this.position < start || this.position >= this.frameOf(sound.at + sound.length)) continue;
        visit(output, sound.recording, Math.round(sound.from * this.sampleRate) + this.position - start, sound.volume);
      }
    }
  }

  /** How far each held string is bent at this frame. */
  eachBend(visit: (note: SoundingNote, semitones: number) => void): void {
    if (this.sounding.length === 0) return;
    const { quarter } = this;
    for (const note of this.sounding) if (note.bend !== undefined && note.bend.length > 0) visit(note, lineAt(note.bend, quarter - note.at));
  }

  play(countIn?: CountIn): void {
    if (this.moving) return;
    // Played to the end: from the start again, or from that of the loop.
    const past = this.position >= this.frameOf(this.length) && (this.loop === null || this.position >= this.frameOf(this.loop.end));
    if (past) this.jump(this.loop?.start ?? 0);
    if (countIn !== undefined && countIn.beats > 0) {
      this.countIn = countIn;
      this.countBeat = 0;
      this.framesPerBeat = countIn.beatQuarters * this.map.secondsPerQuarter(this.quarter) * this.sampleRate;
      this.countLength = Math.round(countIn.beats * this.framesPerBeat);
      this.countFrames = 0;
      this.state = 'counting';
    } else this.state = 'playing';
    this.changed = true;
  }

  pause(): void {
    if (!this.moving) return;
    this.state = 'paused';
    this.releaseAll();
    this.chase = true;
    this.changed = true;
  }

  stop(): void {
    this.state = 'stopped';
    this.releaseAll();
    this.jump(0);
  }

  seek(quarter: number): void {
    this.releaseAll();
    this.jump(Math.max(0, Math.min(this.length, quarter)));
  }

  setLoop(loop: Loop | null): void {
    this.loop = loop !== null && loop.end - loop.start >= MIN_LOOP ? loop : null;
    this.changed = true;
  }

  /** Does what is due at this frame and answers how many frames, at least 1 and at most `max`, pass before anything else is. */
  step(max: number): number {
    if (this.state === 'counting') return this.countStep(max);
    if (this.state !== 'playing') return max;
    const loopEnd = this.loop === null ? Infinity : this.frameOf(this.loop.end);
    this.inLoop = this.position < loopEnd && this.loop !== null;
    const end = this.inLoop ? loopEnd : this.frameOf(this.length);
    if (this.position >= end) {
      this.releaseAll();
      this.state = 'stopped';
      this.chase = false;
      this.ended = true;
      this.changed = true;
      return max;
    }

    // Ends before starts, so that a key that is struck again has been released.
    for (let i = this.sounding.length - 1; i >= 0; i--) if (this.frameOf(this.sounding[i].off) <= this.position) this.release(i);
    if (this.chase) this.startHeld();
    let next = Math.min(this.position + max, end);
    for (const track of this.tracks) {
      const notes = track.notes;
      while (track.next < notes.length && this.frameOf(notes[track.next].at) <= this.position) this.start(track, notes[track.next++]);
      if (track.next < notes.length) next = Math.min(next, this.frameOf(notes[track.next].at));
      for (const sound of track.sounds) {
        const start = this.frameOf(sound.at);
        const edge = start > this.position ? start : this.frameOf(sound.at + sound.length);
        if (edge > this.position) next = Math.min(next, edge);
      }
    }
    while (this.nextClick < this.clicks.length && this.frameOf(this.clicks[this.nextClick].at) <= this.position) {
      const click = this.clicks[this.nextClick++];
      if (this.metronome) this.sink.click(click.accent);
    }
    if (this.nextClick < this.clicks.length) next = Math.min(next, this.frameOf(this.clicks[this.nextClick].at));
    for (const note of this.sounding) next = Math.min(next, this.frameOf(note.off));
    return Math.max(1, Math.min(max, next - this.position));
  }

  /** The frames of the last `step` have been rendered. */
  commit(frames: number): void {
    this.frame += frames;
    if (this.state === 'counting') {
      this.countFrames += frames;
      if (this.countFrames >= this.countLength) {
        this.state = 'playing';
        this.changed = true;
      }
    } else if (this.state === 'playing') {
      this.position += frames;
      if (this.inLoop && this.loop !== null && this.position >= this.frameOf(this.loop.end)) {
        this.releaseAll();
        this.jump(this.loop.start);
      }
    }
  }

  private countStep(max: number): number {
    const countIn = this.countIn as CountIn;
    if (this.countBeat < countIn.beats && this.countFrames >= Math.round(this.countBeat * this.framesPerBeat)) {
      this.sink.click(this.countBeat % countIn.beatsPerBar === 0);
      this.countBeat++;
    }
    const next = this.countBeat < countIn.beats ? Math.round(this.countBeat * this.framesPerBeat) : this.countLength;
    return Math.max(1, Math.min(max, next - this.countFrames));
  }

  private jump(quarter: number): void {
    this.position = this.frameOf(quarter);
    this.reindex();
    this.chase = true;
    this.changed = true;
  }

  private reindex(): void {
    for (const track of this.tracks) track.next = this.firstNotStarted(track.notes);
    this.nextClick = this.firstNotStarted(this.clicks);
  }

  /** The first whose frame is the current one or later: what is at this frame has not been started yet. */
  private firstNotStarted(list: readonly { readonly at: number }[]): number {
    let low = 0;
    let high = list.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.frameOf(list[middle].at) < this.position) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  private startHeld(): void {
    this.chase = false;
    const least = this.position + MIN_HELD * this.sampleRate;
    for (const track of this.tracks) {
      for (let i = 0; i < track.next; i++) {
        const note = track.notes[i];
        if (this.frameOf(note.at + note.length) >= least) this.start(track, note);
      }
    }
  }

  private start(track: TrackState, note: EngineNote): void {
    let keyHeld = false;
    for (const held of this.sounding) {
      if (held.track !== track || held.key !== note.key) continue;
      // An edit or a new tempo can put a note that already sounds at the current frame again.
      if (held.event === note.event && Math.abs(held.at - note.at) < SAME) return;
      keyHeld = true;
    }
    const sounding = this.spare.pop() ?? { track, event: '', key: 0, at: 0, off: 0, velocity: 0, bend: undefined };
    sounding.track = track;
    sounding.event = note.event;
    sounding.key = note.key;
    sounding.at = note.at;
    sounding.off = note.at + note.length;
    sounding.velocity = note.velocity;
    sounding.bend = note.bend;
    if (keyHeld) this.sink.retrigger(sounding);
    this.sounding.push(sounding);
    this.sink.noteOn(sounding);
  }

  private release(index: number): void {
    const note = this.sounding[index];
    // Swapped with the last one and popped, as splice would make a new array on the audio thread.
    const last = this.sounding.pop() as SoundingNote;
    if (last !== note) this.sounding[index] = last;
    let lastOfKey = true;
    for (const other of this.sounding) if (other.track === note.track && other.key === note.key) lastOfKey = false;
    this.sink.noteOff(note, lastOfKey);
    this.spare.push(note);
  }

  private releaseTrack(track: TrackState): void {
    for (let i = this.sounding.length - 1; i >= 0; i--) if (this.sounding[i].track === track) this.release(i);
  }

  private releaseAll(): void {
    for (let i = this.sounding.length - 1; i >= 0; i--) this.release(i);
  }
}

/** The held note among new notes: the same stored note and pitch at the same time. */
function find(notes: readonly EngineNote[], held: SoundingNote): EngineNote | undefined {
  let low = 0;
  let high = notes.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (notes[middle].at < held.at - SAME) low = middle + 1;
    else high = middle;
  }
  for (let i = low; i < notes.length && notes[i].at <= held.at + SAME; i++) {
    if (notes[i].event === held.event && notes[i].key === held.key) return notes[i];
  }
  return undefined;
}

const sameSections = (a: readonly PlaySection[], b: readonly PlaySection[]): boolean => {
  // The last bar may move without anything before it moving: then played times keep their meaning.
  if (a.length !== b.length) return false;
  return a.every((s, i) => s.from === b[i].from && s.at === b[i].at && (i === a.length - 1 || s.to === b[i].to));
};

/** The played time, in the new order of bars, of the place in the score that is at `quarter` now; the pass nearest to it. */
function samePlace(before: readonly PlaySection[], after: readonly PlaySection[], quarter: number): number {
  const section = before.findLast((s) => s.at <= quarter) ?? before[0];
  const score = section.from + quarter - section.at;
  let best: number | undefined;
  for (const s of after) {
    if (score < s.from || score >= s.to) continue;
    const time = s.at + score - s.from;
    if (best === undefined || Math.abs(time - quarter) < Math.abs(best - quarter)) best = time;
  }
  // The bar is gone: stay at the same time.
  return best ?? quarter;
}
