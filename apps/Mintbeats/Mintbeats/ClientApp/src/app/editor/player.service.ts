import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { bankLoader, chooseVariant } from '@mintplayer/music-bank';
import { AudioEngine, type LoadInstrument, type LoadRecording, type Loop, type StripMix, type TransportState } from '@mintplayer/music-engine';
import workletUrl from '@mintplayer/music-engine/worklet' with { loader: 'file' };
import type { Performance, PlayNote, Song, SynthPatch } from '@mintplayer/music-model';
import { perform, playedTime, sampleOf } from '@mintplayer/music-model';
import { wordKey } from '@mintplayer/music-notation';
import { RecordingFiles } from '../audio/recording-files';

// The engine for a page: its state as signals, and what sounds now for the staff to light up. The editor and the play page provide one each.

/** The browser, as far as it says what it can. */
interface DeviceNavigator extends Navigator {
  readonly deviceMemory?: number;
  readonly connection?: { readonly saveData?: boolean };
}

export const isPhone = (): boolean => matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;

/** The size of instrument files that this device gets (D41). */
export function variantHere(): 'small' | 'medium' {
  const device = navigator as DeviceNavigator;
  return chooseVariant({
    deviceMemory: device.deviceMemory,
    coarsePointer: matchMedia('(pointer: coarse)').matches,
    shortSide: Math.min(screen.width, screen.height),
    saveData: device.connection?.saveData,
  });
}

const SAMPLE_RATE = 48_000;

/** The instruments of the bank, and the recordings that are played as one (D60). */
export function instrumentLoader(variant: 'small' | 'medium', loadRecording: LoadRecording): LoadInstrument {
  const bank = bankLoader({ variant });
  return async (id) => {
    const sample = sampleOf(id);
    if (sample === null) return bank(id);
    return { kind: 'sample', channels: await loadRecording(sample.file, SAMPLE_RATE), sampleRate: SAMPLE_RATE, key: sample.key };
  };
}

/** The notes that sound at a time, out of a list in the order in which they start. */
export const soundingAt = (notes: readonly PlayNote[], time: number, longest: number): ReadonlySet<string> => namesAt(notes, time, longest, (note) => note.event);

function namesAt<T extends { readonly at: number; readonly length: number }>(notes: readonly T[], time: number, longest: number, nameOf: (item: T) => string): ReadonlySet<string> {
  let [low, high] = [0, notes.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (notes[middle].at < time - longest) low = middle + 1;
    else high = middle;
  }
  const sounding = new Set<string>();
  for (let i = low; i < notes.length && notes[i].at <= time; i++) if (notes[i].at + notes[i].length > time) sounding.add(nameOf(notes[i]));
  return sounding;
}

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((x) => b.has(x));

@Injectable()
export class PlayerService {
  private readonly recordings = inject(RecordingFiles);
  private engine: AudioEngine | null = null;
  private song: Song | null = null;
  private performance: Performance | null = null;
  private longest = 0;
  private longestWord = 0;
  private frame = 0;

