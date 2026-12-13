import { distanceToSegment, pointAt, type Segment, type Vec2 } from '@mintplayer/mercator-core';
import {
  divideEqual,
  divideParallel,
  divideParcel,
  divideTurning,
  lineAround,
  lineThrough,
  ringMeasure,
  ringSignedArea,
  sideDirection,
  type DividingLine,
  type DivisionRefusal,
  type Part,
  type ParcelCorner,
} from './parcel-division';

// What the dividing commands ask of the computing (docs/mercator_surveying_PRD.md D23): the parcel, the side the user clicked
// (that side moves) and a place, a pivot or an area. The answer names the part that is cut off, the one that moves with the side.
//
// A side moves parallel to itself. The part it cuts off lies on the side's own side of the line: on the right of a line that
// runs along the side of a counter-clockwise parcel (whose inside is on the side's left), on the left for a clockwise one.

/** One cut: the line, the part that goes with the clicked side, and the part that stays. */
export interface ParcelCut {
  readonly line: DividingLine;
  readonly cutOff: Part;
  readonly rest: Part;
}

export type CutResult = { readonly ok: true; readonly cut: ParcelCut } | DivisionRefusal;
export type EqualCutResult = { readonly ok: true; readonly parts: readonly Part[] } | DivisionRefusal;

/** A corner of a divided ring: `from` is the corner of the parcel it is (the same place), null when the dividing line made it. */
export interface DividedCorner extends ParcelCorner {
  readonly from: Vec2 | null;
}

/** An area that is met, or not asked for: closer than this to the whole, a part is the whole (a nanometre squared). */
const WHOLE = 1e-9;

const local = (parcel: readonly ParcelCorner[]): ParcelCorner[] => parcel.map((c) => ({ x: c.x - parcel[0].x, y: c.y - parcel[0].y, bulge: c.bulge }));

const segmentsOf = (parcel: readonly ParcelCorner[]): Segment[] =>
  parcel.map((c, i) => {
    const next = parcel[(i + 1) % parcel.length];
    return { a: [c.x, c.y], b: [next.x, next.y], bulge: c.bulge };
  });

/** The side of the parcel nearest a point (the click), counted from the corner it starts at. */
export function nearestSide(parcel: readonly ParcelCorner[], point: Vec2): number {
  if (parcel.length === 0) return 0;
  const shifted: Vec2 = [point[0] - parcel[0].x, point[1] - parcel[0].y];
  let best = 0;
  let bestDistance = Infinity;
  segmentsOf(local(parcel)).forEach((segment, i) => {
    const d = distanceToSegment(segment, shifted);
    if (d < bestDistance) {
      best = i;
      bestDistance = d;
    }
  });
  return best;
}

/** The middle of a side, along its arc where it has one. */
function sideMiddle(parcel: readonly ParcelCorner[], side: number): Vec2 {
  const segment = segmentsOf(local(parcel))[side];
  const [x, y] = pointAt(segment, 0.5);
  return [x + parcel[0].x, y + parcel[0].y];
}

const counterClockwise = (parcel: readonly ParcelCorner[]): boolean => ringSignedArea(parcel) > 0;

/** Which side of a line a point is on: positive to its left. */
const leftOf = (line: DividingLine, point: Vec2): number => line.direction[0] * (point[1] - line.point[1]) - line.direction[1] * (point[0] - line.point[0]);

const cutOf = (parcel: readonly ParcelCorner[], line: DividingLine, cutOffIsLeft: boolean): ParcelCut => {
  const { left, right } = divideParcel(parcel, line);
  return cutOffIsLeft ? { line, cutOff: left, rest: right } : { line, cutOff: right, rest: left };
};

/** The side moved to a place: the line through `through`, parallel to the side. Null for a side with no length. */
export function cutParallel(parcel: readonly ParcelCorner[], side: number, through: Vec2): ParcelCut | null {
  const direction = sideDirection(parcel, side);
  const line = direction === null ? null : lineThrough(through, direction);
  return line === null ? null : cutOf(parcel, line, !counterClockwise(parcel));
}

