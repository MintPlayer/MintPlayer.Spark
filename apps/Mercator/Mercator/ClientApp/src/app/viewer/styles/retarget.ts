import type { Entity } from '@mintplayer/mercator-cad';
import { settleLineTypeScale, sheetLineTypeFactor } from '@mintplayer/mercator-snap';
import { rescaleEntity } from './scale-change';

// A shape that goes into another space (print spaces round, round 2): a paste from the drawing to a sheet, back, or between sheets of
// another unit. A print-size symbol or hatch takes the print scale of the space it lands in, and a line with a print-size line style the
// linetype scale (group 48) that draws it at that space's size. A shape that is not print-size is left as it is.

/**
 * Sizes `entity` (a detached copy that is about to be placed) for the space it lands in. `from` and `to` are the print scales of the
 * space it was in and the one it goes to, `model` the model's: a line's factor is its space's print scale over the model's (1 in the model).
 * True when the entity changed.
 */
export function retargetPrintSize(entity: Entity, from: number, to: number, model: number): boolean {
  if (!(from > 0) || !(to > 0)) return false;
  let changed = false;
  if (from !== to) changed = rescaleEntity(entity, to / from);
  return settleLineTypeScale(entity, sheetLineTypeFactor(to, model), sheetLineTypeFactor(from, model)) || changed;
}
