import { Hatch, type Command, type Entity, type Operation, type RecordObject } from '@mintplayer/mercator-cad';
import { detach, handleKey, planeSourceOf } from '@mintplayer/mercator-snap';

// Styles PRD D35: what a command did to the entities an associative plane's boundary can name, read from its operations.

/** The record types `planeSourceOf` can make a source of: a line, an arc, a circle, an ellipse and a polyline. */
export const SOURCE_TYPES: ReadonlySet<string> = new Set(['Line', 'Arc', 'Circle', 'Ellipse', 'LwPolyline']);

/** What a command changed among the boundary sources: the entities as they are now, the ones erased, and how they were. */
export interface BoundaryChange {
  readonly changed: Map<string, Entity>;
  readonly removed: Set<string>;
  /** The entities before the command: their boxes say which cells to look in for the planes that name them. */
  readonly before: Entity[];
}

/**
 * Copies of planes (styles PRD D35): a copy whose boundary came along names the copies of its boundary entities; one
 * whose boundary did not is no longer associative, as the copy of a plane alone is not. `old` is a copy's original handle.
 */
export function remapCopies(copies: readonly { readonly old: string; readonly entity: Entity }[]): void {
  const byOld = new Map(copies.map((copy) => [copy.old, copy.entity]));
  for (const { entity } of copies) {
    if (!(entity instanceof Hatch) || !entity.isAssociative) continue;
    const named = entity.paths.map((path) => path.entities.map((e) => byOld.get(handleKey(e))));
    if (named.every((path) => path.length > 0 && path.every((e) => e !== undefined))) {
      entity.paths.forEach((path, i) => (path.entities = named[i] as Entity[]));
    } else {
      detach(entity);
    }
  }
}

/** The state each handle ends in after the operations run in order: its record, or null when it is removed. */
const finalStates = (operations: readonly Operation[]): Map<string, RecordObject | null> => {
  const last = new Map<string, RecordObject | null>();
  for (const operation of operations) if (operation.op !== 'header') last.set(operation.handle, operation.op === 'put' ? operation.record : null);
  return last;
};

const segmentsKey = (entity: Entity, handle: string): string | null => {
  const source = planeSourceOf(entity, handle);
  return source === null ? null : JSON.stringify(source.segments);
};

/**
 * The boundary sources `command` changed or removed. An entity whose shape the command left as it was (a colour, a layer)
 * is not changed. `decode` makes the entity of a record, or null for a record that is none.
 */
export function boundaryChange(command: Command, decode: (handle: string, record: RecordObject) => Entity | null): BoundaryChange {
  const after = finalStates(command.operations);
  const was = finalStates(command.inverses);
  const change: BoundaryChange = { changed: new Map(), removed: new Set(), before: [] };
  for (const [handle, record] of was) {
    if (record === null || !SOURCE_TYPES.has(String(record.$t))) continue;
    const next = after.get(handle);
    if (next === undefined) continue;
    const old = decode(handle, record);
    if (old === null) continue;
    if (next === null) {
      change.removed.add(handle);
      change.before.push(old);
      continue;
    }
    const now = decode(handle, next);
    if (now === null || segmentsKey(old, handle) === segmentsKey(now, handle)) continue;
    change.changed.set(handle, now);
    change.before.push(old);
  }
  return change;
}
