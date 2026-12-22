import { qualityOf, type FilePoint, type MeasuredQuality } from './file-points';

// Trimble's JobXML (docs/mercator_surveying_PRD.md D29, F6): https://ww2.trimble.com/schema/JobXML/6_2/JobXMLSchema-6.27.xsd.
// The points come from its reductions, which hold every point that counts once; the records of the measurements only say how
// each was measured. The file also has a record with the login of a correction service. Nothing here reads it.

/** The projection a job names, for whoever knows which system that is. */
export interface JobProjection {
  readonly falseEasting: number;
  readonly falseNorthing: number;
}

export interface JobXml {
  readonly points: readonly FilePoint[];
  /** The positions of the correction network's stations: typed in, kilometres away, and no points of the survey. */
  readonly references: readonly FilePoint[];
  /** The numbers of the points the job has no position for. */
  readonly without: readonly string[];
  /** Null for a job in a system of its own. */
  readonly projection: JobProjection | null;
  /** Whether the job logged in to a correction service. Only that it did: what the login says is never read. */
  readonly hasLogin: boolean;
  /** The code file (`.fxl`) the job was made with, as it is called on the controller; null for a job that names none. */
  readonly codeFile: string | null;
}

/** The names of the base stations that correction networks send. */
const NETWORK_BASE = /^PRS/u;

/**
 * Whether a base station is the correction network's: named `PRS…` in a job with a login. Another base is a station the surveyor set
 * up (docs/mercator_leftovers_PRD.md D14).
 */
export const isNetworkBase = (job: Pick<JobXml, 'hasLogin'>, point: Pick<FilePoint, 'number'>): boolean => job.hasLogin && NETWORK_BASE.test(point.number);

export const isJobXml = (text: string): boolean => /<JOBFile[\s>]/u.test(text.slice(0, 4096));

/** The points of a JobXML, in the order they were measured. Null when the text is not well formed. */
export function readJobXml(text: string): JobXml | null {
  const document = new DOMParser().parseFromString(text, 'application/xml');
  if (document.getElementsByTagName('parsererror').length > 0) return null;
  const records = new Map([...document.getElementsByTagName('PointRecord')].map((record) => [record.getAttribute('ID') ?? '', record]));
  const points: FilePoint[] = [];
  const references: FilePoint[] = [];
  const without: string[] = [];

  const reductions = document.getElementsByTagName('Reductions')[0];
  const reduced = reductions === undefined ? [] : childrenOf(reductions, 'Point').map((point) => ({ point, id: textOf(point, 'ID') }));
  // The ids are hexadecimal, and rise as the points were measured.
  reduced.sort((a, b) => parseInt(a.id, 16) - parseInt(b.id, 16));
  reduced.forEach(({ point, id }, i) => {
    const grid = childOf(point, 'Grid');
    const x = numberOf(grid, 'East');
    const y = numberOf(grid, 'North');
    const number = textOf(point, 'Name');
    if (x === null || y === null) {
      without.push(number);
      return;
    }
    const record = records.get(id);
    const read: FilePoint = { line: i + 1, number, x, y, z: numberOf(grid, 'Elevation'), code: textOf(point, 'Code'), quality: measured(record) };
    (textOf(record, 'Method') === 'FromBase' && textOf(record, 'SurveyMethod') === 'KeyedIn' ? references : points).push(read);
  });
  // Presence only: the element's content is never looked at.
  return { points, references, without, projection: projectionOf(document), hasLogin: document.getElementsByTagName('MountPoint').length > 0, codeFile: codeFileOf(document) };
}

// A total station's point is `Fix` too, which says nothing of a solution: only a receiver's point has one.
function measured(record: Element | undefined): MeasuredQuality | null {
  if (record === undefined || !textOf(record, 'Method').startsWith('Gps')) return null;
  const precision = childOf(record, 'Precision');
  return qualityOf(/fix$/iu.test(textOf(record, 'SurveyMethod')), numberOf(precision, 'Horizontal'), numberOf(precision, 'Vertical'));
}

// A job that was given another system has a record for each: the last one counts.
function projectionOf(document: Document): JobProjection | null {
  const record = [...document.getElementsByTagName('ProjectionRecord')].at(-1);
  const falseEasting = numberOf(record, 'FalseEasting');
  const falseNorthing = numberOf(record, 'FalseNorthing');
  return falseEasting === null || falseNorthing === null ? null : { falseEasting, falseNorthing };
}

// A job starts without one, and has a record for each it was given afterwards: the last one counts.
function codeFileOf(document: Document): string | null {
  const names = [...document.getElementsByTagName('FeatureCodingRecord')].map((record) => textOf(record, 'SourceFilename').split(/[\\/]/u).at(-1)!);
  return names.filter((name) => name !== '').at(-1) ?? null;
}

const childrenOf = (element: Element, name: string): Element[] => [...element.children].filter((child) => child.localName === name);
const childOf = (element: Element | undefined, name: string): Element | undefined => (element === undefined ? undefined : childrenOf(element, name)[0]);
const textOf = (element: Element | undefined, name: string): string => childOf(element, name)?.textContent.trim() ?? '';

function numberOf(element: Element | undefined, name: string): number | null {
  const text = textOf(element, name);
  const value = Number(text);
  return text === '' || !Number.isFinite(value) ? null : value;
}
