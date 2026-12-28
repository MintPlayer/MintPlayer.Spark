import { Hearing, windowAt, windowsIn } from './listen';
import { toneOf } from './tone';
import { tuningOf } from './tuning';

// Hears a sound in several workers at once: on one core it takes about a third of the time that the sound lasts, too long for a page to stand still.

/** The network's numbers, and the tone and the tuning of the recording, first; then one window at a time. */
export type HearRequest = { readonly weights: Float32Array; readonly tone: Float32Array | null; readonly cents: number } | { readonly index: number; readonly sound: Float32Array };

export interface HearResponse {
  readonly index: number;
  readonly notes: Float32Array;
  readonly onsets: Float32Array;
}

/** The part of a Worker that is used here. */
export interface HearWorker {
  onmessage: ((event: MessageEvent<HearResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: HearRequest, transfer?: Transferable[]): void;
  terminate(): void;
}

export interface HearOptions {
  /** `assets/basic-pitch.bin`. */
  readonly weights: Float32Array;
  readonly createWorker: () => HearWorker;
  /** How many workers at most. */
  readonly workers: number;
  readonly signal?: AbortSignal;
  /** Called with what is done, from 0 to 1. */
  readonly progress?: (part: number) => void;
}

/** `sound` has one channel at RATE. It rejects with the signal's reason when that is aborted. */
export async function hear(sound: Float32Array, { weights, createWorker, workers, signal, progress }: HearOptions): Promise<Hearing> {
  signal?.throwIfAborted();
  const hearing = new Hearing(sound.length);
  const count = windowsIn(sound.length);
  if (count === 0) return hearing;
  const tone = toneOf(sound);
  const cents = tuningOf(sound);
  const running: HearWorker[] = [];
  let giveUp: (() => void) | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      giveUp = () => reject(signal?.reason);
      signal?.addEventListener('abort', giveUp);
      let next = 0;
      let done = 0;
      const give = (worker: HearWorker): void => {
        if (next === count) return;
        const window = windowAt(sound, next);
        worker.postMessage({ index: next++, sound: window }, [window.buffer]);
      };
      for (let i = 0; i < Math.min(workers, count); i++) {
        const worker = createWorker();
        running.push(worker);
        worker.onmessage = ({ data }) => {
          hearing.add(data.index, data);
          done++;
          progress?.(done / count);
          if (done === count) resolve();
          else give(worker);
        };
        worker.onerror = (event) => reject(new Error(`The sound could not be heard: ${event.message}`));
        worker.postMessage({ weights, tone, cents });
        give(worker);
      }
    });
  } finally {
    if (giveUp !== undefined) signal?.removeEventListener('abort', giveUp);
    for (const worker of running) worker.terminate();
  }
  return hearing;
}
