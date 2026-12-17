import { addSurveyPoints, writeDocumentDxf } from '@mintplayer/mercator-cad';
import { METRIC_SCALE, WORLD_UCS } from '@mintplayer/mercator-core';
import { isNetworkBase } from '@mintplayer/mercator-formats';
import { loadLambertGrid } from '../viewer/crs/lambert-grid';
import { loadHeightModel } from '../viewer/points/height-model';
import type { PointLabelNames } from '../viewer/points/point-label-names';
import { placePoints, systemOf } from '../viewer/points/points-file';
import { named, NO_TEXT, readSurveyFile, surveyNotes, type Say } from '../viewer/points/survey-file';
import { newDrawingTemplate } from './new-drawing-template';

// Upload of a survey file (docs/mercator_survey_upload_PRD.md D1, D5 to D7): the points are read on the page and put into the new-drawing
// template, which is imported as any DXF. Loaded on the first survey: the readers are not in the app's first bundle.

/** The system of a drawing whose survey has coordinates of its own (D5, Q2). */
const LAMBERT_72 = 'EPSG:31370';

export interface SurveyDrawing {
  readonly blob: Blob;
  /** The system its coordinates are in: nothing is converted. */
  readonly crs: string;
  /** What the surveyor has to know of it, a line each; empty when there is nothing to tell. */
  readonly notes: readonly string[];
}

/**
 * The drawing of a survey file. Fails with the reason as its message, as every upload does, for a file that can't be read and for one
 * without a single point that has a place.
 */
export async function surveyDrawing(file: File, names: PointLabelNames, say: Say): Promise<SurveyDrawing> {
  const read = await readSurveyFile(file.name, new Uint8Array(await file.arrayBuffer()), async () => (await Promise.all([loadLambertGrid(), loadHeightModel()])).every(Boolean));
  if (read.kind !== 'survey') throw new Error(whyNotRead(read, say));
  const { survey } = read;
  if (survey.points.length === 0) throw new Error(survey.without.length === 0 ? say('app.uploadSurveyEmpty') : named(say, 'app.uploadSurveyWithout', survey.without));

  const system = systemOf(survey.points, survey);
  const crs = system ?? LAMBERT_72;
  const { points } = placePoints(survey.points, 'drawing', crs, WORLD_UCS, METRIC_SCALE);
  const document = await newDrawingTemplate();
  const { added, renumbered, same } = addSurveyPoints(document, points, names);

  const notes = surveyNotes(survey, say);
  if (system === null) notes.push(say('app.uploadSurveyOwnSystem'));
  if (renumbered.length > 0) notes.push(named(say, 'app.messagePointsRenumbered', renumbered.map(([from, to]) => `${from} → ${to}`)));
  if (same.length > 0) notes.push(named(say, 'app.uploadSurveySame', same));
  if (notes.length > 0) {
    notes.unshift(say(added === 1 ? 'app.uploadSurveyAddedOne' : 'app.uploadSurveyAdded', file.name, added));
    // Never the reason to stay on the page: every survey with GPS has them. The import window offers them.
    // The correction network's own base station is left out of this: it is never a point of the survey (D14).
    const bases = survey.references.filter((reference) => !isNetworkBase(survey, reference));
    if (bases.length > 0) notes.push(named(say, 'app.uploadSurveyReferences', bases.map(({ number }) => number)));
  }
  return { blob: new Blob([writeDocumentDxf(document).data as BlobPart]), crs, notes };
}

/** Why a file that is no drawing, no library and no survey isn't taken: by its first bytes, however large it is. */
export async function whyNoUpload(name: string, head: Uint8Array, say: Say): Promise<string> {
  const read = await readSurveyFile(name, head, async () => false);
  return read.kind === 'survey' ? say('app.uploadUnknown') : whyNotRead(read, say);
}

const whyNotRead = (read: Exclude<Awaited<ReturnType<typeof readSurveyFile>>, { kind: 'survey' }>, say: Say): string =>
  read.kind === 'list' ? say('app.uploadIsList') : read.reason === NO_TEXT ? say('app.uploadUnknown') : say(read.reason, read.found);
