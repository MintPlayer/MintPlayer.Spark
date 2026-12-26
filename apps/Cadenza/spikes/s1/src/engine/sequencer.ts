/**
 * The song position is counted in samples; ticks become samples through the tempo map, never by adding up
 * block lengths, so nothing drifts. A block is split at every note on, note off and loop end, so an event
 * lands on its exact sample. No DOM, no Web Audio: the worklet and Node run the same code.
 */

export interface Note { id: number; tick: number; dur: number; key: number; vel: number; }
export interface Tempo { tick: number; bpm: number; }
export interface Track { program: number; notes: Note[]; }
export interface Song { ppq: number; tempos: Tempo[]; tracks: Track[]; }
export interface Loop { start: number; end: number; }

export interface SynthLike {
  noteOn(channel: number, key: number, velocity: number): void;
  noteOff(channel: number, key: number): void;
}

export type Command =
  | { type: 'load'; song: Song }
  | { type: 'play' } | { type: 'pause' } | { type: 'stop' }
  | { type: 'seek'; tick: number }
  | { type: 'loop'; loop: Loop | null }
  | { type: 'tempos'; tempos: Tempo[] }
  | { type: 'add'; track: number; note: Note }
  | { type: 'remove'; track: number; id: number }
  | { type: 'update'; track: number; note: Note };

export class TempoMap {
  private ticks: number[] = [0];
  private secs: number[] = [0];
  private perTick: number[];

  constructor(ppq: number, tempos: Tempo[]) {
    const sorted = [...tempos].sort((a, b) => a.tick - b.tick);
    const first = sorted[0]?.tick === 0 ? sorted[0].bpm : 120;
    this.perTick = [60 / (first * ppq)];
    for (const t of sorted) {
      const i = this.ticks.length - 1;
      if (t.tick === this.ticks[i]) { this.perTick[i] = 60 / (t.bpm * ppq); continue; }
      this.secs.push(this.secs[i] + (t.tick - this.ticks[i]) * this.perTick[i]);
      this.ticks.push(t.tick);
      this.perTick.push(60 / (t.bpm * ppq));
    }
  }

  seconds(tick: number): number {
    const i = lastAtMost(this.ticks, tick);
    return this.secs[i] + (tick - this.ticks[i]) * this.perTick[i];
  }

  tick(seconds: number): number {
    const i = lastAtMost(this.secs, seconds);
    return this.ticks[i] + (seconds - this.secs[i]) / this.perTick[i];
  }
}

function lastAtMost(values: number[], x: number): number {
  let lo = 0, hi = values.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (values[mid] <= x) lo = mid; else hi = mid - 1;
  }
  return lo;
}

function lowerBound(notes: Note[], tick: number): number {
  let lo = 0, hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid].tick < tick) lo = mid + 1; else hi = mid;
  }
  return lo;
}

interface Sounding { track: number; id: number; key: number; on: number; off: number; }

export class Sequencer {
  playing = false;
  /** Song position in whole samples. */
  position = 0;
  /** Notes held right now; a key is released only when no entry holds it any more. */
  readonly sounding: Sounding[] = [];
  song: Song = { ppq: 480, tempos: [], tracks: [] };
  private map = new TempoMap(480, []);
  private loop: Loop | null = null;
  /** Notes before this tick have been played (or skipped by a seek). Ticks do not move when the tempo does. */
  private playedTick = 0;
  private readonly synth: SynthLike;
  private readonly sampleRate: number;

  constructor(synth: SynthLike, sampleRate: number) {
    this.synth = synth;
    this.sampleRate = sampleRate;
  }

  get tick(): number { return this.map.tick(this.position / this.sampleRate); }

  sampleOf(tick: number): number { return Math.round(this.map.seconds(tick) * this.sampleRate); }

