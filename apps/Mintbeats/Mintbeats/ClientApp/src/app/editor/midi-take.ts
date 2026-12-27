import { computed, DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import type { Grid, PlayedKey } from '@mintplayer/music-formats';
import { placeTake } from '@mintplayer/music-formats';
import type { Fraction, Song } from '@mintplayer/music-model';
import { barStart, scoreQuarters, toNumber } from '@mintplayer/music-model';
import { SongStore } from '../song/song-store';
import { EditorService } from './editor.service';
import { PlayerService } from './player.service';

export type TakeState = 'idle' | 'starting' | 'recording';

/** What was played and waits to be written. */
export interface MidiTake {
  readonly track: string;
  readonly at: Fraction;
  readonly keys: readonly PlayedKey[];
}

/** A key that went down, in seconds of the sound's own clock. */
interface Press {
  readonly key: number;
  readonly velocity: number;
  readonly from: number;
  to: number | null;
  until: number | null;
}

/** The computer's keyboard as a piano, by where a key is and not by its letter: the middle row has the white keys, the row above it the black ones. */
const PIANO: Readonly<Record<string, number>> = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15,
  Semicolon: 16,
};
const COMPUTER_VELOCITY = 90;
/** The last keys may still be on their way when the song has ended. */
const TAIL_MS = 150;

/** The keys as they were pressed, in quarter notes from the place in the score where the sound was at `start`. */
export function playedKeys(song: Song, at: Fraction, start: number, end: number, presses: readonly Press[]): readonly PlayedKey[] {
  const from = toNumber(at) * 4;
  const first = scoreQuarters(song, from, 1);
  // In front of the start there is only the count-in, at the tempo of the start.
  const quarters = (seconds: number): number => (seconds < start ? (seconds - start) * first : scoreQuarters(song, from, seconds - start));
  return presses
    .filter((p) => p.from < end)
    .map((p) => {
      const to = Math.max(p.from, p.to ?? end);
      return { key: p.key, velocity: p.velocity, from: quarters(p.from), to: quarters(to), until: quarters(Math.max(to, p.until ?? end)) };
    });
}

/** Plays along on the track that is worked on, and records what is played (docs/mintbeats_PRD.md D70). */
@Injectable()
export class MidiTakeService {
  private readonly player = inject(PlayerService);
  private readonly store = inject(SongStore);
  private readonly editor = inject(EditorService);

  /** Keys play instead of writing at the caret. */
  readonly isOpen = signal(false);
  readonly state = signal<TakeState>('idle');
  readonly take = signal<MidiTake | null>(null);
  readonly nothing = signal(false);
  readonly octave = signal(4);
  readonly isBusy = computed(() => this.state() !== 'idle');

  /** What sounds now, with the track that it sounds on. */
  private readonly sounding = new Map<number, string>();
  private readonly down = new Map<number, Press | null>();
  /** Which key of the computer plays what, so that another octave lets go of the right one. */
  private readonly typed = new Map<string, number>();
  private isPedalDown = false;
  private presses: Press[] = [];
  private at: Fraction = [0, 1];
  private track = '';
  private start: number | null = null;
  private room = Infinity;
  private timer: ReturnType<typeof setInterval> | undefined;
  private tail: ReturnType<typeof setTimeout> | undefined;
  private clicked = false;

  constructor() {
    effect(() => {
      const isPlaying = this.player.isPlaying();
      untracked(() => {
        if (isPlaying || this.start === null || this.state() !== 'recording') return;
        clearTimeout(this.tail);
        this.tail = setTimeout(() => this.finish(), TAIL_MS);
      });
    });
    inject(DestroyRef).onDestroy(() => this.close());
  }

  /** From a tap: the sound has to be allowed to start. */
  async open(): Promise<void> {
    this.isOpen.set(true);
    await this.player.open().catch(() => undefined);
    // It may have been closed meanwhile.
    this.player.setPlayingAlong(this.isOpen());
  }

  close(): void {
    if (this.isBusy()) this.giveUp();
    this.letGo();
    this.take.set(null);
    this.isOpen.set(false);
    this.player.setPlayingAlong(false);
  }

  /** A key of a MIDI keyboard or of the computer. `at` is the time of its event. */
  key(key: number, isDown: boolean, velocity: number, at: number): void {
    const held = this.down.get(key);
    if (held !== undefined) {
      this.down.delete(key);
      if (held !== null) held.to = this.player.heardAt(at);
      if (!this.isPedalDown || isDown) this.silence(key, at);
    }
    if (!isDown) return;
    // Under the pedal the last one still sounds.
    this.silence(key, at);
    const track = this.isBusy() ? this.track : this.store.active();
    if (track === null) return;
    this.player.playKey(track, key, velocity, true);
    this.sounding.set(key, track);
    const press: Press | null = this.isBusy() ? { key, velocity, from: this.player.heardAt(at), to: null, until: null } : null;
    if (press !== null) this.presses.push(press);
    this.down.set(key, press);
  }

  pedal(isDown: boolean, at: number): void {
    this.isPedalDown = isDown;
    if (!isDown) for (const key of [...this.sounding.keys()]) if (!this.down.has(key)) this.silence(key, at);
  }

