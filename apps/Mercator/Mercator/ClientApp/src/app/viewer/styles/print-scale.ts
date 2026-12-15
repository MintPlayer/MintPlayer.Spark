import { readKeyValues, STYLE_APP, type CadDocument, type Hatch } from '@mintplayer/mercator-cad';
import { modelPrintScale, printScaleOf } from '@mintplayer/mercator-snap';
import { paperMmPerUnitOf } from '../worker/sheet-scene';
import type { StylesHost } from './styles-host';

// The print scale of a space (styles PRD D4, D29; print spaces round): the drawing units in one metre of paper. The rule is
// `printScaleOf` of the snap library; this file finds the space of a layout in the worker.

/** The print scale of the model space: what a print-size line style is written at, for the whole drawing. */
export const modelPrintScaleOf = (view: { readonly styles: { readonly scale: number; readonly insUnits: number } }): number => modelPrintScale(view.styles.scale, view.styles.insUnits);

/** The print scale of the layout whose block record is `owner`: the model's, or a sheet's (`1000 / mmPerUnit`). */
export async function printScaleOfOwner(host: StylesHost, owner: string): Promise<number> {
  const model = modelPrintScaleOf(host.view);
  if (owner === host.view.layoutOwners[0]) return model;
  const document = (await host.freshDocument?.(owner, [])) as CadDocument | undefined;
  if (document === undefined) return model;
  return printScaleOf({ kind: 'sheet', mmPerUnit: paperMmPerUnitOf(document, owner), viewScale: null });
}

/** The print scale a plane was written at (its own mark: the space it stands in), else `fallback`. A plane on a sheet is not the model's. */
export function planePrintScale(hatch: Hatch, fallback: number): number {
  const own = readKeyValues(hatch, STYLE_APP).get('printScale');
  return typeof own === 'number' && own > 0 ? own : fallback;
}
