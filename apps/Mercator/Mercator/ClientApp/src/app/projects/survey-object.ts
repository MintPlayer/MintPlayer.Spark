import { jobsIn, isSurveyFile } from '@mintplayer/mercator-formats';
import { localFilesOf, type SparkLocalFile } from '@mintplayer/ng-spark/files';
import { attributeOf, attributeValue, scaffoldPersistentObject, type PersistentObject, type SparkClientActions, type TranslatedString } from '@mintplayer/ng-spark/models';
import { isCodeFile } from '../codes/code-library-import.service';
import { drawingNameOf } from '../import/drawing-upload.service';
import { fillTexts, notSaved, show, suggest, valuesOf } from '../local-form';

// The form of "New project from a survey…" (docs/mercator_field_scans_PRD.md D27, D28, D40): the type MercatorSurvey lives in the browser.

/** A survey among the files given: a job, with how many scans its folder holds, or a file given on its own; null for no scans. */
export interface SurveyChoice {
  readonly file: SparkLocalFile;
  readonly scanFiles: number | null;
}

/**
 * The surveys among the files: every job, wherever it is, and every file given on its own that is no code file and no scan (survey upload
 * PRD D4: a JobXML out of Trimble Business Center has no extension). The rest of a folder is the jobs' own.
 */
export function surveysIn(files: readonly SparkLocalFile[]): SurveyChoice[] {
  const jobs = jobsIn(files).map(({ file, scanFiles }) => ({ file, scanFiles }));
  const alone = files.filter(({ path }) => !path.includes('/') && !isCodeFile(path) && !isSurveyFile(path)).map((file) => ({ file, scanFiles: null }));
  return [...jobs, ...alone];
}

/** What the window is given to make the project of. */
export interface NewSurvey {
  readonly name: string;
  readonly survey: SparkLocalFile;
  readonly codeFiles: readonly File[];
  /** Every file given: a job's scans are found among them. */
  readonly files: readonly SparkLocalFile[];
}

/** What the form is loaded from: the window. */
export interface SurveyForm {
  /** Makes the project; false when that failed, which the window says. */
  make(survey: NewSurvey): Promise<boolean>;
  texts(key: string): TranslatedString | undefined;
}

/** The survey chosen: the one there is, else the one the user picked of several; null for none. */
function chosenOf(object: PersistentObject, surveys: readonly SurveyChoice[]): SurveyChoice | null {
  if (surveys.length === 1) return surveys[0];
  const picked = attributeValue<string>(object, 'Survey');
  return surveys.find(({ file }) => file.path === picked) ?? null;
}

/** The choice of a survey, shown when there are several, and the name, which is the survey's until the user gives another. */
function shape(object: PersistentObject, form: SurveyForm): PersistentObject {
  const surveys = surveysIn(localFilesOf(attributeValue(object, 'Files')));
  const chosen = chosenOf(object, surveys);
  const survey = attributeOf(object, 'Survey');
  survey.options = surveys.map(({ file, scanFiles }) => ({
    key: file.path,
    label: scanFiles === null || scanFiles === 0 ? { en: file.path } : fillTexts(form.texts('app.projectNewSurveyScans'), file.path, scanFiles),
  }));
  survey.value = chosen?.file.path ?? null;
  show(object, 'Survey', surveys.length > 1);
  if (chosen !== null) suggest(form, object, 'Name', drawingNameOf(chosen.file.file.name));
  return object;
}

export const mercatorSurveyActions: SparkClientActions<SurveyForm> = {
  onLoad: ({ entityType, context }) => shape(scaffoldPersistentObject(entityType), context),
  onRefresh: ({ entityType, object, context }) => shape(scaffoldPersistentObject(entityType, valuesOf(object)), context),
  onSave: async ({ object, context }) => {
    const files = localFilesOf(attributeValue(object, 'Files'));
    const chosen = chosenOf(object, surveysIn(files));
    if (chosen === null) {
      return { validationErrors: [{ attributeName: 'Files', errorMessage: context.texts('app.projectNewSurveyNone') ?? {}, ruleType: 'client' }] };
    }
    const codeFiles = files.filter(({ path }) => isCodeFile(path)).map(({ file }) => file);
    const name = (attributeValue<string>(object, 'Name') ?? '').trim();
    return (await context.make({ name, survey: chosen.file, codeFiles, files })) ? undefined : notSaved;
  },
};
