import type { Performance, Song, SynthPatch } from '@mintplayer/music-model';
import { perform, scoreTime } from '@mintplayer/music-model';
import type { InstrumentEvent, LoadInstrument, LoadRecording } from './instrument-loader';
import { InstrumentLoader } from './instrument-loader';
import { loadAny } from './load-any';
import type { StripMix } from './mixer';
import { Mixer, mixesOf } from './mixer';
import { createEngineNode } from './node';
import { PositionClock } from './position';
import type { EngineSettings, Loop, PlayedNote, TransportState, WorkletMessage, WorkletRequest } from './protocol';
import { DEFAULT_SETTINGS, synthId } from './protocol';
import type { Score } from './score';
import { assignOutputs, changes, countInAt, loadsOf, scoreOf } from './score';

// The page's side of the engine: the audio context and its interruptions, the mixer, the instruments, and the song as it changes.

export interface AudioEngineOptions extends Partial<EngineSettings> {
  /** The address of the prebuilt worklet (see the README). */
  readonly workletUrl: string;
  readonly loadInstrument: LoadInstrument;
  /** Left out: recordings stay silent, and are reported as failed. */
  readonly loadRecording?: LoadRecording;
}

export interface AudioEngineEvents {
  readonly state: TransportState;
  /** The song played to its end. */
  readonly ended: undefined;
  /** True while the browser holds the sound back: after a call, a lock screen or a change of headset. `unlock` from a tap brings it back. */
  readonly interrupted: boolean;
  readonly instrument: InstrumentEvent;
  /** Every note the engine started and ended, after `setReporting(true)`. */
  readonly played: readonly PlayedNote[];
}

type Listener<K extends keyof AudioEngineEvents> = (value: AudioEngineEvents[K]) => void;

export interface PlayOptions {
  /** Bars of clicks before the song starts. */
  readonly countInBars?: number;
}

export interface EnginePosition {
  /** Quarter notes of the played song, repeats written out: what `seek` and `setLoop` take. */
  readonly quarters: number;
  /** The place in the score, in quarter notes: where the staff puts its line. */
  readonly score: number;
  readonly state: TransportState;
}

/** How long `resume` may take before the browser is taken to have refused. */
const RESUME_TIMEOUT = 2000;

export class AudioEngine {
  private readonly settings: EngineSettings;
  private context: AudioContext | undefined;
  private node: Promise<AudioWorkletNode> | undefined;
  private mixer: Mixer | undefined;
  private clock: PositionClock | undefined;
  private readonly loader: InstrumentLoader;
  private readonly listeners = new Map<keyof AudioEngineEvents, Set<(value: never) => void>>();
  private readonly levelMap = new Map<string, number>();
  private song: Song | undefined;
  private performance: Performance | undefined;
  private score: Score | undefined;
  private outputs = new Map<string, number>();
  private transport: TransportState = 'stopped';
  private unlocked = false;
  private interrupted = false;
  /** Counts what the user asked for, so that a `play` that waits for instruments gives up when something else came after it. */
  private asked = 0;
  private masterVolume = 1;
  private clickVolume = 1;
  private isPlayingAlong = false;
  private readonly abort = new AbortController();

  constructor(private readonly options: AudioEngineOptions) {
    this.settings = { maxTracks: options.maxTracks ?? DEFAULT_SETTINGS.maxTracks, voiceCap: options.voiceCap ?? DEFAULT_SETTINGS.voiceCap };
    this.loader = new InstrumentLoader(
      (id) => loadAny(id, options, this.open().sampleRate),
      (request, transfer) => this.post(request, transfer),
      (event) => this.emit('instrument', event),
    );
  }

  on<K extends keyof AudioEngineEvents>(type: K, listener: Listener<K>): () => void {
    let set = this.listeners.get(type);
    if (set === undefined) this.listeners.set(type, (set = new Set()));
    set.add(listener);
    return () => set.delete(listener);
  }

  get state(): TransportState {
    return this.transport;
  }

  /** Call this from a tap or a key press: browsers start sound no other way. Calling it again is harmless. */
  async unlock(): Promise<boolean> {
    const context = this.open();
    this.unlocked = true;
    // Asked before anything is waited for, while the browser still sees the user's gesture.
    const running = await resume(context);
    await this.node;
    // Refused, as without a gesture: said, so that the page can ask for a tap.
    this.setInterrupted(!running);
    return running;
  }

  /** Another song: what played stops. Resolves when its instruments are loaded or have failed. */
  setSong(song: Song): Promise<void> {
    this.stop();
    this.score = undefined;
    this.outputs = new Map();
    return this.apply(song);
  }

  /** The same song after an edit; playing goes on. Resolves when new instruments are loaded or have failed. */
  updateSong(song: Song): Promise<void> {
    return this.apply(song);
  }

  /** The instruments that failed are asked for again. */
  async retryInstruments(): Promise<void> {
    await this.loader.forgetFailed();
    await this.instruments();
  }

