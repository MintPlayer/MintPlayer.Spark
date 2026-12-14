import type { AnnotContext } from '@mintplayer/mercator-annotate';
import type { Command, Entity } from '@mintplayer/mercator-cad';
import type { AnnotateChange, TableSources } from '@mintplayer/mercator-snap';
import type { TextEngine } from '@mintplayer/mercator-text';
import type { StylesHost } from '../../styles/styles-host';
import type { ViewRequest } from '../../view.protocol';
import { annotationContext } from './annotation-context';
import { applyAnnotate, contextOf } from './apply-annotate';
import { applyDimension, applyLeader, dimStyleOfDocument, followedBy, type DimensionContext } from './apply-dimensions';
import { LooksDifferentOnce } from './looks-different';

// What `view.worker.ts` calls for the annotation of dimensions, leaders, labels and tables (annotation PRD D4 to D8, D23, D28).
// The lines to add there are in `INTEGRATION.md`'s place: the comment at the end of this file.

type ModifyRequest = Extract<ViewRequest, { type: 'modify' }>;

export { applyAnnotate, applyDimension, followedBy, LooksDifferentOnce };
export { readAssociation, writeAssociation } from './association-link';
export { FollowIndex, scanDimensions, typedNumberPanel } from './dimension-scan';
export { labelOptionsOfLine } from './apply-annotate';
export { planSources } from './plot-sources';
export { shapeLookupOf } from './shape-lookup';

/** A modification that this folder applies: the `annotate` kind the commands of snap give. */
export const isAnnotateChange = (change: { readonly kind: string }): change is AnnotateChange => change.kind === 'annotate';

/**
 * The context of the ops: the builder's `AnnotContext` from the worker's own text engine (`workerFonts().engine`) and the
 * drawing's text styles and blocks, the drawing's scale and unit, and the dimension styles by name.
 */
export function annotateContextOf(host: StylesHost, engine: TextEngine, sources: TableSources | null = null): DimensionContext {
  const document = host.view.builder.entities([]).document;
  const annot: AnnotContext = annotationContext(
    engine,
    document.textStyles.entries().map((style) => ({ name: style.name, filename: style.filename, bigFontFilename: style.bigFontFilename || undefined, width: style.width, obliqueAngle: style.obliqueAngle, height: style.height })),
    new Set(document.blockRecords.entries().map((block) => block.name)),
    document.header.currentTextStyleName || 'Standard',
  );
  return { ...contextOf(host, annot, sources), dimStyle: (name) => dimStyleOfDocument(host.view.builder.entities([]).document, name) };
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
export async function followDimensions(host: StylesHost, request: ModifyRequest, changed: ReadonlySet<string>, context: DimensionContext, moved: ReadonlyMap<string, Entity> = new Map(), cells?: ReadonlySet<number>): Promise<{ command: Command; looksDifferent: boolean }> {
  return followedBy(host, request, changed, context, moved, cells);
}

/*
 * The lines the worker's agent adds (the exact places are in the report):
 *
 *   view.worker.ts
 *     import { annotateContextOf, annotateModify, followDimensions, isAnnotateChange, LooksDifferentOnce, typedNumberPanel, planSources } from './worker/annotations';
 *     const looksDifferent = new LooksDifferentOnce();                       // module level
 *     // in the modify handler, beside `isAnnotationChange(request.change)`:
 *     if (isAnnotateChange(request.change)) { await annotateModify(stylesHost(view), request, request.change, annotateContextOf(stylesHost(view), workerFonts().engine)); return; }
 *     // in withAssociates, after the move's command is made:
 *     const followed = await followDimensions(host, request, changedHandles, annotateContextOf(host, workerFonts().engine), movedEntities);
 *     command = joined(command, followed.command);
 *     if (followed.looksDifferent && looksDifferent.take(view.key)) post({ type: 'notice', ... 'app.messageDimLooksDifferent' });
 */
