import type { JobScan, JobScanFiles, PathedFile } from '@mintplayer/mercator-formats';
import { named, type Say } from '../viewer/points/survey-file';
import type { SeenCloud } from './cloud.protocol';
import { cloudProblemKey } from './point-clouds.service';

// What the windows that take a job's folder say of its scans (docs/mercator_field_scans_PRD.md D25, D28).

/** A scan by the name of its file, without `.rwcx`, as the folder shows it. */
const scanName = ({ file }: JobScan): string => file.slice(file.lastIndexOf('/') + 1).replace(/\.rwcx$/iu, '');

/** The scans of a job that are not in its cloud, a line for each reason (D25). */
export function scansLeftOut({ deleted, nowhere, missing }: Omit<JobScanFiles<PathedFile>, 'scans'>, say: Say): string[] {
  const reasons: readonly (readonly [string, readonly JobScan[]])[] = [
    ['app.scansDeleted', deleted],
    ['app.scansNowhere', nowhere],
    ['app.scansMissing', missing],
  ];
  return reasons.filter(([, scans]) => scans.length > 0).map(([key, scans]) => named(say, key, scans.map(scanName)));
}

/** The files of a cloud that were refused, a line each: the file and why. */
export const refusedLines = (refused: SeenCloud['refused'], say: Say): string[] => refused.map(({ name, problem }) => `${name}: ${say(cloudProblemKey(problem))}`);