  /** Waits for the song's instruments, so call it from the user's gesture. */
  async play(options: PlayOptions = {}): Promise<void> {
    const asked = ++this.asked;
    await this.unlock();
    await this.instruments();
    if (asked !== this.asked || this.song === undefined) return;
    const bars = options.countInBars ?? 0;
    const countIn = bars > 0 ? countInAt(this.song, this.position().quarters, bars) : undefined;
    this.post({ type: 'play', ...(countIn && { countIn }) });
  }

  pause(): void {
    this.command({ type: 'pause' });
  }

  stop(): void {
    this.command({ type: 'stop' });
  }

  seek(quarters: number): void {
    this.command({ type: 'seek', quarter: quarters });
  }

  /** The context of the sound, to record beside what is heard. Its clock is the one of `frameAt`. */
  get audioContext(): AudioContext {
    return this.open();
  }

  /** While the song plays: the frame at which this played time, in quarter notes, leaves the context. Null while it does not. */
  frameAt(quarters: number): number | null {
    const frame = this.clock?.frameAt(quarters) ?? null;
    return frame === null ? null : frame + Math.round((this.mixer?.delay ?? 0) * this.open().sampleRate);
  }

  /** In quarter notes of the played song; `playedTime` of the model gives it for a place in the score. */
  setLoop(loop: Loop | null): void {
    this.open();
    if (this.clock !== undefined) this.clock.loop = loop;
    this.post({ type: 'loop', loop });
  }

  setMetronome(on: boolean): void {
    this.post({ type: 'metronome', on });
  }

  /** Lets a note be heard while it is entered, on the instrument of a track. */
  preview(track: string, key: number, velocity = 90, seconds = 0.5): void {
    const from = this.song?.tracks[track];
    if (from === undefined) return;
    const instrument = from.synth === null ? from.instrument : synthId(track);
    void this.unlock().then(
      async () => {
        if (from.synth === null && !(await this.loader.load(instrument))) return;
        this.mixer?.setPreview(track);
        this.post({ type: 'preview', instrument, key, velocity, seconds });
      },
      // An engine that did not start is reported by `unlock` and `play`.
      () => undefined,
    );
  }

  /** A key that is played along on a track, until it is let go. Unlike `preview` it waits for nothing: `unlock` and the song's instruments come first. */
  playKey(track: string, key: number, velocity: number, isDown: boolean): void {
    this.post({ type: 'key', track, key, velocity, isDown });
  }

  /** The time of the context that was heard at a time of the page, as an event's `timeStamp` says it. Compare it with `frameAt`. */
  heardAt(timeStamp: number): number {
    return outputTime(this.open(), timeStamp);
  }

  /** For a slider while it is dragged; the next change of the song sets what the song says again. */
  setTrackMix(track: string, mix: Partial<StripMix>): void {
    this.mixer?.setTrack(track, mix);
  }

  /** For a slider of the track's own sound while it is dragged, as `setTrackMix`. */
  setTrackSynth(track: string, patch: SynthPatch): void {
    this.post({ type: 'synth', track, patch });
  }

  /** Whether the user plays along, and so has to hear a key as soon as it is pressed. It takes effect once the song stands still. */
  setPlayingAlong(isPlayingAlong: boolean): void {
    this.isPlayingAlong = isPlayingAlong;
    this.fitLimiter();
  }

  private fitLimiter(): void {
    if (this.transport === 'stopped' || this.transport === 'paused') this.mixer?.setQuick(this.isPlayingAlong);
  }

  setMasterVolume(volume: number): void {
    this.masterVolume = volume;
    this.mixer?.setMasterVolume(volume);
  }

  setMetronomeVolume(volume: number): void {
    this.clickVolume = volume;
    this.mixer?.setClickVolume(volume);
  }

  setReporting(on: boolean): void {
    this.post({ type: 'report', on });
  }

  /** Where the song is that is heard now; cheap enough to read every frame. */
  position(): EnginePosition {
    const context = this.context;
    const position = this.clock?.at(context?.state === 'running' ? heardTime(context) - (this.mixer?.delay ?? 0) : undefined) ?? { quarters: 0, state: this.transport };
    const score = this.performance === undefined ? 0 : scoreTime(this.performance, position.quarters);
    return { quarters: position.quarters, score, state: position.state };
  }

  /** The peak of each track, for meters; the same map is filled each time. */
  levels(): ReadonlyMap<string, number> {
    return this.mixer?.levels(this.levelMap) ?? this.levelMap;
  }

  get masterLevel(): number {
    return this.mixer?.masterLevel ?? 0;
  }

  async dispose(): Promise<void> {
    this.asked++;
    this.abort.abort();
    this.listeners.clear();
    const node = await this.node?.catch(() => undefined);
    node?.port.postMessage({ type: 'dispose' });
    this.mixer?.dispose();
    await this.context?.close();
  }

  private command(request: WorkletRequest): void {
    this.asked++;
    this.post(request);
  }

  private post(request: WorkletRequest, transfer: Transferable[] = []): void {
    this.open();
    // Waiting on the same promise keeps the order in which they were asked. A node that could not be made is reported by `unlock`.
    void this.node?.then(
      (node) => node.port.postMessage(request, transfer),
      () => undefined,
    );
  }

