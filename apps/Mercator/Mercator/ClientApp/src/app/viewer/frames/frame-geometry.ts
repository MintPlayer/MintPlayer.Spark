import type { ViewportView } from '@mintplayer/mercator-render';
import type { ViewEdit } from '../sheets/sheet-info';

// The maths of the page frames on Model (docs/mercator_image_icon_export_PRD.md D10, M4): where a sheet's view or an image zone falls
// on the drawing, and what a drag of its middle, a corner or the turn grip does to it. Pure and in model units (the turn grip's reach
// is the controller's, in pixels), so a spec can test it without a browser.

export type Pt = readonly [number, number];

/** A page laid on the drawing: its middle, its size in model units and its turn in radians, counter-clockwise. */
export interface PageFrame {
  readonly centre: Pt;
  readonly width: number;
  readonly height: number;
  readonly angle: number;
}

/** The four corners, named by where they are before the frame turns. */
export type CornerId = 'sw' | 'se' | 'ne' | 'nw';

export const CORNERS: readonly CornerId[] = ['sw', 'se', 'ne', 'nw'];

const SIGNS: Record<CornerId, readonly [number, number]> = { sw: [-1, -1], se: [1, -1], ne: [1, 1], nw: [-1, 1] };

/** The smallest a frame is made by hand, as a fraction of its size when the drag began, so a drag past the opposite corner stops. */
const MIN_FRACTION = 0.02;

const TWO_PI = 2 * Math.PI;

