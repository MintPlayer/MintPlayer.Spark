import { referencedShapes } from '@mintplayer/mercator-snap';
import type { Association } from '@mintplayer/mercator-annotate';
import { DimAssoc, Dimension, type CadObject, type Command, type Entity, type RecordObject } from '@mintplayer/mercator-cad';
import { hex, type Work } from './apply-annotate';
import { dimensionAssociationOf } from '@mintplayer/mercator-cad';
import { linkedShapes, unlink, writeObject } from './association-link';
import { ShapeReactors } from './shape-reactors';
import type { FoundDimension } from './dimension-scan';

// Making, changing and taking away the stored link of a dimension (annotation PRD D6) as part of the command a `Work` builds: the DIMASSOC
// in the dimension's own records, and the reactors in the records of its shapes. Nothing is kept in xdata but the ends (`assocEnds`).

/** The reactors this work puts on shapes, the shapes the same command changes or removes being left alone. */
export const reactorsOf = (work: Work, leave: ReadonlySet<string> = new Set(), outcome: ReadonlyMap<string, RecordObject | null> = new Map()): ShapeReactors => new ShapeReactors(work.host, leave, outcome);

/** The record each handle holds after a command (null: the command removes it); the last operation on a handle counts. */
export function outcomeOf(command: Command | undefined): Map<string, RecordObject | null> {
  const outcome = new Map<string, RecordObject | null>();
  for (const operation of command?.operations ?? []) {
    if (operation.op === 'put') outcome.set(operation.handle, operation.record);
    else if (operation.op === 'remove') outcome.set(operation.handle, null);
  }
  return outcome;
}

/** A new dimension (no handle yet) follows these shapes: its DIMASSOC is made with handles from the drawing's seed. */
export async function linkNew(work: Work, reactors: ShapeReactors, entity: Dimension, association: Association): Promise<void> {
  await reactors.preload(referencedShapes(association));
  const made = writeObject(() => work.host.view.seed.take(), entity, association, reactors.objects);
  for (const shape of linkedShapes(entity)) await reactors.add(shape, hex(made.handle));
}

/**
 * A found dimension follows this association from now on, or none (null: DIMDISASSOCIATE). What it followed before goes first: the
 * DIMASSOC, and the reactors on the shapes it named. `leave` are the shapes the command changes or removes.
 */
export async function relink(work: Work, reactors: ShapeReactors, found: FoundDimension, association: Association | null): Promise<void> {
  const entity = found.copy.entity as Dimension;
  const old = unlink(entity);
  if (old !== null) for (const shape of old.shapes) await reactors.remove(shape, old.assoc);
  if (association === null) return;
  await linkNew(work, reactors, entity, association);
}

/**
 * Copies that are made together keep their links among themselves (D6). The copies are detached from the drawing under new handles,
 * each with its own records only, so a copied dimension still names the original shapes, and a copied shape still lists the original
 * dimension's DIMASSOC. This points the dimensions' references at the copies of their shapes, lets go of a reference whose shape was not
 * copied (the copy follows nothing then, as AutoCAD's), and gives each copied shape the reactors of its copied dimensions only.
 * `old` is the handle the entity was copied from; call it before the copies' records are made (`newEntitiesCommand`).
 */
export function relinkCopies(copies: readonly { readonly old: string; readonly entity: Entity }[]): void {
  const byOld = new Map(copies.map(({ old, entity }) => [old, entity]));
  const assocs = new Set<CadObject>();
  for (const { entity } of copies) {
    if (!(entity instanceof Dimension)) continue;
    const found = dimensionAssociationOf(entity);
    if (found === null) continue;
    for (let bit = 0; bit < 4; bit++) {
      const ref = found.pointRef(bit);
      if (ref === null) continue;
      const shape = ref.main.geometry === null ? undefined : byOld.get(hexOf(ref.main.geometry));
      // A reference inside a block has no shape here: it stays as it is.
      if (ref.main.geometry !== null) {
        if (shape === undefined) found.setPointRef(bit, null);
        else ref.main.geometry = shape;
      }
      if (ref.intersection?.geometry != null) {
        const other = byOld.get(hexOf(ref.intersection.geometry));
        if (other === undefined) ref.intersection = null;
        else ref.intersection.geometry = other;
      }
    }
    if (found.associativityFlags() === 0 && [0, 1, 2, 3].every((bit) => found.pointRef(bit) === null)) unlink(entity);
    else assocs.add(found);
  }
  for (const { entity } of copies) {
    if (entity instanceof Dimension) continue;
    entity.reactors = (entity.reactors ?? []).filter((reactor) => !(reactor instanceof DimAssoc));
    for (const found of assocs) {
      if (found instanceof DimAssoc && [0, 1, 2, 3].some((bit) => found.pointRef(bit)?.main.geometry === entity || found.pointRef(bit)?.intersection?.geometry === entity)) entity.addReactor(found);
    }
    if (entity.reactors.length === 0) entity.reactors = null;
  }
}

const hexOf = (object: CadObject): string => object.handle.toString(16).toUpperCase();

/** Whether the dimension's own records hold a DIMASSOC. */
export const isLinked = (entity: Dimension): boolean => dimensionAssociationOf(entity) !== null;
