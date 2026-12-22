import type { SparkLocalFile } from '@mintplayer/ng-spark/files';
import { attributeOf, attributeValue, scaffoldPersistentObject, ShowedOn, type EntityAttributeDefinition, type EntityType, type PersistentObject } from '@mintplayer/ng-spark/models';
import { describe, expect, it, vi } from 'vitest';
import { mercatorSurveyActions, surveysIn, type SurveyForm } from './survey-object';

// The form of "New project from a survey…" (docs/mercator_field_scans_PRD.md D27, D40): the type MercatorSurvey, which lives in the browser. Made-up names.

const field = (name: string, more: Partial<EntityAttributeDefinition> = {}): EntityAttributeDefinition =>
  ({ id: name, name, dataType: 'string', isRequired: true, isReadOnly: false, order: 1, isArray: false, showedOn: ShowedOn.PersistentObject, rules: [], ...more }) as EntityAttributeDefinition;

/** As App_Data/Model/MercatorSurvey.json declares it. */
const surveyType = {
  id: 'mercator-survey',
  name: 'MercatorSurvey',
  attributes: [field('Files', { renderer: 'spark-local-files' }), field('Survey', { lookupReferenceType: 'MercatorSurveyChoice' }), field('Name')],
  tabs: [],
  groups: [],
} as unknown as EntityType;

const local = (path: string): SparkLocalFile => ({ file: new File(['x'], path.slice(path.lastIndexOf('/') + 1)), path });
const shown = (object: PersistentObject): string[] => object.attributes.filter(({ showedOn }) => showedOn !== 'None').map(({ name }) => name);

function form() {
  const make = vi.fn(async () => true);
  const context: SurveyForm = { make, texts: (key) => ({ en: `${key} {0} {1}`, nl: `nl {0} {1}` }) };
  const refresh = async (values: Record<string, unknown>): Promise<PersistentObject> =>
    mercatorSurveyActions.onRefresh!({ entityType: surveyType, context, object: scaffoldPersistentObject(surveyType, values), triggeredBy: 'Files' });
  const save = (values: Record<string, unknown>) => mercatorSurveyActions.onSave!({ entityType: surveyType, context, object: scaffoldPersistentObject(surveyType, values), changed: ['Files'], isNew: false });
  return { context, make, refresh, save };
}

describe('surveysIn', () => {
  it("takes every job, and the files given on their own that are no code file and no scan; the rest of a folder is the jobs' own", () => {
    const files = ['p/street.job', 'p/street Files/SdeDatabase.rwi/S1.rwcx', 'p/street Files/notes.csv', 'Export', 'list.csv', 'Office.fxl', 'alone.rwcx'].map(local);
    expect(surveysIn(files).map(({ file, scanFiles }) => [file.path, scanFiles])).toEqual([
      ['p/street.job', 1],
      ['Export', null],
      ['list.csv', null],
    ]);
  });
});

describe('mercatorSurveyActions', () => {
  it('asks for the files alone, then for the name, which is the survey\'s until the user gives another', async () => {
    const { context, refresh } = form();
    const loaded = await mercatorSurveyActions.onLoad({ entityType: surveyType, context });
    expect([shown(loaded), attributeOf(loaded, 'Survey').options]).toEqual([['Files', 'Name'], []]);
    const files = [local('Office.fxl'), local('Street 1.job')];
    expect(attributeValue(await refresh({ Files: files }), 'Name')).toBe('Street 1');
    expect(attributeValue(await refresh({ Files: files, Name: 'Our street' }), 'Name')).toBe('Our street');
  });

  it('asks which survey when there are several, with the scans of each job', async () => {
    const { refresh } = form();
    const files = [local('p/east.job'), local('p/west.job'), local('p/west Files/SdeDatabase.rwi/S1.rwcx'), local('list.csv')];
    const asked = await refresh({ Files: files });
    expect([shown(asked), attributeValue(asked, 'Survey'), attributeValue(asked, 'Name')]).toEqual([['Files', 'Survey', 'Name'], null, null]);
    expect(attributeOf(asked, 'Survey').options).toEqual([
      { key: 'p/east.job', label: { en: 'p/east.job' } },
      { key: 'p/west.job', label: { en: 'app.projectNewSurveyScans p/west.job 1', nl: 'nl p/west.job 1' } },
      { key: 'list.csv', label: { en: 'list.csv' } },
    ]);
    expect(attributeValue(await refresh({ Files: files, Survey: 'p/west.job' }), 'Name')).toBe('west');
  });

  it('hands the window the survey, its code files and every file; without a survey it says so under the files', async () => {
    const { make, save } = form();
    const files = [local('Office.fxl'), local('p/street.job'), local('p/street Files/SdeDatabase.rwi/S1.rwcx')];
    expect(await save({ Files: files, Name: ' Street ' })).toBeUndefined();
    const [{ name, survey, codeFiles, files: all }] = make.mock.calls[0] as unknown as [{ name: string; survey: SparkLocalFile; codeFiles: File[]; files: SparkLocalFile[] }];
    expect([name, survey.path, codeFiles.map(({ name: file }) => file), all.length]).toEqual(['Street', 'p/street.job', ['Office.fxl'], 3]);

    make.mockResolvedValueOnce(false);
    expect(await save({ Files: files, Name: 'Street' })).toEqual({ validationErrors: [] });
    expect(await save({ Files: [local('Office.fxl')], Name: 'Street' })).toEqual({
      validationErrors: [{ attributeName: 'Files', errorMessage: { en: 'app.projectNewSurveyNone {0} {1}', nl: 'nl {0} {1}' }, ruleType: 'client' }],
    });
    expect(make).toHaveBeenCalledTimes(2);
  });
});
