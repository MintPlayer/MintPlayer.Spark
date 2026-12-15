import type { AnnotContext } from '@mintplayer/mercator-annotate';
import type { Command, Entity } from '@mintplayer/mercator-cad';
import type { AnnotateChange, TableSources } from '@mintplayer/mercator-snap';
import type { TextEngine } from '@mintplayer/mercator-text';
import type { StylesHost } from '../../styles/styles-host';
import type { ViewRequest } from '../../view.protocol';
import { annotationContext } from './annotation-context';
import { applyAnnotate, contextOf } from './apply-annotate';
import { applyDimension, dimStyleOfDocument, followedBy, releaseShapes, type DimensionContext } from './apply-dimensions';
import { applyLeader } from './apply-leaders';
import { LooksDifferentOnce } from './looks-different';
import type { SheetContext } from './sheet-context';

// The worker's side of dimensions, leaders, labels and tables (annotation PRD D4 to D8, D23, D28): what `worker-glue.ts` and
// `view.worker.ts` call.

type ModifyRequest = Extract<ViewRequest, { type: 'modify' }>;

export { applyAnnotate, applyDimension, followedBy, releaseShapes, LooksDifferentOnce };
export { dimStyleUses } from './dim-style-ops';
export { relinkCopies } from './dimension-links';
export { associationOfRecord, associationOfRecords, trustSegments } from './association-link';
export { EDIT_LAYER, FollowIndex, scanDimensions, typedNumberPanel } from './dimension-scan';
export { labelOptionsOfLine } from './apply-annotate';
export { planSources } from './plot-sources';
export { planDataOf, planParcelsOf } from './plan-data';
export { annotateSnapshot, answerAnnotate } from './annotate-answers';
export type { AnnotateRequest, AnnotateResponse } from './annotate.protocol';
export { associationOfObject, writeObject } from './association-link';
export { shapeLookupOf } from './shape-lookup';

/** A modification that this folder applies: the `annotate` kind the commands of snap give. */
export const isAnnotateChange = (change: { readonly kind: string }): change is AnnotateChange => change.kind === 'annotate';

/**
 * The context of the ops: the builder's `AnnotContext` from the worker's own text engine (`workerFonts().engine`) and the
 * drawing's text styles and blocks, the drawing's scale and unit, and the dimension styles by name.
 */
export function annotateContextOf(host: StylesHost, engine: TextEngine, sources: TableSources | null = null, owner = '', sheets: ReadonlyMap<string, SheetContext> = new Map()): DimensionContext {
  const document = host.view.builder.entities([]).document;
  const annot: AnnotContext = annotationContext(
    engine,
    document.textStyles.entries().map((style) => ({ name: style.name, filename: style.filename, bigFontFilename: style.bigFontFilename || undefined, width: style.width, obliqueAngle: style.obliqueAngle, height: style.height })),
    new Set(document.blockRecords.entries().map((block) => block.name)),
    document.header.currentTextStyleName || 'Standard',
  );
  return { ...contextOf(host, annot, sources, owner, sheets), dimStyle: (name) => dimStyleOfDocument(host.view.builder.entities([]).document, name) };
}

/**
 * Applies an `annotate` modification as one command. A leader is made (`create`, `createMulti`); changing one, and the dimension
 * styles' table (`styles`), are not here yet: they return false and the worker says nothing was done. `looksDifferent` is for the message "this dimension will look different",
 * said once per drawing (`LooksDifferentOnce`).
 */
export async function annotateModify(host: StylesHost, request: ModifyRequest, change: AnnotateChange, context: DimensionContext): Promise<boolean> {
  const op = change.annotate;
  if (op.kind === 'dimension') return applyDimension(host, request, op.op, context);
  if (op.kind === 'leader') return applyLeader(host, request, op.op, context);
  return applyAnnotate(host, request, op, context);
}

/**
 * The step where hatches follow their boundary (`withAssociates`): the dimensions that follow the changed shapes, as a command to
 * join to the one that changed them, so one undo takes back both. `moved`: the shapes as that command leaves them.
 */
export async function followDimensions(host: StylesHost, request: ModifyRequest, changed: ReadonlySet<string>, context: DimensionContext, moved: ReadonlyMap<string, Entity> = new Map(), cells?: ReadonlySet<number>, removed: ReadonlySet<string> = new Set(), own: ReadonlySet<string> = new Set(), main?: Command): Promise<{ command: Command; looksDifferent: boolean }> {
  return followedBy(host, request, changed, context, moved, cells, removed, own, main);
}
