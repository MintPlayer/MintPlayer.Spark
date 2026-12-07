import { deviceRectToWorldPolygon, viewWorldBox, worldToDevice, type View } from '@mintplayer/mercator-render';
import { fromUcs, toUcs, type Ucs, type Vec2 } from '@mintplayer/mercator-core';
import { gridPoints } from '@mintplayer/mercator-snap';

// What the coordinate systems and the turned view draw and measure on the page (styles PRD D9, D10, D37, D38, S5): the grid
// along the system's axes, the axes on the drawing, the arrows of the indicator, and the selection window as the polygon it is
// on a turned screen. Pure functions of the view, apart from the component so they can be tested.

/** The canvas as the maths sees it: its drawing buffer in device pixels, and the ratio to CSS pixels. */
export interface CanvasMetrics {
  readonly width: number;
  readonly height: number;
  readonly ratio: number;
}

const cssOf = (view: View, canvas: CanvasMetrics, world: Vec2): Vec2 => {
  const [x, y] = worldToDevice(view, canvas.width, canvas.height, world);
  return [x / canvas.ratio, y / canvas.ratio];
};

const fixed = (point: Vec2): string => `${point[0].toFixed(1)},${point[1].toFixed(1)}`;

/**
 * The grid as one SVG path in the canvas's CSS pixels (§5.39, D37): lines along the system's axes, thinned as GRID thins
 * them, drawn through the view so a turned view or system slants them. Empty when they would be too many or too close.
 */
export function gridPath(view: View, canvas: CanvasMetrics, spacing: number, ucs: Ucs): string {
  const [x0, y0, x1, y1] = viewWorldBox(view, canvas.width, canvas.height);
  const grid = gridPoints([x0, y0], [x1, y1], spacing, canvas.ratio * view.pixel, 10, ucs);
  if (grid === null) return '';
  const corners = ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as Vec2[]).map((corner) => toUcs(ucs, corner));
  const xLow = Math.min(...corners.map((c) => c[0]));
  const xHigh = Math.max(...corners.map((c) => c[0]));
  const yLow = Math.min(...corners.map((c) => c[1]));
  const yHigh = Math.max(...corners.map((c) => c[1]));
  const at = (x: number, y: number): string => fixed(cssOf(view, canvas, fromUcs(ucs, [x, y])));
  let path = '';
  for (const x of grid.xs) path += `M${at(x, yLow)}L${at(x, yHigh)}`;
  for (const y of grid.ys) path += `M${at(xLow, y)}L${at(xHigh, y)}`;
  return path;
}

/**
 * The selection window as it lies in the drawing (S5): a screen rectangle between two CSS points is a turned rectangle in the
 * world under a turned view, which a window selection tests against as a polygon.
 */
export function windowPolygon(view: View, canvas: CanvasMetrics, from: Vec2, to: Vec2): Vec2[] {
  return deviceRectToWorldPolygon(view, canvas.width, canvas.height, [from[0] * canvas.ratio, from[1] * canvas.ratio, to[0] * canvas.ratio, to[1] * canvas.ratio]);
}

/** Whether the view is turned: the selection window then needs the polygon, and a box would be wrong. */
export const isTurned = (view: View): boolean => (view.rotation ?? 0) !== 0;

/**
 * The indicator's arrows as they stand on screen (D38): the CSS rotation, in degrees clockwise, that turns an arrow drawn
 * pointing right to the system's X axis, and one drawn pointing up to its Y axis, as the view shows them.
 */
export function arrowRotations(view: View, canvas: CanvasMetrics, ucs: Ucs): { x: number; y: number } {
  const origin = ucs.origin;
  const screen = (direction: Vec2): number => {
    const a = cssOf(view, canvas, origin);
    const b = cssOf(view, canvas, [origin[0] + direction[0] * view.pixel * canvas.ratio, origin[1] + direction[1] * view.pixel * canvas.ratio]);
    return Math.atan2(b[1] - a[1], b[0] - a[0]);
  };
  const deg = (radians: number): number => Math.round(((radians * 180) / Math.PI) * 100) / 100;
  const xAxis = screen([Math.cos(ucs.angle), Math.sin(ucs.angle)]);
  const yAxis = screen([-Math.sin(ucs.angle), Math.cos(ucs.angle)]);
  // The Y arrow is drawn pointing up, which is -90 degrees on screen.
  return { x: deg(xAxis), y: deg(yAxis + Math.PI / 2) };
}

/** The two axes drawn on the drawing through the system's origin (D38), in CSS pixels, with the places of their labels. */
export interface AxesOverlay {
  readonly x: string;
  readonly y: string;
  readonly xLabel: Vec2;
  readonly yLabel: Vec2;
}

/** How far from the origin along an axis a label stands, and the margin the canvas keeps it inside. */
const LABEL_REACH = 72;
const LABEL_MARGIN = 14;

export function axesOverlay(view: View, canvas: CanvasMetrics, ucs: Ucs): AxesOverlay {
  const reach = (canvas.width + canvas.height) * view.pixel;
  const along = (angle: number, distance: number): Vec2 => [ucs.origin[0] + Math.cos(angle) * distance, ucs.origin[1] + Math.sin(angle) * distance];
  const line = (angle: number): string => `M${fixed(cssOf(view, canvas, along(angle, -reach)))}L${fixed(cssOf(view, canvas, along(angle, reach)))}`;
  const width = canvas.width / canvas.ratio;
  const height = canvas.height / canvas.ratio;
  const label = (angle: number): Vec2 => {
    const origin = cssOf(view, canvas, ucs.origin);
    const far = cssOf(view, canvas, along(angle, LABEL_REACH * view.pixel * canvas.ratio));
    const length = Math.hypot(far[0] - origin[0], far[1] - origin[1]) || 1;
    const at: Vec2 = [origin[0] + ((far[0] - origin[0]) / length) * LABEL_REACH, origin[1] + ((far[1] - origin[1]) / length) * LABEL_REACH];
    return [Math.min(Math.max(at[0], LABEL_MARGIN), width - LABEL_MARGIN), Math.min(Math.max(at[1], LABEL_MARGIN), height - LABEL_MARGIN)];
  };
  return { x: line(ucs.angle), y: line(ucs.angle + Math.PI / 2), xLabel: label(ucs.angle), yLabel: label(ucs.angle + Math.PI / 2) };
}

/** A point as the readout shows it under the active system (D37): its coordinates in the system. */
export const readoutPoint = (ucs: Ucs, point: Vec2): Vec2 => toUcs(ucs, point);
