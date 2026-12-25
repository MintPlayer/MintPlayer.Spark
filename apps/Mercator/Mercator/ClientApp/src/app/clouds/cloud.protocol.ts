import type { CloudProblem, CloudTrouble, KeptCloud, RwcxPart } from '@mintplayer/mercator-cloud';
import type { ScanPhotograph, ScanStation } from '@mintplayer/mercator-formats';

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
  /** How many bytes the tiles take on the disk at most while they are made (docs/mercator_field_scans_PRD.md D30). */
  readonly room: number;
  readonly system: CloudSystem;
}

/**
 * A file of points; a scan of a job comes with the station that places it (docs/mercator_field_scans_PRD.md D21), and with the photographs its colours come
 * from (D31).
 */
export interface CloudFile {
  readonly file: File;
  readonly station?: ScanStation;
  readonly photographs?: readonly { readonly photograph: ScanPhotograph; readonly file: File }[];
}

/** What the worker that colours a scan is given: the scan, the part it is, its photographs, and the file its colours go to on the cloud's disk. */
export interface ColorRequest {
  readonly folder: string;
  readonly file: File;
  readonly part: RwcxPart;
  readonly photographs: readonly { readonly photograph: ScanPhotograph; readonly file: File }[];
  readonly name: string;
}

export type ColorResponse =
  | { readonly type: 'progress'; readonly done: number; readonly of: number }
  | { readonly type: 'colored' }
  | { readonly type: 'failed'; readonly trouble: CloudTrouble };

export type CloudRequest =
  /** `job` is the name of the job whose scans are among the files: the cloud keeps it (docs/mercator_field_scans_PRD.md D34). */
  /** `source`: that of the job whose scans are among the files, which the kept cloud names (docs/mercator_field_notes_PRD.md D42). */
  | { readonly type: 'look'; readonly files: readonly CloudFile[]; readonly source?: string }
  /** Makes tiles of what was looked into, in this folder of the browser's private storage. */
  | { readonly type: 'make'; readonly folder: string };

export type CloudResponse =
  | { readonly type: 'seen'; readonly cloud: SeenCloud }
  | { readonly type: 'progress'; readonly part: number }
  | { readonly type: 'made'; readonly cloud: KeptCloud }
  | { readonly type: 'failed'; readonly trouble: CloudTrouble };
