import { headerChange, type CadRecords, type HeaderOperation, type Operation, type RecordObject } from '@mintplayer/mercator-cad';
import type { RemoteSave } from '@mintplayer/mercator-render';

/** An operation on a record, so not a header operation. */
export type RecordOperation = Exclude<Operation, { op: 'header' }>;

/** What another tab's save changes here: its records, what differs in the header, and its handle seed (null without a head). */
export interface RemoteOperations {
  readonly operations: RecordOperation[];
  readonly header: HeaderOperation | null;
  readonly seed: number | null;
}

/**
 * Another tab's save as operations on this tab's drawing (multi-board PRD F27). A save that gives out handles sends the whole head, and
 * the header in it holds what has no record: a PCB design's nets and parts, the drawing's scale, its coordinate system. This tab has to
 * take that over too. It sent its own old head with its next save before, and the other tab's nets were gone.
 */
export function remoteOperations(head: Pick<CadRecords, 'document'>, save: RemoteSave): RemoteOperations {
  const operations: RecordOperation[] = [];
  let last: RecordObject | null = null;
  for (const op of save.ops) {
    if (op.op === 'head') last = (op.value as { document?: RecordObject }).document ?? null;
    else operations.push(op.op === 'upsert' ? { op: 'put', handle: op.handle, record: op.value as RecordObject } : { op: 'remove', handle: op.handle });
  }
  if (last === null) return { operations, header: null, seed: null };
  const header = last['header'] as RecordObject | undefined;
  const seed = header?.['handleSeed'];
  return { operations, header: headerChange(head.document['header'] as RecordObject | undefined, header), seed: typeof seed === 'number' ? seed : null };
}
