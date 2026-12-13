/** What a survey point says of its place: the block record it stands in, where, and its height (null for none). */
export interface PlacedHeight {
  readonly owner: string;
  readonly x: number;
  readonly y: number;
  readonly height: number | null;
}

/** A place snapped to a point is the point's to within this, in drawing units. */
const NEAR = 1e-6;

/** The height of the survey point at each place of a layout; null where none with a height stands. The points are gone through once. */
export function heightsAt(points: Iterable<PlacedHeight>, owner: string, places: readonly (readonly [number, number])[]): (number | null)[] {
  const heights: (number | null)[] = places.map(() => null);
  for (const point of points) {
    if (point.height === null || point.owner !== owner) continue;
    places.forEach(([x, y], i) => {
      if (Math.abs(point.x - x) <= NEAR && Math.abs(point.y - y) <= NEAR) heights[i] = point.height;
    });
  }
  return heights;
}
