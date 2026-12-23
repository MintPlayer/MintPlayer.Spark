import type { IndexedPoint, PointMarks, PointQuality, PointSource } from '@mintplayer/mercator-cad';
import type { Opened } from '../view.worker';
import type { ViewResponse } from '../view.protocol';

// A survey point as the page knows it (docs/mercator_surveying_PRD.md D4, D6), and how the worker tells of them.

export interface PointRow extends PointMarks {
  readonly handle: string;
  /** The cell its records are in, by its number in the worker's list, as a selected entity names it; null for one drawn since. */
  readonly cell: number | null;
  /** The block record of the sketch it stands in. */
  readonly owner: string;
  readonly x: number;
  readonly y: number;
  readonly number: string;
  readonly code: string;
  readonly height: number | null;
  /** Its layer's name: only a point on an Edit layer can be changed. */
  readonly layer: string;
  /** How well it was measured (D30), where its file said. */
  readonly quality?: PointQuality;
  /** The job and record it was made from (docs/mercator_field_notes_PRD.md D42): its field data is read by it. */
  readonly source?: PointSource;
}

/** The points a message holds: more of them would hold up the page while it reads the message. */
const POINTS_AT_ONCE = 5000;

const nameOf = (view: Opened, layer: string): string => {
  const name = view.layerRecords.get(layer)?.['name'];
  return typeof name === 'string' ? name : '';
};

export const pointRow = (view: Opened, { handle, cell, owner, x, y, number, code, height, layer, quality, run, drawn, checked, doubts, source }: IndexedPoint): PointRow => ({
  handle,
  cell: cell === null ? null : (view.cellNumbers.get(cell) ?? null),
  owner,
  x,
  y,
  number,
  code,
  height,
  layer: nameOf(view, layer),
  ...(quality === undefined ? {} : { quality }),
  ...(run === undefined ? {} : { run }),
  ...(drawn === undefined ? {} : { drawn }),
  ...(checked === undefined ? {} : { checked }),
  ...(doubts === undefined ? {} : { doubts }),
  ...(source === undefined ? {} : { source }),
});

/** Tells the page what changed in the points since the last time, and how far the read is that runs. */
export function postPoints(view: Opened, post: (message: ViewResponse) => void, failed = false): void {
  const { put, removed } = view.points.index.takeChanges();
  const { reading } = view.points;
  const rows = put.map((point) => pointRow(view, point));
  let from = 0;
  do {
    post({ type: 'points', put: rows.slice(from, from + POINTS_AT_ONCE), removed: from === 0 ? removed : [], reading, failed });
    from += POINTS_AT_ONCE;
  } while (from < rows.length);
}
