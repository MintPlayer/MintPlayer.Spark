import { AppId, changeKeyValues, ExtendedData, headerChange, isDesignPiece, toRecords, type BlockRecord, type CadDocument, type CadObject, type Command, type Entity, type Operation, type RecordObject } from '@mintplayer/mercator-cad';

// A plan that works on a document in memory, and the undoable command it comes to (annotation PRD D9, D17, D26).
//
// The sheet, view, image and underlay plans change a CadDocument with the cad library's own functions (`addPaperLayout`, `addViewport`,
// `addImage` ...). The drawing is only partly in memory (D33), so the caller loads what a plan names in its `*_NEEDS` list into a
// document first (the head and those records), runs the plan, and takes the command from here: it holds a `put` for every record
// that is new or changed and a `remove` for every one that is gone, and the inverses that undo it. Nothing else of the
// document is touched. The handle seed is the caller's: `numberFrom` sets it from the drawing's seed before the plan, and what
// `document.header.handleSeed` is after it goes back to the seed (the new objects are numbered from it). A plan changes the document it is given, so give it one loaded for the
// purpose; to undo or redo, apply the command's operations to the stored records, never to that document.

/** What a plan says when it does nothing. */
export interface PlanRefusal {
  readonly refused: string;
}

export const isRefusal = (result: unknown): result is PlanRefusal => typeof result === 'object' && result !== null && 'refused' in result;

const same = (a: RecordObject, b: RecordObject): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The command that turns the records `before` into `after`. */
export function diffCommand(name: string, before: ReadonlyMap<string, RecordObject>, after: ReadonlyMap<string, RecordObject>): Command {
  const operations: Operation[] = [];
  const inverses: Operation[] = [];
  for (const [handle, record] of after) {
    const was = before.get(handle);
    if (was === undefined) {
      operations.push({ op: 'put', handle, record });
      inverses.unshift({ op: 'remove', handle });
    } else if (!same(was, record)) {
      operations.push({ op: 'put', handle, record });
      inverses.unshift({ op: 'put', handle, record: was });
    }
  }
  for (const [handle, record] of before) {
    if (after.has(handle)) continue;
    operations.push({ op: 'remove', handle });
    inverses.unshift({ op: 'put', handle, record });
  }
  return { name, operations, inverses };
}

const numbered = new WeakSet<CadDocument>();

/**
 * Numbers a document's new objects from `next` on, whatever handles its records have: with another tab at work on the drawing the higher ones
 * are that tab's, from a range of its own (docs/mercator_multi_board_PRD.md §8.2 item 6).
 */
export function numberFrom(document: CadDocument, next: number): void {
  document.header.handleSeed = next;
  numbered.add(document);
}

/**
 * Runs `edit` on the document and returns what it changed as one command. `edit` returns a refusal (the document may then be
 * half changed: the caller drops it) or null. A plan that changes nothing gives a command with no operations.
 */
export function editDocument(name: string, document: CadDocument, edit: () => PlanRefusal | null): Command | PlanRefusal {
  const { document: headBefore, records: before } = toRecords(document);
  // A seed that is behind the handles in the records (a document loaded from them keeps the seed of its head) would number a new object twice.
  let highest = 0;
  for (const key of before.keys()) if (!isDesignPiece(key)) highest = Math.max(highest, Number.parseInt(key, 16) || 0);
  if (!numbered.has(document) && document.header.handleSeed <= highest) document.header.handleSeed = highest + 1;
  const refusal = edit();
  if (refusal !== null) return refusal;
  numberNewEntities(document);
  const { document: headAfter, records: after } = toRecords(document);
  return withDesign(diffCommand(name, before, after), headBefore, headAfter);
}

/** The command with what a plan changed of a PCB design's own data, which is in the header: its nets, parts and boards are records. */
function withDesign(command: Command, before: RecordObject, after: RecordObject): Command {
  const header = (document: RecordObject): RecordObject => ({ $t: 'CadHeader', pcb: (document['header'] as RecordObject | undefined)?.['pcb'] ?? null });
  const [was, is] = [header(before), header(after)];
  const change = headerChange(was, is);
  const back = headerChange(is, was);
  return change === null || back === null ? command : { ...command, operations: [...command.operations, change], inverses: [back, ...command.inverses] };
}

/**
 * Gives a handle to the entities a cad function added without one (`addViewport` does not number its viewport): every entity of a
 * block whose handle is 0 takes the next of the seed. The model's and the sheets' entities all have handles once they are stored.
 */
export function numberNewEntities(document: CadDocument): void {
  for (const block of document.blockRecords.entries()) {
    for (const entity of block.entities) {
      if (entity.handle !== 0) continue;
      entity.handle = document.header.handleSeed;
      document.header.handleSeed = entity.handle + 1;
    }
  }
}

/** The key of an object's handle in the records. */
export const keyOf = (object: { readonly handle: number }): string => object.handle.toString(16).toUpperCase();

/** An entity of any block by its handle key, with the block it is in; null when no loaded block has it. */
export function entityByKey(document: CadDocument, key: string): { entity: Entity; block: BlockRecord } | null {
  for (const block of document.blockRecords.entries()) {
    for (const entity of block.entities) if (keyOf(entity) === key) return { entity, block };
  }
  return null;
}

/** The application id of Mercator's own data, in the document's table so a record of it can be stored. */
function appIdOf(document: CadDocument, name: string): AppId {
  const known = document.appIds.get(name);
  if (known !== null) return known;
  const made = new AppId(name);
  made.handle = document.header.handleSeed;
  document.header.handleSeed = made.handle + 1;
  document.appIds.add(made);
  return made;
}

/** Sets pairs of an object's Mercator data, with the app id registered in the document (D22: the file keeps them in its extended data). */
export function setKeyValues(document: CadDocument, object: CadObject, app: string, change: Readonly<Record<string, string | number | boolean | null>>): void {
  const id = appIdOf(document, app);
  changeKeyValues(object, app, change);
  for (const data of object.extendedData ?? []) if (data.appId.name === app) data.appId = id;
  object.extendedData = (object.extendedData ?? []).map((d) => (d.appId.name === app ? new ExtendedData(id, d.records) : d));
  if (object.extendedData.length === 0) object.extendedData = null;
}

