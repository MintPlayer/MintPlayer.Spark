import type { CloudScan, KeptCloud, MatchedOverlap } from '@mintplayer/mercator-cloud';
import type { StationPlace } from '@mintplayer/mercator-formats';
import type { MatchRequest, MatchResponse } from './scan-match.protocol';

// The scans of a job's cloud matched in a worker (docs/mercator_field_scans_PRD.md D25, D37), for the window of the job's corrections.

/** The part of a worker that this needs, for the tests to stand in for. */
export interface MatchWorker {
  postMessage(request: MatchRequest): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<MatchResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

const startWorker = (): MatchWorker => new Worker(new URL('./scan-match.worker', import.meta.url), { type: 'module' }) as unknown as MatchWorker;

/** What was compared of a job's scans: the overlaps found, how many scans, and the stations whose scans couldn't be (D25). */
export interface ScanComparison {
  readonly overlaps: readonly MatchedOverlap[];
  readonly scans: number;
  /** The records of the stations whose scans weren't compared: the job puts them nowhere, or at no height. */
  readonly unplaced: readonly number[];
}

/**
 * The scans of a job's cloud, each with where the job put its station: `stations` are the job's own read, which placed the scans (D23). A file
 * that came beside the job is no scan of it; a scan whose station has no place or no height can't be compared, and is named.
 */
export function cloudScans(kept: Pick<KeptCloud, 'scans'>, stations: readonly StationPlace[]): { readonly scans: CloudScan[]; readonly unplaced: number[] } {
  const byRecord = new Map(stations.map((station) => [station.record, station]));
  const [scans, unplaced]: [CloudScan[], number[]] = [[], []];
  for (const [part, record] of (kept.scans?.stations ?? []).entries()) {
    if (record === null) continue;
    const station = byRecord.get(record);
    const place = station?.place ?? null;
    if (station === undefined || place === null || place.z === null) {
      if (!unplaced.includes(record)) unplaced.push(record);
      continue;
    }
    scans.push({ part, station: record, place: [place.x, place.y, place.z], eye: [place.x, place.y, place.z + station.instrumentHeight] });
  }
  return { scans, unplaced };
}

/**
 * Matches the scans in a worker of their own, which ends with the answer. Null when the cloud isn't in this browser after all; `signal` stops
 * it, as an `AbortError`.
 */
export function matchCloud(
  folder: string,
  scans: readonly CloudScan[],
  progress: (done: number, of: number) => void,
  signal?: AbortSignal,
  start: () => MatchWorker = startWorker,
): Promise<readonly MatchedOverlap[] | null> {
  return new Promise((resolve, reject) => {
    const stopped = (): DOMException => new DOMException('It was stopped.', 'AbortError');
    if (signal?.aborted === true) return reject(stopped());
    const worker = start();
    const stop = (): void => {
      end();
      reject(stopped());
    };
    const end = (): void => {
      worker.terminate();
      signal?.removeEventListener('abort', stop);
    };
    signal?.addEventListener('abort', stop, { once: true });
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') return progress(data.done, data.of);
      end();
      if (data.type === 'matched') resolve(data.overlaps);
      else if (data.gone) resolve(null);
      else reject(new Error(data.message));
    };
    worker.onerror = ({ message }) => {
      end();
      reject(new Error(message || 'The worker stopped.'));
    };
    worker.postMessage({ folder, scans });
  });
}
