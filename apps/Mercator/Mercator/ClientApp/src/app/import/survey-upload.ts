import { inject, Injectable } from '@angular/core';
import type { ImportedPoint } from '@mintplayer/mercator-cad';
import { METRIC_SCALE, WORLD_UCS } from '@mintplayer/mercator-core';
import { detectListFormat, isNetworkBase, type JobPoints, readCoordinateList } from '@mintplayer/mercator-formats';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { CodeLibrariesService } from '../codes/code-libraries.service';
import type { CodeLibrary } from '../codes/code-rows';
import { fillText } from '../fill-text';
import { loadLambertGrid } from '../viewer/crs/lambert-grid';
import { DrawingFilesService } from '../viewer/files/drawing-files.service';
import { keepJob, newSourceId } from '../viewer/files/keep-job';
import { codesToDraw } from '../viewer/points/codes-to-draw';
import { loadHeightModel } from '../viewer/points/height-model';
import { pointLabelNames } from '../viewer/points/point-label-names';
import { placePoints, surveySystem, systemOf } from '../viewer/points/points-file';
import type { CodesToDraw } from '../viewer/points/survey-codes.protocol';
import { isSurveyFile, named, NO_TEXT, readSurveyFile, surveyNotes, type Say, type SurveyFileRead } from '../viewer/points/survey-file';
import { codesOfLibrary, libraryForSurvey, readSurvey, type LibraryFit } from '../viewer/points/survey-reading';
import { StyleLibraryService } from '../viewer/styles/style-library.service';
import { headOf } from './file-kind';
import { SURVEY_DRAWER } from './survey-drawer';
import type { SurveyDrawn } from './survey-drawing';

// Upload of a survey file (docs/mercator_survey_upload_PRD.md D1, D5 to D7; docs/mercator_field_data_PRD.md D2 to D5): the points are read on
// the page and put into the new-drawing template, with the lines, areas and symbols of their codes, in a worker (survey-drawer.ts), and
// that is imported as any DXF. Loaded on the first survey: the readers are not in the app's first bundle.

/** The most points a list may have. Each one becomes a shape with three labels, and a list with more is a scan. */
const MOST_POINTS = 50_000;
const MOST_BYTES = 20 * 1024 * 1024;

export interface SurveyDrawing {
  readonly blob: Blob;
  /** The system its coordinates are in: nothing is converted. */
  readonly crs: string;
  /** What the surveyor has to know of it, a line each; empty when there is nothing to tell. */
  readonly notes: readonly string[];
  /** The library its lines were drawn with; null for none. */
  readonly codes: CodeLibrary | null;
  /** What was read of it: a job's scans and stations too (docs/mercator_field_scans_PRD.md D28). */
  readonly survey: JobPoints;
  /** The source its points name (docs/mercator_field_notes_PRD.md D42), which its file is kept as; null for a list. */
  readonly source: string | null;
}

/** A survey, and what there is to say of how its file was read. */
interface SurveyRead {
  readonly survey: JobPoints;
  readonly notes: readonly string[];
}

/** Makes the drawing of a survey: what the import window does in an open drawing, in one that is made for it. */
@Injectable({ providedIn: 'root' })
export class SurveyUploadService {
  private readonly lang = inject(SparkLanguageService);
  private readonly libraries = inject(CodeLibrariesService);
  private readonly styles = inject(StyleLibraryService);
  private readonly drawer = inject(SURVEY_DRAWER);
  private readonly files = inject(DrawingFilesService);
  private readonly say: Say = (key, ...values) => fillText(this.lang.t(key), ...values);

