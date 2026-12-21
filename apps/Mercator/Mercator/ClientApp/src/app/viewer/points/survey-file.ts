import { decodeText, detectEncoding, isBinary, isControllerJob, isJobFile, isJobXml, openJob, readJobXml, type JobPoints, type JobRefusal, type StationDoubt, type TextEncoding } from '@mintplayer/mercator-formats';
import { lambert72 } from './job-points';

// A survey file that knows its own points (docs/mercator_survey_upload_PRD.md D2, D3): a Trimble `.job`, or its JobXML. Upload on My
// drawings and the import window in a drawing read it here, so they refuse the same files and say the same things of the others. A file
// is told by its content: Trimble Business Center keeps a JobXML without an extension.

/** What a file turned out to be. A refusal is the key of its text, with what was found in the file to fill in. */
export type SurveyFileRead =
  | { readonly kind: 'survey'; readonly survey: JobPoints }
  | { readonly kind: 'refused'; readonly reason: string; readonly found: string }
  /** Text, which can be a list of coordinates: somebody has to say what its columns are. */
  | { readonly kind: 'list'; readonly text: string; readonly encoding: TextEncoding };

/** The reason for a file that is neither a survey nor text, as a photo is. */
export const NO_TEXT = 'app.importPointsNoText';

const refused = (reason: string, found = ''): SurveyFileRead => ({ kind: 'refused', reason, found });

/** Whether a file holds a survey with its own points, by its first bytes. */
export const isSurveyFile = (head: Uint8Array): boolean => isJobFile(head) || isJobXml(decodeText(head, detectEncoding(head)));

/** Reads a survey file. `grids` gets NGI's two grids, which only a job with GPS points needs, and says whether they are there. */
export async function readSurveyFile(name: string, bytes: Uint8Array, grids: () => Promise<boolean>): Promise<SurveyFileRead> {
  if (isJobFile(bytes)) return readJob(bytes, grids);
  // The older software of Trimble Access: named for what it is, by its content (#837, #840).
  if (isControllerJob(bytes)) return refused('app.importPointsJobController');
  const encoding = detectEncoding(bytes);
  const text = decodeText(bytes, encoding);
  if (isJobXml(text)) {
    const job = readJobXml(text);
    return job === null ? refused('app.importPointsBrokenXml') : { kind: 'survey', survey: { ...job, stations: [], hasOlderHeights: false, scans: [], unreadableScans: 0, stationPlaces: [] } };
  }
  if (isBinary(text)) return refused(/\.job$/iu.test(name) ? 'app.importPointsJobOther' : NO_TEXT);
  return text.trim() === '' ? refused('app.importPointsNothing') : { kind: 'list', text, encoding };
}

async function readJob(bytes: Uint8Array, grids: () => Promise<boolean>): Promise<SurveyFileRead> {
  const opened = openJob(bytes);
  if (opened.refusal !== undefined) return refusedJob(opened.refusal);
  if (opened.job.needsGrid && !(await grids())) return refused('app.importPointsJobNoGrids');
  const { job, refusal } = opened.job.read(lambert72);
  return refusal !== undefined ? refusedJob(refusal) : { kind: 'survey', survey: job };
}

const refusedJob = ({ reason, found }: JobRefusal): SurveyFileRead => refused(reason === 'notJob' ? 'app.importPointsJobFile' : `app.importPointsJobRefused_${reason}`, found);

/** A text by its key, with the values filled in. */
export type Say = (key: string, ...values: (string | number)[]) => string;

/** The numbers a sentence names. */
const NAMES = 12;

/** How many there are and which: the first ones, and that there are more. */
export const named = (say: Say, key: string, names: readonly string[]): string => say(key, names.length, names.slice(0, NAMES).join(', ') + (names.length > NAMES ? ' …' : ''));

/** The kinds of station, the worst first. */
const STATION_KINDS: readonly StationDoubt['kind'][] = ['nowhere', 'far', 'twoNails', 'near', 'unchecked'];

/** A station and what is off: "station → known point (61 mm)" for the two kinds that say which point (D13). */
function stationItem(name: string, miss: number | null, nail: string | null, kind: StationDoubt['kind']): string {
  if (miss === null || kind === 'unchecked') return name;
  const mm = Math.round(miss * 1000);
  return nail !== null && (kind === 'near' || kind === 'far') ? `${name} → ${nail} (${mm} mm)` : `${name} (${mm} mm)`;
}

/**
 * What the surveyor has to know of a survey before relying on it, a sentence each (D10): the points that are marked and why, the
 * stations nothing confirms, and what has no position. Empty when all is well.
 */
export function surveyNotes({ points, without, stations, hasOlderHeights }: JobPoints, say: Say): string[] {
  const notes: string[] = [];
  const add = (key: string, names: readonly string[]): void => {
    if (names.length > 0) notes.push(named(say, key, names));
  };
  for (const kind of STATION_KINDS) {
    add(
      `app.surveyStations_${kind}`,
      stations.filter((station) => station.kind === kind).map(({ name, miss, nail }) => stationItem(name, miss, nail, kind)),
    );
  }
  for (const doubt of ['station', 'code', 'kind'] as const) add(`app.surveyDoubts_${doubt}`, points.filter((point) => point.doubts?.includes(doubt)).map(({ number }) => number));
  add('app.importPointsWithout', without);
  if (hasOlderHeights) notes.push(say('app.surveyOlderHeights'));
  return notes;
}
