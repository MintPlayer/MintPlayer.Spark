import * as ort from 'onnxruntime-web/wasm';
import type { HeardBeats } from './beats';
import { BANDS, bandsOf, BeatHearing, SPAN, stretchAt, stretchesOf } from './beats';

/** `sound` has one channel at RATE; `network` is `assets/beat-network.bin`. */
export interface BeatRequest {
  readonly network: Uint8Array;
  /** Where `ort-wasm-simd-threaded.wasm` of onnxruntime-web is; not needed in Node. */
  readonly runtime?: string;
  readonly sound: Float32Array;
}

/** What is done, from 0 to 1, or the beats. */
export type BeatResponse = number | HeardBeats;

/** Where the beats are, and which of them begin a bar. One at a time: ONNX Runtime does not do two things at once (see net.ts). */
export async function beatsIn({ network, runtime, sound }: BeatRequest, progress?: (part: number) => void): Promise<HeardBeats> {
  const picture = bandsOf(sound);
  const frames = picture.length / BANDS;
  const hearing = new BeatHearing(frames);
  if (frames === 0) return hearing.times();
  ort.env.wasm.numThreads = 1;
  if (runtime !== undefined) ort.env.wasm.wasmPaths = { wasm: runtime };
  const session = await ort.InferenceSession.create(network, { executionProviders: ['wasm'] });
  try {
    const starts = stretchesOf(frames);
    for (const [i, start] of starts.entries()) {
      const { beat, downbeat } = await session.run({ spect: new ort.Tensor('float32', stretchAt(picture, start), [1, SPAN, BANDS]) });
      hearing.add(start, beat.data as Float32Array, downbeat.data as Float32Array);
      progress?.((i + 1) / starts.length);
    }
  } finally {
    await session.release();
  }
  return hearing.times();
}

/** The part of a Worker that is used here. */
export interface BeatWorker {
  onmessage: ((event: MessageEvent<BeatResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: BeatRequest): void;
  terminate(): void;
}

export interface BeatOptions {
  readonly createWorker: () => BeatWorker;
  readonly signal?: AbortSignal;
  /** Called with what is done, from 0 to 1. */
  readonly progress?: (part: number) => void;
}

/** `beatsIn` in a worker, away from the page. It rejects with the signal's reason when that is aborted. */
export async function hearBeats(request: BeatRequest, { createWorker, signal, progress }: BeatOptions): Promise<HeardBeats> {
  signal?.throwIfAborted();
  const worker = createWorker();
  let giveUp: (() => void) | undefined;
  try {
    return await new Promise<HeardBeats>((resolve, reject) => {
      giveUp = () => reject(signal?.reason);
      signal?.addEventListener('abort', giveUp);
      worker.onmessage = ({ data }) => {
        if (typeof data === 'number') progress?.(data);
        else resolve(data);
      };
      worker.onerror = (event) => reject(new Error(`The beats could not be heard: ${event.message}`));
      worker.postMessage(request);
    });
  } finally {
    if (giveUp !== undefined) signal?.removeEventListener('abort', giveUp);
    worker.terminate();
  }
}
