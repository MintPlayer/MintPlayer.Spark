import { computed, DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { measureDelay, openMicrophone, readSound, Recorder, reportedDelay } from '@mintplayer/music-engine';
import type { Fraction } from '@mintplayer/music-model';
import { toNumber } from '@mintplayer/music-model';
import { PlayerService } from '../editor/player.service';

// Records the microphone while the song plays, and puts what was sung where it was sung (docs/mintbeats_PRD.md D58, §7.1 S11).

export const MAX_SECONDS = 600;
/** What a chosen file may be before it is made smaller: ten minutes of WAV are 106 MB. */
const MAX_FILE = 250 * 1024 * 1024;
/** After the song has stopped, for the last note to die away. */
const TAIL_MS = 800;
/** Softer than this is no sound: a microphone that is switched off. */
const SILENCE = 0.002;
const DELAYS = 'mintbeats.recording-delay';

export interface Take {
  readonly channels: readonly Float32Array[];
  readonly sampleRate: number;
  /** Where it goes in the song. */
  readonly at: Fraction;
  readonly source: 'microphone' | 'file';
  readonly name: string;
}

export type RecorderState = 'idle' | 'starting' | 'recording' | 'measuring' | 'reading';
/** The names are those of the texts in `app.audio.problem`. */
export type RecorderProblem = 'denied' | 'noMicrophone' | 'failed' | 'silent' | 'notHeard' | 'unreadable' | 'tooLong' | 'tooLarge';

/** The delays that were measured or filled in on this device, in milliseconds per microphone. */
function storedDelays(): Record<string, number> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(DELAYS) ?? '{}');
    return typeof stored === 'object' && stored !== null ? (stored as Record<string, number>) : {};
  } catch {
    return {};
  }
}

const problemOf = (error: unknown): RecorderProblem => {
  const name = error instanceof DOMException ? error.name : '';
  return name === 'NotAllowedError' ? 'denied' : name === 'NotFoundError' ? 'noMicrophone' : 'failed';
};

@Injectable()
export class RecorderService {
  private readonly player = inject(PlayerService);

  readonly state = signal<RecorderState>('idle');
  readonly problem = signal<RecorderProblem | null>(null);
  /** What was recorded or chosen, and waits to be put in the song. */
  readonly take = signal<Take | null>(null);
  /** How much later a recording comes in, in milliseconds. Null: not known yet, then the browser's own figure is taken. */
  readonly delay = signal<number | null>(null);
  readonly seconds = signal(0);
  /** How loud it comes in, 0 to 1. */
  readonly level = signal(0);
  readonly isBusy = computed(() => this.state() !== 'idle');

  private microphone = '';
  private stream: MediaStream | null = null;
  private recorder: Recorder | null = null;
  /** The frame at which the place in the song was heard that the recording goes to. */
  private from: number | null = null;
  private at: Fraction = [0, 1];
  private context: AudioContext | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private tail: ReturnType<typeof setTimeout> | undefined;
  /** Counts the recordings, so that one that was given up does not go on. */
  private asked = 0;

  constructor() {
    const delays = storedDelays();
    this.microphone = Object.keys(delays).at(-1) ?? '';
    this.delay.set(delays[this.microphone] ?? null);
    // The song came to its end, or was stopped by its own button.
    effect(() => {
      const isPlaying = this.player.isPlaying();
      untracked(() => {
        if (isPlaying || this.from === null || this.state() !== 'recording') return;
        clearTimeout(this.tail);
        this.tail = setTimeout(() => this.finish(), TAIL_MS);
      });
    });
    inject(DestroyRef).onDestroy(() => this.giveUp());
  }

  private async open(): Promise<{ context: AudioContext; stream: MediaStream }> {
    // The sound first, while the browser still sees the tap: asking for the microphone can take any time.
    const context = await this.player.open();
    const stream = await openMicrophone();
    this.context = context;
    this.stream = stream;
    const microphone = stream.getAudioTracks()[0]?.getSettings().deviceId ?? '';
    if (microphone !== this.microphone) {
      this.microphone = microphone;
      this.delay.set(storedDelays()[microphone] ?? null);
    }
    return { context, stream };
  }

