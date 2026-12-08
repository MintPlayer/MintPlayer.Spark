import { Hatch, HatchBoundaryPath, XY, type Entity } from '@mintplayer/mercator-cad';
import { edgeOf, planeSourceOf } from './plane';
import { findRegion, interiorPoint, type PlaneSource } from './plane-region';

// Associativity (styles PRD D35, S4): an associative hatch follows its boundary. The worker calls `updateAssociative` once
// per command, with what the command changed, so that the hatches are regenerated in the same command, as one undo step.

/** The handle of an entity as the records and the selection write it. */
export const handleKey = (entity: Entity): string => entity.handle.toString(16).toUpperCase();

/**
 * What a command did that a boundary can feel, by handle:
 * - `changed`: entities that moved or changed shape (move, rotate, scale, mirror, stretch, a grip, offset's original, a
 *   trim, an extend, a fillet, a join's first, a property change), with the entity as it is now;
 * - `removed`: entities that are gone, erased, exploded or joined into another;
 * - `edited`: hatches whose own boundary a grip edited, which no source can follow any more.
 * A hatch that is itself in `changed` (it moved with its boundary) is regenerated too, which yields what the move gives.
 */
export interface BoundaryChange {
  readonly changed: ReadonlyMap<string, Entity>;
  readonly removed: ReadonlySet<string>;
  readonly edited?: ReadonlySet<string>;
}

export interface AssociativeOutcome {
  /** The hatches whose boundary was made again. */
  readonly regenerated: Hatch[];
  /** The hatches that are not associative any more, left where they were. */
  readonly detached: Hatch[];
}

/**
 * Makes a hatch non-associative and leaves its geometry: the flag off, and no path naming an entity, as AutoCAD does when
 * the boundary is broken open, erased, exploded, or the hatch edited by its grips (D35).
 */
export function detach(hatch: Hatch): void {
  hatch.isAssociative = false;
  for (const path of hatch.paths) path.entities.length = 0;
}

/** The handles an associative hatch's paths name, once each. */
export function namedHandles(hatch: Hatch): string[] {
  const handles = new Set<string>();
  for (const path of hatch.paths) for (const entity of path.entities) handles.add(handleKey(entity));
  return [...handles];
}

/**
 * The associative hatches by the handles they name: what the worker asks, with a command's changed and erased handles,
 * for the hatches to give to `updateAssociative`, so that no command walks every hatch of the drawing (S4).
 */
export class BoundaryIndex {
  private readonly byHandle = new Map<string, Set<Hatch>>();

  add(hatch: Hatch): void {
    if (!hatch.isAssociative) return;
    for (const handle of namedHandles(hatch)) {
      const set = this.byHandle.get(handle);
      if (set === undefined) this.byHandle.set(handle, new Set([hatch]));
      else set.add(hatch);
    }
  }

  remove(hatch: Hatch): void {
    for (const [handle, set] of this.byHandle) {
      set.delete(hatch);
      if (set.size === 0) this.byHandle.delete(handle);
    }
  }

  /** The hatches that name any of these handles. */
  naming(handles: Iterable<string>): Hatch[] {
    const found = new Set<Hatch>();
    for (const handle of handles) for (const hatch of this.byHandle.get(handle) ?? []) found.add(hatch);
    return [...found];
  }
}

/** A path made again: its edges, the entities it still names, its seed. */
interface Regenerated {
  readonly path: HatchBoundaryPath;
  readonly index: number;
  readonly edges: ReturnType<typeof edgeOf>[];
  readonly entities: Entity[];
  readonly seed: XY;
}

/**
 * Makes the associative hatches of `hatches` follow `change` (D35). A hatch that names an erased entity, whose own
 * boundary was edited, whose boundary no longer closes around its seed, or whose boundary entity has no shape to follow,
 * becomes non-associative. Otherwise each path with a changed entity is found again among its named entities, by its seed
 * (the one bounded area they make when the seed has been left behind). `resolve` gives the current entity of an unchanged
 * handle; the hatches to ask about come from a {@link BoundaryIndex}.
 */
export function updateAssociative(hatches: Iterable<Hatch>, change: BoundaryChange, resolve: (handle: string) => Entity | null): AssociativeOutcome {
  const regenerated: Hatch[] = [];
  const detached: Hatch[] = [];
  for (const hatch of hatches) {
    if (!hatch.isAssociative) continue;
    const own = handleKey(hatch);
    const handles = namedHandles(hatch);
    if (change.edited?.has(own) === true || handles.some((h) => change.removed.has(h))) {
      detach(hatch);
      detached.push(hatch);
      continue;
    }
    const itself = change.changed.has(own);
    if (!itself && !handles.some((h) => change.changed.has(h))) continue;
    const made: Regenerated[] = [];
    let broken = false;
    hatch.paths.forEach((path, index) => {
      if (broken) return;
      const named = path.entities.map(handleKey);
      if (!itself && !named.some((h) => change.changed.has(h))) return;
      const sources: PlaneSource[] = [];
      for (const handle of unique(named)) {
        const entity = change.changed.get(handle) ?? resolve(handle);
        const source = entity === null ? null : planeSourceOf(entity, handle);
        if (source === null) {
          broken = true;
          return;
        }
        sources.push(source);
      }
      const seed = hatch.seedPoints[index];
      const draft = seed === undefined ? null : findRegion(sources, [seed.x, seed.y], false, true);
      const loop = draft?.loops[0];
      const inside = loop === undefined ? null : interiorPoint(loop.pieces.map((p) => p.segment));
      if (loop === undefined || inside === null) {
        broken = true;
        return;
      }
      const used = new Set(loop.pieces.map((p) => p.source));
      made.push({
        path,
        index,
        edges: loop.pieces.map((p) => edgeOf(p.segment)),
        entities: path.entities.filter((e, i) => used.has(named[i]) && named.indexOf(named[i]) === i),
        seed: new XY(inside[0], inside[1]),
      });
    });
    if (broken) {
      detach(hatch);
      detached.push(hatch);
      continue;
    }
    for (const m of made) {
      m.path.edges.length = 0;
      m.path.edges.push(...m.edges);
      m.path.entities.length = 0;
      m.path.entities.push(...m.entities);
      hatch.seedPoints[m.index] = m.seed;
    }
    regenerated.push(hatch);
  }
  return { regenerated, detached };
}

const unique = <T>(items: readonly T[]): T[] => [...new Set(items)];
