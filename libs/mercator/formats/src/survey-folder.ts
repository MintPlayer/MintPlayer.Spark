import type { ScanPhotograph } from './job-photographs';
import type { JobPoints } from './job-points';
import { scanStation, type JobScan, type ScanStation } from './job-scans';

// A survey handed over as a folder, or as a `.job` with the folder `<job> Files` beside it (docs/mercator_field_scans_PRD.md D26, D27, M4).
// The files come with their paths, `/` between the folders and the top folder first, as `<bs-file-upload>` gives them for a drop and for a
// choice alike. Nothing is read here: a job is found by its name, and its scans by the paths the job gives them, below `<job> Files`. The
// controller is Windows, and so are most of the computers the folder is copied with, so a path is matched whatever its case.

/** A file, given with its place below what was dropped or chosen: `project/street Files/SdeDatabase.rwi/Station1 Scan1.rwcx`. */
export interface PathedFile {
  readonly path: string;
}

const JOB = /\.job$/i;
const SCAN = /\.rwcx$/i;
const PHOTOGRAPH = /\.(jpe?g|png)$/i;

/**
 * Whether a survey's folder is taken for the file: a job or a scan. The rest of the folder (hundreds of photographs, the scan program's own
 * files) is kept, but not listed, and not read (D26).
 */
export const isSurveyFile = (path: string): boolean => JOB.test(path) || SCAN.test(path);

/** A job among the files given. */
export interface FolderJob<T extends PathedFile> {
  readonly file: T;
  /** Its name: the file's, without `.job`. */
  readonly name: string;
  /** How many scans its `<job> Files` holds, counted before the job is read: what the choice of a job can show. */
  readonly scanFiles: number;
}

/** A photograph of a scan, with its file. */
export interface PhotographFile<T extends PathedFile> {
  readonly photograph: ScanPhotograph;
  readonly file: T;
}

/** A scan with its file, and the station that places it (`placeScan` in the cloud library). */
export interface ScanFile<T extends PathedFile> {
  readonly scan: JobScan;
  readonly file: T;
  readonly station: ScanStation;
  /** Those of its photographs that are among the files given, in `<job> Files`: its colours come from them (docs/mercator_field_scans_PRD.md D31). */
  readonly photographs: readonly PhotographFile<T>[];
}

/** The scans of a job, among the files given. Each scan the job has is in exactly one of the four lists, in the order they were made. */
export interface JobScanFiles<T extends PathedFile> {
  readonly scans: readonly ScanFile<T>[];
  /** Left out (D25): deleted on the controller, though their files are still there. */
  readonly deleted: readonly JobScan[];
  /** Left out (D25): their station has no place, so neither have their points. */
  readonly nowhere: readonly JobScan[];
  /** Not among the files given: the folder `<job> Files` wasn't given, or not all of it. */
  readonly missing: readonly JobScan[];
}

/** `project/street.job` → `project/street Files/`, in lower case. */
const folderOf = (job: string): string => `${job.slice(0, -'.job'.length)} Files/`.toLowerCase();

/**
 * The photographs below a job's `<job> Files`, at any depth: a point's and a scan's alike. The server keeps every one with the job
 * (docs/mercator_field_notes_PRD.md D50), under the job's source.
 */
export function photographsOf<T extends PathedFile>(job: T, files: readonly T[]): T[] {
  const folder = folderOf(job.path);
  return files.filter(({ path }) => path.toLowerCase().startsWith(folder) && PHOTOGRAPH.test(path));
}

/** A photograph's own name, as the job names it and as the server keeps it: without its folders, in lower case (Windows' paths). */
export const photographKey = (path: string): string => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1).toLowerCase();
const nameOf = (job: string): string => job.slice(job.lastIndexOf('/') + 1, -'.job'.length);

/** Every job among the files given, in the order of their paths. A folder with more than one asks which (D27). */
export function jobsIn<T extends PathedFile>(files: readonly T[]): FolderJob<T>[] {
  const scans = files.filter(({ path }) => SCAN.test(path)).map(({ path }) => path.toLowerCase());
  return files
    .filter(({ path }) => JOB.test(path))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((file) => {
      const folder = folderOf(file.path);
      return { file, name: nameOf(file.path), scanFiles: scans.filter((scan) => scan.startsWith(folder)).length };
    });
}

/**
 * The files of a job's scans among the files given, each with its station. `job` is the job's own file, and `survey` what was read of it.
 * A scan the controller deleted is left out first, then one whose station has no place, then one whose file wasn't given.
 */
export function scanFilesOf<T extends PathedFile>(
  job: T,
  survey: Pick<JobPoints, 'scans' | 'stationPlaces' | 'projection'>,
  files: readonly T[],
): JobScanFiles<T> {
  const folder = folderOf(job.path);
  const below = new Map(files.flatMap((file): [string, T][] => (file.path.toLowerCase().startsWith(folder) ? [[file.path.slice(folder.length).toLowerCase(), file]] : [])));
  const lambert = survey.projection !== null;
  const stations = new Map(survey.stationPlaces.map((place) => [place.record, place]));
  const found: { scans: ScanFile<T>[]; deleted: JobScan[]; nowhere: JobScan[]; missing: JobScan[] } = { scans: [], deleted: [], nowhere: [], missing: [] };
  for (const scan of survey.scans) {
    if (scan.isDeleted) {
      found.deleted.push(scan);
      continue;
    }
    const place = stations.get(scan.station);
    const station = place === undefined ? null : scanStation(place, lambert);
    if (station === null) {
      found.nowhere.push(scan);
      continue;
    }
    const file = below.get(scan.file.toLowerCase());
    if (file === undefined) found.missing.push(scan);
    else {
      const photographs = scan.photographs.flatMap((photograph) => {
        const taken = below.get(photograph.file.toLowerCase());
        return taken === undefined ? [] : [{ photograph, file: taken }];
      });
      found.scans.push({ scan, file, station, photographs });
    }
  }
  return found;
}
