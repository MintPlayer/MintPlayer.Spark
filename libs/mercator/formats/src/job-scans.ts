import { type JobRecords, viewOf } from './job-records';

// The scans of a Trimble SX10 in a `.job` (docs/mercator_trimble_files.md §5, docs/mercator_field_scans_PRD.md D24): which file, from
// which station, and how. The points are in the file (`.rwcx`); the record says where the instrument stood. A scan is stored twice,
// first when it was planned, without a file, and then when it was done: the last version counts, and JobRecords gives that one. A record
// that isn't as every real one is gets counted, not guessed at: a misread scan would stand in a place that looks right.

/** The record of a scan. */
const SCAN = 0x8b;

export interface JobScan {
  /** The id of its record. */
  readonly record: number;
  /** The id of its station's record (`0x1d`). */
  readonly station: number;
  readonly kind: 'part' | 'circle' | 'dome';
  /** The file, as seen from the folder `<job> Files`, with `/` between its folders. */
  readonly file: string;
  /** The scan's own id, a GUID. */
  readonly id: string;
  /** As many as its file has. */
  readonly points: number;
  /** The step between two points at 50 m, horizontally and vertically, in metres: 0.05, 0.025 or 0.0125 in every real job. */
  readonly spacing: { readonly horizontal: number; readonly vertical: number };
  /** The correction for the weather that the instrument had, in millionths. Whether its distances have it already is S12's to say. */
  readonly ppm: number;
  /** Deleted on the controller. Its file is still there. */
  readonly isDeleted: boolean;
}

export interface JobScans {
  /** In the order they were made. */
  readonly scans: readonly JobScan[];
  /** How many scan records aren't as every real one is. Their scans are left out, and the user is told how many. */
  readonly unreadable: number;
}

const KINDS: Readonly<Record<number, JobScan['kind']>> = { 1: 'part', 2: 'circle', 3: 'dome' };

/** The text that starts at `from` and ends with a 0, and where the byte after that 0 is; null when no 0 ends it. */
function textAt(body: Uint8Array, from: number): { readonly text: string; readonly next: number } | null {
  const end = body.indexOf(0, from);
  return end < 0 ? null : { text: String.fromCharCode(...body.subarray(from, end)), next: end + 1 };
}

/** A scan's record, or 'unreadable', or null for a scan that was only planned (it has no file). */
function scanOf(records: JobRecords, record: number): JobScan | 'unreadable' | null {
  const frame = records.at(record, SCAN);
  if (frame === undefined || frame.body.length < 30) return 'unreadable';
  const { body } = frame;
  const view = viewOf(frame);
  const file = textAt(body, 29);
  if (file === null) return 'unreadable';
  if (file.text === '') return null;
  const id = textAt(body, file.next);
  // g: everything after the scan's id stands at a fixed distance from it.
  const g = id?.next ?? body.length;
  if (id === null || body.length < g + 62) return 'unreadable';
  const kind = KINDS[view.getUint32(13, true)];
  const ppm = view.getFloat64(21, true);
  const points = view.getUint32(g, true);
  const horizontal = view.getFloat64(g + 36, true);
  const vertical = view.getFloat64(g + 44, true);
  const deleted = body[g + 61];
  const isSpacing = (value: number): boolean => Number.isFinite(value) && value > 0 && value < 1;
  if (kind === undefined || !Number.isFinite(ppm) || Math.abs(ppm) > 1000 || points === 0 || !isSpacing(horizontal) || !isSpacing(vertical) || deleted > 1) return 'unreadable';
  return {
    record,
    station: view.getUint32(1, true),
    kind,
    file: file.text.replaceAll('\\', '/'),
    id: id.text,
    points,
    spacing: { horizontal, vertical },
    ppm,
    isDeleted: deleted === 1,
  };
}

/** The job's scans: every scan record once, in the order they were made. */
export function readScans(records: JobRecords): JobScans {
  const seen = new Set<number>();
  const scans: JobScan[] = [];
  let unreadable = 0;
  for (const frame of records.frames) {
    if (frame.type !== SCAN || seen.has(frame.seq)) continue;
    seen.add(frame.seq);
    const scan = scanOf(records, frame.seq);
    if (scan === 'unreadable') unreadable++;
    else if (scan !== null) scans.push(scan);
  }
  return { scans, unreadable };
}