  private apply(song: Song): Promise<void> {
    this.open();
    this.song = song;
    this.performance = perform(song);
    this.outputs = assignOutputs(song, this.settings.maxTracks, this.outputs);
    const score = scoreOf(song, this.outputs, this.performance);
    const update = changes(this.score, score);
    this.score = score;
    this.clock?.setTimeline(score.timeline);
    this.post({ type: 'update', update });
    this.mix();
    this.loader.keep(loadsOf(score));
    return this.instruments();
  }

  private async instruments(): Promise<void> {
    if (this.score !== undefined) await Promise.all([...loadsOf(this.score)].map((id) => this.loader.load(id)));
  }

  private mix(): void {
    if (this.mixer === undefined || this.song === undefined) return;
    this.mixer.setSong(this.song.mix, this.song.tempos[0].bpm);
    this.mixer.setTracks(mixesOf(this.song), this.outputs);
  }

  /** The context is made when it is first needed; it stays silent until `unlock`. */
  private open(): AudioContext {
    if (this.context !== undefined) return this.context;
    const context = new AudioContext({ latencyHint: 'interactive' });
    this.context = context;
    this.clock = new PositionClock(context.sampleRate);
    this.node = createEngineNode(context, this.options.workletUrl, this.settings).then((node) => {
      node.port.onmessage = (event) => this.receive(event.data as WorkletMessage);
      this.mixer = new Mixer(context, node, this.settings, true);
      this.mixer.setMasterVolume(this.masterVolume);
      this.mixer.setClickVolume(this.clickVolume);
      this.fitLimiter();
      this.mix();
      return node;
    });
    this.node.catch(() => undefined);
    this.watch(context);
    return context;
  }

  private receive(message: WorkletMessage): void {
    switch (message.type) {
      case 'status':
        this.clock?.push(message);
        if (message.state !== this.transport) {
          this.transport = message.state;
          this.fitLimiter();
          this.emit('state', message.state);
        }
        break;
      case 'ended':
        this.emit('ended', undefined);
        break;
      case 'loaded':
        this.loader.answer(message.id);
        break;
      case 'failed':
        this.loader.answer(message.id, message.error);
        break;
      case 'played':
        this.emit('played', message.notes);
        break;
    }
  }

  private watch(context: AudioContext): void {
    const signal = this.abort.signal;
    context.addEventListener(
      'statechange',
      () => {
        if (!this.unlocked || context.state === 'closed') return;
        // Safari has a state of its own, 'interrupted', for a call or another app that takes the sound.
        const interrupted = context.state !== 'running';
        if (this.setInterrupted(interrupted) && interrupted) void resume(context);
      },
      { signal },
    );
    const recover = () => {
      if (!this.unlocked || document.visibilityState !== 'visible') return;
      void recoverSound(context, this.interrupted);
    };
    document.addEventListener('visibilitychange', recover, { signal });
    navigator.mediaDevices?.addEventListener('devicechange', recover, { signal });
  }

  /** Whether it changed. */
  private setInterrupted(interrupted: boolean): boolean {
    if (interrupted === this.interrupted) return false;
    this.interrupted = interrupted;
    this.emit('interrupted', interrupted);
    return true;
  }

  private emit<K extends keyof AudioEngineEvents>(type: K, value: AudioEngineEvents[K]): void {
    for (const listener of this.listeners.get(type) ?? []) (listener as Listener<K>)(value);
  }
}

/** Without a gesture some browsers leave `resume` waiting for ever, so it is not waited for longer than this. */
function resume(context: AudioContext): Promise<boolean> {
  if (context.state === 'running') return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), RESUME_TIMEOUT);
    context.resume().then(
      () => (clearTimeout(timer), resolve(context.state === 'running')),
      () => (clearTimeout(timer), resolve(false)),
    );
  });
}

async function recoverSound(context: AudioContext, interrupted: boolean): Promise<void> {
  // After an interruption Safari can say 'running' and stay silent; stopping and starting again brings the sound back.
  if (interrupted && context.state === 'running') await context.suspend().catch(() => undefined);
  await resume(context);
}

/** What leaves the device now, in the time of the context; the limiter has held it back for a while by then. */
const heardTime = (context: AudioContext): number => Math.min(outputTime(context, performance.now()), context.currentTime);

/** The context time of the sound that leaves the device at a time of the page. */
function outputTime(context: AudioContext, at: number): number {
  const stamp = context.getOutputTimestamp?.();
  // Before the first sound, and just after an interruption, Chrome gives a context time that has no time of the page beside it.
  return (
    stamp?.contextTime !== undefined && stamp.contextTime > 0 && stamp.performanceTime !== undefined && stamp.performanceTime > 0
      ? stamp.contextTime + (at - stamp.performanceTime) / 1000
      : context.currentTime - (context.outputLatency || context.baseLatency || 0) + (at - performance.now()) / 1000
  );
}
