import type { NetworkShape } from './networks';
import { FINE, SIMPLE } from './networks';

// Splits a song with two networks at once: a fine one on the graphics chip for the voice, the guitar, the piano and the bass, and a simple one in
// several workers for the drums. Where the fine one can't run, the simple one does everything, in fewer parts.

/** In the order in which they are shown. */
export const PARTS = ['vocals', 'guitar', 'piano', 'bass', 'drums', 'other'] as const;
export type Part = (typeof PARTS)[number];

export interface SplitNetwork {
  /** The ONNX file. */
  readonly network: Uint8Array;
  /** Where the WebAssembly of onnxruntime-web is that the worker needs. */
  readonly runtime: string;
}

/** The network first; then one window at a time. */
export type SplitRequest = SplitNetwork | { readonly index: number; readonly left: Float32Array; readonly right: Float32Array };

export interface SplitResponse {
  readonly index: number;
  /** What `NetworkShape.split` gives. */
  readonly sounds: readonly Float32Array[];
}

/** The part of a Worker that is used here. */
export interface SplitWorker {
  onmessage: ((event: MessageEvent<SplitResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: SplitRequest, transfer?: Transferable[]): void;
  terminate(): void;
}

export interface SplitWith extends SplitNetwork {
  readonly createWorker: () => SplitWorker;
  /** How many workers at most. */
  readonly workers: number;
}

export interface SplitOptions {
  /** Runs `simple-worker.ts`. */
  readonly simple: SplitWith;
  /** Runs `fine-worker.ts`; leave it out where `canSplitFinely` says no. */
  readonly fine?: SplitWith;
  readonly signal?: AbortSignal;
  /** Called with what is done, from 0 to 1. */
  readonly progress?: (part: number) => void;
  /** Called when the fine network fails after all, and the simple one begins again. */
  readonly gaveUp?: (error: unknown) => void;
}

export type Sound = readonly [Float32Array, Float32Array];
/** The sound of each part, left and right, at RATE. Without the fine network there is no guitar and no piano; they are in `other`. */
export type SplitSong = Readonly<Partial<Record<Part, Sound>>>;

/** How many windows a song takes, and where each of them begins. The first one begins before the song, where nothing counts yet. */
export const windowsIn = ({ length, overlap }: NetworkShape, samples: number): number => Math.max(1, Math.ceil((samples - (length - 2 * overlap)) / (length - overlap)) + 1);
const startOf = ({ length, overlap }: NetworkShape, index: number): number => index * (length - overlap) - overlap;

/** How much a sample of a window counts. Where two windows overlap, they count as one together. */
const weightAt = ({ length, overlap }: NetworkShape, i: number): number => Math.min(1, (Math.min(i, length - 1 - i) + 0.5) / overlap);

/** A piece of a channel, silent where the song has not begun or has ended. */
function pieceOf(channel: Float32Array, start: number, length: number): Float32Array {
  const piece = new Float32Array(length);
  const from = Math.max(0, start);
  piece.set(channel.subarray(from, Math.max(from, start + length)), from - start);
  return piece;
}

/** What one network makes of the song: the parts that are `wanted`. */
async function run(
  [left, right]: Sound,
  shape: NetworkShape,
  wanted: readonly Part[],
  { createWorker, workers, network, runtime }: SplitWith,
  signal: AbortSignal,
  progress: (part: number) => void,
): Promise<SplitSong> {
  signal.throwIfAborted();
  const song: Partial<Record<Part, Sound>> = {};
  for (const part of wanted) song[part] = [new Float32Array(left.length), new Float32Array(left.length)];
  const count = windowsIn(shape, left.length);
  const running: SplitWorker[] = [];
  let giveUp: (() => void) | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      giveUp = () => reject(signal.reason);
      signal.addEventListener('abort', giveUp);
      let next = 0;
      let done = 0;
      const give = (worker: SplitWorker): void => {
        if (next === count) return;
        const index = next++;
        const [l, r] = [left, right].map((channel) => pieceOf(channel, startOf(shape, index), shape.length));
        worker.postMessage({ index, left: l, right: r }, [l.buffer, r.buffer]);
      };
      for (let i = 0; i < Math.min(workers, count); i++) {
        const worker = createWorker();
        running.push(worker);
        worker.onmessage = ({ data: { index, sounds } }) => {
          const start = startOf(shape, index);
          shape.parts.forEach((part, p) => {
            song[part as Part]?.forEach((sum, side) => {
              const sound = sounds[2 * p + side];
              for (let at = Math.max(0, -start), until = Math.min(shape.length, sum.length - start); at < until; at++) sum[start + at] += sound[at] * weightAt(shape, at);
            });
          });
          done++;
          progress(done / count);
          if (done === count) resolve();
          else give(worker);
        };
        worker.onerror = (event) => reject(new Error(`The sound could not be split: ${event.message}`));
        worker.postMessage({ network, runtime });
        give(worker);
      }
    });
  } finally {
    if (giveUp !== undefined) signal.removeEventListener('abort', giveUp);
    for (const worker of running) worker.terminate();
  }
  return song;
}

/** `channels` are one or two, at RATE. It rejects with the signal's reason when that is aborted. */
export async function split(channels: readonly Float32Array[], { simple, fine, signal, progress, gaveUp }: SplitOptions): Promise<SplitSong> {
  signal?.throwIfAborted();
  const [left, right = left] = channels;
  const mix: Sound = [left, right];
  const stop = new AbortController();
  const follow = (): void => stop.abort(signal?.reason);
  signal?.addEventListener('abort', follow);
  try {
    if (fine !== undefined) {
      const done = { fine: 0, simple: 0 };
      const count = (what: keyof typeof done) => (part: number): void => {
        done[what] = part;
        progress?.(Math.min(done.fine, done.simple));
      };
      const half = new AbortController();
      const both = AbortSignal.any([stop.signal, half.signal]);
      const drums = run(mix, SIMPLE, ['drums'], simple, both, count('simple'));
      // It is looked at below; until then a refusal must not be reported as forgotten.
      drums.catch(() => undefined);
      let parts: SplitSong | null = null;
      try {
        parts = await run(mix, FINE, FINE.parts as readonly Part[], fine, both, count('fine'));
      } catch (error) {
        half.abort();
        stop.signal.throwIfAborted();
        gaveUp?.(error);
        progress?.(0);
      }
      if (parts !== null) {
        const found: SplitSong = { ...parts, ...(await drums) };
        // What is left of the song. The fine network would put the same sound in several of its other instruments.
        const other = mix.map((channel) => channel.slice()) as unknown as Sound;
        for (const part of Object.values(found)) part.forEach((sound, side) => sound.forEach((v, i) => (other[side][i] -= v)));
        return { ...found, other };
      }
    }
    return await run(mix, SIMPLE, SIMPLE.parts as readonly Part[], simple, stop.signal, (part) => progress?.(part));
  } finally {
    signal?.removeEventListener('abort', follow);
  }
}
