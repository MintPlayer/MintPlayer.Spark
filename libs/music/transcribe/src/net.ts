import { Front } from '@mintplayer/music-note-hearing';
import * as ort from 'onnxruntime-web/wasm';
import { PER_OCTAVE, RATE, TONES, tuned } from './filters';
import { BINS, FRAMES, HARMONICS, HOP, Levels } from './levels';
import { gainAt } from './tone';

export { RATE } from './filters';
export { FRAMES, HOP } from './levels';

// Which of a piano's 88 keys sound, and which begin, in a window of about two seconds. Two networks say so, and the answer is their average: Basic
// Pitch by Spotify (Apache 2.0, see NOTICE.md) and one of our own (docs/mintbeats_PRD.md, S22). Each looks at a picture of its own.

export const WINDOW = 2 * RATE - HOP;
export const KEYS = 88;

/** For each frame and key, at `frame * KEYS + key`, from 0 to 1. */
export interface Activations {
  readonly notes: Float32Array;
  readonly onsets: Float32Array;
}

/** What `PitchNet` is made of: the same for every recording. */
export interface Networks {
  /** `assets/filters.bin`. */
  readonly filters: Float32Array;
  /** `assets/note-networks.bin`. */
  readonly networks: Uint8Array;
  /** Where `ort-wasm-simd-threaded.wasm` of onnxruntime-web is; not needed in Node. */
  readonly runtime?: string;
}

export class PitchNet {
  private constructor(
    private readonly session: ort.InferenceSession,
    private readonly levels: Levels,
    private readonly front: Front,
    private readonly added: number[],
  ) {}

  /** `tone` and `cents` are what `toneOf` and `tuningOf` say of the whole recording. */
  static async open({ filters, networks, runtime }: Networks, tone: Float32Array | null = null, cents = 0): Promise<PitchNet> {
    const added = Array.from({ length: TONES }, (_, t) => (tone === null ? 0 : gainAt(tone, t / PER_OCTAVE)));
    const ours = tuned(filters, cents);
    const levels = new Levels(ours, added);
    // More threads need a page that is isolated from others. Several windows are heard at the same time instead.
    ort.env.wasm.numThreads = 1;
    if (runtime !== undefined) ort.env.wasm.wasmPaths = { wasm: runtime };
    const session = await ort.InferenceSession.create(networks, { executionProviders: ['wasm'] });
    return new PitchNet(session, levels, new Front([...ours]), added);
  }

  /** `sound` has WINDOW samples. */
  async run(sound: Float32Array): Promise<Activations> {
    const size = [1, HARMONICS.length, FRAMES, BINS];
    const { notes, onsets } = await this.session.run({
      levels: new ort.Tensor('float32', this.levels.picture(sound), size),
      picture: new ort.Tensor('float32', Float32Array.from(this.front.picture([...sound], this.added)), size),
    });
    return { notes: notes.data as Float32Array, onsets: onsets.data as Float32Array };
  }
}
