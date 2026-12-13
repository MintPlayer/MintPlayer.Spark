import type { SelectedEntity } from '@mintplayer/mercator-snap';

// The messages of the parcels form (docs/mercator_surveying_PRD.md D23, D24).

/** A corner of a parcel as the drawing has it, in drawing units, with the name it goes by (a point's number, else a letter). */
export interface ParcelCornerRead {
  readonly x: number;
  readonly y: number;
  /** The bulge of the side that starts here: 0 is straight. */
  readonly bulge: number;
  readonly name: string;
}

export interface ParcelRead {
  readonly handle: string;
  readonly corners: readonly ParcelCornerRead[];
}

/** What was chosen and is no parcel, by why. */
export interface ParcelsLeftOut {
  /** A polyline that is not closed. */
  readonly open: number;
  readonly circles: number;
  /** Anything else: a line, text, a point, a hatch, … */
  readonly other: number;
}

export type ParcelsViewRequest = { readonly type: 'readParcels'; readonly seq: number; readonly entities: readonly SelectedEntity[] };

/** The parcels among the shapes, in the order they were chosen; `parcels` is null when they could not be read. */
export type ParcelsViewResponse = { readonly type: 'parcelsRead'; readonly seq: number; readonly parcels: readonly ParcelRead[] | null; readonly leftOut: ParcelsLeftOut };
