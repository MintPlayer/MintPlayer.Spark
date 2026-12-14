import type { AnnotationChange, Modification } from '@mintplayer/mercator-snap';

// Which modifications are the blocks', attributes' and text styles' (annotation PRD D17, M2, M6): a file of its own, so that the page
// does not load the worker's code to ask.

/** The three kinds of change that the worker's `annotation-modify.ts` applies. */
export const isAnnotationChange = (change: Modification): change is AnnotationChange => change.kind === 'block' || change.kind === 'attribute' || change.kind === 'textStyle';

/** A change that works where no shape is selected: the page does not drop it for lacking entities. */
export function addsWithoutShapes(change: Modification): boolean {
  if (change.kind === 'textStyle') return true;
  if (change.kind === 'block') return ['insert', 'base', 'rename', 'remove'].includes(change.op.op);
  if (change.kind === 'attribute') return ['define', 'sync', 'updateFields'].includes(change.op.op);
  return false;
}
