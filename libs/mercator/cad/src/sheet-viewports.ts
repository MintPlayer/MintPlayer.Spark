import { BlockRecord } from './generated/blocks/blockrecord';
import { CadObject } from './generated/cadobject';
import { Entity } from './generated/entities/entity';
import { Viewport } from './generated/entities/viewport';
import { RecordObject, stubOf } from './records';

// A VIEWPORT's id is its place among its sheet's viewports, and 1 is the paper's own (`representsPaper`): the sheet itself, no view,
// which is not drawn, plotted or measured. Both count the sheet's `block.entities`. Where a sheet is read a cell or a bucket at a
// time, or as detached copies, that list does not hold the viewport at hand, its id is 0, and the paper's own counts as a view:
//   - the export wrote every view with id 1, and a reader took them for the paper (annotation PRD D40);
//   - the plot drew the paper's own frame (as high as the paper stood upright, up past the page of a sheet in landscape) and the
//     model at 1:1 inside it (D44);
//   - a save that measured a sheet's cell again gave a sheet in landscape a box as high as its paper stood upright, and zoom extents
//     fitted that (D45).
// So the sheet's viewports are noted by their places ("$k") from its records, and while its entities are used its list holds them
// all: the ones at hand, and a stand-in for each of the others.

/** A sheet's viewports by their places, noted from its records. */
export class SheetViewports {
  private readonly places = new Map<number, number>();
  private readonly stands = new Map<number, Entity>();
  private ordered: number[] | null = null;

  /** Notes a record if it is a viewport. A later record of the same handle wins, as the edit layer read last does. */
  note(handle: string, record: RecordObject): void {
    const place = record['$k'];
    if (record.$t !== 'Viewport' || typeof place !== 'number') return;
    this.places.set(parseInt(handle, 16), place);
    this.ordered = null;
  }

  /** Notes every viewport among records. */
  noteAll(records: Iterable<readonly [string, RecordObject]>): void {
    for (const [handle, record] of records) this.note(handle, record);
  }

  /** The number of viewports noted. */
  get size(): number {
    return this.places.size;
  }

  /** The list the sheet's `block.entities` holds while its entities are used: each viewport at hand, else its stand-in, by place. */
  list(atHand: ReadonlyMap<number, Entity>): Entity[] {
    this.ordered ??= [...this.places].sort((a, b) => a[1] - b[1] || a[0] - b[0]).map(([handle]) => handle);
    return this.ordered.map((handle) => atHand.get(handle) ?? this.standIn(handle));
  }

  private standIn(handle: number): Entity {
    let stand = this.stands.get(handle);
    if (stand === undefined) this.stands.set(handle, (stand = stubOf('Viewport', handle) as Entity));
    return stand;
  }
}

/**
 * Runs `use` while the sheet of the viewports among `objects` lists the sheet's viewports in their places, and puts its list back
 * after. With no viewport among them, or `viewports` null or empty, it just runs `use`.
 */
export function withSheetViewports<T>(objects: Iterable<CadObject>, viewports: SheetViewports | null, use: () => T): T {
  const atHand = new Map<number, Entity>();
  if (viewports !== null && viewports.size > 0) for (const object of objects) if (object instanceof Viewport) atHand.set(object.handle, object);
  const sheet = [...atHand.values()].map((viewport) => viewport.owner).find((owner): owner is BlockRecord => owner instanceof BlockRecord);
  if (sheet === undefined) return use();
  const before = sheet.entities;
  sheet.entities = viewports!.list(atHand);
  try {
    return use();
  } finally {
    sheet.entities = before;
  }
}
