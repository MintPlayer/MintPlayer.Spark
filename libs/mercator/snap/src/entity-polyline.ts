import { Arc, Circle, Line, LwPolyline, Polyline2D, Polyline3D, PolylineFlags, type Entity, type XYZ } from '@mintplayer/mercator-cad';
import { arcSegment, normalizeAngle, polylineOf, TAU, type Polyline } from '@mintplayer/mercator-core';

// An entity as the kernel sees it: its plan, as a polyline (docs/mercator_PRD.md §5.37, M5c). Its heights are in `heights.ts`.

// A normal along -Z has the world's x mirrored for its OCS, so a polyline of the OCS runs mirrored in the world, with
// every bulge reversed. The map is its own inverse.
export const flipsX = (normal: XYZ): boolean => normal.z < 0;

export function mirrored(polyline: Polyline): Polyline {
  return { vertices: polyline.vertices.map(([x, y, bulge]) => [0 - x, y, 0 - bulge] as const), closed: polyline.closed };
}

export const isPlan = (normal: XYZ): boolean => Math.abs(normal.x) < 1e-9 && Math.abs(normal.y) < 1e-9 && normal.z !== 0;

/**
 * An entity as a polyline of the world's plan, which the kernel and the snap primitives share: a line, an arc (bulge
 * tan(sweep/4); over half a turn, two segments), a circle (two half circles, closed), an LWPOLYLINE, a 2D polyline
 * (a normal along ±Z, no curve fit) or a 3D polyline (no spline fit; its corners' plan). Null for any other type.
 */
export function entityPolyline(entity: Entity): Polyline | null {
  if (entity instanceof Line) {
    const s = entity.startPoint;
    const e = entity.endPoint;
    return { vertices: [[s.x, s.y, 0], [e.x, e.y, 0]], closed: false };
  }
  if (entity instanceof Arc) {
    if (!isPlan(entity.normal) || !(entity.radius > 0)) return null;
    const sweep = normalizeAngle(entity.endAngle - entity.startAngle);
    const full = sweep < 1e-12 ? TAU : sweep;
    const parts = full > Math.PI ? 2 : 1;
    const segments = [...Array(parts).keys()].map((i) => arcSegment([entity.center.x, entity.center.y], entity.radius, entity.startAngle + (full * i) / parts, full / parts));
    const polyline = polylineOf(segments, false);
    return flipsX(entity.normal) ? mirrored(polyline) : polyline;
  }
  if (entity instanceof Circle) {
    if (!isPlan(entity.normal) || !(entity.radius > 0)) return null;
    const { x, y } = entity.center;
    const polyline: Polyline = { vertices: [[x + entity.radius, y, 1], [x - entity.radius, y, 1]], closed: true };
    return flipsX(entity.normal) ? mirrored(polyline) : polyline;
  }
  if (entity instanceof LwPolyline) {
    if (!isPlan(entity.normal) || entity.vertices.length < 2) return null;
    const polyline: Polyline = { vertices: entity.vertices.map((v) => [v.location.x, v.location.y, v.bulge] as const), closed: entity.isClosed };
    return flipsX(entity.normal) ? mirrored(polyline) : polyline;
  }
  if (entity instanceof Polyline2D) {
    if (isFitted(entity) || !isPlan(entity.normal) || entity.vertices.length < 2) return null;
    const polyline: Polyline = { vertices: entity.vertices.map((v) => [v.location.x, v.location.y, v.bulge] as const), closed: entity.isClosed() };
    return flipsX(entity.normal) ? mirrored(polyline) : polyline;
  }
  if (entity instanceof Polyline3D) {
    // Its corners are the world's, whatever its normal says, and it has no arcs.
    if (isFitted(entity) || entity.vertices.length < 2) return null;
    return { vertices: entity.vertices.map((v) => [v.location.x, v.location.y, 0] as const), closed: entity.isClosed() };
  }
  return null;
}

/** A polyline drawn as a curve through or beside its corners: the tools would work on the wrong shape. */
const isFitted = (entity: Polyline2D | Polyline3D): boolean => (entity.flags & (PolylineFlags.CurveFit | PolylineFlags.SplineFit)) !== 0;
