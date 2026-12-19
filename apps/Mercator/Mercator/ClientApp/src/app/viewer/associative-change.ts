import { Hatch, referenceKey, type Command, type Entity, type Operation, type RecordObject } from '@mintplayer/mercator-cad';
import { detach, handleKey, planeSourceOf } from '@mintplayer/mercator-snap';

// Styles PRD D35: what a command did to the entities an associative plane's boundary can name, read from its operations.

/** The record types `planeSourceOf` can make a source of: a line, an arc, a circle, an ellipse and a polyline. */
export const SOURCE_TYPES: ReadonlySet<string> = new Set(['Line', 'Arc', 'Circle', 'Ellipse', 'LwPolyline', 'Polyline3D']);

/** The records of a 3D polyline's own parts: its corners and its end mark are objects with a handle each (docs/mercator_leftovers_PRD.md D32). */
const PART_TYPES: ReadonlySet<string> = new Set(['Vertex3D', 'Seqend']);

/** A record with the records of the parts it needs, as `decode` takes them. */
export type RecordParts = readonly (readonly [string, RecordObject])[];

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
 * is not changed. `decode` makes the entity of a record, or null for a record that is none; it also gets the records of the
 * parts that state of the command holds (the corners of a 3D polyline), because a corner moved is a record of its own.
 */
export function boundaryChange(command: Command, decode: (handle: string, record: RecordObject, parts: RecordParts) => Entity | null): BoundaryChange {
  const after = finalStates(command.operations);
  const was = finalStates(command.inverses);
  // A part of another shape stays out: what that one refers to can be new in this command, and then the part alone does not decode (the end
  // mark of an insert that is sent to another board, multi-board PRD D8).
  const partsOf = (states: ReadonlyMap<string, RecordObject | null>): ((handle: string) => RecordParts) => {
    const parts = [...states].filter((state): state is [string, RecordObject] => state[1] !== null && PART_TYPES.has(String(state[1].$t)));
    return (handle) => parts.filter(([, { owner }]) => owner === undefined || owner === null || referenceKey(owner) === handle);
  };
  const partsAfter = partsOf(after);
  const partsWas = partsOf(was);
  const change: BoundaryChange = { changed: new Map(), removed: new Set(), before: [] };
  for (const [handle, record] of was) {
    if (record === null || !SOURCE_TYPES.has(String(record.$t))) continue;
    const next = after.get(handle);
    if (next === undefined) continue;
    const old = decode(handle, record, partsWas(handle));
    if (old === null) continue;
    if (next === null) {
      change.removed.add(handle);
      change.before.push(old);
      continue;
    }
    const now = decode(handle, next, partsAfter(handle));
    if (now === null || segmentsKey(old, handle) === segmentsKey(now, handle)) continue;
    change.changed.set(handle, now);
    change.before.push(old);
  }
  return change;
}