  apply(command: Command): void {
    switch (command.type) {
      case 'load':
        this.releaseAll();
        this.song = command.song;
        for (const t of this.song.tracks) t.notes.sort((a, b) => a.tick - b.tick);
        this.map = new TempoMap(this.song.ppq, this.song.tempos);
        this.jump(0);
        break;
      case 'play': this.playing = true; break;
      case 'pause': this.playing = false; this.releaseAll(); break;
      case 'stop': this.playing = false; this.releaseAll(); this.jump(0); break;
      case 'seek': this.releaseAll(); this.jump(command.tick); break;
      case 'loop': this.loop = command.loop && command.loop.end > command.loop.start ? command.loop : null; break;
      case 'tempos': {
        const exact = this.tick;
        this.song.tempos = command.tempos;
        this.map = new TempoMap(this.song.ppq, command.tempos);
        this.position = Math.round(this.map.seconds(exact) * this.sampleRate);
        break;
      }
      case 'add': this.insert(command.track, command.note); break;
      case 'remove':
        this.delete(command.track, command.id);
        this.release(s => s.track === command.track && s.id === command.id);
        break;
      case 'update': {
        this.delete(command.track, command.note.id);
        this.insert(command.track, command.note);
        const n = command.note;
        // A held note that moved or changed pitch is released, not restarted; a new length just moves its end.
        this.release(s => s.track === command.track && s.id === n.id && (s.on !== n.tick || s.key !== n.key));
        for (const s of this.sounding) if (s.track === command.track && s.id === n.id) s.off = n.tick + n.dur;
        break;
      }
    }
  }

  /** Renders `frames` samples in segments, firing events on the sample where each segment starts. */
  render(frames: number, segment: (offset: number, count: number) => void): void {
    let offset = 0;
    while (offset < frames) {
      if (!this.playing) { segment(offset, frames - offset); return; }
      const loop = this.loop;
      const loopEnd = loop ? this.sampleOf(loop.end) : Infinity;
      const inLoop = this.position < loopEnd;

      // Offs before ons, so a repeated key is released before it is struck again.
      this.release(s => this.sampleOf(s.off) <= this.position);
      const from = this.playedTick;
      const to = this.map.tick((this.position + 0.5) / this.sampleRate);
      let next = this.position + (frames - offset);
      if (inLoop) next = Math.min(next, loopEnd);
      this.song.tracks.forEach((track, t) => {
        const notes = track.notes;
        let i = lowerBound(notes, from);
        for (; i < notes.length && notes[i].tick < to; i++) this.start(t, notes[i]);
        if (i < notes.length) next = Math.min(next, this.sampleOf(notes[i].tick));
      });
      this.playedTick = Math.max(from, to);
      for (const s of this.sounding) next = Math.min(next, this.sampleOf(s.off));

      const count = Math.max(1, Math.min(frames - offset, next - this.position));
      segment(offset, count);
      offset += count;
      this.position += count;
      if (loop && inLoop && this.position >= loopEnd) {
        this.releaseAll();
        this.jump(loop.start);
      }
    }
  }

  private jump(tick: number): void {
    this.position = this.sampleOf(tick);
    this.playedTick = tick;
  }

  private start(track: number, note: Note): void {
    if (this.sounding.some(s => s.track === track && s.id === note.id)) return;
    if (this.sounding.some(s => s.track === track && s.key === note.key)) this.synth.noteOff(track, note.key);
    this.sounding.push({ track, id: note.id, key: note.key, on: note.tick, off: note.tick + note.dur });
    this.synth.noteOn(track, note.key, note.vel);
  }

  private release(when: (s: Sounding) => boolean): void {
    for (let i = this.sounding.length - 1; i >= 0; i--) {
      const s = this.sounding[i];
      if (!when(s)) continue;
      this.sounding.splice(i, 1);
      if (!this.sounding.some(o => o.track === s.track && o.key === s.key)) this.synth.noteOff(s.track, s.key);
    }
  }

  private releaseAll(): void {
    this.release(() => true);
  }

  private insert(track: number, note: Note): void {
    const notes = this.song.tracks[track].notes;
    notes.splice(lowerBound(notes, note.tick), 0, note);
  }

  private delete(track: number, id: number): void {
    const notes = this.song.tracks[track].notes;
    const i = notes.findIndex(n => n.id === id);
    if (i >= 0) notes.splice(i, 1);
  }
}
