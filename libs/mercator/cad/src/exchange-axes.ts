import { Ellipse, Ray, Spline, XLine } from './generated/entities/curves';
import type { Entity } from './generated/entities/entity';
import { Insert } from './generated/entities/insert';
import { Arc, Circle, Line, Point } from './generated/entities/line';
import { LwPolyline } from './generated/entities/lwpolyline';
import { Polyline3D } from './generated/entities/polyline';
import { MText, TextEntity } from './generated/entities/text';
import { XY, XYZ } from './generated/math/points';
import { isSurveyPoint, setSurveyPoint, surveyPointOf } from './survey-points';
import { transformEntity, translation } from './transform';

// Exchanging the axes of a drawing, for paste special (docs/mercator_surveying_PRD.md D31, #759): a survey of a façade is
// a plan with heights, and the surveyor wants it as the elevation, with the height on the vertical axis.
//
// The point (x, y, z) goes to (u, v, w) as a turn of a quarter of the space, so that nothing is mirrored:
//
//   front: (x, z, −y)  looking along +y, from the south: east to the right, the height up, and −y towards the viewer
//   side:  (y, z, x)   looking along −x, from the east: north to the right, the height up, and x towards the viewer
//
// A shape of the plan has no height of its own in most drawings, so a corner takes it from the survey point that stands where
// the corner is (that is the point it is linked to), and else from the shape's own z, when that is not zero. A shape whose
// corners lack a height can't be seen from the front or the side, and is left out: no height is not height 0.
//
// Only the survey point keeps a third coordinate, as its height: every other shape of the elevation is flat (z = 0), because
// the drawing it joins is a sketch. A text or a symbol keeps its size and stays upright, it only goes to the place of its anchor.

/** Seen from the front, or from the side. */
export type AxesExchange = 'front' | 'side';

/** The height of the survey point that stands at a place of the plan; null when none does. */
export type HeightAt = (x: number, y: number) => number | null;

export type ExchangeOutcome =
  /** The shape as the elevation shows it: the entity itself, changed, or another one when it changed its kind (an arc is seen as a line). */
  | { readonly kind: 'done'; readonly entity: Entity }
  /** A corner has no height. */
  | { readonly kind: 'no-height' }
  /** The kind of shape has no rule here, or it stands tilted out of the plan. */
  | { readonly kind: 'unsupported' };

/** Where the axes go: the point (x, y, z) becomes (u, v, w). */
export function exchanged(axes: AxesExchange, x: number, y: number, z: number): readonly [u: number, v: number, w: number] {
  return axes === 'front' ? [x, z, -y] : [y, z, x];
}

const LEFT_OUT: ExchangeOutcome = { kind: 'unsupported' };
const NO_HEIGHT: ExchangeOutcome = { kind: 'no-height' };

/** Whether a normal points up the plan: only shapes lying in the plan have a plan to be seen on edge. */
const flatInPlan = (normal: XYZ): boolean => Math.abs(normal.x) < 1e-9 && Math.abs(normal.y) < 1e-9 && normal.z > 0;

/** A corner's height: its survey point's, else the shape's own when that isn't zero. */
const heightOf = (heightAt: HeightAt, x: number, y: number, own: number): number | null => heightAt(x, y) ?? (own !== 0 ? own : null);

/** The part of the plan's horizontal extent (the axis the elevation runs along) that an arc covers: [min, max]. */
function arcExtent(axes: AxesExchange, arc: Circle, start: number, sweep: number): readonly [number, number] {
  const cos = axes === 'front';
  const centre = cos ? arc.center.x : arc.center.y;
  const at = (angle: number): number => centre + arc.radius * (cos ? Math.cos(angle) : Math.sin(angle));
  let low = Math.min(at(start), at(start + sweep));
  let high = Math.max(at(start), at(start + sweep));
  // The extremes lie at 0 and π for the cosine, at π/2 and 3π/2 for the sine; one is inside the arc when the angle from its start is below the sweep.
  const turn = Math.PI * 2;
  for (const angle of cos ? [0, Math.PI] : [Math.PI / 2, (Math.PI * 3) / 2]) {
    const from = (((angle - start) % turn) + turn) % turn;
    if (from <= sweep) {
      low = Math.min(low, at(angle));
      high = Math.max(high, at(angle));
    }
  }
  return [low, high];
}

/**
 * Shows a shape as the elevation sees it, in place where it can be (a polyline, a text, a symbol, a survey point) and as another
 * entity where its kind changes: a circle or an arc is seen on its edge, and so is a straight line. A detached entity goes in.
 *
 * - **Line, polyline, 3D polyline:** every corner needs a height. Arcs of a polyline become straight pieces.
 * - **Circle, arc:** seen on edge, a line as wide as the shape is, at the height of the centre (the shape's own z).
 * - **Point:** by its place and height.
 * - **Survey point:** takes the new height the axes give it, and keeps its number and its code. Without a height it is left out.
 * - **Text, multiline text, other symbols:** the anchor needs a height; the shape is moved, not turned.
 * - **Everything else** (hatches, ellipses, splines, rays, solids, meshes) has no rule and is left out.
 */
