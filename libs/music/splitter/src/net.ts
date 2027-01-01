import * as ort from 'onnxruntime-web/wasm';
import { Spectrum, SplitWindows } from './generated/spectrum';

// The network that divides music into its parts, on one window of 5.9 seconds (docs/mintbeats_notes_and_tracks_PRD.md S33).

export const RATE = Spectrum.Rate;
/** In the order in which the network gives them. */
export const PARTS = ['vocals', 'bass', 'drums', 'other'] as const;
export type Part = (typeof PARTS)[number];

const { Frames, Bins, Hop, Size } = Spectrum;
/** Where the frames that count begin, in samples after the first one that they reach. */
const FIRST = 2 + Size / 2 / Hop - SplitWindows.Edge;
/** Samples that the frames that count reach; those at the ends are finished by the neighbouring windows. */
export const REACH = (SplitWindows.Kept - 1) * Hop + Size;
/** The samples that all frames of a window look at. */
export const LOOKS_AT = (Frames - 1) * Hop + Size;

/** The first sample of the song that a window looks at; for the first window it lies before the song. */
export const startOf = (window: number): number => (SplitWindows.firstFrame(window) - 2) * Hop - Size / 2;
/** The first sample of the song that the answer of a window belongs to. */
export const answerStartOf = (window: number): number => startOf(window) + SplitWindows.Edge * Hop;

// The generated code only counts in its lists and reads and writes their numbers, which typed arrays do as well and in a quarter of the memory.
const list = (numbers: Float32Array): number[] => numbers as unknown as number[];

export interface SplitNetwork {
  /** The ONNX file. */
  readonly network: Uint8Array;
  /** Where `ort-wasm-simd-threaded.wasm` of onnxruntime-web is; not needed in Node. */
  readonly runtime?: string;
}

export class SplitNet {
  private readonly spectrum = new Spectrum();

  private constructor(private readonly session: ort.InferenceSession) {}

  static async open({ network, runtime }: SplitNetwork): Promise<SplitNet> {
    // More threads need a page that is isolated from others. Several windows are done at the same time instead.
    ort.env.wasm.numThreads = 1;
    if (runtime !== undefined) ort.env.wasm.wasmPaths = { wasm: runtime };
    return new SplitNet(await ort.InferenceSession.create(network, { executionProviders: ['wasm'] }));
  }

  /** `left` and `right` have LOOKS_AT samples. For each part left and right, REACH samples each, to add to the song at `answerStartOf`. */
  async run(left: Float32Array, right: Float32Array): Promise<Float32Array[]> {
    // Frame 4 is the first one that begins at sample 0.
    const mix = this.spectrum.mix(list(left), list(right), 2 + Size / 2 / Hop);
    const feeds = {
      loudness: new ort.Tensor('float32', Float32Array.from(Spectrum.loudness(mix)), [1, 2, Frames, Bins]),
      mix: new ort.Tensor('float32', Float32Array.from(mix), [1, 4, Frames, Bins]),
    };
    const { output } = await this.session.run(feeds);
    const answer = output.data as Float32Array;
    return PARTS.flatMap((_, part) => {
      const [l, r] = [new Float32Array(REACH), new Float32Array(REACH)];
      this.spectrum.addSound(list(answer), part, SplitWindows.Edge, SplitWindows.Edge + SplitWindows.Kept, FIRST, list(l), list(r));
      return [l, r];
    });
  }
}
