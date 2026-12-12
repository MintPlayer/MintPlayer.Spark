import { GEOMETRY_TOLERANCE } from './curves';
import { angleOf, normalizeAngle, sub, type Vec2 } from './geometry';

// User coordinate systems (styles PRD D8, D37): a named origin and a turn of the X axis, as the DWG's UCS table keeps
// them. Only rotations: Mercator draws in the plane, so the Y axis is always the X axis turned a quarter counter-clockwise.

/** The active system: its origin, and its X axis' angle from world X, counter-clockwise, in radians. `name` is null for World and a temporary system. */
export interface Ucs {
  readonly name: string | null;
  readonly origin: Vec2;
  readonly angle: number;
}

/** World: the system nothing is turned in. */
export const WORLD_UCS: Ucs = { name: null, origin: [0, 0], angle: 0 };

/** Whether a system is World (a temporary system at the world's origin and axes is World too). */
export const isWorldUcs = (ucs: Ucs): boolean => ucs.origin[0] === 0 && ucs.origin[1] === 0 && ucs.angle === 0;

/** A world point in the system's coordinates. */
export function toUcs(ucs: Ucs, p: Vec2): Vec2 {
  const c = Math.cos(ucs.angle);
  const s = Math.sin(ucs.angle);
  const dx = p[0] - ucs.origin[0];
  const dy = p[1] - ucs.origin[1];
  return [dx * c + dy * s, -dx * s + dy * c];
}

/** A point given in the system's coordinates, in the world's. */
export function fromUcs(ucs: Ucs, p: Vec2): Vec2 {
  const c = Math.cos(ucs.angle);
  const s = Math.sin(ucs.angle);
  return [ucs.origin[0] + p[0] * c - p[1] * s, ucs.origin[1] + p[0] * s + p[1] * c];
}

/** A vector (a difference, with no origin) in the system's axes, as the world's. */
export function vectorFromUcs(ucs: Ucs, v: Vec2): Vec2 {
  const c = Math.cos(ucs.angle);
  const s = Math.sin(ucs.angle);
  return [v[0] * c - v[1] * s, v[0] * s + v[1] * c];
}

/** An angle counted from the system's X axis, as counted from world X. */
export const ucsAngleToWorld = (ucs: Ucs, angle: number): number => normalizeAngle(angle + ucs.angle);

/** An angle counted from world X, as counted from the system's X axis. */
export const ucsAngleFromWorld = (ucs: Ucs, angle: number): number => normalizeAngle(angle - ucs.angle);

/** UCS Origin: one point moves the origin (`xPoint` null, the axes kept); a second, on the X axis, turns it too. Null for two points that coincide. */
export function ucsFromPoints(name: string | null, origin: Vec2, xPoint: Vec2 | null, keep: Ucs = WORLD_UCS): Ucs | null {
  if (xPoint === null) return { name, origin, angle: keep.angle };
  const d = sub(xPoint, origin);
  if (Math.hypot(d[0], d[1]) <= GEOMETRY_TOLERANCE) return null;
  return { name, origin, angle: normalizeAngle(angleOf(d)) };
}

/** UCS Object, a line: its start is the origin and its direction the X axis, as AutoCAD sets it. Null for a point. */
export const ucsFromLine = (name: string | null, a: Vec2, b: Vec2): Ucs | null => ucsFromPoints(name, a, b);

/** The corners of a rectangle along the system's axes from two opposite ones, `a` first (RECTANG under a system, D37). */
export function rectangleAlong(a: Vec2, b: Vec2, ucs: Ucs): Vec2[] {
  const [ax, ay] = toUcs(ucs, a);
  const [bx, by] = toUcs(ucs, b);
  return [fromUcs(ucs, [ax, ay]), fromUcs(ucs, [bx, ay]), fromUcs(ucs, [bx, by]), fromUcs(ucs, [ax, by])];
}