export function exchangeAxes(entity: Entity, axes: AxesExchange, heightAt: HeightAt): ExchangeOutcome {
  if (entity instanceof Line) {
    const a = heightOf(heightAt, entity.startPoint.x, entity.startPoint.y, entity.startPoint.z);
    const b = heightOf(heightAt, entity.endPoint.x, entity.endPoint.y, entity.endPoint.z);
    if (a === null || b === null) return NO_HEIGHT;
    const from = exchanged(axes, entity.startPoint.x, entity.startPoint.y, a);
    const to = exchanged(axes, entity.endPoint.x, entity.endPoint.y, b);
    entity.startPoint = new XYZ(from[0], from[1], 0);
    entity.endPoint = new XYZ(to[0], to[1], 0);
    entity.normal = new XYZ(0, 0, 1);
    return { kind: 'done', entity };
  }
  if (entity instanceof LwPolyline) {
    if (!flatInPlan(entity.normal)) return LEFT_OUT;
    const heights = entity.vertices.map((vertex) => heightOf(heightAt, vertex.location.x, vertex.location.y, entity.elevation));
    if (heights.some((height) => height === null)) return NO_HEIGHT;
    entity.vertices.forEach((vertex, i) => {
      const [u, v] = exchanged(axes, vertex.location.x, vertex.location.y, heights[i]!);
      vertex.location = new XY(u, v);
      // An arc of the plan is seen from the side as the chord between its ends.
      vertex.bulge = 0;
    });
    entity.elevation = 0;
    return { kind: 'done', entity };
  }
  if (entity instanceof Polyline3D) {
    const heights = entity.vertices.map((vertex) => heightOf(heightAt, vertex.location.x, vertex.location.y, vertex.location.z));
    if (heights.some((height) => height === null)) return NO_HEIGHT;
    entity.vertices.forEach((vertex, i) => {
      const [u, v] = exchanged(axes, vertex.location.x, vertex.location.y, heights[i]!);
      vertex.location = new XYZ(u, v, 0);
    });
    return { kind: 'done', entity };
  }
  // The arc before the circle: it is one.
  if (entity instanceof Circle) {
    if (!flatInPlan(entity.normal)) return LEFT_OUT;
    const height = heightOf(heightAt, entity.center.x, entity.center.y, entity.center.z);
    if (height === null) return NO_HEIGHT;
    const turn = Math.PI * 2;
    const [start, sweep] = entity instanceof Arc ? [entity.startAngle, (((entity.endAngle - entity.startAngle) % turn) + turn) % turn || turn] : [0, turn];
    const [low, high] = arcExtent(axes, entity, start, sweep);
    // The elevation's height is the new v; the arc's own place along the viewing axis only adds depth.
    const v = exchanged(axes, entity.center.x, entity.center.y, height)[1];
    const line = new Line();
    line.owner = entity.owner;
    line.layer = entity.layer;
    line.color = entity.color;
    line.lineType = entity.lineType;
    line.lineTypeScale = entity.lineTypeScale;
    line.lineWeight = entity.lineWeight;
    line.transparency = entity.transparency;
    line.isInvisible = entity.isInvisible;
    line.handle = entity.handle;
    line.startPoint = new XYZ(low, v, 0);
    line.endPoint = new XYZ(high, v, 0);
    return { kind: 'done', entity: line };
  }
  if (entity instanceof Point) {
    const height = heightOf(heightAt, entity.location.x, entity.location.y, entity.location.z);
    if (height === null) return NO_HEIGHT;
    const [u, v] = exchanged(axes, entity.location.x, entity.location.y, height);
    entity.location = new XYZ(u, v, 0);
    return { kind: 'done', entity };
  }
  if (entity instanceof Insert) {
    const at = entity.insertPoint;
    if (isSurveyPoint(entity)) {
      const height = surveyPointOf(entity).height;
      if (height === null) return NO_HEIGHT;
      const [u, v, w] = exchanged(axes, at.x, at.y, height);
      transformEntity(entity, translation(u - at.x, v - at.y));
      // The number and the code stay; the height is what the axes give it.
      setSurveyPoint(entity, { height: w });
      return { kind: 'done', entity };
    }
    return moveAnchor(entity, axes, heightAt);
  }
  if (entity instanceof TextEntity || entity instanceof MText) return moveAnchor(entity, axes, heightAt);
  if (entity instanceof Ellipse || entity instanceof Spline || entity instanceof Ray || entity instanceof XLine) return LEFT_OUT;
  return LEFT_OUT;
}

/** A text or a symbol: moved to the place of its anchor, upright and the same size. */
function moveAnchor(entity: Insert | TextEntity | MText, axes: AxesExchange, heightAt: HeightAt): ExchangeOutcome {
  const at = entity.insertPoint;
  const height = heightOf(heightAt, at.x, at.y, at.z);
  if (height === null) return NO_HEIGHT;
  const [u, v] = exchanged(axes, at.x, at.y, height);
  transformEntity(entity, translation(u - at.x, v - at.y));
  entity.insertPoint = new XYZ(entity.insertPoint.x, entity.insertPoint.y, 0);
  return { kind: 'done', entity };
}
