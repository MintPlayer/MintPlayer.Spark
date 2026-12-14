import {
  Dimension,
  DimensionAligned,
  DimensionAngular2Line,
  DimensionAngular3Pt,
  DimensionArc,
  DimensionDiameter,
  DimensionLinear,
  DimensionOrdinate,
  DimensionRadius,
} from './generated/entities/dimension';
import { Leader } from './generated/entities/leader';
import { MultiLeader } from './generated/entities/multileader';
import { XYZ } from './generated/math/points';
import type { Mapping } from './transform';

// What a similarity does to the entities of annotation (annotation PRD D4 to D7, D29; the transforms of M4): a dimension, a LEADER and a
// MULTILEADER. Only the entity moves here. A dimension's picture is its block, which the worker builds again from the new
// points (the block of a copy is its own); a LEADER and a MULTILEADER have no block, they are their points.

/** Whether the transforms take this entity (the types of this file, in the plan: a normal along the Z axis). */
export const isAnnotation = (entity: unknown): entity is Dimension | Leader | MultiLeader => entity instanceof Dimension || entity instanceof Leader || entity instanceof MultiLeader;

const origin = (p: XYZ): boolean => p.x === 0 && p.y === 0 && p.z === 0;

/** The text of a mirrored annotation stays readable (AutoCAD's MIRRTEXT 0): a reading direction turned upside down is turned back. */
export function readable(angle: number): number {
  const wrapped = Math.atan2(Math.sin(angle), Math.cos(angle));
  return wrapped > Math.PI / 2 + 1e-9 ? wrapped - Math.PI : wrapped <= -Math.PI / 2 + 1e-9 ? wrapped + Math.PI : wrapped;
}

/** A dimension: its definition points, its text place, its angles and lengths; the typed text stays, the measurement is the new one. */
export function transformDimension(entity: Dimension, world: Mapping): void {
  const s = world.parts.scale;
  const ocs = world.inOcs(entity.normal);
  entity.definitionPoint = world.point(entity.definitionPoint);
  entity.textMiddlePoint = ocs.point(entity.textMiddlePoint);
  // The insertion point belongs to a clone of a dimension block, and is the origin when there is none.
  if (!origin(entity.insertionPoint)) entity.insertionPoint = ocs.point(entity.insertionPoint);
  entity.horizontalDirection = world.angle(entity.horizontalDirection);
  // The text's turn away from its default direction: a mirror reads it the other way round.
  entity.textRotation = world.parts.mirrored ? -entity.textRotation : entity.textRotation;
  if (!entity.isAngular() && !(entity instanceof DimensionOrdinate)) entity.measurement *= s;
  if (entity instanceof DimensionAligned) {
    entity.firstPoint = world.point(entity.firstPoint);
    entity.secondPoint = world.point(entity.secondPoint);
    // 0 is "perpendicular to the dimension line", not an angle.
    if (entity.extLineRotation !== 0) entity.extLineRotation = world.angle(entity.extLineRotation);
    if (entity instanceof DimensionLinear) entity.rotation = world.angle(entity.rotation);
  } else if (entity instanceof DimensionAngular2Line) {
    entity.angleVertex = world.point(entity.angleVertex);
    entity.dimensionArc = world.point(entity.dimensionArc);
    entity.firstPoint = world.point(entity.firstPoint);
    entity.secondPoint = world.point(entity.secondPoint);
  } else if (entity instanceof DimensionAngular3Pt) {
    entity.angleVertex = world.point(entity.angleVertex);
    entity.firstPoint = world.point(entity.firstPoint);
    entity.secondPoint = world.point(entity.secondPoint);
  } else if (entity instanceof DimensionArc) {
    entity.center = world.point(entity.center);
    entity.firstPoint = world.point(entity.firstPoint);
    entity.secondPoint = world.point(entity.secondPoint);
    entity.leaderPoint1 = world.point(entity.leaderPoint1);
    entity.leaderPoint2 = world.point(entity.leaderPoint2);
    [entity.startAngle, entity.endAngle] = world.sweep(entity.startAngle, entity.endAngle);
  } else if (entity instanceof DimensionRadius || entity instanceof DimensionDiameter) {
    entity.angleVertex = world.point(entity.angleVertex);
    entity.leaderLength *= s;
  } else if (entity instanceof DimensionOrdinate) {
    entity.featureLocation = world.point(entity.featureLocation);
    entity.leaderEndpoint = world.point(entity.leaderEndpoint);
  }
}

