import type { Command } from './edits';
import { jsonEntries, jsonOf, rootRecord, rootRecordCommand } from './root-records';
import type { RecordObject } from './records';

// The corrections of the jobs a drawing's points were read from (docs/mercator_field_scans_PRD.md D33, D34, D36), in the drawing itself: each
// with whether it is on, so that everyone who opens the drawing, its export and the project's 3D see the state it is in. A switch changes this
// record in the same command as the points it moves, so an undo takes both back. The jobs themselves are files of the drawing (D32), and a job is
// named by its source (docs/mercator_field_notes_PRD.md D42), which every version of its file shares, never by the file's name.

/** The name of the XRecord. */
export const JOBS_RECORD = 'MERCATOR_JOBS';

/** How the corrections that are on move a station of the job, against the job's own (formats' `StationShift`). */
export interface KeptStationShift {
  readonly record: number;
  readonly x: number;
  readonly y: number;
  readonly dx: number;
  readonly dy: number;
  readonly dz: number;
  /** In radians, clockwise from above. */
  readonly turn: number;
}

/** A correction, kept as the reader takes it (formats' `JobCorrection`), and whether it is on. */
export interface KeptCorrection<C = unknown> {
  readonly correction: C;
  readonly on: boolean;
  /** Of a correction the scans proposed (D36, D37): the corrections that were on when it was computed. It rests on them. */
  readonly basis?: readonly C[];
}

/** What a drawing keeps of one job. */
export interface KeptSurveyJob<C = unknown> {
  /** The job's source (docs/mercator_field_notes_PRD.md D42): the id its kept files share, and its points name. */
  readonly source: string;
  readonly corrections: readonly KeptCorrection<C>[];
  /** The stations that the corrections which are on move: the scans of the job's cloud move with them (D23). */
  readonly stations: readonly KeptStationShift[];
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

// Another program may have changed the record: what it holds is taken only when it can be read with.
function isShift(value: unknown): value is KeptStationShift {
  if (value === null || typeof value !== 'object') return false;
  const { record, x, y, dx, dy, dz, turn } = value as { [member in keyof KeptStationShift]?: unknown };
  return Number.isSafeInteger(record) && [x, y, dx, dy, dz, turn].every(isNumber);
}

function isKeptJob(value: unknown): value is KeptSurveyJob {
  if (value === null || typeof value !== 'object') return false;
  const { source, corrections, stations } = value as { [member in keyof KeptSurveyJob]?: unknown };
  return (
    typeof source === 'string' &&
    Array.isArray(corrections) &&
    corrections.every(
      (kept: unknown) =>
        kept !== null &&
        typeof kept === 'object' &&
        typeof (kept as { on?: unknown }).on === 'boolean' &&
        'correction' in kept &&
        ((kept as { basis?: unknown }).basis === undefined || Array.isArray((kept as { basis?: unknown }).basis)),
    ) &&
    Array.isArray(stations) &&
    stations.every(isShift)
  );
}

/** The jobs the drawing keeps corrections of; `isCorrection` says which of their corrections can be read with, and the others are left out. */
export function surveyJobsOf<C>(records: Iterable<readonly [string, RecordObject]>, root: string, isCorrection: (value: unknown) => value is C): KeptSurveyJob<C>[] {
  const found = rootRecord(records, root, JOBS_RECORD);
  const value = found === null ? undefined : jsonOf(found[1]);
  if (!Array.isArray(value)) return [];
  // A basis keeps only what can be read with: a correction left out of it can't be switched off.
  return value.filter(isKeptJob).map((kept) => ({
    ...kept,
    corrections: kept.corrections
      .filter((one): one is KeptCorrection<C> => isCorrection(one.correction))
      .map((one) => (one.basis === undefined ? one : { ...one, basis: one.basis.filter(isCorrection) })),
  }));
}

/** The kept jobs with this one as it now is: in its place, or after the others; a job without a correction any more isn't kept. */
export function withSurveyJob<C>(kept: readonly KeptSurveyJob<C>[], job: KeptSurveyJob<C>): KeptSurveyJob<C>[] {
  const at = kept.findIndex((other) => other.source === job.source);
  const next = at < 0 ? [...kept, job] : kept.map((other, i) => (i === at ? job : other));
  return next.filter(({ corrections }) => corrections.length > 0);
}

/** The command that keeps these jobs in the drawing; null when it keeps just these. `handle` is for a drawing that keeps none yet. */
export function surveyJobsCommand(name: string, records: Iterable<readonly [string, RecordObject]>, root: readonly [string, RecordObject], handle: () => number, jobs: readonly KeptSurveyJob[]): Command | null {
  const existing = rootRecord(records, root[0], JOBS_RECORD);
  if (existing === null ? jobs.length === 0 : JSON.stringify(jsonOf(existing[1])) === JSON.stringify(jobs)) return null;
  return rootRecordCommand(name, root, existing, existing === null ? handle() : 0, JOBS_RECORD, jsonEntries(jobs));
}
