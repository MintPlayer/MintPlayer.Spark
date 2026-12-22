// Survey files for the specs, with made-up points. The jobs come from the library's own builder, which is for tests only.
import { buildJob, instrumentFrame, keyedFrames, plainFrames, POINT_CLASS, readingFrames, scanFrame, stationFrame, targetFrame, weatherFrame } from '../../../../../../../../libs/mercator/formats/src/job-builder.testing';

/**
 * A job without a projection: a station on the known point S1, a shot back to B1, 141 m away, and P1, 50 m east of the station. B1 is as
 * high as its level shot finds it (20 m, the instrument's 1.6 m less the target's 1.5 m), so an adjustment leaves out nothing. The
 * shot back is `miss` radians off: 0.0001 is 14 mm, which is near, and 0.01 is 1.4 m, which leaves P1 without a position. `scans` are the files of
 * scans the station made, below the job's folder.
 */
export function totalStationJob(miss = 0, [east, north]: readonly [number, number] = [150000, 170000], scans: readonly string[] = []): Uint8Array {
  const ids = { station: 34, target: 32, backBearing: 33 };
  return buildJob([
    ...plainFrames(),
    ...keyedFrames(100, 'S1', north, east, 20),
    ...keyedFrames(110, 'B1', north + 100, east + 100, 20.1),
    weatherFrame(30, 0, 0.13),
    instrumentFrame(31),
    targetFrame(32, 1.5, 0),
    { type: 0x1b, seq: 33, body: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
    stationFrame(34, 'S1', 1.6, 1, 31, 30),
    ...readingFrames(120, 'B1', Math.PI / 4 + miss, Math.PI / 2, Math.hypot(100, 100), ids, POINT_CLASS.backSight),
    ...readingFrames(130, 'P1', Math.PI / 2, Math.PI / 2, 50, ids),
    ...scans.map((file, i) => scanFrame(140 + i, 34, file)),
  ]);
}

/** A job without a single record of a point. */
export const emptyJob = (): Uint8Array => buildJob(plainFrames());

/** The JobXML of a job that was made with this code file. */
export const withCodeFile = (xml: string, codeFile: string): string =>
  xml.replace('<FieldBook>', `<FieldBook><FeatureCodingRecord><LibraryName>L</LibraryName><SourceFilename>${codeFile}</SourceFilename></FeatureCodingRecord>`);

/** A JobXML with these points: number, east, north, code. */
export function jobXml(...points: readonly (readonly [string, number, number, string?])[]): string {
  const records = points.map(([name], i) => `<PointRecord ID="0000000${i + 1}" TimeStamp="2026-01-02T10:00:00"><Name>${name}</Name><Method>DirectReading</Method><SurveyMethod>Fix</SurveyMethod></PointRecord>`);
  const reduced = points.map(
    ([name, east, north, code = ''], i) =>
      `<Point><ID>0000000${i + 1}</ID><Name>${name}</Name><Code>${code}</Code><SurveyMethod>Fix</SurveyMethod><Grid><North>${north}</North><East>${east}</East><Elevation>12.5</Elevation></Grid></Point>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?><JOBFile jobName="a" version="5.72"><FieldBook>${records.join('')}</FieldBook><Reductions>${reduced.join('')}</Reductions></JOBFile>`;
}