const DIMENSION_POINTS = ['definitionPoint', 'textMiddlePoint', 'firstPoint', 'secondPoint', 'angleVertex', 'dimensionArc', 'center', 'leaderPoint1', 'leaderPoint2', 'featureLocation', 'leaderEndpoint'] as const;

/**
 * STRETCH of an annotation (annotation PRD D6): the defining points `inside` the window move by `by`, the others stay, and the dimension is
 * built again from them. Returns whether a point moved. The text's place moves with a window that holds it.
 */
export function stretchAnnotation(entity: Dimension | Leader | MultiLeader, inside: (p: XYZ) => boolean, by: readonly [number, number]): boolean {
  let moved = false;
  const shift = (p: XYZ): XYZ => {
    if (!inside(p)) return p;
    moved = true;
    return new XYZ(p.x + by[0], p.y + by[1], p.z);
  };
  if (entity instanceof Leader) {
    entity.vertices = entity.vertices.map(shift);
  } else if (entity instanceof MultiLeader) {
    const data = entity.contextData;
    for (const key of ['basePoint', 'contentBasePoint', 'textLocation', 'blockContentLocation'] as const) data[key] = shift(data[key]);
    for (const root of data.leaderRoots) {
      root.connectionPoint = shift(root.connectionPoint);
      for (const line of root.lines) line.points = line.points.map(shift);
    }
  } else {
    const record = entity as unknown as Record<string, unknown>;
    for (const key of DIMENSION_POINTS) {
      if (record[key] instanceof XYZ) record[key] = shift(record[key] as XYZ);
    }
  }
  return moved;
}

/** A LEADER: its vertices, the text's offsets as vectors, the direction of its hook line, its text's size. */
export function transformLeader(entity: Leader, world: Mapping): void {
  const s = world.parts.scale;
  entity.vertices = entity.vertices.map((v) => world.point(v));
  entity.annotationOffset = world.vector(entity.annotationOffset);
  entity.blockOffset = world.vector(entity.blockOffset);
  entity.horizontalDirection = world.direction(entity.horizontalDirection);
  entity.textHeight *= s;
  entity.textWidth *= s;
}

/** A MULTILEADER: the base point, the attachments of its lines, its text's place, angle and size, its arrows and its landing. */
export function transformMultiLeader(entity: MultiLeader, world: Mapping): void {
  const s = world.parts.scale;
  const data = entity.contextData;
  const point = (p: XYZ): XYZ => world.point(p);
  data.basePoint = point(data.basePoint);
  data.contentBasePoint = point(data.contentBasePoint);
  data.textLocation = point(data.textLocation);
  data.blockContentLocation = point(data.blockContentLocation);
  data.baseDirection = world.direction(data.baseDirection);
  data.baseVertical = world.direction(data.baseVertical);
  data.direction = world.direction(data.direction);
  data.textRotation = world.parts.mirrored ? readable(world.angle(data.textRotation)) : world.angle(data.textRotation);
  data.blockContentRotation = world.angle(data.blockContentRotation);
  data.blockContentScale = new XYZ(data.blockContentScale.x * s, data.blockContentScale.y * s, data.blockContentScale.z * s);
  for (const key of ['arrowheadSize', 'landingGap', 'textHeight', 'boundaryWidth', 'boundaryHeight', 'columnWidth', 'columnGutter'] as const) data[key] *= s;
  data.columnSizes = data.columnSizes.map((size) => size * s);
  for (const root of data.leaderRoots) {
    root.connectionPoint = point(root.connectionPoint);
    root.direction = world.direction(root.direction);
    root.landingDistance *= s;
    root.breakStartEndPointsPairs.forEach((pair) => {
      pair.startPoint = point(pair.startPoint);
      pair.endPoint = point(pair.endPoint);
    });
    for (const line of root.lines) {
      line.points = line.points.map(point);
      line.arrowheadSize *= s;
      for (const info of line.breakInfoEntries) {
        info.startEndPoints.forEach((pair) => {
          pair.startPoint = point(pair.startPoint);
          pair.endPoint = point(pair.endPoint);
        });
      }
    }
  }
  entity.arrowheadSize *= s;
  entity.landingDistance *= s;
  entity.blockContentRotation = world.angle(entity.blockContentRotation);
  entity.blockContentScale = new XYZ(entity.blockContentScale.x * s, entity.blockContentScale.y * s, entity.blockContentScale.z * s);
}
