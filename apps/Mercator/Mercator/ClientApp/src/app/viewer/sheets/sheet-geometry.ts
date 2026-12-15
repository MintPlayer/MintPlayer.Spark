import type { ViewportView } from '@mintplayer/mercator-render';

// The maths of views on a sheet (annotation PRD D9, D10, D22; M5): where a view's frame and grips are, what a drag does to its
// rectangle, and what a pan or a zoom inside it does to what it shows. Pure, in paper units, so a spec can test it without a
// browser. The viewer shows the result at once (a preview) and the worker stores the final state as one command.

/** A rectangle on the paper: [minX, minY, maxX, maxY]. */
export type Box = [number, number, number, number];

/** A point on the paper. */
export type Pt = readonly [number, number];

/** The eight grips of a frame, and the one in its middle that moves it. */
export type GripId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'move';

export const RESIZE_GRIPS: readonly GripId[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/** The grips' places on a frame. */
export function gripPoints(box: Box): Record<GripId, [number, number]> {
  const [x0, y0, x1, y1] = box;
  const [mx, my] = [(x0 + x1) / 2, (y0 + y1) / 2];
  return { nw: [x0, y1], n: [mx, y1], ne: [x1, y1], e: [x1, my], se: [x1, y0], s: [mx, y0], sw: [x0, y0], w: [x0, my], move: [mx, my] };
}

/** The frame point that stays where it is while a grip is dragged: the opposite corner, or the middle of the opposite side. */
export function anchorOf(box: Box, grip: Exclude<GripId, 'move'>): [number, number] {
  const points = gripPoints(box);
  const opposite: Record<Exclude<GripId, 'move'>, Exclude<GripId, 'move'>> = { nw: 'se', n: 's', ne: 'sw', e: 'w', se: 'nw', s: 'n', sw: 'ne', w: 'e' };
  return points[opposite[grip]];
}

/**
 * The frame after a grip is dragged to `to`: the sides the grip touches follow the pointer, the others stay. A side never goes
 * past the opposite one: the frame keeps at least `min` paper units, and a drag beyond that stops there.
 */
export function resizedBox(box: Box, grip: Exclude<GripId, 'move'>, to: Pt, min: number): Box {
  let [x0, y0, x1, y1] = box;
  if (grip.includes('w')) x0 = Math.min(to[0], x1 - min);
  if (grip.includes('e')) x1 = Math.max(to[0], x0 + min);
  if (grip.includes('s')) y0 = Math.min(to[1], y1 - min);
  if (grip.includes('n')) y1 = Math.max(to[1], y0 + min);
  return [x0, y0, x1, y1];
}

/** A box moved by a vector. */
export function movedBox(box: Box, by: Pt): Box {
  return [box[0] + by[0], box[1] + by[1], box[2] + by[0], box[3] + by[1]];
}

/** Whether a point is in a box. */
export const insideBox = (box: Box, p: Pt): boolean => p[0] >= box[0] && p[0] <= box[2] && p[1] >= box[1] && p[1] <= box[3];

/** How far a point is from the frame's outline (0 on it), whether it is inside or outside. */
export function distanceToFrame(box: Box, p: Pt): number {
  const [x0, y0, x1, y1] = box;
  const dx = Math.max(x0 - p[0], 0, p[0] - x1);
  const dy = Math.max(y0 - p[1], 0, p[1] - y1);
  if (dx > 0 || dy > 0) return Math.hypot(dx, dy);
  return Math.min(p[0] - x0, x1 - p[0], p[1] - y0, y1 - p[1]);
}

/** The corners of a box, round, as flat x, y pairs. */
export const cornersOf = (box: Box): number[] => [box[0], box[1], box[2], box[1], box[2], box[3], box[0], box[3]];

/** A view moved by a vector on the paper: its frame and its clip go along, what it shows stays. */
export function movedView(view: ViewportView, by: Pt): ViewportView {
  return {
    ...view,
    box: movedBox(view.box, by),
    clip: view.clip === null ? null : view.clip.map((value, i) => value + by[i % 2]),
  };
}

/** A view whose frame is `box`, as `resizeView` of the snap library leaves it: the scale stays, and so does the model point under `anchor`. */
export function resizedView(view: ViewportView, box: Box, anchor: Pt): ViewportView {
  const [c, s] = [Math.cos(-view.twist), Math.sin(-view.twist)];
  // The model point under the anchor now: the centre plus the paper offset from the old frame's middle, turned and scaled.
  const old = view.box;
  const toModel = (frame: Box, centre: Pt, at: Pt): [number, number] => {
    const [du, dv] = [(at[0] - (frame[0] + frame[2]) / 2) * view.scale, (at[1] - (frame[1] + frame[3]) / 2) * view.scale];
    return [centre[0] + c * du - s * dv, centre[1] + s * du + c * dv];
  };
  const kept = toModel(old, view.centre, anchor);
  const [mx, my] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const [du, dv] = [(anchor[0] - mx) * view.scale, (anchor[1] - my) * view.scale];
  return { ...view, box, centre: [kept[0] - (c * du - s * dv), kept[1] - (s * du + c * dv)] };
}

/** The part of the drawing a view shows after the pointer pans it by a vector on the paper: the drawing follows the pointer. */
export function pannedView(view: ViewportView, by: Pt): ViewportView {
  const [c, s] = [Math.cos(-view.twist), Math.sin(-view.twist)];
  return { ...view, centre: [view.centre[0] - (c * by[0] - s * by[1]) * view.scale, view.centre[1] - (s * by[0] + c * by[1]) * view.scale] };
}

/** The view after a zoom by a factor (above 1 shows less) about a paper point that stays where it is. */
export function zoomedView(view: ViewportView, factor: number, about: Pt): ViewportView {
  if (!(factor > 0) || !Number.isFinite(factor)) return view;
  const [c, s] = [Math.cos(-view.twist), Math.sin(-view.twist)];
  const [mx, my] = [(view.box[0] + view.box[2]) / 2, (view.box[1] + view.box[3]) / 2];
  const [du, dv] = [about[0] - mx, about[1] - my];
  const scale = view.scale / factor;
  // The model point under `about` before, and the centre that puts it under `about` again at the new scale.
  const [px, py] = [view.centre[0] + view.scale * (c * du - s * dv), view.centre[1] + view.scale * (s * du + c * dv)];
  return { ...view, scale, centre: [px - scale * (c * du - s * dv), py - scale * (s * du + c * dv)] };
}

/** 1:n of a view, from its model units per paper unit; null for none. `mmPerUnit` is the sheet's, `unitsPerMetre` the drawing's. */
export function scaleDenominator(modelPerPaperUnit: number, mmPerUnit: number, unitsPerMetre: number): number | null {
  // At 1:1 a paper unit of `mmPerUnit` millimetres stands for that many millimetres of the ground, in the drawing's own units.
  const oneToOne = 0.001 * unitsPerMetre * mmPerUnit;
  return modelPerPaperUnit > 0 && oneToOne > 0 ? modelPerPaperUnit / oneToOne : null;
}

/** The text of a scale: `1:500`, with a fraction cut to what a surveyor reads. */
export function scaleText(n: number | null): string {
  if (n === null || !(n > 0)) return '';
  const shown = n >= 100 ? Math.round(n) : Math.round(n * 100) / 100;
  return `1:${shown}`;
}

/** The scales the bar offers, with the view's own when it is none of them. */
export function scaleChoices(scales: readonly number[], own: number | null): number[] {
  if (own === null) return [...scales];
  const rounded = Math.round(own * 100) / 100;
  return scales.some((n) => Math.abs(n - own) < 1e-6 * n) ? [...scales] : [...scales, rounded].sort((a, b) => a - b);
}