  /** From a tap. `at` is the start of a bar; with `countIn` a bar of clicks comes before it. */
  async start(at: Fraction, name: string, countIn: boolean): Promise<void> {
    if (this.isBusy()) return;
    const asked = ++this.asked;
    this.begin('starting');
    try {
      this.player.stop();
      this.player.setLoop(null);
      const { context, stream } = await this.open();
      // Given up while the browser asked for the microphone.
      if (asked !== this.asked) return stream.getTracks().forEach((track) => track.stop());
      this.at = at;
      this.recorder = new Recorder(context, stream);
      this.player.isLocked.set(true);
      this.name = name;
      await this.player.play({ from: toNumber(at), countIn });
      if (asked !== this.asked) return;
      if (this.player.broken()) throw new Error('The song does not play.');
      this.state.set('recording');
      this.timer = setInterval(() => this.look(), 50);
    } catch (error) {
      if (asked === this.asked) this.fail(error);
    }
  }

  private name = '';

  private look(): void {
    const { context, recorder } = this;
    if (context === null || recorder === null) return;
    // Known as soon as the song itself plays, after the clicks.
    this.from ??= this.player.frameOf(toNumber(this.at));
    this.level.set(recorder.takePeak());
    if (this.from === null) return;
    const seconds = Math.max(0, context.currentTime - this.from / context.sampleRate);
    this.seconds.set(seconds);
    if (seconds >= MAX_SECONDS) this.finish();
  }

  /** Ends the recording and keeps it. While it still counts in, there is none. */
  finish(): void {
    const { context, recorder, from } = this;
    if (context === null || recorder === null) return;
    if (from === null) return this.giveUp();
    const delay = this.delay();
    const late = delay === null ? reportedDelay(context, this.stream as MediaStream) : delay / 1000;
    const { sampleRate } = context;
    const samples = recorder.stop(from + Math.round(late * sampleRate)).subarray(0, MAX_SECONDS * sampleRate);
    this.giveUp();
    if (samples.length < sampleRate / 10 || !samples.some((s) => Math.abs(s) > SILENCE)) return this.problem.set('silent');
    this.take.set({ channels: [samples], sampleRate, at: this.at, source: 'microphone', name: this.name });
  }

  /** Stops without keeping anything. */
  giveUp(): void {
    this.asked++;
    clearInterval(this.timer);
    clearTimeout(this.tail);
    this.recorder?.stop(0);
    this.recorder = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    if (this.from !== null || this.state() === 'recording') this.player.stop();
    this.from = null;
    this.player.isLocked.set(false);
    this.state.set('idle');
    this.level.set(0);
    this.seconds.set(0);
  }

  /** Plays clicks and listens how late they come back: the speakers have to be on. */
  async measure(): Promise<void> {
    if (this.isBusy()) return;
    const asked = ++this.asked;
    this.begin('measuring');
    try {
      this.player.stop();
      const { context, stream } = await this.open();
      const seconds = await measureDelay(context, stream);
      if (asked !== this.asked) return;
      this.giveUp();
      if (seconds === null) this.problem.set('notHeard');
      else this.setDelay(Math.round(seconds * 10_000) / 10);
    } catch (error) {
      if (asked === this.asked) this.fail(error);
    }
  }

  setDelay(ms: number): void {
    if (!Number.isFinite(ms)) return;
    const delay = Math.max(0, Math.min(1000, ms));
    this.delay.set(delay);
    try {
      // The microphone that was used last comes last.
      const { [this.microphone]: _, ...others } = storedDelays();
      localStorage.setItem(DELAYS, JSON.stringify({ ...others, [this.microphone]: delay }));
    } catch {
      // It then counts until the page is closed.
    }
  }

  /** A sound file from the user's device. */
  async choose(file: File, at: Fraction): Promise<void> {
    if (this.isBusy()) return;
    this.begin('reading');
    try {
      if (file.size > MAX_FILE) return this.problem.set('tooLarge');
      const channels = await readSound(file);
      if (channels[0].length > MAX_SECONDS * 48_000) return this.problem.set('tooLong');
      this.take.set({ channels, sampleRate: 48_000, at, source: 'file', name: file.name.replace(/\.[^.]+$/, '').slice(0, 100) });
    } catch (error) {
      console.error('The file can\'t be read:', error);
      this.problem.set('unreadable');
    } finally {
      this.state.set('idle');
    }
  }

  private begin(state: RecorderState): void {
    this.problem.set(null);
    this.take.set(null);
    this.state.set(state);
  }

  private fail(error: unknown): void {
    console.error('Recording failed:', error);
    this.giveUp();
    this.problem.set(problemOf(error));
  }
}
