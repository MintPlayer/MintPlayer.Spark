import type { FoundShape } from './find';
import { along, beside, circleOf, circleThrough, lineThrough, placeAt, type Fitted, type Place } from './fit';
import { middleOf, surfaceOf, type Points } from './surface';

/** A stroke that someone drew along the points: straight, or an arc when it goes through a third place. */
export interface Stroke {
  readonly from: Place;
  readonly to: Place;
  readonly through?: Place;
}

const LEAST_POINTS = 5;
/** No band is narrower: the points of a flat wall lie some millimetres beside it. */
const NARROWEST = 0.004;
/** The length of a piece that has points or has none. */
const PIECE = 0.05;

/**
 * The line or the arc through the points within `reach` of a stroke (docs/mercator_3d_views_PRD.md D45). It is as long as the stroke: who draws knows where
 * it ends. Null when too few points are near, or when they make no arc.
 */
export function fitStroke(points: Points, { from, to, through }: Stroke, reach: number): FoundShape | null {
  const circle = through === undefined ? null : circleOf(from, through, to);
  if (through !== undefined && circle === null) return null;
  let shape: Fitted | null = circle === null ? lineThrough([from, to]) : { kind: 'arc', ...circle, rms: 0 };
  if (shape === null) return null;
  const around = placesAlong(points, shape, spanOf(shape, { from, to, through }), 2 * reach);
  let near: Place[] = [];
  let wide = reach;
  for (let step = 0; step < 12; step++) {
    if (shape === null) return null;
    const now: Fitted = shape;
    const span = spanOf(now, { from, to, through });
    near = around.filter((place) => Math.abs(beside(now, place)) <= wide && within(now, span, place));
    if (near.length < LEAST_POINTS) return null;
    shape = now.kind === 'line' ? lineThrough(near) : circleThrough(near, now);
    if (shape === null) return null;
    // Half the points lie nearer than this: what stands beside the wall doesn't count in it.
    const off = near.map((place) => Math.abs(beside(shape!, place))).sort((a, b) => a - b);
    const next = Math.max(NARROWEST, Math.min(wide, 4 * off[off.length >> 1]));
    if (step > 3 && next > 0.98 * wide) break;
    wide = next;
  }
  return shape === null ? null : described(shape, spanOf(shape, { from, to, through }), near);
}

/** The points this near a stroke, where their surface is halfway the strip. */
function placesAlong(points: Points, shape: Fitted, span: Span, reach: number): readonly Place[] {
  const { x, y, depth } = points;
  const own: number[] = [];
  for (let i = 0; i < x.length; i++) if (Math.abs(beside(shape, [x[i], y[i]])) <= reach && within(shape, span, [x[i], y[i]])) own.push(i);
  const of = (all: ArrayLike<number>): number[] => own.map((i) => all[i]);
  if (depth === undefined) return own.map((i) => [x[i], y[i]]);
  const steps = surfaceOf({ x: of(x), y: of(y), depth: of(depth) }, middleOf(points));
  for (;;) {
    const step = steps.next();
    if (step.done === true) return step.value.places;
  }
}

interface Span {
  readonly start: number;
  readonly length: number;
}

const round = (shape: Fitted): number => (shape.kind === 'arc' ? 2 * Math.PI * shape.r : Infinity);
const ahead = (shape: Fitted, start: number, far: number): number => (shape.kind === 'line' ? far - start : (((far - start) % round(shape)) + round(shape)) % round(shape));

/** The part of a shape that the stroke goes along, counterclockwise on a circle. */
function spanOf(shape: Fitted, { from, to, through }: Stroke): Span {
  const [a, b] = [along(shape, from), along(shape, to)];
  if (shape.kind === 'line' || through === undefined) return { start: Math.min(a, b), length: Math.abs(b - a) };
  const [whole, middle] = [ahead(shape, a, b), ahead(shape, a, along(shape, through))];
  return middle <= whole ? { start: a, length: whole } : { start: b, length: round(shape) - whole };
}

function within(shape: Fitted, { start, length }: Span, place: Place): boolean {
  const far = ahead(shape, start, along(shape, place));
  return far >= 0 && far <= length;
}

function described(shape: Fitted, { start, length }: Span, near: readonly Place[]): FoundShape {
  const pieces = Math.max(1, Math.ceil(length / PIECE));
  const filled = new Set(near.map((place) => Math.min(pieces - 1, Math.floor((ahead(shape, start, along(shape, place)) / length) * pieces))));
  const covered = filled.size / pieces;
  return {
    kind: shape.kind,
    from: placeAt(shape, start),
    to: placeAt(shape, start + length),
    ...(shape.kind === 'arc' ? { arc: { center: shape.c, radius: shape.r, start: start / shape.r, sweep: length / shape.r } } : {}),
    length,
    points: near.length,
    rms: shape.rms,
    covered,
    doubtful: near.length < 14 || covered < 0.5 || shape.rms > 0.01,
  };
}
