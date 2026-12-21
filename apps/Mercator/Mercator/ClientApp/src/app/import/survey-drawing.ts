import { writeDocumentDxf, type ImportedPoint } from '@mintplayer/mercator-cad';
import { documentInMemory, documentOfMemory } from '../viewer/points/drawing-in-memory';
import { importPoints } from '../viewer/points/import-points';
import type { PointLabelNames } from '../viewer/points/point-label-names';
import type { CodesToDraw } from '../viewer/points/survey-codes.protocol';
import { newDrawingTemplate } from './new-drawing-template';

// The drawing of a survey on Upload (docs/mercator_field_data_PRD.md D5, D14): the new-drawing template, filled as the import window fills an
// open drawing. It runs in a worker of its own (survey-drawing.worker.ts), so the page doesn't stand still while a long list is drawn.

export interface SurveyDrawingRequest {
  readonly points: readonly ImportedPoint[];
  /** The codes whose lines, areas and symbols are drawn; null for points alone. */
  readonly draw: CodesToDraw | null;
  readonly pointLabels: PointLabelNames;
}

export interface SurveyDrawn {
  /** The drawing, as DXF. */
  readonly data: Uint8Array;
  readonly added: number;
  /** A number that came twice, and the one it got instead. */
  readonly renumbered: readonly (readonly [string, string])[];
  /** The numbers of points that were there twice, and were added once. */
  readonly same: readonly string[];
  /** How many lines and areas the codes drew. */
  readonly lines: number;
}

/** What the worker answers: the drawing, or why there is none (null: the points were refused). */
export type SurveyDrawingResponse = { readonly drawn: SurveyDrawn } | { readonly drawn: null; readonly error: string | null };

/** The drawing of these points; null when the import refuses them. */
export async function drawSurvey({ points, draw, pointLabels }: SurveyDrawingRequest): Promise<SurveyDrawn | null> {
  const { host, model } = documentInMemory(await newDrawingTemplate());
  await importPoints(host, { type: 'importPoints', seq: 1, owner: model, points, existing: 'renumber', draw, current: [], pointLabels });
  const answer = host.posted.find((message) => message.type === 'pointsImported');
  if (answer === undefined || answer.refused !== null) return null;
  const { added, renumbered, same, drawn } = answer;
  return { data: writeDocumentDxf(documentOfMemory(host)).data as Uint8Array, added, renumbered, same, lines: drawn?.added ?? 0 };
}
