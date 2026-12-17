import { Circle, type CadDocument, type Entity } from '@mintplayer/mercator-cad';
import type { Polyline, Vec2 } from '@mintplayer/mercator-core';
import { entityPolyline } from './entity-polyline';
import { unitsPerMetreOfDocument } from './drawing-units';

// The closed shapes of a drawing that a board's outline can be linked to (docs/mercator_pcb_PRD.md §5.8 J6, D22): an enclosure's panel,
// its cut-outs and its mounting holes, read by the page from the drawing, in the board's units at the same coordinates. Only the
// drawing's own shapes in model space are offered: a reference it shows is another document's, so no content goes round (the loop
// guard).

/** A closed shape of the linked drawing, in the board's units. */
export interface LinkShape {
  /** The shape's handle in its drawing, as upper-case hex: the link names it, and an update finds it again by it. */
  readonly handle: string;
  /** Its plan, closed, with bulges. */
  readonly polyline: Polyline;
  /** A circle's centre and radius; null for any other shape. */
  readonly circle: { readonly center: Vec2; readonly radius: number } | null;
}

/** What a linked shape becomes on the board: its edge, a cut-out in it, a mounting hole (a circle), or a keep-out (§5.9 A8). */
export type OutlineRole = 'outline' | 'cutout' | 'hole' | 'keepOut';

/** The largest circle taken for a mounting hole by default, in millimetres: an M5 screw's clearance with room to spare. */
export const HOLE_MAX_MM = 6;

/** The scale from `source`'s units to the board's: the board's units per metre over the drawing's. */
export const linkScale = (source: CadDocument, boardUnitsPerMetre: number): number => boardUnitsPerMetre / unitsPerMetreOfDocument(source);

/** A shape of the drawing as the link takes it: closed, in the board's units; null for a shape that is not closed. */
export function linkShapeOf(entity: Entity, scale: number): LinkShape | null {
  const polyline = entityPolyline(entity);
  if (polyline === null || !polyline.closed || polyline.vertices.length < 2) return null;
  const handle = entity.handle.toString(16).toUpperCase();
  const scaled: Polyline = { vertices: polyline.vertices.map(([x, y, bulge]) => [x * scale, y * scale, bulge] as const), closed: true };
  const circle = entity instanceof Circle ? { center: [entity.center.x * scale, entity.center.y * scale] as Vec2, radius: entity.radius * scale } : null;
  return { handle, polyline: scaled, circle };
}

/** The drawing's closed shapes in model space, in the board's units: what OUTLINE's Drawing option offers. */
export function linkShapes(source: CadDocument, boardUnitsPerMetre: number): LinkShape[] {
  const model = source.modelSpace();
  if (model === null) return [];
  const scale = linkScale(source, boardUnitsPerMetre);
  return model.entities.flatMap((entity) => {
    const shape = linkShapeOf(entity, scale);
    return shape === null ? [] : [shape];
  });
}

/** The corners of a closed polyline with each arc as short chords: what a point is tested against. */
export function ringOf(polyline: Polyline): Vec2[] {
  const ring: Vec2[] = [];
  const count = polyline.vertices.length;
  for (let i = 0; i < count; i++) {
    const [ax, ay, bulge] = polyline.vertices[i]!;
    ring.push([ax, ay]);
    const [bx, by] = polyline.vertices[(i + 1) % count]!;
    const chord = Math.hypot(bx - ax, by - ay);
    if (Math.abs(bulge) < 1e-12 || chord === 0) continue;
    const sweep = 4 * Math.atan(bulge);
    // The centre lies off the chord's middle, left of a→b for a counter-clockwise arc under half a turn.
    const off = chord / 2 / Math.tan(sweep / 2);
    const cx = (ax + bx) / 2 - ((by - ay) / chord) * off;
    const cy = (ay + by) / 2 + ((bx - ax) / chord) * off;
    const radius = Math.hypot(ax - cx, ay - cy);
    const start = Math.atan2(ay - cy, ax - cx);
    const steps = Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 16)));
    for (let k = 1; k < steps; k++) {
      const angle = start + (sweep * k) / steps;
      ring.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]);
    }
  }
  return ring;
}

/** Whether `point` is inside the closed `ring` (even-odd). */
export function inRing(ring: readonly Vec2[], [x, y]: Vec2): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The area a ring encloses. */
const ringArea = (ring: readonly Vec2[]): number => {
  let twice = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) twice += ring[j]![0] * ring[i]![1] - ring[i]![0] * ring[j]![1];
  return Math.abs(twice) / 2;
};

/** The shape a click at `point` picks: the smallest that holds it, so a click in a cut-out picks the cut-out; null in none. */
export function shapeAt(shapes: readonly LinkShape[], point: Vec2): LinkShape | null {
  let best: { shape: LinkShape; area: number } | null = null;
  for (const shape of shapes) {
    const ring = ringOf(shape.polyline);
    if (!inRing(ring, point)) continue;
    const area = ringArea(ring);
    if (best === null || area < best.area) best = { shape, area };
  }
  return best?.shape ?? null;
}

/**
 * The role a picked shape takes when no keyword says: the first is the board's edge; after it, a circle no wider than
 * {@link HOLE_MAX_MM} is a mounting hole and any other shape a cut-out. `unitsPerMm` is the board's.
 */
export function defaultRole(shape: LinkShape, picked: number, unitsPerMm: number): OutlineRole {
  if (picked === 0) return 'outline';
  if (shape.circle !== null && 2 * shape.circle.radius <= HOLE_MAX_MM * unitsPerMm + 1e-9) return 'hole';
  return 'cutout';
}