/** The side moved until the part it cuts off is `area`. There is one such place. */
export function cutParallelToArea(parcel: readonly ParcelCorner[], side: number, area: number): CutResult {
  const total = ringMeasure(parcel).area;
  if (!Number.isFinite(area) || area <= WHOLE) return { ok: false, reason: 'no-solution', total };
  if (area >= total - WHOLE) return { ok: false, reason: 'area-too-large', total };
  const direction = sideDirection(parcel, side);
  if (direction === null) return { ok: false, reason: 'no-solution', total };
  const ccw = counterClockwise(parcel);
  const result = divideParallel(parcel, direction, ccw ? total - area : area);
  if (!result.ok) return result;
  return { ok: true, cut: cutOf(parcel, result.solutions[0].line, !ccw) };
}

/** The line that turns around `pivot` to point at `toward`; the part that is cut off is the one the clicked side lies in. */
export function cutAround(parcel: readonly ParcelCorner[], side: number, pivot: Vec2, toward: Vec2): ParcelCut | null {
  const line = lineAround(pivot, toward);
  return line === null ? null : cutOf(parcel, line, leftOf(line, sideMiddle(parcel, side)) >= 0);
}

/** The angle of a vector, counter-clockwise from +x. */
const angleOf = (from: Vec2, to: Vec2): number => Math.atan2(to[1] - from[1], to[0] - from[0]);

/** The angular distance of two directions, in [0, π]. */
const apart = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/**
 * The line through `pivot` that cuts off `area` with the clicked side. Of the lines that do, the one pointing nearest `toward`
 * (the pointer) is taken, so the choice follows the pointer.
 */
export function cutAroundToArea(parcel: readonly ParcelCorner[], side: number, pivot: Vec2, area: number, toward: Vec2): CutResult {
  const total = ringMeasure(parcel).area;
  const result = divideTurning(parcel, pivot, area);
  if (!result.ok) return result;
  const middle = sideMiddle(parcel, side);
  const wanted = angleOf(pivot, toward);
  const halves = Math.abs(2 * area - total) < 1e-7;
  const found: { cut: ParcelCut; angle: number }[] = [];
  for (const { line } of result.solutions) {
    const onLeft = leftOf(line, middle) >= -1e-9;
    // With half wanted, a line and the same one the other way round are one division: the side decides which way it runs.
    const used = onLeft ? line : halves ? { point: line.point, direction: [-line.direction[0], -line.direction[1]] as Vec2 } : null;
    if (used === null) continue;
    found.push({ cut: cutOf(parcel, used, true), angle: Math.atan2(used.direction[1], used.direction[0]) });
  }
  if (found.length === 0) return { ok: false, reason: 'no-solution', total };
  const best = found.reduce((a, b) => (apart(b.angle, wanted) < apart(a.angle, wanted) ? b : a));
  return { ok: true, cut: best.cut };
}

/** `count` equal parts by lines parallel to the clicked side, in order from that side on. */
export function cutEqual(parcel: readonly ParcelCorner[], side: number, count: number): EqualCutResult {
  const total = ringMeasure(parcel).area;
  const direction = sideDirection(parcel, side);
  if (direction === null) return { ok: false, reason: 'no-solution', total };
  const result = divideEqual(parcel, direction, count);
  if (!result.ok) return result;
  return { ok: true, parts: counterClockwise(parcel) ? result.parts : [...result.parts].reverse() };
}

/**
 * The rings the parts make, each with the corners it keeps: one closed shape per ring, the parts in the order given. A corner of
 * the parcel is exactly where it was, and says which one it is; a corner the line made has none.
 */
export function dividedRings(parcel: readonly ParcelCorner[], parts: readonly Part[]): DividedCorner[][] {
  return parts.flatMap((part) =>
    part.rings.map((ring) =>
      ring.map((corner): DividedCorner => {
        if (typeof corner.origin !== 'number') return { x: corner.x, y: corner.y, bulge: corner.bulge, from: null };
        const { x, y } = parcel[corner.origin];
        return { x, y, bulge: corner.bulge, from: [x, y] };
      }),
    ),
  );
}

/** Whether a part is something: a line outside the parcel cuts off nothing. */
export const hasArea = (part: Part): boolean => part.rings.length > 0 && part.area > WHOLE;
