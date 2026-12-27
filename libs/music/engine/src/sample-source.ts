import type { IInstrumentSource, InstrumentData, StereoOutput } from './instrument';

// A recording as an instrument (PRD D60): each key plays it from its start, faster or slower, so higher or lower.

export interface SampleData {
  readonly kind: 'sample';
  /** One channel or two. */
  readonly channels: readonly Float32Array[];
  readonly sampleRate: number;
  /** The key at which it sounds as it was recorded. */
  readonly key: number;
}

const VOICES = 32;
const ATTACK_SECONDS = 0.002;
/** A key that is let go: short enough for a melody, long enough for a drum to ring. */
const RELEASE_SECONDS = 0.15;

class Voice {
  active = false;
  held = false;
  output = 0;
  id = '';
  key = 0;
  age = 0;
  /** The frame of the recording that is played next, between two of them. */
  at = 0;
  step = 1;
  /** What a bend makes of the step. */
  bend = 1;
  volume = 0;
  gain = 0;
}

export class SampleSource implements IInstrumentSource {
  readonly ready = Promise.resolve();
  private readonly loaded = new Map<string, SampleData>();
  private readonly voices = Array.from({ length: VOICES }, () => new Voice());
  private notes = 0;

  constructor(private readonly sampleRate: number) {}

  get voiceCount(): number {
    let count = 0;
    for (const voice of this.voices) if (voice.active) count++;
    return count;
  }

  accepts(data: InstrumentData): data is SampleData {
    return data.kind === 'sample';
  }

  load(id: string, data: InstrumentData): void {
    if (!this.accepts(data)) return;
    if (data.channels.length === 0 || data.channels[0].length === 0) throw new Error('The recording is empty.');
    this.loaded.set(id, data);
  }

  unload(id: string): void {
    for (const voice of this.voices) if (voice.id === id) voice.active = false;
    this.loaded.delete(id);
  }

  has(id: string): boolean {
    return this.loaded.has(id);
  }

  noteOn(output: number, id: string, key: number, velocity: number): void {
    const data = this.loaded.get(id);
    if (data === undefined) return;
    const voice = this.free();
    voice.active = true;
    voice.held = true;
    voice.output = output;
    voice.id = id;
    voice.key = key;
    voice.age = ++this.notes;
    voice.at = 0;
    voice.step = (2 ** ((key - data.key) / 12) * data.sampleRate) / this.sampleRate;
    voice.volume = (Math.max(1, Math.min(127, velocity)) / 127) ** 1.5;
    voice.gain = 0;
    voice.bend = 1;
  }

  bend(output: number, key: number, semitones: number): void {
    const by = 2 ** (semitones / 12);
    for (const voice of this.voices) if (voice.active && voice.held && voice.output === output && voice.key === key) voice.bend = by;
  }

  noteOff(output: number, key: number): void {
    let oldest: Voice | undefined;
    for (const voice of this.voices) {
      if (!voice.active || !voice.held || voice.output !== output || voice.key !== key) continue;
      if (oldest === undefined || voice.age < oldest.age) oldest = voice;
    }
    if (oldest !== undefined) oldest.held = false;
  }

  render(outputs: StereoOutput[], offset: number, count: number): void {
    const [attack, release] = [1 / (ATTACK_SECONDS * this.sampleRate), 1 / (RELEASE_SECONDS * this.sampleRate)];
    for (const voice of this.voices) {
      const data = voice.active ? this.loaded.get(voice.id) : undefined;
      if (data === undefined) continue;
      const left = data.channels[0];
      const right = data.channels[1] ?? left;
      const [outLeft, outRight] = outputs[voice.output];
      for (let k = 0; k < count; k++) {
        voice.gain = voice.held ? Math.min(1, voice.gain + attack) : voice.gain - release;
        if (voice.gain <= 0 || voice.at >= left.length) {
          voice.active = false;
          break;
        }
        const level = voice.gain * voice.volume;
        outLeft[offset + k] += between(left, voice.at) * level;
        outRight[offset + k] += between(right, voice.at) * level;
        voice.at += voice.step * voice.bend;
      }
    }
  }

  /** A silent voice, or else the oldest one that was let go, or else the oldest. */
  private free(): Voice {
    let taken = this.voices[0];
    for (const voice of this.voices) {
      if (!voice.active) return voice;
      if (voice.held === taken.held ? voice.age < taken.age : !voice.held) taken = voice;
    }
    return taken;
  }
}

/** The sound between two samples, by the curve through the four around it. */
function between(samples: Float32Array, at: number): number {
  const i = Math.floor(at);
  const t = at - i;
  const b = samples[i] ?? 0;
  if (t === 0) return b;
  const a = samples[i - 1] ?? b;
  const c = samples[i + 1] ?? 0;
  const d = samples[i + 2] ?? 0;
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}
