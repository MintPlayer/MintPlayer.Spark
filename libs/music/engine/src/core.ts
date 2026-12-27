import { Click } from './click';
import { Compressors } from './compressors';
import { CurveSource } from './curves';
import { Inserts } from './effects/inserts';
import type { IInstrumentSource, InstrumentData, StereoOutput } from './instrument';
import type { EngineCommand, EngineSettings, EngineStatus, EngineTrack, PlayedNote, ScoreUpdate } from './protocol';
import { clickOutput, previewOutput, synthId } from './protocol';
import type { RecordingData } from './recordings';
import { Recordings } from './recordings';
import type { SequencerSink, SoundingNote } from './sequencer';
import { Sequencer } from './sequencer';
import { BLOCK, SoundFontSource } from './soundfont-source';
import { SampleSource } from './sample-source';
import { SynthSource } from './synths';

// The sequencer, the instruments, the note being entered and the metronome, without Web Audio. The worklet and the tests run exactly this.

export class EngineCore implements SequencerSink {
  readonly sequencer: Sequencer;
  /** What was played since the list was last emptied, when `reporting`. */
  readonly played: PlayedNote[] = [];
  reporting = false;
  private readonly ticker: Click;
  private readonly recordings: Recordings;
  private readonly compressors: Compressors;
  private readonly inserts: Inserts;
  private readonly curves: CurveSource;
  /** Made once, so that no block makes a new one. */
  private readonly want = (output: number, recording: string, index: number, volume: number): void => this.recordings.want(output, recording, index, volume);
  private readonly bendNote = (note: SoundingNote, semitones: number): void => {
    for (const source of this.sources) source.bend(note.track.output, note.key, semitones);
  };
  /** The tracks with a sound of their own. */
  private own: ReadonlySet<string> = new Set();
  private tracks: readonly EngineTrack[] = [];
  /** The keys that are played along, and on which output each began to sound. */
  private readonly keys = new Map<string, { readonly key: number; readonly output: number }>();
  private preview: { key: number; frames: number } | null = null;

  constructor(
    readonly sampleRate: number,
    private readonly settings: EngineSettings,
    private readonly sources: readonly IInstrumentSource[] = [new SoundFontSource(sampleRate, settings.voiceCap), new SynthSource(sampleRate), new SampleSource(sampleRate)],
  ) {
    this.sequencer = new Sequencer(sampleRate, this);
    this.ticker = new Click(sampleRate);
    this.recordings = new Recordings(sampleRate);
    this.compressors = new Compressors(sampleRate);
    this.inserts = new Inserts(sampleRate);
    this.curves = new CurveSource(sampleRate, settings);
  }

  /** Resolves when instruments may be loaded. */
  get ready(): Promise<void> {
    return Promise.all(this.sources.map((s) => s.ready)).then(() => undefined);
  }

  get voiceCount(): number {
    let count = this.recordings.voiceCount;
    for (const source of this.sources) count += source.voiceCount;
    return count;
  }

  load(id: string, data: InstrumentData | RecordingData): void {
    if (data.kind === 'recording') return this.recordings.load(id, data);
    const source = this.sources.find((s) => s.accepts(data));
    if (source === undefined) throw new Error(`No instrument of the kind "${data.kind}".`);
    source.load(id, data);
  }

  apply(command: EngineCommand): void {
    switch (command.type) {
      case 'update':
        this.update(command.update);
        break;
      case 'play':
        this.sequencer.play(command.countIn);
        break;
      case 'pause':
        this.sequencer.pause();
        break;
      case 'stop':
        this.sequencer.stop();
        break;
      case 'seek':
        this.sequencer.seek(command.quarter);
        break;
      case 'loop':
        this.sequencer.setLoop(command.loop);
        break;
      case 'metronome':
        this.sequencer.metronome = command.on;
        break;
      case 'preview':
        this.startPreview(command.instrument, command.key, command.velocity, command.seconds);
        break;
      case 'key':
        this.playKey(command.track, command.key, command.velocity, command.isDown);
        break;
      case 'synth':
        if (this.own.has(command.track)) this.load(synthId(command.track), { kind: 'synth', patch: command.patch });
        break;
      case 'unload':
        for (const source of this.sources) source.unload(command.id);
        this.recordings.unload(command.id);
        break;
      case 'report':
        this.reporting = command.on;
        this.played.length = 0;
        break;
    }
  }

