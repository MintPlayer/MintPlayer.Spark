import type { FilePoint, JobPoints } from '@mintplayer/mercator-formats';
import { describe, expect, it, vi } from 'vitest';
import { isSurveyFile, NO_TEXT, readSurveyFile, surveyNotes, type Say } from './survey-file';
import { jobXml, totalStationJob } from './survey-file.testing';

// A survey file, as Upload and the import window read it (docs/mercator_survey_upload_PRD.md D2, D3, D10).

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const read = (name: string, content: Uint8Array | string, grids = async () => true) => readSurveyFile(name, typeof content === 'string' ? bytes(content) : content, grids);

describe('readSurveyFile', () => {
  it('tells a job and a JobXML by their content, whatever their name', async () => {
    const grids = vi.fn(async () => true);
    expect(await read('survey', totalStationJob(), grids)).toMatchObject({ kind: 'survey', survey: { points: [{ number: 'S1' }, { number: 'B1' }, { number: 'P1' }], stations: [] } });
    expect(await read('survey.csv', jobXml(['1', 150000, 170000]))).toMatchObject({ kind: 'survey', survey: { points: [{ number: '1', x: 150000, y: 170000 }], stations: [], hasOlderHeights: false } });
    // Nothing of it came from a satellite, so NGI's grids are not loaded.
    expect(grids).not.toHaveBeenCalled();
    expect(isSurveyFile(totalStationJob())).toBe(true);
    expect(isSurveyFile(bytes(jobXml(['1', 1, 2])))).toBe(true);
    expect(isSurveyFile(bytes('1,150000,170000'))).toBe(false);
  });

  it('leaves text to somebody who knows its columns, and refuses the rest with the reason', async () => {
    expect(await read('points.csv', '1,150000,170000')).toMatchObject({ kind: 'list', text: '1,150000,170000' });
    expect(await read('points.csv', ' \r\n')).toEqual({ kind: 'refused', reason: 'app.importPointsNothing', found: '' });
    expect(await read('photo.jpg', new Uint8Array([0xff, 0xd8, 0, 0, 0, 0x10, 0, 0]))).toEqual({ kind: 'refused', reason: NO_TEXT, found: '' });
    // A .job of another maker gets no advice of Trimble's, and one of Trimble Survey Controller is named for what it is.
    expect(await read('other.job', new Uint8Array([1, 2, 0, 0, 0, 0x10, 0, 0]))).toEqual({ kind: 'refused', reason: 'app.importPointsJobOther', found: '' });
    const controller = Uint8Array.from([...[...'Trimble Survey Controller Journal'].map((c) => c.charCodeAt(0)), 0, 1, 2]);
    expect(await read('old.job', controller)).toEqual({ kind: 'refused', reason: 'app.importPointsJobController', found: '' });
    expect(await read('a.jxl', `${jobXml(['1', 1, 2]).slice(0, -20)}`)).toEqual({ kind: 'refused', reason: 'app.importPointsBrokenXml', found: '' });
  });

  it('refuses a job of a version nobody checked, with the version', async () => {
    const job = totalStationJob();
    job.set([4, 0, 21, 0, 7], 43);
    expect(await read('survey.job', job)).toEqual({ kind: 'refused', reason: 'app.importPointsJobRefused_version', found: '4.21.7' });
  });
});

describe('surveyNotes', () => {
  const say: Say = (key, ...values) => [key.replace('app.', ''), ...values].join('|');
  const point = (number: string, doubts?: FilePoint['doubts']): FilePoint => ({ line: 1, number, x: 1, y: 2, z: 3, code: '', quality: null, ...(doubts && { doubts }) });
  const survey = (more: Partial<JobPoints>): JobPoints => ({ points: [point('1')], references: [], without: [], projection: null, hasLogin: false, codeFile: null, stations: [], hasOlderHeights: false, scans: [], unreadableScans: 0, stationPlaces: [], records: [], prisms: [], given: [], ties: [], ...more });

  it('says nothing of a survey that is all right', () => {
    expect(surveyNotes(survey({}), say)).toEqual([]);
  });

  it('names the stations by what is wrong with them, the worst first, with how far they are off where that says something', () => {
    const notes = surveyNotes(
      survey({
        stations: [
          { name: 'A', kind: 'near', miss: 0.0072, nail: 'N1', points: 3 },
          { name: 'B', kind: 'unchecked', miss: 0.002, nail: 'N2', points: 1 },
          { name: 'C', kind: 'nowhere', miss: null, nail: null, points: 2 },
          { name: 'D', kind: 'near', miss: 0.011, nail: 'N3', points: 1 },
          { name: 'E', kind: 'twoNails', miss: null, nail: null, points: 1 },
          { name: 'F', kind: 'far', miss: 1.25, nail: 'N4', points: 1 },
        ],
      }),
      say,
    );
    expect(notes).toEqual(['surveyStations_nowhere|1|C', 'surveyStations_far|1|F → N4 (1250 mm)', 'surveyStations_twoNails|1|E', 'surveyStations_near|2|A → N1 (7 mm), D → N3 (11 mm)', 'surveyStations_unchecked|1|B']);
  });

  it('names the points with a mark by the reason, those without a position, and the older height model', () => {
    const points = [point('1', ['station', 'code']), point('2', ['code']), point('3', ['kind']), point('4')];
    expect(surveyNotes(survey({ points, without: ['5'], hasOlderHeights: true }), say)).toEqual([
      'surveyDoubts_station|1|1',
      'surveyDoubts_code|2|1, 2',
      'surveyDoubts_kind|1|3',
      'importPointsWithout|1|5',
      'surveyOlderHeights',
    ]);
  });

  it('names twelve points, and says that there are more', () => {
    const points = Array.from({ length: 13 }, (_, i) => point(String(i + 1), ['code']));
    expect(surveyNotes(survey({ points }), say)).toEqual(['surveyDoubts_code|13|1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12 …']);
  });
});
