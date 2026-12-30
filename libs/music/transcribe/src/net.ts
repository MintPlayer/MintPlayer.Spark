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
/** The kinds of instruments that our own network tells apart, in the order of its answer. */
export const KINDS = ['bass', 'keys', 'guitar', 'strings', 'voice', 'lead'] as const;

/** For each frame and key, at `frame * KEYS + key`, from 0 to 1. */
export interface Activations {
  readonly notes: Float32Array;
  readonly onsets: Float32Array;
  /** That a note of an instrument of this kind begins: first all frames and keys of the first of KINDS, then those of the next. */
  readonly kinds: Float32Array;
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

let busy: Promise<unknown> = Promise.resolve();

/**
 * One thing at a time in ONNX Runtime. A run keeps room on the module's stack while it waits, and one that ends in the meantime gives that room
 * away: answers then go missing. A worker of `hear` has a module of its own and one window at a time, but whoever uses this class need not know.
 */
function alone<T>(work: () => Promise<T>): Promise<T> {
  const result = busy.then(work);
  busy = result.catch(() => undefined);
  return result;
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
    const session = await alone(() => ort.InferenceSession.create(networks, { executionProviders: ['wasm'] }));
    return new PitchNet(session, levels, new Front([...ours]), added);
  }

  /** `sound` has WINDOW samples. */
  async run(sound: Float32Array): Promise<Activations> {
    const size = [1, HARMONICS.length, FRAMES, BINS];
    const levels = new ort.Tensor('float32', this.levels.picture(sound), size);
    const picture = new ort.Tensor('float32', Float32Array.from(this.front.picture([...sound], this.added)), size);
    const { notes, onsets, kinds } = await alone(() => this.session.run({ levels, picture }));
    return { notes: notes.data as Float32Array, onsets: onsets.data as Float32Array, kinds: kinds.data as Float32Array };
  }
}
