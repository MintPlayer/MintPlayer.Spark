import type { StereoOutput } from '../instrument';

/** One note that a synth plays, whatever makes its sound: which key it is, and whether it is still held. */
export abstract class SynthNote<P> {
  active = false;
  held = false;
  output = 0;
  key = 0;
  id = '';
  /** Counts up with every note, so that the oldest one can be taken. */
  age = 0;
  /** What a bend makes of its frequency. */
  pitch = 1;

  start(patch: P, key: number, velocity: number): void {
    this.active = true;
    this.held = true;
    this.key = key;
    this.pitch = 1;
    this.begin(patch, velocity / 127);
  }

  release(): void {
    this.held = false;
    this.letGo();
  }

  stop(): void {
    this.active = false;
    this.held = false;
  }

  /** Makes what a note of this patch needs, before one is played. */
  prepare(_patch: P): void {}

  /** Another sound for the note that sounds: it goes on where it is. */
  abstract change(patch: P): void;
  /** Adds `count` samples from `offset`. */
  abstract render(out: StereoOutput, offset: number, count: number): void;
  protected abstract begin(patch: P, velocity: number): void;
  protected abstract letGo(): void;
}

/** So many notes at once. */
export class Pool<P> {
  private notes = 0;

  constructor(private readonly voices: readonly SynthNote<P>[]) {}

  get count(): number {
    return this.voices.reduce((count, voice) => count + (voice.active ? 1 : 0), 0);
  }

  load(id: string, patch: P): void {
    for (const voice of this.voices) {
      voice.prepare(patch);
      if (voice.active && voice.id === id) voice.change(patch);
    }
  }

  unload(id: string): void {
    for (const voice of this.voices) if (voice.active && voice.id === id) voice.stop();
  }

  play(output: number, id: string, patch: P, key: number, velocity: number): void {
    const voice = this.free();
    voice.output = output;
    voice.id = id;
    voice.age = ++this.notes;
    voice.start(patch, key, velocity);
  }

  release(output: number, key: number): void {
    let oldest: SynthNote<P> | undefined;
    for (const voice of this.voices) {
      if (!voice.active || !voice.held || voice.output !== output || voice.key !== key) continue;
      if (oldest === undefined || voice.age < oldest.age) oldest = voice;
    }
    oldest?.release();
  }

  bend(output: number, key: number, by: number): void {
    for (const voice of this.voices) if (voice.active && voice.held && voice.output === output && voice.key === key) voice.pitch = by;
  }

  render(outputs: StereoOutput[], offset: number, count: number): void {
    for (const voice of this.voices) if (voice.active) voice.render(outputs[voice.output], offset, count);
  }

  /** A silent voice, or else the oldest one that was let go, or else the oldest. */
  private free(): SynthNote<P> {
    let taken = this.voices[0];
    for (const voice of this.voices) {
      if (!voice.active) return voice;
      if (voice.held === taken.held ? voice.age < taken.age : !voice.held) taken = voice;
    }
    return taken;
  }
}