  /** Renders one block into `outputs`, which the caller has zeroed. `frame` is that of the audio context at the start of it. */
  render(outputs: StereoOutput[], frames: number, frame: number): void {
    this.sequencer.frame = frame;
    let offset = 0;
    while (offset < frames) {
      let count = Math.min(BLOCK, frames - offset);
      if (this.preview !== null) count = Math.min(count, this.preview.frames);
      count = this.sequencer.step(count);
      this.sequencer.eachBend(this.bendNote);
      for (const source of this.sources) source.render(outputs, offset, count);
      this.recordings.begin();
      this.sequencer.eachSound(this.want);
      this.recordings.render(outputs, offset, count);
      this.compressors.process(outputs, offset, count);
      this.inserts.process(outputs, offset, count);
      this.curves.render(outputs, offset, count, this.sequencer.quarter, this.sequencer.quarterAfter(count));
      this.ticker.render(outputs[clickOutput(this.settings)], offset, count);
      this.sequencer.commit(count);
      if (this.preview !== null && (this.preview.frames -= count) <= 0) this.endPreview();
      offset += count;
    }
  }

  /** Writes into `status`, so that reporting the position makes nothing new on the audio thread. */
  writeStatus(status: { -readonly [K in keyof EngineStatus]: EngineStatus[K] }): void {
    status.frame = this.sequencer.frame;
    status.quarter = this.sequencer.quarter;
    status.state = this.sequencer.state;
    status.voices = this.voiceCount;
  }

  noteOn(note: SoundingNote): void {
    let sounds = false;
    for (const source of this.sources) {
      if (!source.has(note.track.instrument)) continue;
      // The key may have been bent when it sounded last.
      source.bend(note.track.output, note.key, 0);
      source.noteOn(note.track.output, note.track.instrument, note.key, note.velocity);
      sounds = true;
    }
    if (this.reporting) this.report(true, note, sounds);
  }

  noteOff(note: SoundingNote, lastOfKey: boolean): void {
    if (lastOfKey) for (const source of this.sources) source.noteOff(note.track.output, note.key);
    if (this.reporting) this.report(false, note, this.sources.some((s) => s.has(note.track.instrument)));
  }

  retrigger(note: SoundingNote): void {
    for (const source of this.sources) source.noteOff(note.track.output, note.key);
  }

  click(accent: boolean): void {
    this.ticker.start(accent);
  }

  private report(on: boolean, note: SoundingNote, sounds: boolean): void {
    const { event, key, velocity, track } = note;
    this.played.push({ on, frame: this.sequencer.frame, quarter: this.sequencer.quarter, track: track.id, event, key, velocity, sounds });
  }

  private update(update: ScoreUpdate): void {
    if (update.tracks !== undefined) {
      this.tracks = update.tracks;
      this.setSynths(update.tracks);
      this.sequencer.setTracks(update.tracks);
      this.compressors.setTracks(update.tracks);
      this.inserts.setTracks(update.tracks);
      this.curves.setTracks(update.tracks);
    }
    if (update.timeline !== undefined) this.sequencer.setTimeline(update.timeline);
    for (const { track, notes } of update.notes ?? []) this.sequencer.setNotes(track, notes);
    for (const { track, sounds } of update.sounds ?? []) this.sequencer.setSounds(track, sounds);
    for (const { track, curves } of update.curves ?? []) this.curves.setCurves(track, curves);
  }

  /** The sounds that tracks have of their own. A note that sounds takes the change along. */
  private setSynths(tracks: readonly EngineTrack[]): void {
    const own = new Set<string>();
    for (const { id, synth } of tracks) {
      if (synth === undefined) continue;
      own.add(id);
      this.load(synthId(id), { kind: 'synth', patch: synth });
    }
    for (const id of this.own) if (!own.has(id)) for (const source of this.sources) source.unload(synthId(id));
    this.own = own;
  }

  private playKey(id: string, key: number, velocity: number, isDown: boolean): void {
    const name = `${id}/${key}`;
    const held = this.keys.get(name);
    if (held !== undefined) for (const source of this.sources) source.noteOff(held.output, key);
    this.keys.delete(name);
    const track = this.tracks.find((t) => t.id === id);
    const source = track === undefined ? undefined : this.sources.find((s) => s.has(track.instrument));
    if (!isDown || track === undefined || source === undefined) return;
    source.bend(track.output, key, 0);
    source.noteOn(track.output, track.instrument, key, velocity);
    this.keys.set(name, { key, output: track.output });
  }

  private startPreview(instrument: string, key: number, velocity: number, seconds: number): void {
    this.endPreview();
    const source = this.sources.find((s) => s.has(instrument));
    if (source === undefined) return;
    source.noteOn(previewOutput(this.settings), instrument, key, velocity);
    this.preview = { key, frames: Math.max(1, Math.round(seconds * this.sampleRate)) };
  }

  private endPreview(): void {
    if (this.preview === null) return;
    for (const source of this.sources) source.noteOff(previewOutput(this.settings), this.preview.key);
    this.preview = null;
  }
}
