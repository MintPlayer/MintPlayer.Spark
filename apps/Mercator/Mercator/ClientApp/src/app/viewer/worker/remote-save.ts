import { headerChange, headWithSeed, type CadRecords, type HeaderOperation, type Operation, type RecordObject } from '@mintplayer/mercator-cad';
import type { RemoteSave, SaveBatch } from '@mintplayer/mercator-render';
import type { Opened } from '../view.worker';
import { boardsDeletedBy, partsOfSave } from './edit-parts';
import { saveConverted } from './pcb-design-records';

/** An operation on a record, so not a header operation. */
export type RecordOperation = Exclude<Operation, { op: 'header' }>;

/** What another tab's save changes here: its records, what differs in the header, and its handle seed (null without a head). */
export interface RemoteOperations {
  readonly operations: RecordOperation[];
  readonly header: HeaderOperation | null;
  readonly seed: number | null;
}

/** This tab's next save, the parts of the drawing it changes, and the boards it deletes; no batch when nothing waits, or when one is on its way. */
export function nextSave(view: Opened): { readonly batch: SaveBatch | null; readonly parts: string[]; readonly gone: string[] } {
  saveConverted(view);
  const batch = view.saves.take((seed) => headWithSeed(view.contentHead, seed));
  const gone = batch === null ? [] : boardsDeletedBy(batch.ops);
  const parts = batch === null ? [] : view.parts.take(view, gone);
  if (!view.saves.unsaved) view.parts.settled();
  return { batch, parts, gone };
}

/**
 * Takes another tab's save into what this tab keeps: its handle seed, its waiting changes and its undo steps. `operations` are what the open
 * drawing gets. `collides`: the two can't be joined. It changed a part that has changes of this tab waiting too, which only happens when this tab
 * lost the part without knowing it (a computer that slept); or one of the two took away what the other put something on.
 */
export function takeRemote(view: Opened, save: RemoteSave): { readonly operations: readonly Operation[]; readonly collides: boolean } {
  const { operations, header, seed } = remoteOperations(view.contentHead, save);
  if (seed !== null) view.seed.raise(seed);
  if (view.saves.breaks(operations)) return { operations: [], collides: true };
  const collides = view.saves.unsaved && view.parts.waits(partsOfSave(view, save.ops));
  const given: readonly Operation[] = header === null ? operations : [...operations, header];
  const overtaken = view.saves.overtaken(given);
  if (overtaken.renamed) view.history.clear();
  else view.history.forgetOver(given);
  // Opening an older design made records of it here, and the other tab has saved them.
  for (const { handle } of operations) view.design.converted.delete(handle);
  return { operations: overtaken.operations, collides };
}

/**
 * Another tab's save as operations on this tab's drawing (multi-board PRD F27). A save that gives out handles sends the whole head, and
 * the header in it holds what has no record: a PCB design's nets and parts, the drawing's scale, its coordinate system. This tab has to
 * take that over too. It sent its own old head with its next save before, and the other tab's nets were gone.
 *
 * What the save takes away goes first, and the rest together: it is one state, and a record in it may name one that comes after it.
 */
export function remoteOperations(head: Pick<CadRecords, 'document'>, save: RemoteSave): RemoteOperations {
  const removes: RecordOperation[] = [];
  const puts: RecordOperation[] = [];
  let last: RecordObject | null = null;
  for (const op of save.ops) {
    if (op.op === 'head') last = (op.value as { document?: RecordObject }).document ?? null;
    else if (op.op === 'upsert') puts.push({ op: 'put', handle: op.handle, record: op.value as RecordObject });
    else removes.push({ op: 'remove', handle: op.handle });
  }
  const operations = [...removes, ...puts];
  if (last === null) return { operations, header: null, seed: null };
  const header = last['header'] as RecordObject | undefined;
  const seed = header?.['handleSeed'];
  return { operations, header: headerChange(head.document['header'] as RecordObject | undefined, header), seed: typeof seed === 'number' ? seed : null };
}
