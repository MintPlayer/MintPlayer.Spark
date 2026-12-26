import type { Vec2 } from '@mintplayer/mercator-core';

// A point on a shape, placed by its distances (docs/mercator_point_on_shape_PRD.md): what the page's panel at the cursor
// shows and types, while the cursor is snapped on a shape with two neighbouring points, or once a click holds a point.

/**
 * A box of the panel (D2, D10): the distances along the shape from its neighbour nearer the click (`near`) and from the
 * other (`far`); the perpendicular distance to PERP's or PAR's reference (`perpendicular`, D); the new line's length
 * from the request's last point (`length`, L). D and L share one place on the panel, and never apply together.
 * Extend's panel (docs/mercator_line_tools_PRD.md D19) has two boxes of its own: the signed change of the held end (`delta`, Δ, positive
 * runs longer) and the new total length (`total`, L). They follow each other: typing one moves the end and the other shows it.
 * `near` and `far` of the panel itself are then the original end and the fixed end.
 * A point held on a free spot (docs/mercator_point_confirmation_PRD.md D1) has its coordinates in the active system, `x` and `y`, and
 * `length` where the request has a last point (D12).
 */
export type PanelField = 'near' | 'far' | 'perpendicular' | 'length' | 'delta' | 'total' | 'x' | 'y';

/** A box's state. */
export interface PanelFieldState {
  readonly field: PanelField;
  /** The live value, in drawing units: the hovered point's, or the held point's as typing moved it. */
  readonly value: number;
  /** False where the box gives no point here: D on the reference itself (D10). The page shows it greyed. */
  readonly enabled: boolean;
  /** Typed since the point was held: the page keeps the user's text; the other boxes follow the point (D17). */
  readonly typed: boolean;
}

/** The panel at the cursor (D11, D18). */
export interface PointPanel {
  /**
   * True once a click holds the point (D1): the page pins the panel beside `point` and focuses `first`'s box. False while
   * the cursor only hovers: the panel follows the cursor and shows the values.
   */
  readonly held: boolean;
  /** The hovered or the held point. */
  readonly point: Vec2;
  /** The neighbours the `near` and `far` distances count from (D7), for the canvas's legs and their labels. */
  readonly near: Vec2;
  readonly far: Vec2;
  /** The boxes, in Tab order. */
  readonly fields: readonly PanelFieldState[];
  /** The box focused when a click holds the point (D10): `perpendicular` where it is enabled, `near` otherwise. */
  readonly first: PanelField;
  /**
   * The legs along the shape (D19), in world coordinates: from `near` to the point, and from the point to `far`, as
   * polylines (an arc's or an ellipse's legs follow its curve).
   */
  readonly legs: readonly [readonly Vec2[], readonly Vec2[]];
  /** The prompt takes a split at the point (POINT, D15): Ctrl+Enter, or the panel's Split button on touch. */
  readonly splits: boolean;
  /** The point is held on a free spot (point confirmation PRD D1): its boxes are its coordinates, and `near` and `far` say nothing. */
  readonly free?: true;
  /** Where the page pins the panel, when that is not `point`: the click, which a typed coordinate moves the point away from (D9). */
  readonly anchor?: Vec2;
  /** Another number for each click that holds a free spot: a click where the point already is asks again, and takes the focus. */
  readonly turn?: number;
}
