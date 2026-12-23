import type { MatchedOverlap } from '@mintplayer/mercator-cloud';
import type { GridPlace, StationPlace } from '@mintplayer/mercator-formats';
import { describe, expect, it, vi } from 'vitest';
import { cloudScans, matchCloud, type MatchWorker } from './scan-match';
import type { MatchRequest, MatchResponse } from './scan-match.protocol';

// The scans of a job's cloud matched in a worker (docs/mercator_field_scans_PRD.md D25, D37): which scans it gets, and how its answers end.

/** A station of the job's read: only what the scans need of it. */
const station = (record: number, place: GridPlace | null): StationPlace => ({ record, place, instrumentHeight: 1.5 }) as unknown as StationPlace;

describe('cloudScans', () => {
  it('places each scan where the job put its station, the eye at the instrument, and names the stations it puts nowhere (D25)', () => {
    const kept = { scans: { source: 'a'.repeat(32), stations: [34, null, 35, 36, 34, 35] } };
    const stations = [station(34, { x: 150_000, y: 170_000, z: 20 }), station(35, null), station(36, { x: 150_010, y: 170_000, z: null })];
    const { scans, unplaced } = cloudScans(kept, stations);
    expect(scans).toEqual([
      { part: 0, station: 34, place: [150_000, 170_000, 20], eye: [150_000, 170_000, 21.5] },
      { part: 4, station: 34, place: [150_000, 170_000, 20], eye: [150_000, 170_000, 21.5] },
    ]);
    // A file that came beside the job (null) is no scan of it.
    expect(unplaced).toEqual([35, 36]);
    expect(cloudScans({}, stations)).toEqual({ scans: [], unplaced: [] });
  });
});

describe('matchCloud', () => {
  /** A worker that answers what the test says, and remembers what it was asked. */
  function fakeWorker() {
    const asked: MatchRequest[] = [];
    const worker: MatchWorker = { postMessage: (request) => asked.push(request), terminate: vi.fn(), onmessage: null, onerror: null };
    const say = (data: MatchResponse): void => worker.onmessage?.({ data } as MessageEvent<MatchResponse>);
    return { worker, asked, say };
  }
  const overlap: MatchedOverlap = { from: 34, to: 35, shift: [0.01, 0, 0], turn: 0, covariance: new Array(16).fill(0), hits: 4000, after: 0.002 };

  it('asks for the folder and its scans, passes on how far it is, and ends the worker with the overlaps', async () => {
    const { worker, asked, say } = fakeWorker();
    const steps: [number, number][] = [];
    const found = matchCloud('abc', [], (done, of) => steps.push([done, of]), undefined, () => worker);
    expect(asked).toEqual([{ folder: 'abc', scans: [] }]);
    say({ type: 'progress', done: 0, of: 0 });
    say({ type: 'progress', done: 1, of: 2 });
    say({ type: 'matched', overlaps: [overlap] });
    await expect(found).resolves.toEqual([overlap]);
    expect(steps).toEqual([
      [0, 0],
      [1, 2],
    ]);
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('answers null when the cloud is not in this browser, and fails with what went wrong otherwise', async () => {
    const gone = fakeWorker();
    const none = matchCloud('abc', [], () => undefined, undefined, () => gone.worker);
    gone.say({ type: 'failed', gone: true, message: 'The cloud is not in this browser.' });
    await expect(none).resolves.toBeNull();
    const broken = fakeWorker();
    const failed = matchCloud('abc', [], () => undefined, undefined, () => broken.worker);
    broken.say({ type: 'failed', gone: false, message: 'Out of memory' });
    await expect(failed).rejects.toThrow('Out of memory');
    expect(broken.worker.terminate).toHaveBeenCalledOnce();
  });

  it('ends the worker when it is stopped, and starts none when it was stopped before', async () => {
    const { worker } = fakeWorker();
    const stop = new AbortController();
    const found = matchCloud('abc', [], () => undefined, stop.signal, () => worker);
    stop.abort();
    await expect(found).rejects.toMatchObject({ name: 'AbortError' });
    expect(worker.terminate).toHaveBeenCalledOnce();
    const start = vi.fn(() => worker);
    await expect(matchCloud('abc', [], () => undefined, stop.signal, start)).rejects.toMatchObject({ name: 'AbortError' });
    expect(start).not.toHaveBeenCalled();
  });
});
