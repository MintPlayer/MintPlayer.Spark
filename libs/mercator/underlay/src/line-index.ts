// A query by box over the lines of a page (Stage 4 PRD F6): "which lines are near this point". The same index as the drawing's own
// snapping (flatbush, libs/mercator/snap), built over the flat array that `extractLines` makes.
import Flatbush from 'flatbush';

export interface NearLine {
  /** The line's number in the array: its coordinates are at 4 * id. */
  readonly id: number;
  readonly distance: number;
  /** The closest point of the line. */
  readonly x: number;
  readonly y: number;
}

export interface LineIndex {
  readonly count: number;
  /** The numbers of the lines whose box touches the given box. */
  query(minX: number, minY: number, maxX: number, maxY: number): number[];
  /** The lines within `radius` of a point, nearest first. */
  near(x: number, y: number, radius: number, limit?: number): NearLine[];
  /** The index as one buffer, to send it from a worker; `Flatbush.from` reads it back. */
  readonly data: ArrayBufferLike;
}

/** The closest point of a segment to a point, and its distance. */
export function closestOnSegment(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): { x: number; y: number; distance: number } {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lengthSquared = dx * dx + dy * dy;
  let t = lengthSquared === 0 ? 0 : ((px - x0) * dx + (py - y0) * dy) / lengthSquared;
  t = Math.min(1, Math.max(0, t));
  const x = x0 + dx * t;
  const y = y0 + dy * t;
  return { x, y, distance: Math.hypot(px - x, py - y) };
}

function wrap(index: Flatbush, lines: Float32Array): LineIndex {
  const query = (minX: number, minY: number, maxX: number, maxY: number): number[] => index.search(minX, minY, maxX, maxY);
  return {
    count: index.numItems,
    data: index.data,
    query,
    near(x, y, radius, limit = 64): NearLine[] {
      const found: NearLine[] = [];
      for (const id of query(x - radius, y - radius, x + radius, y + radius)) {
        const at = id * 4;
        const hit = closestOnSegment(x, y, lines[at], lines[at + 1], lines[at + 2], lines[at + 3]);
        if (hit.distance <= radius) found.push({ id, distance: hit.distance, x: hit.x, y: hit.y });
      }
      found.sort((p, q) => p.distance - q.distance);
      return found.length > limit ? found.slice(0, limit) : found;
    },
  };
}

/** Builds the index over `lines` (x0, y0, x1, y1 each). The array is kept by reference. */
export function buildLineIndex(lines: Float32Array): LineIndex {
  const count = lines.length / 4;
  // At least one item: flatbush refuses an empty index.
  const index = new Flatbush(Math.max(1, count), 16, Float32Array);
  for (let i = 0; i < count; i++) {
    const at = i * 4;
    index.add(Math.min(lines[at], lines[at + 2]), Math.min(lines[at + 1], lines[at + 3]), Math.max(lines[at], lines[at + 2]), Math.max(lines[at + 1], lines[at + 3]));
  }
  if (count === 0) index.add(0, 0, 0, 0);
  index.finish();
  const wrapped = wrap(index, lines);
  return count === 0 ? { ...wrapped, count: 0, query: () => [], near: () => [] } : wrapped;
}

/** Reads an index from the buffer that `LineIndex.data` gave. */
export function lineIndexFrom(data: ArrayBufferLike, lines: Float32Array): LineIndex {
  return wrap(Flatbush.from(data), lines);
}
