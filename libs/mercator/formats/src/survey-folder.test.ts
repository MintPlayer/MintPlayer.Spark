import { describe, expect, it } from 'vitest';
import type { ScanPhotograph } from './job-photographs';
import type { JobScan } from './job-scans';
import { BELGIAN_LAMBERT_72_ORIGIN } from './job-system';
import type { StationPlace } from './job-total-station';
import { isSurveyFile, jobsIn, photographKey, photographsOf, scanFilesOf } from './survey-folder';

// docs/mercator_field_scans_PRD.md D25 to D27, M4: the job and its scans among the files of a folder, by their paths alone. Made-up names.

const given = (...paths: string[]) => paths.map((path) => ({ path }));

const scan = (record: number, station: number, file: string, isDeleted = false): JobScan => ({
  record,
  station,
  kind: 'dome',
  file,
  id: `{${record}}`,
  points: 1000,
  spacing: { horizontal: 0.05, vertical: 0.05 },
  ppm: 0,
  isDeleted,
  photographs: [],
});

const station = (record: number, z: number | null = 20): StationPlace => ({
  record,
  name: `S${record}`,
  kind: 'nail',
  place: z === null ? null : { x: 150000 + record, y: 170000, z },
  state: z === null ? 'nowhere' : 'confirmed',
  isDoubtful: false,
  miss: null,
  instrumentHeight: 1.5,
  refraction: 0.13,
  ppm: 0,
  onlyScans: false,
  precision: null,
  bearingBack: null,
  aim: null,
  turn: 0,
});

describe('isSurveyFile', () => {
  it('takes a job and a scan, whatever their case, and nothing else', () => {
    expect(['a.job', 'B.JOB', 'x/SdeDatabase.rwi/s.rwcx', 'x/S.RWCX'].every(isSurveyFile)).toBe(true);
    expect(['x/photo.jpg', 'x/street.sdb', 'x/SdeDatabase.rwi/s.db1', 'a.jobxml', 'a.job.bak', 'rwcx'].some(isSurveyFile)).toBe(false);
  });
});

describe('jobsIn', () => {
  it('finds each job, with the scans of its own folder counted', () => {
    const files = given(
      'project/west.job',
      'project/west Files/SdeDatabase.rwi/Station1 Scan1.rwcx',
      'project/west Files/SdeDatabase.rwi/Station2 Scan1.RWCX',
      'project/west Files/photo.jpg',
      'project/east.job',
      'project/East files/SdeDatabase.rwi/Station1 Scan1.rwcx',
      'project/westward Files/SdeDatabase.rwi/other.rwcx',
      'project/notes.csv',
    );
    expect(jobsIn(files).map(({ file, name, scanFiles }) => ({ path: file.path, name, scanFiles }))).toEqual([
      { path: 'project/east.job', name: 'east', scanFiles: 1 },
      { path: 'project/west.job', name: 'west', scanFiles: 2 },
    ]);
  });

  it('finds a job dropped beside its folder, and one without it', () => {
    expect(jobsIn(given('street Files/SdeDatabase.rwi/a.rwcx', 'street.job')).map(({ name, scanFiles }) => [name, scanFiles])).toEqual([['street', 1]]);
    expect(jobsIn(given('street.job')).map(({ name, scanFiles }) => [name, scanFiles])).toEqual([['street', 0]]);
    expect(jobsIn(given('photo.jpg'))).toEqual([]);
  });
});

