import type { CloudScan, MatchedOverlap } from '@mintplayer/mercator-cloud';

// What a page and the worker that matches the scans of a job's cloud say to each other (docs/mercator_field_scans_PRD.md D25, D37).

/** The cloud's folder in the browser's private storage, and its scans with where the job put their stations. */
export interface MatchRequest {
  readonly folder: string;
  readonly scans: readonly CloudScan[];
}

export type MatchResponse =
  /** `of` is 0 while the scans are read; then each pair of scans matched counts. */
  | { readonly type: 'progress'; readonly done: number; readonly of: number }
  | { readonly type: 'matched'; readonly overlaps: readonly MatchedOverlap[] }
  /** `gone`: the cloud's folder isn't here, or was never finished. */
  | { readonly type: 'failed'; readonly gone: boolean; readonly message: string };
