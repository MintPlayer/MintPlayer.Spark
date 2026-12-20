import type { AnnotationChange, Modification } from '@mintplayer/mercator-snap';

// Which modifications are the blocks', attributes' and text styles' (annotation PRD D17, M2, M6): a file of its own, so that the page
// does not load the worker's code to ask.

/** The three kinds of change that the worker's `annotation-modify.ts` applies. */
export const isAnnotationChange = (change: Modification): change is AnnotationChange => change.kind === 'block' || change.kind === 'attribute' || change.kind === 'textStyle';

/** A change that works where no shape is selected: the page does not drop it for lacking entities. */
export function addsWithoutShapes(change: Modification): boolean {
  if (change.kind === 'textStyle') return true;
  // Dimensions, leaders, labels and tables are made from a definition and a style, and a refresh finds its tables itself (annotation PRD D4 to D8).
  if (change.kind === 'annotate') return true;
  if (change.kind === 'block') return ['insert', 'base', 'rename', 'remove'].includes(change.op.op);
  if (change.kind === 'attribute') return ['define', 'sync', 'updateFields'].includes(change.op.op);
  // PCB PRD §5.5: a design's own changes add a component or a part, number the parts or keep an exclusion, and name no shape.
  if (change.kind === 'pcb') return true;
  // §5.8 J5, J7: a reference attached, updated, frozen, detached or tied names no shape of the drawing either (the hand check found
  // XREF's attach dropped here).
  if (change.kind === 'link') return true;
  if (change.kind === 'case') return true;
  return false;
}