describe('photographsOf (field notes PRD D50)', () => {
  it('takes every photograph below the job\'s folder, at any depth and whatever its case, and nothing of another job', () => {
    const files = ['p/street.job', 'p/Street Files/IMG_0001.JPG', 'p/street Files/SdeDatabase.rwi/A/photo.jpeg', 'p/street Files/plan.png', 'p/street Files/notes.txt', 'p/other Files/IMG_0002.jpg', 'p/IMG_0003.jpg'].map(
      (path) => ({ path }),
    );
    expect(photographsOf(files[0], files).map(({ path }) => path)).toEqual(['p/Street Files/IMG_0001.JPG', 'p/street Files/SdeDatabase.rwi/A/photo.jpeg', 'p/street Files/plan.png']);
  });

  it('names a photograph by its own name in lower case, whatever folder it is in', () => {
    expect([photographKey('p/street Files/IMG_0001.JPG'), photographKey('IMG_0001.jpg'), photographKey('Files\\Img_0001.jpg')]).toEqual(['img_0001.jpg', 'img_0001.jpg', 'img_0001.jpg']);
  });
});

describe('scanFilesOf', () => {
  const survey = {
    projection: BELGIAN_LAMBERT_72_ORIGIN,
    stationPlaces: [station(1), station(2), station(3, null)],
    scans: [
      scan(10, 1, 'SdeDatabase.rwi/Station1 Scan1.rwcx'),
      scan(11, 1, 'SdeDatabase.rwi/Station1 Scan2.rwcx', true),
      scan(12, 3, 'SdeDatabase.rwi/Station3 Scan1.rwcx'),
      scan(13, 2, 'SdeDatabase.rwi/Station2 Scan1.rwcx'),
      scan(14, 2, 'SdeDatabase.rwi/Station2 Scan2.rwcx'),
      scan(15, 9, 'SdeDatabase.rwi/Station9 Scan1.rwcx'),
    ],
  };
  const files = given(
    'project/street.job',
    'project/Street Files/SdeDatabase.rwi/station1 scan1.rwcx',
    'project/street Files/SdeDatabase.rwi/Station1 Scan2.rwcx',
    'project/street Files/SdeDatabase.rwi/Station3 Scan1.rwcx',
    'project/street Files/SdeDatabase.rwi/Station2 Scan1.rwcx',
    'project/other Files/SdeDatabase.rwi/Station2 Scan2.rwcx',
    'project/street Files/photo.jpg',
  );

  it('gives each scan its file and its station, and names the ones left out', () => {
    const found = scanFilesOf(files[0], survey, files);
    expect(found.scans.map(({ scan, file, station }) => [scan.record, file.path, station.place.x, station.lambert])).toEqual([
      [10, 'project/Street Files/SdeDatabase.rwi/station1 scan1.rwcx', 150001, true],
      [13, 'project/street Files/SdeDatabase.rwi/Station2 Scan1.rwcx', 150002, true],
    ]);
    expect(found.deleted.map(({ record }) => record)).toEqual([11]);
    expect(found.nowhere.map(({ record }) => record)).toEqual([12, 15]);
    expect(found.missing.map(({ record }) => record)).toEqual([14]);
  });

  it('gives a scan the files of those of its photographs that were given, whatever the case of their names', () => {
    const photograph = (file: string): ScanPhotograph => ({ ...({} as ScanPhotograph), record: 1, file });
    const [first, ...others] = survey.scans;
    const withPhotographs = { ...survey, scans: [{ ...first, photographs: [photograph('PHOTO.JPG'), photograph('gone.jpg')] }, ...others] };
    const found = scanFilesOf(files[0], withPhotographs, files);
    expect(found.scans.map(({ photographs }) => photographs.map(({ photograph: { file: name }, file }) => [name, file.path]))).toEqual([[['PHOTO.JPG', 'project/street Files/photo.jpg']], []]);
  });

  it('takes the same files from a job dropped beside its folder, and misses them all without the folder', () => {
    const dropped = given('street.job', 'street Files/SdeDatabase.rwi/Station1 Scan1.rwcx');
    expect(scanFilesOf(dropped[0], { ...survey, projection: null }, dropped).scans.map(({ scan, station }) => [scan.record, station.lambert])).toEqual([[10, false]]);
    const alone = given('street.job');
    expect(scanFilesOf(alone[0], survey, alone).missing.map(({ record }) => record)).toEqual([10, 13, 14]);
  });
});
