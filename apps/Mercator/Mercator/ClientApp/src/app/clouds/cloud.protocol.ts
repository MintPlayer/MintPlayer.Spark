import type { CloudProblem, CloudTrouble, KeptCloud } from '@mintplayer/mercator-cloud';

// What a page and the worker that opens a point cloud say to each other (docs/mercator_point_clouds_PRD.md D2, D4).

/** Where the coordinates of a cloud belong, and who says so. */
export interface CloudSystem {
  /** An EPSG code such as `EPSG:31370`; null for a system of its own, or one that isn't known. */
  readonly crs: string | null;
  /** How many metres the unit of the files is. */
  readonly unit: number;
  /** The file, the note beside it, or where its points lie; null when nothing says it. */
  readonly from: 'file' | 'note' | 'place' | null;
}

/** What is in the files that were chosen, before a point is read. */
export interface SeenCloud {
  readonly files: readonly { readonly name: string; readonly points: number | null; readonly parts: number }[];
  readonly refused: readonly { readonly name: string; readonly problem: CloudProblem }[];
  readonly fingerprint: string;
  /** About how many points there are: a list doesn't say. */
  readonly points: number;
  readonly system: CloudSystem;
}

export type CloudRequest =
  | { readonly type: 'look'; readonly files: readonly File[] }
  /** Makes tiles of what was looked into, in this folder of the browser's private storage. */
  | { readonly type: 'make'; readonly folder: string };

export type CloudResponse =
  | { readonly type: 'seen'; readonly cloud: SeenCloud }
  | { readonly type: 'progress'; readonly part: number }
  | { readonly type: 'made'; readonly cloud: KeptCloud }
  | { readonly type: 'failed'; readonly trouble: CloudTrouble };
