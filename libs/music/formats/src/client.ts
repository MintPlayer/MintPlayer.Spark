import { FormatError } from './errors';
import type { ImportRequest, ImportResponse } from './handle';
import type { ReadResult } from './read';

// Reads a file in a worker of its own, which is ended when it is done or takes too long: a browser cannot limit a worker's memory, so the
// limits of the readers and this timer are the protection (spike S6).

/** The slowest file within the limits takes under 2 s on a desktop (spike S6); a phone is slower. */
export const IMPORT_TIMEOUT = 15_000;

/** The part of a Worker that is used here. */
export interface ImportWorker {
  onmessage: ((event: MessageEvent<ImportResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: ImportRequest): void;
  terminate(): void;
}

export function readInWorker(createWorker: () => ImportWorker, request: ImportRequest, timeout = IMPORT_TIMEOUT): Promise<ReadResult> {
  return new Promise((resolve, reject) => {
    const worker = createWorker();
    const done = () => {
      clearTimeout(timer);
      worker.terminate();
    };
    const timer = setTimeout(() => {
      done();
      reject(new FormatError('timeout'));
    }, timeout);
    worker.onmessage = ({ data }) => {
      done();
      if (data.ok) resolve(data.result);
      else reject(new FormatError(data.error.code, data.error.limit));
    };
    // The worker ran out of memory, or could not be loaded.
    worker.onerror = () => {
      done();
      reject(new FormatError('invalid'));
    };
    worker.postMessage(request);
  });
}
