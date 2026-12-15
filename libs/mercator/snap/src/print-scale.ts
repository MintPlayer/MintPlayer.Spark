import { readKeyValues, STYLE_APP, type Entity } from '@mintplayer/mercator-cad';
import { sizingOf, type AnnotationSpace } from './annotation-space';
import { unitsPerMetreOf } from './drawing-units';

// The print scale of a space (styles PRD D4, D29; print spaces round, 2026-12-15): the drawing units in one metre of paper.
//
// A print-size item (a symbol, a hatch, a line style) is written in millimetres on paper. A millimetre of paper is `printScale / 1000`
// units of the space it goes into: n for a drawing in metres (so the files written so far stay as they are), n x 1000 for a drawing in
// millimetres, and `1000 / mmPerUnit` on a sheet (where a unit already is a piece of paper). It is the pair of `sizingOf` multiplied,
// so it agrees with every annotation: `printScaleOf(space) / 1000 = paperSizeIn(space, 1)`.

/** The drawing units in one metre of paper, in `space`. */
export function printScaleOf(space: AnnotationSpace): number {
  const { scale, unitsPerMetre } = sizingOf(space);
  return scale * unitsPerMetre;
}

/** The print scale of the model space of a drawing at 1:`scale` whose `$INSUNITS` is `insUnits`. */
export const modelPrintScale = (scale: number, insUnits: number): number => scale * unitsPerMetreOf(insUnits);

/**
 * The linetype scale (group 48) of a line on a sheet whose line style is print-size. The one LTYPE record serves the drawing and the
 * sheets and is written at the model's print scale, so a line on a sheet is drawn `sheet / model` times as long as the record says.
 */
export const sheetLineTypeFactor = (sheetPrintScale: number, modelPrint: number): number => (modelPrint > 0 ? sheetPrintScale / modelPrint : 1);

/** Whether the line style an entity is drawn in is print-size: its own linetype, else its layer's. */
export function hasPrintLineType(entity: Entity): boolean {
  // ByLayer, as a record or as none, is the layer's line style.
  const own = entity.lineType !== null && entity.lineType.name.toUpperCase() !== 'BYLAYER' ? entity.lineType : null;
  const lineType = own ?? entity.layer?.lineType ?? null;
  return lineType !== null && readKeyValues(lineType, STYLE_APP).get('size') === 'print';
}

/**
 * Sets the linetype scale of an entity on a sheet (group 48): `factor` where its line style is print-size, else 1. A scale the user chose
 * (neither 1 nor `previous`, the factor it had before) is left alone. True when the entity changed.
 */
export function settleLineTypeScale(entity: Entity, factor: number, previous = 1): boolean {
  const now = entity.lineTypeScale;
  const ours = Math.abs(now - 1) < 1e-9 || Math.abs(now - previous) < 1e-9 * Math.max(1, Math.abs(previous));
  if (!ours) return false;
  const wanted = hasPrintLineType(entity) ? factor : 1;
  if (Math.abs(wanted - now) < 1e-12 * Math.max(1, Math.abs(wanted))) return false;
  entity.lineTypeScale = wanted;
  return true;
}