  /**
   * The drawing of a survey file. `given` are the code files that were uploaded with it, as libraries. Fails with the reason as its
   * message, as every upload does, for a file that can't be read and for one without a single point that has a place. `signal` cancels it.
   * `tellScans`: a job's scans don't go with its drawing, so the notes say where they go (docs/mercator_field_scans_PRD.md D28).
   */
  async drawingOf(file: File, given: readonly CodeLibrary[], signal?: AbortSignal, tellScans = false): Promise<SurveyDrawing> {
    const { say } = this;
    const { survey, notes: ofList } = await this.read(file);
    if (survey.points.length === 0) throw new Error(survey.without.length === 0 ? say('app.uploadSurveyEmpty') : named(say, 'app.uploadSurveyWithout', survey.without));

    const system = systemOf(survey.points, survey);
    const crs = surveySystem(survey);
    // A new drawing keeps no job yet: the job is a source of its own, and its points name it before it is kept (D42).
    const source = survey.records.length > 0 ? newSourceId() : null;
    const { points } = placePoints(survey.points, 'drawing', crs, WORLD_UCS, METRIC_SCALE, source === null ? undefined : { source, records: survey.records });
    const { fit, notes: ofCodes } = await this.libraryOf(survey, given);
    const { data, added, renumbered, same, lines } = await this.drawn(points, fit, signal);
    const blob = new Blob([data as BlobPart]);

    const notes = [...ofList, ...surveyNotes(survey, say)];
    if (system === null) notes.push(say('app.uploadSurveyOwnSystem'));
    if (renumbered.length > 0) notes.push(named(say, 'app.messagePointsRenumbered', renumbered.map(([from, to]) => `${from} → ${to}`)));
    if (same.length > 0) notes.push(named(say, 'app.uploadSurveySame', same));
    notes.push(...ofCodes);
    const scans = survey.scans.filter(({ isDeleted }) => !isDeleted).length;
    if (tellScans && scans > 0) notes.push(say(scans === 1 ? 'app.uploadSurveyScanElsewhere' : 'app.uploadSurveyScansElsewhere', scans));
    if (notes.length > 0) {
      if (fit !== null) notes.unshift(say(lines === 1 ? 'app.uploadSurveyLinesOne' : 'app.uploadSurveyLines', fit.library.name, lines));
      notes.unshift(say(added === 1 ? 'app.uploadSurveyAddedOne' : 'app.uploadSurveyAdded', file.name, added));
      // Never the reason to stay on the page: every survey with GPS has them. The import window offers them.
      // The correction network's own base station is left out of this: it is never a point of the survey (survey upload PRD D14).
      const bases = survey.references.filter((reference) => !isNetworkBase(survey, reference));
      if (bases.length > 0) notes.push(named(say, 'app.uploadSurveyReferences', bases.map(({ number }) => number)));
    }
    return { blob, crs, notes, codes: fit?.library ?? null, survey, source };
  }

  /**
   * Keeps a job with the drawing that was made of it (docs/mercator_field_scans_PRD.md D32); a file that is no job is not kept. The drawing
   * stands either way: what failed is a line for the notes, else null.
   */
  async keepJob(drawingKey: string, file: File, source: string | null): Promise<string | null> {
    if (source === null || !isSurveyFile(await headOf(file))) return null;
    try {
      await keepJob(this.files, drawingKey, file, file.name, source);
      return null;
    } catch (error) {
      return this.say('app.uploadSurveyJobNotKept', error instanceof Error ? error.message : String(error));
    }
  }

  /** Why a file that is no drawing, no library and no survey isn't taken, by its first bytes, however large it is; null for text. */
  async whyNot(name: string, head: Uint8Array): Promise<string | null> {
    const read = await readSurveyFile(name, head, async () => false);
    return read.kind === 'list' ? null : read.kind === 'survey' ? this.say('app.uploadUnknown') : this.refusal(read);
  }

  /** What a survey file holds, as its drawing reads it: a job's scans and stations too (docs/mercator_field_scans_PRD.md D28). Fails with the reason. */
  async surveyOf(file: File): Promise<JobPoints> {
    return (await this.read(file)).survey;
  }

  private async read(file: File): Promise<SurveyRead> {
    if (file.size > MOST_BYTES && (await this.whyNot(file.name, await headOf(file))) === null) throw new Error(this.say('app.uploadListLong', MOST_POINTS));
    const read = await readSurveyFile(file.name, new Uint8Array(await file.arrayBuffer()), async () => (await Promise.all([loadLambertGrid(), loadHeightModel()])).every(Boolean));
    if (read.kind === 'survey') return { survey: read.survey, notes: [] };
    if (read.kind === 'refused') throw new Error(this.refusal(read));
    return this.readList(read.text);
  }

