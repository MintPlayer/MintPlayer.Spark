import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PlotFlags, fromRecords, readDxf, toRecords, type CadDocument, type Command } from '@mintplayer/mercator-cad';
import { addViewPlan, isRefusal, keyOf, newSheetPlan, pageSetup, sheetByName, viewsOf } from '@mintplayer/mercator-snap';
import { fakeContext } from '../../../../../../../../../libs/mercator/annotate/src/test-support';
import { surveyHostOver, type SurveyHost } from '../../points/survey-host.testing';
import type { ViewRequest } from '../../view.protocol';
import { contextOf, type AnnotateContext } from './apply-annotate';
import { sheetContextsOf } from './sheet-context';

// Invented sheets for the specs of annotations on a sheet (sheets round). Nothing here is a real survey.

export type Modify = Extract<ViewRequest, { type: 'modify' }>;

export const hex = (handle: number): string => handle.toString(16).toUpperCase();
export const template = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', '..', '..', '..', '..', '..', '..', '..', '..', 'libs', 'mercator', 'cad', 'templates', 'new-drawing.dxf')))).document;
export const copy = (document: CadDocument): CadDocument => fromRecords(toRecords(document));
export const must = (result: Command | { refused: string }): Command => {
  if (isRefusal(result)) throw new Error('refused: ' + result.refused);
  return result;
};
export function stored(before: CadDocument, command: Command): CadDocument {
  const records = toRecords(before);
  for (const op of command.operations) {
    if (op.op === 'put') records.records.set(op.handle, op.record);
    else if (op.op === 'remove') records.records.delete(op.handle);
  }
  return fromRecords(records);
}

export interface SheetKit {
  readonly host: SurveyHost;
  readonly owner: string;
  readonly handles: string[];
  /** The second sheet 'B' (when asked for): the same two views, as a copied sheet has them. */
  readonly ownerB: string;
  readonly handlesB: string[];
}

/**
 * A sheet 'A' with two views: a plan at 1:250 turned by 0.5 (frame 10..150 x 10..130) and an overview at 1:10000 (frame 160..200 x 10..60).
 * `mmPerUnit` other than 1 sets the page in metres first, as the real files have it: a custom scale (numerator through denominator)
 * with the flag "use the standard scale" off.
 */
export function sheetWithViews(mmPerUnit: number, insUnits: number, second = false): SheetKit {
  let document = template();
  document.header.insUnits = insUnits;
  document = stored(document, must(newSheetPlan(document, 'A', pageSetup())));
  if (mmPerUnit !== 1) {
    const layout = sheetByName(document, 'A')!;
    layout.numeratorScale = mmPerUnit;
    layout.denominatorScale = 1;
    layout.flags &= ~PlotFlags.UseStandardScale;
    document = copy(document);
  }
  document = stored(document, must(addViewPlan(document, 'A', { kind: 'corners', a: [10, 10], b: [150, 130] }, { kind: 'window', min: [0, 0], max: [60, 60], scale: 250 }, { kind: 'angle', angle: 0.5 })));
  document = stored(document, must(addViewPlan(document, 'A', { kind: 'corners', a: [160, 10], b: [200, 60] }, { kind: 'window', min: [0, 0], max: [60, 60], scale: 10000 }, { kind: 'angle', angle: 0 })));
  if (second) {
    document = stored(document, must(newSheetPlan(document, 'B', pageSetup())));
    document = stored(document, must(addViewPlan(document, 'B', { kind: 'corners', a: [10, 10], b: [150, 130] }, { kind: 'window', min: [0, 0], max: [60, 60], scale: 250 }, { kind: 'angle', angle: 0.5 })));
    document = stored(document, must(addViewPlan(document, 'B', { kind: 'corners', a: [160, 10], b: [200, 60] }, { kind: 'window', min: [0, 0], max: [60, 60], scale: 10000 }, { kind: 'angle', angle: 0 })));
  }
  const handles = viewsOf(sheetByName(document, 'A')!).map((view) => keyOf(view));
  const handlesB = second ? viewsOf(sheetByName(document, 'B')!).map((view) => keyOf(view)) : [];
  const ownerB = second ? hex(sheetByName(document, 'B')!.associatedBlock!.handle) : '';
  const owner = hex(sheetByName(document, 'A')!.associatedBlock!.handle);
  const { host } = surveyHostOver(document);
  // The worker reads the drawing's unit from its styles: the same as the header says.
  host.view.styles.insUnits = insUnits;
  return { host, owner, handles, ownerB, handlesB };
}

export async function sheetContext(host: SurveyHost, owner: string): Promise<AnnotateContext> {
  return contextOf(host, fakeContext(), null, owner, await sheetContextsOf(host, owner, false));
}

export const sheetRequest = (name: string, owner: string, handles: string[] = []): Modify =>
  ({ type: 'modify', name, owner, entities: handles.map((handle) => ({ handle, cell: null })), current: [] }) as unknown as Modify;
