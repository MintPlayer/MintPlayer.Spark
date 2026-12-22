/// <reference lib="webworker" />
import { folderDisk, keptIn, scanOverlaps, scanPoints } from '@mintplayer/mercator-cloud';
import { cloudFolder } from './cloud-folders';
import type { MatchRequest, MatchResponse } from './scan-match.protocol';

// Matches the scans of a job's cloud (docs/mercator_field_scans_PRD.md D25, D37): reads each scan's points from the tiles in the browser's
// private storage, then matches each scan with the scans of other stations near it. A page starts one for a comparison, and ends it when that
// is done or no longer wanted. The scans of a job are placed in metres (`placeScan`), so the cloud's unit is the metre.

const scope = self as unknown as DedicatedWorkerGlobalScope;
const say = (response: MatchResponse): void => scope.postMessage(response);

scope.onmessage = async ({ data: { folder, scans } }: MessageEvent<MatchRequest>) => {
  try {
    const handle = await cloudFolder(folder);
    const disk = handle === null ? null : folderDisk(handle);
    const kept = disk === null ? null : await keptIn(disk);
    if (disk === null || kept === null) return say({ type: 'failed', gone: true, message: 'The cloud is not in this browser.' });
    say({ type: 'progress', done: 0, of: 0 });
    const points = await scanPoints(kept.index, disk, scans);
    say({ type: 'matched', overlaps: scanOverlaps(scans, points, (done, of) => say({ type: 'progress', done, of })) });
  } catch (error) {
    say({ type: 'failed', gone: false, message: error instanceof Error ? error.message : String(error) });
  }
};
