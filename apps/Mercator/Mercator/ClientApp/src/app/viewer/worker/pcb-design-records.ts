import { designCommandAsRecords, isDesignPiece, type CadRecords, type Command, type Operation, type RecordObject } from '@mintplayer/mercator-cad';
import type { Opened } from '../view.worker';

// A PCB design's nets, components, boards and implementations as the records of the open drawing (docs/mercator_multi_board_PRD.md D40):
// each is a record of its own in the head. What changes a design states it whole; here the command gets an operation for each record that
// differs, and each record its place in the saves.

const HEAD_PLACE = { cell: null, entity: false, primitives: 0, box: null } as const;

/** What the worker keeps of the open design: its records as the session has them, and which of them the server has not seen. */
export interface DesignState {
  readonly pieces: Map<string, RecordObject>;
  /**
   * The records of a design that was saved before they were records: they were made when it opened. The first save takes them along, as
   * its head no longer holds them.
   */
  readonly converted: Set<string>;
}

/** The design's records in an opened head; \`stored\` are the keys the server sent. */
export function designState(head: CadRecords, stored: ReadonlySet<string>): DesignState {
  const pieces = new Map([...head.records].filter(([handle]) => isDesignPiece(handle)));
  return { pieces, converted: new Set([...pieces.keys()].filter((handle) => !stored.has(handle))) };
}

/** The command as the design's records need it, each of them placed in the head. */
export function designInRecords(view: Opened, command: Command): Command {
  const { pieces, converted } = view.design;
  const base = (view.contentHead.document['header'] as RecordObject | undefined)?.['pcb'];
  const made = designCommandAsRecords(command, { base: base as RecordObject | undefined, pieces });
  for (const operation of made.operations) {
    if (operation.op === 'header' || !isDesignPiece(operation.handle)) continue;
    if (pieces.has(operation.handle) && !converted.has(operation.handle)) view.saves.loaded(operation.handle, HEAD_PLACE);
    else view.saves.placed(operation.handle, HEAD_PLACE);
  }
  return made;
}

/** The design's records after operations of this session or of another tab. */
export function noteDesign(view: Opened, operations: readonly Operation[]): void {
  for (const operation of operations) {
    if (operation.op === 'header' || !isDesignPiece(operation.handle)) continue;
    if (operation.op === 'put') view.design.pieces.set(operation.handle, operation.record);
    else view.design.pieces.delete(operation.handle);
  }
}

/** Before a save: what opening an older design made of it goes along, once. Opening alone saves nothing. */
export function saveConverted(view: Opened): void {
  const { pieces, converted } = view.design;
  if (converted.size === 0 || !view.saves.unsaved) return;
  const base = (view.contentHead.document['header'] as RecordObject | undefined)?.['pcb'];
  const operations: Operation[] = [{ op: 'header', set: { pcb: base ?? null }, unset: [] }];
  for (const handle of converted) {
    const record = pieces.get(handle);
    if (record === undefined) continue;
    view.saves.placed(handle, HEAD_PLACE);
    operations.push({ op: 'put', handle, record });
  }
  converted.clear();
  view.saves.note(operations, view.seed.value);
}
