import type { PreciseCompressor } from '@mintplayer/music-model';
import { WarmUnit } from './effects/warm-compressor';
import type { StereoOutput } from './instrument';
import type { EngineTrack } from './protocol';
import { BLOCK } from './soundfont-source';

// The compressors of the tracks (PRD D64). They are here and not a node of the browser, because that one holds its track back by 6 ms, so that it would
// sound behind the others, and it can't follow another track.

interface Following {
  readonly output: number;
  /** The output whose level it follows. */
  readonly key: number;
  /** The level of that output in this block, before any compressor worked on it. */
  readonly level: Float32Array;
}

interface Warm extends Following {
  readonly unit: WarmUnit;
}

interface Precise extends Following {
  readonly settings: PreciseCompressor;
  readonly attack: number;
  readonly release: number;
  readonly threshold: number;
  readonly gain: number;
  /** By how many decibels the sound is pressed down now. */
  reduction: number;
}

type Running = Warm | Precise;

const amplitude = (decibels: number): number => Math.pow(10, decibels / 20);

export class Compressors {
  private running: Running[] = [];

  constructor(private readonly sampleRate: number) {}

  setTracks(tracks: readonly EngineTrack[]): void {
    const before = new Map(this.running.map((r) => [r.output, r]));
    const outputs = new Map(tracks.map((t) => [t.id, t.output]));
    this.running = tracks.flatMap(({ output, compressor }): Running[] => {
      if (compressor === null) return [];
      const old = before.get(output);
      const following: Following = {
        output,
        // The track that it followed may be gone.
        key: outputs.get(compressor.key ?? '') ?? output,
        level: old?.level ?? new Float32Array(BLOCK),
      };
      if (compressor.kind === 'warm') {
        const unit = old !== undefined && 'unit' in old ? old.unit : new WarmUnit(this.sampleRate);
        unit.set(compressor);
        return [{ ...following, unit }];
      }
      return [
        {
          ...following,
          settings: compressor,
          attack: this.share(compressor.attack),
          release: this.share(compressor.release),
          threshold: amplitude(compressor.threshold),
          gain: amplitude(compressor.gain),
          // Turning a knob while it plays does not let go of the sound.
          reduction: old !== undefined && 'reduction' in old ? old.reduction : 0,
        },
      ];
    });
  }

  /** Works on at most a block of what the instruments and the recordings made. */
  process(outputs: readonly StereoOutput[], offset: number, count: number): void {
    for (const { key, level } of this.running) {
      const [left, right] = outputs[key];
      for (let i = 0; i < count; i++) level[i] = Math.max(Math.abs(left[offset + i]), Math.abs(right[offset + i]));
    }
    for (const running of this.running) {
      const [left, right] = outputs[running.output];
      if ('unit' in running) running.unit.process(left, right, running.level, offset, count);
      else this.press(running, left, right, offset, count);
    }
  }

  private press(running: Precise, left: Float32Array, right: Float32Array, offset: number, count: number): void {
    const { settings, level, attack, release, threshold, gain } = running;
    const slope = 1 - 1 / settings.ratio;
    let reduction = running.reduction;
    for (let i = 0; i < count; i++) {
      const target = level[i] > threshold ? 20 * Math.log10(level[i] / threshold) * slope : 0;
      reduction += (target - reduction) * (target > reduction ? attack : release);
      if (reduction < 1e-4) reduction = 0;
      const factor = reduction === 0 ? gain : gain * Math.exp(reduction * -0.1151292546497023);
      left[offset + i] *= factor;
      right[offset + i] *= factor;
    }
    running.reduction = reduction;
  }

  /** How much of the way it goes in one sample, to be two thirds there after so many milliseconds. */
  private share(milliseconds: number): number {
    return 1 - Math.exp(-1000 / (Math.max(0.05, milliseconds) * this.sampleRate));
  }
}