  private silence(key: number, at: number): void {
    const track = this.sounding.get(key);
    if (track === undefined) return;
    this.sounding.delete(key);
    this.player.playKey(track, key, 0, false);
    const press = this.presses.findLast((p) => p.key === key);
    if (press !== undefined) press.until ??= this.player.heardAt(at);
  }

  /** Everything that sounds stops: the page lost the focus, so it hears no key any more. */
  letGo(): void {
    const now = performance.now();
    this.isPedalDown = false;
    this.typed.clear();
    for (const key of [...this.down.keys()]) this.key(key, false, 0, now);
    for (const key of [...this.sounding.keys()]) this.silence(key, now);
  }

  /** False: the key says nothing here. */
  press(event: KeyboardEvent): boolean {
    if (!this.isOpen() || event.ctrlKey || event.metaKey || event.altKey) return false;
    if (event.key === ' ' && this.isBusy()) {
      this.finish();
      return true;
    }
    if (event.code === 'KeyZ' || event.code === 'KeyX') {
      if (!event.repeat) this.octave.update((o) => Math.max(1, Math.min(7, o + (event.code === 'KeyZ' ? -1 : 1))));
      return true;
    }
    if (!Object.hasOwn(PIANO, event.code)) return false;
    if (event.repeat || this.typed.has(event.code)) return true;
    const key = (this.octave() + 1) * 12 + PIANO[event.code];
    this.typed.set(event.code, key);
    this.key(key, true, COMPUTER_VELOCITY, event.timeStamp);
    return true;
  }

  release(event: KeyboardEvent): void {
    const key = this.typed.get(event.code);
    if (key === undefined) return;
    this.typed.delete(event.code);
    this.key(key, false, 0, event.timeStamp);
  }

  /** Records from the bar that the caret is in, after a bar of clicks. */
  async record(): Promise<void> {
    const track = this.store.active();
    if (this.isBusy() || track === null || !this.store.mayEdit()) return;
    const song = this.store.song();
    this.state.set('starting');
    this.take.set(null);
    this.nothing.set(false);
    this.presses = [];
    this.start = null;
    this.track = track;
    this.at = barStart(song, this.editor.bar());
    this.player.stop();
    this.player.setLoop(null);
    this.clicked = this.player.metronome();
    this.player.setMetronome(true);
    this.player.isLocked.set(true);
    // Where a repeat jumps back, one clip can't hold what follows.
    this.room = this.player.roomFrom(toNumber(this.at));
    await this.player.play({ from: toNumber(this.at), countIn: true });
    if (this.state() !== 'starting') return;
    if (this.player.broken()) return this.giveUp();
    this.state.set('recording');
    this.timer = setInterval(() => this.look(), 50);
  }

  private look(): void {
    if (this.start === null) {
      const start = this.player.startOf(toNumber(this.at));
      if (start === null) return;
      this.start = start;
    }
    const past = this.player.heardAt(performance.now()) - this.start;
    if (past > 0 && scoreQuarters(this.store.song(), toNumber(this.at) * 4, past) >= this.room) this.finish();
  }

  finish(): void {
    if (this.state() !== 'recording') return this.giveUp();
    this.look();
    const { start } = this;
    if (start !== null) {
      const song = this.store.song();
      const end = Math.min(this.player.heardAt(performance.now()), start + this.secondsOf(song));
      const keys = playedKeys(song, this.at, start, end, this.presses);
      if (keys.length > 0) this.take.set({ track: this.track, at: this.at, keys });
      else this.nothing.set(true);
    }
    this.giveUp();
  }

  /** How long may be recorded: up to a jump, or to the end of the song. */
  private secondsOf(song: Song): number {
    let [low, high] = [0, 36_000];
    const from = toNumber(this.at) * 4;
    while (high - low > 0.001) {
      const middle = (low + high) / 2;
      if (scoreQuarters(song, from, middle) < this.room) low = middle;
      else high = middle;
    }
    return high;
  }

  /** Stops, and keeps no more than what `finish` took. */
  giveUp(): void {
    if (!this.isBusy()) return;
    clearInterval(this.timer);
    clearTimeout(this.tail);
    this.state.set('idle');
    this.start = null;
    this.presses = [];
    // What is still held down is not of the next recording.
    for (const key of this.down.keys()) this.down.set(key, null);
    this.player.stop();
    this.player.setMetronome(this.clicked);
    this.player.isLocked.set(false);
  }

  /** Writes the take. It can be undone in one step. */
  async keep(grid: Grid): Promise<{ readonly notes: number; readonly isNewTrack: boolean } | null> {
    const take = this.take();
    if (take === null) return null;
    let done: { readonly notes: number; readonly isNewTrack: boolean; readonly track: string } | null = null;
    await this.store.run(
      'take',
      (song, newId) => {
        const placed = placeTake(song, take.track, take.at, take.keys, newId, grid);
        done = placed;
        return placed?.ops ?? [];
      },
      () => {
        this.take.set(null);
        if (done !== null) this.store.activate(done.track);
      },
    );
    return this.take() === null ? done : null;
  }
}
