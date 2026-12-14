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

// What `view.worker.ts` calls for the annotation of dimensions, leaders, labels and tables (annotation PRD D4 to D8, D23, D28).
// The lines to add there are in `INTEGRATION.md`'s place: the comment at the end of this file.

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
 * THE LINES TO ADD (everything else is in this folder and `viewer/dimensions/annotate-page-host.ts`):
 *
 * view.worker.ts
 *   1. import { annotateContextOf, annotateModify, annotateSnapshot, answerAnnotate, followDimensions, isAnnotateChange, LooksDifferentOnce } from './worker/annotations';
 *      import { workerFonts } from './fonts/drawing-fonts';          // already there
 *   2. module level:  const looksDifferentOnce = new LooksDifferentOnce();
 *   3. in the modify handler, beside `if (isAnnotationChange(request.change))` (line ~981):
 *        if (isAnnotateChange(request.change)) {
 *          const host = stylesHost(view);
 *          const context = { ...annotateContextOf(host, workerFonts().engine), onLooksDifferent: () => { if (looksDifferentOnce.take(view.key)) post({ type: 'annotateNotice', key: 'messageDimLooksDifferent' }); } };
 *          await annotateModify(host, request, request.change, context);
 *          post({ type: 'annotateSnapshot', snapshot: await annotateSnapshot(host) });
 *          return;
 *        }
 *   4. in withAssociates, after the command that moves or changes shapes is made and before `host.associated`:
 *        const followed = await followDimensions(host, request, changedHandles, context, movedEntitiesByHandle, cellsWithDimensions);
 *        command = joined(command, followed.command);
 *        if (followed.looksDifferent && looksDifferentOnce.take(view.key)) post({ type: 'annotateNotice', key: 'messageDimLooksDifferent' });
 *      (`cellsWithDimensions` is optional: `FollowIndex.cellsFor(changedHandles)`, once the index is filled as cells load.)
 *   5. in the worker's `message` handler, beside `data.type === 'annotation'`:
 *        data.type === 'annotate' ? answerAnnotate(stylesHost(view), data, parcelsRead).then((answer) => post({ type: 'annotateAnswer', seq: data.seq, answer }))
 *   6. after a drawing opens, and after any change: post({ type: 'annotateSnapshot', snapshot: await annotateSnapshot(stylesHost(view)) }).
 *
 * view.protocol.ts
 *   import type { AnnotateRequest, AnnotateResponse } from './worker/annotations/annotate.protocol';
 *   add `| AnnotateRequest` to ViewRequest and `| AnnotateResponse` to ViewResponse.
 *
 * The page (drawing-viewer.component.ts, beside `case 'annotationFacts'`):
 *   case 'annotateSnapshot': this.annotateHost.take(message.snapshot); break;
 *   case 'annotateAnswer': resolve the pending query with message.seq; break;
 *   case 'annotateNotice': show the text `app.${message.key}` once; break;
 *   const annotateHost = new AnnotatePageHost((query) => this.askAnnotate(query), shapeLookup);   // askAnnotate posts { type: 'annotate', seq, query }
 *   Call `annotateHost.prefetch(handles)` when a selection is made; hand `annotateHost` to the command session as `annotation()`.
 *   The typed numbers panel runs `typedNumbersChange({ mode, ids })` (snap) as a command of its own: io.modify(change.name, change.entities, change.change).
 *
 * M10 (styles and the stored link, annotation PRD D6, D28):
 *   7. The `styles` op needs no line: `annotateModify` reaches `applyDimension`, which runs `applyDimStyles`. Fill the dialog's `uses`
 *      (by style name) from `dimStyleUses(host)` (handle -> count) in `annotateSnapshot`, so the dialog can grey out Delete.
 *   8. The FollowIndex: one per open drawing, in `DimensionContext.followIndex` (the context of step 3 and 4). Feed it:
 *        when a cell's text is read:   index.noteCellText(cellNumber, text)            (parses only the lines with "DimAssoc")
 *        after every command, undo, redo, another person's change:   index.noteOperations(operations, (handle) => view.saves.cellOf(handle))
 *      (undo and redo: pass the inverses or the operations as the editor applies them.) `followDimensions` without `cells` then asks the
 *      index; a cell that was never noted is always scanned.
 *   9. `followDimensions` is told the shapes a command REMOVES too: put their handles in `changed`, leave them out of `moved`. The
 *      dimension stays and its link goes. For an erase of dimensions call `releaseShapes(host, request, eraseCommand)` and join it.
 *  10. Copying shapes together with their dimensions: after the copies are made (`detached`) and before `newEntitiesCommand`,
 *      call `relinkCopies(copies)` (dimension-links.ts) with `{ old: originalHandle, entity: copy }` for every copied entity.
 *
 * M12 (leaders are MULTILEADERs, annotation PRD D29): `applyLeader` now lives in apply-leaders.ts. Lines to add:
 *  11. The page's `AnnotationHost` gets `leaderStyles(): LeaderStyleInfo[]` and `currentLeaderStyle(): string | null` (snap, dimension-ops.ts);
 *      fill them in `annotateSnapshot` from the multileader styles of the drawing and `currentLeaderStyleName(host)` (apply-leaders.ts).
 *  12. The leader style dialog gets `LeaderStyleFormData` (`styles`, `current`) and answers with `action` ('apply'|'new'|'change'|'current')
 *      and `name` (and `from` for 'new'); the dialog component itself is not changed yet, so without them the answer is 'apply'.
 *  13. Grips and property rows of LEADER and MULTILEADER work through `entityGrips`/`gripEdit` and the property defs (snap leader-edit.ts).
 */