  readonly state = signal<TransportState>('stopped');
  readonly isPlaying = computed(() => this.state() === 'playing' || this.state() === 'counting');
  /** The browser holds the sound back until the user taps. */
  readonly interrupted = signal(false);
  /** Instruments and recordings that are on their way, and those that could not be had. */
  readonly loading = signal<ReadonlySet<string>>(new Set());
  readonly failed = signal<ReadonlySet<string>>(new Set());
  /** The place in the score, in whole notes; null while it stands at the start. */
  readonly playhead = signal<number | null>(null);
  readonly sounding = signal<ReadonlySet<string>>(new Set(), { equal: sameSet });
  /** The syllables that are sung, by note and verse. */
  readonly sung = signal<ReadonlySet<string>>(new Set(), { equal: sameSet });
  readonly metronome = signal(false);
  readonly loop = signal<Loop | null>(null);
  /** The engine could not start: this browser can't play. */
  readonly broken = signal(false);
  /** While something is recorded with it, the song neither jumps nor repeats. */
  readonly isLocked = signal(false);

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      cancelAnimationFrame(this.frame);
      void this.engine?.dispose();
    });
  }

  /** The song as it is now. What plays goes on. */
  setSong(song: Song): void {
    this.song = song;
    this.performance = perform(song);
    this.longest = this.performance.notes.reduce((longest, note) => Math.max(longest, note.length), 0);
    this.longestWord = this.performance.words.reduce((longest, word) => Math.max(longest, word.length), 0);
    // Without a sound yet there is no engine: a page that only shows a song loads no instruments.
    if (this.engine !== null) void this.engine.updateSong(song);
  }

  private start(): AudioEngine {
    if (this.engine !== null) return this.engine;
    const variant = variantHere();
    const engine = new AudioEngine({ workletUrl, loadInstrument: instrumentLoader(variant, this.recordings.load), loadRecording: this.recordings.load, voiceCap: variant === 'small' ? 64 : 128 });
    engine.on('state', (state) => {
      this.state.set(state);
      this.follow();
    });
    engine.on('ended', () => engine.stop());
    engine.on('interrupted', (interrupted) => this.interrupted.set(interrupted));
    engine.on('instrument', ({ instrument, status, error }) => {
      const change = (set: ReadonlySet<string>, has: boolean): ReadonlySet<string> => new Set([...set].filter((x) => x !== instrument).concat(has ? [instrument] : []));
      this.loading.update((set) => change(set, status === 'loading'));
      this.failed.update((set) => change(set, status === 'failed'));
      if (error !== undefined) console.error(`The instrument ${instrument} can't be played: ${error}`);
    });
    // A test that puts a list there gets every note that is played, as it can't listen.
    const { mintbeatsPlayed } = globalThis as { mintbeatsPlayed?: unknown[] };
    if (mintbeatsPlayed !== undefined) {
      engine.on('played', (notes) => mintbeatsPlayed.push(...notes));
      engine.setReporting(true);
    }
    this.engine = engine;
    if (this.song !== null) void engine.setSong(this.song);
    return engine;
  }

  /** The context of the sound, running: call it from a tap. Recording takes place on its clock. */
  async open(): Promise<AudioContext> {
    const engine = this.start();
    if (!(await engine.unlock())) throw new Error('The browser holds the sound back.');
    return engine.audioContext;
  }

  /** The frame of that context at which a place in the score, in whole notes, is played; null while the song does not play. */
  frameOf(score: number): number | null {
    return this.performance === null ? null : (this.engine?.frameAt(playedTime(this.performance, score * 4)) ?? null);
  }

  /** From a tap or a key press. `from` is a place in the score, in whole notes. */
  async play({ from, countIn = false }: { readonly from?: number; readonly countIn?: boolean } = {}): Promise<void> {
    try {
      const engine = this.start();
      if (from !== undefined) this.jump(from);
      await engine.play({ countInBars: countIn ? 1 : 0 });
      this.broken.set(false);
    } catch (error) {
      console.error('The song can\'t be played:', error);
      this.broken.set(true);
    }
  }

  pause(): void {
    this.engine?.pause();
  }

  stop(): void {
    this.engine?.stop();
    this.playhead.set(null);
    this.sounding.set(new Set());
    this.sung.set(new Set());
  }

  toggle(): void {
    if (this.isPlaying()) this.pause();
    else void this.play();
  }

  /** To a place in the score, in whole notes. */
  seek(score: number): void {
    if (!this.isLocked()) this.jump(score);
  }

  private jump(score: number): void {
    if (this.performance === null) return;
    this.start().seek(playedTime(this.performance, score * 4));
    this.playhead.set(score);
  }

  /** Plays a stretch of the score over and over; null ends that. */
  setLoop(stretch: { readonly from: number; readonly to: number } | null): void {
    if (this.performance === null || this.isLocked()) return;
    const from = stretch === null ? 0 : playedTime(this.performance, stretch.from * 4);
    const loop = stretch === null ? null : { start: from, end: from + (stretch.to - stretch.from) * 4 };
    this.loop.set(loop);
    this.start().setLoop(loop);
  }

  setMetronome(on: boolean): void {
    this.metronome.set(on);
    this.start().setMetronome(on);
  }

  setTrackMix(track: string, mix: Partial<StripMix>): void {
    this.engine?.setTrackMix(track, mix);
  }

  /** The track has a sound of its own already. */
  setPlayingAlong(isPlayingAlong: boolean): void {
    this.engine?.setPlayingAlong(isPlayingAlong);
  }

  setTrackSynth(track: string, patch: SynthPatch): void {
    this.engine?.setTrackSynth(track, patch);
  }

  /** Lets a note be heard while it is written. Not while the song plays: it is in it then. */
  preview(track: string, midi: number, velocity = 90, seconds = 0.4): void {
    if (!this.isPlaying()) this.start().preview(track, midi, velocity, seconds);
  }

  /** A key that is played along, until it is let go. Also while the song plays. */
  playKey(track: string, midi: number, velocity: number, isDown: boolean): void {
    this.engine?.playKey(track, midi, velocity, isDown);
  }

  /** The second of the sound's own clock that was heard at a time of the page. */
  heardAt(timeStamp: number): number {
    return this.engine?.heardAt(timeStamp) ?? 0;
  }

  /** The second of that clock at which a place in the score, in whole notes, is heard; null while the song does not play. */
  startOf(score: number): number | null {
    const frame = this.frameOf(score);
    return frame === null || this.engine === null ? null : frame / this.engine.audioContext.sampleRate;
  }

  /** The quarter notes from a place in the score, in whole notes, up to where the song jumps back or ends. */
  roomFrom(score: number): number {
    const section = this.performance?.sections.find((s) => score * 4 >= s.from && score * 4 < s.to);
    return section === undefined ? 0 : section.to - score * 4;
  }

  /** After a call or a lock screen, from a tap. */
  resume(): void {
    void this.engine?.unlock();
  }

  retryInstruments(): void {
    void this.engine?.retryInstruments();
  }

  /** Follows the sound while it plays. */
  private follow(): void {
    cancelAnimationFrame(this.frame);
    const look = (): void => {
      const { engine, performance } = this;
      if (engine === null || performance === null) return;
      const { quarters, score, state } = engine.position();
      // What is heard is a little behind what was asked, so the transport says whether it stands still.
      this.playhead.set(this.state() === 'stopped' ? null : score / 4);
      this.sounding.set(state === 'playing' ? soundingAt(performance.notes, quarters, this.longest) : new Set());
      this.sung.set(state === 'playing' ? namesAt(performance.words, quarters, this.longestWord, (w) => wordKey(w.event, w.syllable.verse)) : new Set());
      if (this.isPlaying()) this.frame = requestAnimationFrame(look);
    };
    look();
  }
}