/** An angle in (-π, π], the way a view's twist is stored. */
export function normalisedAngle(angle: number): number {
  let a = ((((angle + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
  if (a <= -Math.PI) a += TWO_PI;
  return Math.abs(a) < 1e-12 ? 0 : a;
}

/** A point of the frame's own axes (x along its width, y along its height, from its middle) as a point of the drawing. */
export function toModel(frame: PageFrame, local: Pt): [number, number] {
  const [c, s] = [Math.cos(frame.angle), Math.sin(frame.angle)];
  return [frame.centre[0] + c * local[0] - s * local[1], frame.centre[1] + s * local[0] + c * local[1]];
}

/** A point of the drawing in the frame's own axes. */
export function toLocal(frame: PageFrame, model: Pt): [number, number] {
  const [c, s] = [Math.cos(-frame.angle), Math.sin(-frame.angle)];
  const [dx, dy] = [model[0] - frame.centre[0], model[1] - frame.centre[1]];
  return [c * dx - s * dy, s * dx + c * dy];
}

export function cornerOf(frame: PageFrame, corner: CornerId): [number, number] {
  const [sx, sy] = SIGNS[corner];
  return toModel(frame, [(sx * frame.width) / 2, (sy * frame.height) / 2]);
}

/** The four corners, counter-clockwise from the south-west one. */
export function cornersOfFrame(frame: PageFrame): [number, number][] {
  return CORNERS.map((corner) => cornerOf(frame, corner));
}

/** The middle of the frame's top side, which the turn grip stands over. */
export function topMiddleOf(frame: PageFrame): [number, number] {
  return toModel(frame, [0, frame.height / 2]);
}

/**
 * Where a sheet's view falls on the drawing (D10): the model point at the middle of its box, the box times the view's scale, and the
 * turn the plot gives it. The plot turns the content counter-clockwise by the twist, so on the drawing the frame turns by minus it.
 */
export function viewFrameOf(view: Pick<ViewportView, 'box' | 'centre' | 'scale' | 'twist'>): PageFrame {
  return {
    centre: [view.centre[0], view.centre[1]],
    width: (view.box[2] - view.box[0]) * view.scale,
    height: (view.box[3] - view.box[1]) * view.scale,
    angle: normalisedAngle(-view.twist),
  };
}

/**
 * The edit of a view that puts it where `frame` is. The paper box stays: the corner grips change the scale (the same box covers a
 * larger or smaller part of the drawing) and the turn grip the twist, so the DXF layout stays the file's own. `turned` says whether the
 * edit sets the twist, which a move or a scale leaves alone.
 */
export function viewEditOf(box: ViewEdit['box'], frame: PageFrame, turned: boolean): ViewEdit {
  const edit: ViewEdit = {
    box,
    centre: [frame.centre[0], frame.centre[1]],
    scale: frame.width / (box[2] - box[0]),
    show: true,
  };
  if (turned) edit.twist = normalisedAngle(-frame.angle);
  return edit;
}

export function movedFrame(frame: PageFrame, by: Pt): PageFrame {
  return { ...frame, centre: [frame.centre[0] + by[0], frame.centre[1] + by[1]] };
}

/**
 * The frame after a corner is dragged to `to`: the opposite corner stays where it is. With `keepAspect` the frame keeps its shape
 * and the pointer only says how large it is (its distance along the diagonal), as a sheet's view does, whose box cannot change;
 * without it the width and the height follow the pointer on their own, as an image zone does. A drag past the opposite corner stops
 * at a small frame, it never turns the frame inside out.
 */
export function scaledFrame(frame: PageFrame, corner: CornerId, to: Pt, keepAspect: boolean): PageFrame {
  const [sx, sy] = SIGNS[corner];
  const anchor: [number, number] = [(-sx * frame.width) / 2, (-sy * frame.height) / 2];
  const q = toLocal(frame, to);
  let width: number;
  let height: number;
  if (keepAspect) {
    const [dx, dy] = [sx * frame.width, sy * frame.height];
    const k = Math.max(MIN_FRACTION, ((q[0] - anchor[0]) * dx + (q[1] - anchor[1]) * dy) / (dx * dx + dy * dy));
    [width, height] = [frame.width * k, frame.height * k];
  } else {
    width = Math.max(frame.width * MIN_FRACTION, sx * (q[0] - anchor[0]));
    height = Math.max(frame.height * MIN_FRACTION, sy * (q[1] - anchor[1]));
  }
  const middle: [number, number] = [anchor[0] + (sx * width) / 2, anchor[1] + (sy * height) / 2];
  return { ...frame, centre: toModel(frame, middle), width, height };
}

/** The angle of a direction on the drawing, in radians. */
const directionOf = (from: Pt, to: Pt): number => Math.atan2(to[1] - from[1], to[0] - from[0]);

/** Rounds an angle to a step; no step leaves it. */
export function steppedAngle(angle: number, step: number | null): number {
  return step === null ? angle : Math.round(angle / step) * step;
}

/**
 * The frame turned about its middle so that its top side faces the pointer (the turn grip stands over the top side). Shift in the
 * controller gives a step, so the angle can be put exactly.
 */
export function turnedFrame(frame: PageFrame, to: Pt, step: number | null): PageFrame {
  if (Math.hypot(to[0] - frame.centre[0], to[1] - frame.centre[1]) < 1e-12) return frame;
  return { ...frame, angle: normalisedAngle(steppedAngle(directionOf(frame.centre, to) - Math.PI / 2, step)) };
}

// ---------------------------------------------------------------------------------------------- hit tests, in CSS pixels

/** How far a point is from the nearest segment of a closed polygon given as flat x, y pairs. */
export function distanceToPolygon(polygon: readonly number[], p: Pt): number {
  let best = Infinity;
  const n = polygon.length / 2;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = [polygon[2 * i], polygon[2 * i + 1]];
    const [bx, by] = [polygon[2 * ((i + 1) % n)], polygon[2 * ((i + 1) % n) + 1]];
    const [dx, dy] = [bx - ax, by - ay];
    const length2 = dx * dx + dy * dy;
    const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / length2));
    best = Math.min(best, Math.hypot(p[0] - (ax + t * dx), p[1] - (ay + t * dy)));
  }
  return best;
}

/** The point `distance` beyond `from`, on the line from `through` to `from`: where the turn grip stands, outside the top side. */
export function beyond(through: Pt, from: Pt, distance: number): [number, number] {
  const [dx, dy] = [from[0] - through[0], from[1] - through[1]];
  const length = Math.hypot(dx, dy);
  return length === 0 ? [from[0], from[1] - distance] : [from[0] + (dx / length) * distance, from[1] + (dy / length) * distance];
}