  /**
   * A list of points that says itself what its columns are (field data PRD D2). A text whose X and Y can't be told, or of which the most
   * lines are no points, is refused: the import window shows its lines, and the user says there what they are.
   */
  private readList(text: string): SurveyRead {
    const { say } = this;
    const { points: read, bad } = readCoordinateList(text, detectListFormat(text));
    if (read.length <= bad.length) throw new Error(say('app.uploadIsList'));
    if (read.length > MOST_POINTS) throw new Error(say('app.uploadListLong', MOST_POINTS));
    const notes: string[] = [];
    if (bad.length > 0) notes.push(named(say, bad.length === 1 ? 'app.uploadListBadOne' : 'app.uploadListBad', bad.map(({ line }) => String(line))));
    // Pythagoras takes no empty height, so a list that was made for it has 0 there (surveying PRD D2).
    const zeros = read.filter(({ z }) => z === 0).map(({ number }) => number);
    if (zeros.length > 0) notes.push(named(say, 'app.uploadListZero', zeros));
    let points = zeros.length === 0 ? read : read.map((point) => (point.z === 0 ? { ...point, z: null } : point));
    const exchanged = points.map((point) => ({ ...point, x: point.y, y: point.x }));
    if (systemOf(points, null) === null && systemOf(exchanged, null) !== null) {
      points = exchanged;
      notes.push(say('app.uploadListExchanged'));
    }
    return { survey: { points, references: [], without: [], stations: [], projection: null, hasLogin: false, hasOlderHeights: false, codeFile: null, scans: [], unreadableScans: 0, stationPlaces: [], records: [], prisms: [], given: [], ties: [] }, notes };
  }

  /** The library the survey's codes are read with (field data PRD D4, D16), and what they leave open: the points window of the drawing lists that too. */
  private async libraryOf({ points, codeFile }: JobPoints, given: readonly CodeLibrary[]): Promise<{ fit: LibraryFit | null; notes: string[] }> {
    const { say } = this;
    const codes = points.flatMap(({ code }) => (code.trim() === '' ? [] : [code]));
    if (codes.length === 0) return { fit: null, notes: [] };
    await this.libraries.load();
    const libraries = this.libraries.libraries();
    const fit = libraryForSurvey({ codes, codeFile }, given, libraries);
    const notes = given.length > 0 && !given.some(({ id }) => id === fit?.library.id) ? [say('app.uploadSurveyOtherCodes', given.map(({ name }) => name).join(', '))] : [];
    if (fit === null) {
      if (this.libraries.state() === 'failed') notes.push(say('app.codesLibrariesFailed'));
      else if (codeFile === null) notes.push(say('app.uploadSurveyNoCodes'));
      else notes.push(say('app.uploadSurveyNoCodesNamed', codeFile));
      return { fit, notes };
    }
    const survey = points.map(({ line, number, x, y, code }) => ({ id: String(line), number, x, y, code }));
    const { problems } = readSurvey(survey, codesOfLibrary(fit.library, fit.fit.writing, [], []), []);
    if (problems > 0) notes.push(say(problems === 1 ? 'app.uploadSurveyProblemsOne' : 'app.uploadSurveyProblems', problems));
    return { fit, notes };
  }

  /** The drawing, made in a worker. What the style drawings hold for the codes is looked up here, where the libraries are. */
  private async drawn(points: readonly ImportedPoint[], fit: LibraryFit | null, signal: AbortSignal | undefined): Promise<SurveyDrawn> {
    let draw: CodesToDraw | null = null;
    if (fit !== null) draw = await codesToDraw(this.styles, codesOfLibrary(fit.library, fit.fit.writing, [], []), points.map(({ code }) => code));
    let drawn: SurveyDrawn | null;
    try {
      drawn = await this.drawer({ points, draw, pointLabels: pointLabelNames((key) => this.lang.t(key)) }, signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      drawn = null;
    }
    if (drawn === null) throw new Error(this.say('app.uploadSurveyFailed'));
    return drawn;
  }

  private refusal({ reason, found }: Extract<SurveyFileRead, { kind: 'refused' }>): string {
    return reason === NO_TEXT ? this.say('app.uploadUnknown') : this.say(reason, found);
  }
}
