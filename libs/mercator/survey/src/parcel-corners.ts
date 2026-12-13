import type { Vec2 } from '@mintplayer/mercator-core';

// The names of a plan's corners (docs/mercator_surveying_PRD.md D24, F5): a corner is called after the survey point that stands
// on it, else it gets a letter. The same place has the same name in every parcel, as the decree's plan lists it once.

/** A survey point: its number and where it is. */
export interface NameablePoint {
  readonly number: string;
  readonly x: number;
  readonly y: number;
}

/** `a`, `b`, … `z`, `aa`, `ab`, …: the name of the `index`th corner without a point. */
export function letterName(index: number): string {
  let rest = index;
  let name = '';
  do {
    name = String.fromCharCode(97 + (rest % 26)) + name;
    rest = Math.floor(rest / 26) - 1;
  } while (rest >= 0);
  return name;
}

const near = (a: Vec2, b: Vec2, tolerance: number): boolean => Math.abs(a[0] - b[0]) <= tolerance && Math.abs(a[1] - b[1]) <= tolerance && Math.hypot(a[0] - b[0], a[1] - b[1]) <= tolerance;

/**
 * The name of every corner of every parcel. A point within `tolerance` gives its number (the nearest one, the lowest number among
 * points as near); the corners that have none are lettered in the order they come, over all parcels, and a place met again
 * keeps its letter. A letter that is the number of a corner's point is skipped.
 */
export function nameCorners(parcels: readonly (readonly Vec2[])[], points: readonly NameablePoint[], tolerance: number): string[][] {
  const taken = new Set<string>();
  const named = parcels.map((corners) =>
    corners.map((corner): string | null => {
      let best: NameablePoint | null = null;
      let bestDistance = Infinity;
      for (const point of points) {
        if (!near(corner, [point.x, point.y], tolerance)) continue;
        const d = Math.hypot(corner[0] - point.x, corner[1] - point.y);
        if (d < bestDistance - 1e-9 || (Math.abs(d - bestDistance) <= 1e-9 && best !== null && point.number < best.number)) {
          best = point;
          bestDistance = d;
        }
      }
      if (best !== null) taken.add(best.number);
      return best === null ? null : best.number;
    }),
  );
  const places: { readonly at: Vec2; readonly name: string }[] = [];
  let next = 0;
  const letter = (): string => {
    let name = letterName(next++);
    while (taken.has(name)) name = letterName(next++);
    return name;
  };
  return parcels.map((corners, p) =>
    corners.map((corner, c) => {
      const number = named[p][c];
      if (number !== null) return number;
      const known = places.find((place) => near(place.at, corner, tolerance));
      if (known !== undefined) return known.name;
      const name = letter();
      places.push({ at: corner, name });
      return name;
    }),
  );
}
