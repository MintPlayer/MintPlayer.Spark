import { restoreEntityAnimation, restoreHeadAnimations } from './animation-xrecord';
import type { CadDocument } from './generated/document';
import type { Entity } from './generated/entities/entity';
import { raiseEntityPcb, restoreHeadPcb } from './pcb-xrecord';

/**
 * What `readCadFile` does to a document read whole (`restoreAnimations`, then `restorePcb`), for an import that streams the drawing
 * (docs/mercator_PRD.md D33): Mercator's own members back from their XRecords. `begin` takes the head once it is built, and `entity`
 * each entity as the entities pass hands it on.
 * - **Why:** the app's import streams every DXF and DWG, and it restored nothing. A part's pins, pads and layer roles (#851) and a
 *   shape's animation (#850) stayed XRecords, found by hand in "New component" (docs/mercator_pcb_PRD.md §5.4 L7, 2026-12-17).
 * - **A PCB entity's placeholder** has extra geometry right after it, with higher handles (the writers put it there). `entity` answers
 *   null for that geometry: the import leaves it out, and the places it held stay empty, which the records allow.
 */
export class StreamedRestore {
  private readonly dropped = new Set<number>();

  begin(document: CadDocument): void {
    restoreHeadAnimations(document);
    restoreHeadPcb(document);
  }

  /** The entity to store in `entity`'s place: itself, the PCB entity it stood for, or null for a placeholder's extra geometry. */
  entity(entity: Entity): Entity | null {
    if (this.dropped.delete(entity.handle)) return null;
    restoreEntityAnimation(entity);
    return raiseEntityPcb(entity, this.dropped);
  }
}
