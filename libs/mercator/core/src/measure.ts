import { formatAngle, type AngleUnit } from './angles';
import { normalizeAngle, type Point, type Vec2 } from './geometry';
import { formatDrawingArea, formatDrawingLength, LENGTH_DECIMALS, METRIC_SCALE, type LengthScale } from './lengths';

/**
 * Measuring (PRD §5.24): the arithmetic of the viewer's Distance, Area, Angle and Point tools, in drawing units (metres,
 * D10) and radians. The page picks the points and shows the results in the user's units.
 */

/** Between two points (COGO's inverse): the distance, the differences, and the bearing, clockwise from north. */
export interface Inverse {
  distance: number;
  dx: number;
  dy: number;
  /** Radians clockwise from grid north, in [0, 2π). */
  bearing: number;
}

export function inverse(a: Point, b: Point): Inverse {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  return { distance: Math.hypot(dx, dy), dx, dy, bearing: normalizeAngle(Math.atan2(dx, dy)) };
}

/**
 * A polygon's area and perimeter, closed from its last point back to its first, whichever way it runs. Measured from
 * its first point, so the products stay small at Lambert magnitudes (x up to 300 km).
 */
export function polygonMeasure(points: readonly Point[]): { area: number; perimeter: number } {
  let twice = 0;
  let perimeter = 0;
  const [ox, oy] = points[0] ?? [0, 0];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    twice += (p[0] - ox) * (q[1] - oy) - (q[0] - ox) * (p[1] - oy);
    perimeter += Math.hypot(q[0] - p[0], q[1] - p[1]);
  }
  return { area: Math.abs(twice) / 2, perimeter };
}

/** The angle at `vertex` from the arm through `a` to the arm through `b`, in [0, π]. */
export function angleAt(vertex: Point, a: Point, b: Point): number {
  const u = [a[0] - vertex[0], a[1] - vertex[1]];
  const v = [b[0] - vertex[0], b[1] - vertex[1]];
  return Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]));
}

export type MeasureKind = 'distance' | 'area' | 'angle' | 'point';

export type MeasureResult =
  | ({ kind: 'distance' } & Inverse)
  | { kind: 'area'; area: number; perimeter: number; points: number }
  | { kind: 'angle'; angle: number }
  | { kind: 'point'; x: number; y: number };

/** The points each tool takes; an area takes any number from three, until it is finished. */
const POINTS: Record<Exclude<MeasureKind, 'area'>, number> = { distance: 2, angle: 3, point: 1 };

/**
 * One measurement as the user picks its points: distance (two), area (three or more, closed by a click on the first or
 * by `finish`), angle (the vertex, then a point on each arm) and point (one). `result(cursor)` is the live result, the
 * cursor standing in for the next point.
 */
export class Measurement {
  readonly points: Vec2[] = [];
  private finished = false;

  constructor(readonly kind: MeasureKind) {}

  get done(): boolean {
    return this.finished;
  }

  /** Adds a picked point; true once the measurement is done. */
  add(point: Point): boolean {
    if (this.finished) return true;
    if (this.kind === 'area') {
      if (this.points.length >= 3 && samePoint(point, this.points[0])) this.finished = true;
      else this.points.push([point[0], point[1]]);
      return this.finished;
    }
    this.points.push([point[0], point[1]]);
    this.finished = this.points.length >= POINTS[this.kind];
    return this.finished;
  }

  /** Ends an area (Enter): true when it has its three points. */
  finish(): boolean {
    if (this.kind === 'area' && this.points.length >= 3) this.finished = true;
    return this.finished;
  }

  result(cursor?: Point): MeasureResult | null {
    const points: readonly Point[] = !this.finished && cursor !== undefined ? [...this.points, cursor] : this.points;
    switch (this.kind) {
      case 'point':
        return points.length >= 1 ? { kind: 'point', x: points[0][0], y: points[0][1] } : null;
      case 'distance':
        return points.length >= 2 ? { kind: 'distance', ...inverse(points[0], points[1]) } : null;
      case 'angle':
        return points.length >= 3 ? { kind: 'angle', angle: angleAt(points[0], points[1], points[2]) } : null;
      case 'area':
        return points.length >= 2 ? { kind: 'area', ...polygonMeasure(points), points: points.length } : null;
    }
  }
}

/** A readout row: what it is (the page names it in the user's language) and its value with its unit. */
export interface ReadoutRow {
  label: 'distance' | 'dx' | 'dy' | 'bearing' | 'area' | 'perimeter' | 'angle' | 'x' | 'y';
  value: string;
}

/** How the readout shows angles: gon (the default, D10), decimal degrees, or degrees, minutes and seconds. */
export type ReadoutAngleUnit = Exclude<AngleUnit, 'rad'> | 'dms';

/**
 * A result as the readout shows it (D10): lengths in the length unit (a millimetre or finer), areas in its square, angles in `angleUnit` (gon and degrees to 4
 * decimals, DMS seconds to 1), each value with its unit.
 */
export function measureReadout(result: MeasureResult, angleUnit: ReadoutAngleUnit = 'gon', scale: LengthScale = METRIC_SCALE): ReadoutRow[] {
  // Lengths and areas follow the user's length unit (line tools PRD D22): the result is in drawing units.
  const metres = (value: number) => formatDrawingLength(value, scale, { suffix: true });
  const angle = (radians: number) => formatAngle(radians, angleUnit, angleUnit === 'dms' ? 1 : 4);
  switch (result.kind) {
    case 'distance':
      return [
        { label: 'distance', value: metres(result.distance) },
        { label: 'dx', value: metres(result.dx) },
        { label: 'dy', value: metres(result.dy) },
        // No distance has no bearing: the cursor on the first point would read 0g or 200g by the signs of its zeros.
        { label: 'bearing', value: result.distance === 0 ? '–' : angle(result.bearing) },
      ];
    case 'area':
      return [
        { label: 'area', value: formatDrawingArea(result.area, scale, { suffix: true, decimals: Math.max(0, LENGTH_DECIMALS[scale.unit] - 1) }) },
        { label: 'perimeter', value: metres(result.perimeter) },
      ];
    case 'angle':
      return [{ label: 'angle', value: angle(result.angle) }];
    case 'point':
      return [
        { label: 'x', value: metres(result.x) },
        { label: 'y', value: metres(result.y) },
      ];
  }
}

/** A number to `decimals`, never as a negative zero. */
export function formatFixed(value: number, decimals: number): string {
  const text = value.toFixed(decimals);
  return /^-0\.?0*$/.test(text) ? text.slice(1) : text;
}

// The first point again: the page snaps to it, so it is the same up to rounding.
function samePoint(a: Point, b: Point): boolean {
  return Math.hypot(a[0] - b[0], a[1] - b[1]) <= 1e-9 * (1 + Math.abs(b[0]) + Math.abs(b[1]));
}
