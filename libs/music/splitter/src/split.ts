import { SplitWindows } from './generated/spectrum';
import type { Part, SplitNetwork } from './net';
import { answerStartOf, LOOKS_AT, PARTS, startOf } from './net';

// Splits a song in several workers at once.

/** The network first; then one window at a time. */
export type SplitRequest = SplitNetwork | { readonly index: number; readonly left: Float32Array; readonly right: Float32Array };

export interface SplitResponse {
  readonly index: number;
  /** What `SplitNet.run` gives. */
  readonly sounds: readonly Float32Array[];
}

/** The part of a Worker that is used here. */
export interface SplitWorker {
  onmessage: ((event: MessageEvent<SplitResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: SplitRequest, transfer?: Transferable[]): void;
  terminate(): void;
}

export interface SplitOptions {
  readonly network: SplitNetwork;
  readonly createWorker: () => SplitWorker;
  /** How many workers at most. */
  readonly workers: number;
  readonly signal?: AbortSignal;
  /** Called with what is done, from 0 to 1. */
  readonly progress?: (part: number) => void;
}

/** The sound of each part, left and right, at RATE. */
export type SplitSong = Readonly<Record<Part, readonly [Float32Array, Float32Array]>>;

/** How loud the network got its practice music, as the root of the mean square. */
const LEVEL = 0.1;

/** What makes a song as loud as that; a song without any sound is left as it is. */
function gainOf(channels: readonly Float32Array[]): number {
  let sum = 0;
  let count = 0;
  for (const channel of channels) {
    for (const v of channel) sum += v * v;
    count += channel.length;
  }
  const level = Math.sqrt(sum / Math.max(1, count));
  return level < 1e-6 ? 1 : LEVEL / level;
}

/** A piece of a channel, silent where the song has not begun or has ended. */
function pieceOf(channel: Float32Array, start: number, gain: number): Float32Array {
  const piece = new Float32Array(LOOKS_AT);
  const from = Math.max(0, -start);
  const until = Math.min(LOOKS_AT, channel.length - start);
  for (let i = from; i < until; i++) piece[i] = channel[start + i] * gain;
  return piece;
}

/** `channels` are one or two, at RATE. It rejects with the signal's reason when that is aborted. */
export async function split(channels: readonly Float32Array[], { network, createWorker, workers, signal, progress }: SplitOptions): Promise<SplitSong> {
  signal?.throwIfAborted();
  const [left, right = left] = channels;
  const song = Object.fromEntries(PARTS.map((part) => [part, [new Float32Array(left.length), new Float32Array(left.length)]])) as unknown as SplitSong;
  if (left.length === 0) return song;
  const gain = gainOf([left, right]);
  const sums = PARTS.flatMap((part) => song[part]);
  const count = SplitWindows.count(left.length);
  const running: SplitWorker[] = [];
  let giveUp: (() => void) | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      giveUp = () => reject(signal?.reason);
      signal?.addEventListener('abort', giveUp);
      let next = 0;
      let done = 0;
      const give = (worker: SplitWorker): void => {
        if (next === count) return;
        const index = next++;
        const [l, r] = [left, right].map((channel) => pieceOf(channel, startOf(index), gain));
        worker.postMessage({ index, left: l, right: r }, [l.buffer, r.buffer]);
      };
      for (let i = 0; i < Math.min(workers, count); i++) {
        const worker = createWorker();
        running.push(worker);
        worker.onmessage = ({ data: { index, sounds } }) => {
          const start = answerStartOf(index);
          sounds.forEach((sound, s) => {
            const sum = sums[s];
            const until = Math.min(sound.length, sum.length - start);
            for (let at = Math.max(0, -start); at < until; at++) sum[start + at] += sound[at] / gain;
          });
          done++;
          progress?.(done / count);
          if (done === count) resolve();
          else give(worker);
        };
        worker.onerror = (event) => reject(new Error(`The sound could not be split: ${event.message}`));
        worker.postMessage(network);
        give(worker);
      }
    });
  } finally {
    if (giveUp !== undefined) signal?.removeEventListener('abort', giveUp);
    for (const worker of running) worker.terminate();
  }
  return song;
}
