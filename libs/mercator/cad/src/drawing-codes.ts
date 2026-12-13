import type { CodeRow, CodeTable } from '@mintplayer/mercator-survey';
import type { Command } from './edits';
import { jsonEntries, jsonOf, rootRecord, rootRecordCommand } from './root-records';
import type { RecordObject } from './records';

// The codes a drawing was drawn with (docs/mercator_surveying_PRD.md D16): the words, the way of writing and the rows its survey
// uses, in the drawing itself. A library that changes or goes away later doesn't change what is drawn already. One drawing can
// hold surveys of two offices, so each survey (`PointMarks.run`) has the codes it was drawn with.

/** The name of the XRecord. */
export const CODES_RECORD = 'MERCATOR_CODES';

export interface SurveyCodes<R extends CodeRow = CodeRow> extends CodeTable<R> {
  /** The library they came from, by its id, and its name then. */
  readonly library: string;
  readonly name: string;
  /** The surveys drawn with them; null stands for the points that are in none. */
  readonly runs: readonly (number | null)[];
}

/** The codes the drawing keeps. */
export function surveyCodesOf(records: Iterable<readonly [string, RecordObject]>, root: string): SurveyCodes[] {
  const found = rootRecord(records, root, CODES_RECORD);
  const value = found === null ? undefined : jsonOf(found[1]);
  return Array.isArray(value) ? value.filter(isCodes) : [];
}

// Another program may have changed the record: what it holds is taken only when it can be read with.
function isCodes(value: unknown): value is SurveyCodes {
  if (value === null || typeof value !== 'object') return false;
  const { library, name, writing, rows, words, runs } = value as { [member in keyof SurveyCodes]?: unknown };
  const each = (list: unknown, ...members: string[]): boolean => Array.isArray(list) && list.every((item: unknown) => item !== null && typeof item === 'object' && members.every((member) => typeof (item as Record<string, unknown>)[member] === 'string'));
  return (
    typeof library === 'string' &&
    typeof name === 'string' &&
    (writing === 'Spaced' || writing === 'Glued') &&
    each(rows, 'code', 'kind') &&
    each(words, 'word', 'action') &&
    Array.isArray(runs) &&
    runs.every((run) => run === null || typeof run === 'number')
  );
}

/** The kept codes with these in them: their surveys are drawn with nothing else any more. */
export const withSurveyCodes = <R extends CodeRow>(kept: readonly SurveyCodes<R>[], codes: SurveyCodes<R>): SurveyCodes<R>[] => [
  ...kept.map((other) => ({ ...other, runs: other.runs.filter((run) => !codes.runs.includes(run)) })).filter((other) => other.runs.length > 0),
  codes,
];

/** The command that keeps these codes in the drawing; null when it has just these. `handle` is for a drawing that keeps none yet. */
export function surveyCodesCommand(name: string, records: Iterable<readonly [string, RecordObject]>, root: readonly [string, RecordObject], handle: () => number, codes: readonly SurveyCodes[]): Command | null {
  const existing = rootRecord(records, root[0], CODES_RECORD);
  if (existing !== null && JSON.stringify(jsonOf(existing[1])) === JSON.stringify(codes)) return null;
  return rootRecordCommand(name, root, existing, existing === null ? handle() : 0, CODES_RECORD, jsonEntries(codes));
}
