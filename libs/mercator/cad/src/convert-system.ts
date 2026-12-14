import { Ellipse, Ray, Spline, XLine } from './generated/entities/curves';
import { Entity } from './generated/entities/entity';
import { AttachmentPointType, TextHorizontalAlignment, TextVerticalAlignmentType } from './generated/entities/entityenums';
import { Hatch, HatchArcEdge, HatchEllipseEdge, HatchLineEdge, HatchPolylineEdge, HatchSplineEdge } from './generated/entities/hatch';
import { Dimension, DimensionAligned, DimensionAngular2Line, DimensionAngular3Pt, DimensionArc, DimensionLinear, DimensionOrdinate } from './generated/entities/dimension';
import { CadWipeoutBase } from './generated/entities/image';
import { Insert } from './generated/entities/insert';
import { Leader, Tolerance } from './generated/entities/leader';
import { Mesh } from './generated/entities/mesh';
import { MLine } from './generated/entities/mline';
import { MultiLeader } from './generated/entities/multileader';
import { Shape } from './generated/entities/shape';
import { TableEntity } from './generated/entities/tableentity';
import { UnderlayEntity } from './generated/entities/underlay';
import { Arc, Circle, Line, Point } from './generated/entities/line';
import { LwPolyline } from './generated/entities/lwpolyline';
import { PolyfaceMesh, Polyline, Polyline2D, Polyline3D, PolygonMesh } from './generated/entities/polyline';
import { Face3D, Solid } from './generated/entities/solid';
import { MText, TextEntity } from './generated/entities/text';
import { XY, XYZ } from './generated/math/points';
import { isNorthArrow } from './mercator-xdata';
import { TransformRefused } from './transform';

// Converting a drawing from one coordinate system to another (docs/mercator_surveying_PRD.md D26, spike S6). Every point
// goes through a point function (the grid, in the app; anything in a test), and an entity is built again from the images:
// an arc stays an arc, a circle a circle. The image of a circle is none, so each conversion measures how far the new
// shape is from the true image, and the largest of those is what the user is shown before the conversion is applied.
//
// The conversions of the two Belgian systems are conformal to a few parts per million, so what is not a point (a text's
// height, a block's scale, a direction) follows the map's local rotation and scale at the entity's anchor. Heights stay
// as they are (D27).

/** A point of the old system in the new one, in drawing units. It throws, or answers NaN, where it has no answer. */
export type PointFunction = (point: readonly [number, number]) => readonly [number, number];

export interface ConvertOptions {
  /** The step, in drawing units, of the differences that find the map's local rotation and scale: 1 by default. */
  readonly step?: number;
  /**
   * The centre, in the block's own coordinates, of the block an insert inserts when that block was converted (it holds a
   * map in real coordinates); null for a symbol, which stays. Without it every insert is a symbol.
   */
  readonly convertedBlockCentre?: (insert: Insert) => readonly [number, number] | null;
}

type P = readonly [number, number];

// How many points a shape is sampled at to measure what the conversion did to it.
const CIRCLE_SAMPLES = 64;
const SEGMENT_SAMPLES = 8;
const SPLINE_SAMPLES = 32;
const ELLIPSE_SAMPLES = 64;

const TURN = 2 * Math.PI;

/** What a map does at one point: the rotation and scale of the similarity that is nearest to it. */
export interface Local {
  readonly scale: number;
  readonly angle: number;
}

/** The map's rotation and scale at (x, y), by central differences of `step` (1 by default). It throws where it has no answer. */
export function localSimilarity(map: PointFunction, x: number, y: number, step = 1): Local {
  return new Frame(map, step, 'point').local(x, y);
}

// The map in one plane: the world's, or an OCS whose normal is -Z (its x runs the other way). It answers for a type.
class Frame {
  constructor(private readonly map: PointFunction, private readonly step: number, private readonly name: string) {}

  /** The same map in the OCS of a normal along ±Z: a flipped x is conjugated, so the map stays a map of that plane. */
  inOcs(normal: XYZ): Frame {
    if (normal.z >= 0) return this;
    return new Frame(([x, y]) => {
      const [u, v] = this.map([-x, y]);
      return [-u, v];
    }, this.step, this.name);
  }

  /**
   * What stays rigid about one point: the similarity of the map there, which takes (x, y) to its image. What belongs
   * to an insert (its attributes, its block's contents) goes through it, so it keeps its place beside the insert.
   */
  rigidAt(x: number, y: number): Frame {
    const local = this.local(x, y);
    const image = this.at(x, y);
    return new Frame(([px, py]) => {
      // Turned, not scaled: a label keeps its distance from its insert (an annotation's size stays what it was).
      const [dx, dy] = turned(px - x, py - y, { scale: 1, angle: local.angle });
      return [image[0] + dx, image[1] + dy];
    }, this.step, this.name);
  }

  at(x: number, y: number): [number, number] {
    let image: P;
    try {
      image = this.map([x, y]);
    } catch {
      throw new TransformRefused(this.name, 'lies outside the area the conversion covers');
    }
    if (!Number.isFinite(image[0]) || !Number.isFinite(image[1])) throw new TransformRefused(this.name, 'lies outside the area the conversion covers');
    return [image[0], image[1]];
  }

  xyz(p: XYZ): XYZ {
    const [x, y] = this.at(p.x, p.y);
    return new XYZ(x, y, p.z);
  }

  xy(p: XY): XY {
    const [x, y] = this.at(p.x, p.y);
    return new XY(x, y);
  }

  /** The rotation and scale of the map at (x, y): the Jacobian by central differences, as its nearest similarity. */
  local(x: number, y: number): Local {
    // The last answer is kept: an entity asks for the same anchor several times, and each is four calls of the map.
    if (this.last !== null && this.last.x === x && this.last.y === y) return this.last.local;
    const local = this.measure(x, y);
    this.last = { x, y, local };
    return local;
  }

  private last: { x: number; y: number; local: Local } | null = null;

  private measure(x: number, y: number): Local {
    const h = this.step / 2;
    const [ax, ay] = this.at(x + h, y);
    const [bx, by] = this.at(x - h, y);
    const [cx, cy] = this.at(x, y + h);
    const [dx, dy] = this.at(x, y - h);
    const [a, b, c, d] = [(ax - bx) / this.step, (ay - by) / this.step, (cx - dx) / this.step, (cy - dy) / this.step];
    const det = a * d - b * c;
    // A mirror is no change of coordinate system, and it would turn every arc the wrong way.
    if (!(det > 0)) throw new TransformRefused(this.name, 'cannot go through a conversion that mirrors');
    return { scale: Math.sqrt(det), angle: Math.atan2(b - c, a + d) };
  }
}

const turned = (x: number, y: number, l: Local): [number, number] => [l.scale * (Math.cos(l.angle) * x - Math.sin(l.angle) * y), l.scale * (Math.sin(l.angle) * x + Math.cos(l.angle) * y)];

/** A vector (a major axis, an offset) through the local similarity: turned and scaled, its z kept. */
function vectorOf(v: XYZ, l: Local): XYZ {
  const [x, y] = turned(v.x, v.y, l);
  return new XYZ(x, y, v.z);
}

/** A unit direction through the local similarity: turned, and of unit length again. */
function directionOf(v: XYZ, l: Local): XYZ {
  if (v.x === 0 && v.y === 0) return new XYZ(v.x, v.y, v.z);
  const [x, y] = turned(v.x, v.y, l);
  const length = Math.hypot(x, y);
  return new XYZ(x / length, y / length, v.z);
}

const normalized = (angle: number): number => {
  const a = angle % TURN;
  return a < 0 ? a + TURN : a;
};

// ------------------------------------------------------------------------------------------------- lines and arcs

// The perpendicular distance of `q` from the line through `a` and `b`; from `a` when they coincide.
function offLine(a: P, b: P, q: P): number {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (length === 0) return Math.hypot(q[0] - a[0], q[1] - a[1]);
  return Math.abs((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])) / length;
}

/**
 * How far a straight line bends: the images of its inner points from the line between the images of its ends. A
 * projection's straight line is another's curve, and this is that curve's sagitta.
 */
function bend(frame: Frame, from: P, to: P): number {
  const a = frame.at(from[0], from[1]);
  const b = frame.at(to[0], to[1]);
  let worst = 0;
  for (let i = 1; i < SEGMENT_SAMPLES; i++) {
    const u = i / SEGMENT_SAMPLES;
    worst = Math.max(worst, offLine(a, b, frame.at(from[0] + (to[0] - from[0]) * u, from[1] + (to[1] - from[1]) * u)));
  }
  return worst;
}

interface Circle2 {
  readonly center: P;
  readonly radius: number;
}

// The arc a bulge draws between two points: its centre, radius and the angle it starts at, with the sweep (negative clockwise).
function arcOfBulge(from: P, to: P, bulge: number): (Circle2 & { start: number; sweep: number }) | null {
  const chord = Math.hypot(to[0] - from[0], to[1] - from[1]);
  if (chord === 0) return null;
  const sweep = 4 * Math.atan(Math.abs(bulge));
  const radius = chord / (2 * Math.sin(sweep / 2));
  const side = Math.sign(bulge);
  // The centre is on the left of the chord for a counter-clockwise arc under a half turn, and on the right past it.
  const away = side * radius * Math.cos(sweep / 2);
  const center: P = [(from[0] + to[0]) / 2 - ((to[1] - from[1]) / chord) * away, (from[1] + to[1]) / 2 + ((to[0] - from[0]) / chord) * away];
  return { center, radius, start: Math.atan2(from[1] - center[1], from[0] - center[0]), sweep: side * sweep };
}

const onArc = (arc: Circle2 & { start: number; sweep: number }, u: number): P => [
  arc.center[0] + arc.radius * Math.cos(arc.start + u * arc.sweep),
  arc.center[1] + arc.radius * Math.sin(arc.start + u * arc.sweep),
];

/**
 * A polyline's segment, converted: the ends are the images of its ends, and a bulge is the one that takes the arc through
 * the image of its middle, which keeps it an arc of the same kind. Returns the new bulge and the largest distance of the
 * image of any inner point from the new segment.
 */
function fitSegment(frame: Frame, from: P, to: P, bulge: number, a: P, b: P): { bulge: number; deviation: number } {
  if (Math.abs(bulge) < 1e-12) return { bulge, deviation: bend(frame, from, to) };
  const old = arcOfBulge(from, to, bulge);
  const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (old === null || chord === 0) return { bulge, deviation: 0 };
  const middle = onArc(old, 0.5);
  const image = frame.at(middle[0], middle[1]);
  // How far the image of the middle lies left of the new chord: a counter-clockwise arc bulges to the right.
  const left = ((b[0] - a[0]) * (image[1] - a[1]) - (b[1] - a[1]) * (image[0] - a[0])) / chord;
  const fitted = -(2 * left) / chord;
  const arc = arcOfBulge(a, b, fitted);
  if (arc === null) return { bulge: fitted, deviation: 0 };
  let worst = 0;
  for (let i = 1; i < SEGMENT_SAMPLES; i++) {
    const q = onArc(old, i / SEGMENT_SAMPLES);
    const at = frame.at(q[0], q[1]);
    worst = Math.max(worst, Math.abs(Math.hypot(at[0] - arc.center[0], at[1] - arc.center[1]) - arc.radius));
  }
  return { bulge: fitted, deviation: worst };
}

interface FittedCircle {
  readonly center: [number, number];
  readonly radius: number;
  readonly deviation: number;
}

/**
 * A circle or an arc stays one, at the image of its centre (D26). The radius is the middle of the nearest and the
 * farthest image from there, which is the one that keeps the largest gap least; that gap is the deviation.
 */
function fitCircle(frame: Frame, center: P, radius: number, start: number, sweep: number): FittedCircle {
  const image = frame.at(center[0], center[1]);
  const count = Math.max(8, Math.ceil((Math.abs(sweep) / TURN) * CIRCLE_SAMPLES));
  let [near, far] = [Infinity, 0];
  for (let i = 0; i <= count; i++) {
    const angle = start + (sweep * i) / count;
    const at = frame.at(center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle));
    const distance = Math.hypot(at[0] - image[0], at[1] - image[1]);
    near = Math.min(near, distance);
    far = Math.max(far, distance);
  }
  return { center: image, radius: (near + far) / 2, deviation: (far - near) / 2 };
}

// The direction from a centre to the image of one of the old circle's points: where a new arc's end is.
function endAngle(frame: Frame, center: P, radius: number, angle: number, image: P): number {
  const at = frame.at(center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle));
  return Math.atan2(at[1] - image[1], at[0] - image[0]);
}

// ---------------------------------------------------------------------------------------------------------- ellipses

// An ellipse by its centre, major axis end (relative), ratio and normal: the point at parameter t.
function onEllipse(center: P, major: P, ratio: number, nz: number, t: number): P {
  const [cos, sin] = [Math.cos(t), Math.sin(t)];
  return [center[0] + major[0] * cos - nz * major[1] * ratio * sin, center[1] + major[1] * cos + nz * major[0] * ratio * sin];
}

/**
 * An ellipse in the world: its centre goes to its image and its major axis is turned and scaled by the map there, so
 * its ratio and its parameters stay. The deviation is the largest distance of the true image of a point from the new
 * ellipse's point at the same parameter.
 */
function convertEllipse(entity: Ellipse, frame: Frame): number {
  const old: P = [entity.center.x, entity.center.y];
  const local = frame.local(old[0], old[1]);
  const center = frame.xyz(entity.center);
  const major = vectorOf(entity.majorAxisEndPoint, local);
  const nz = Math.sign(entity.normal.z) || 1;
  const sweep = entity.endParameter - entity.startParameter;
  let worst = 0;
  for (let i = 0; i <= ELLIPSE_SAMPLES; i++) {
    const t = entity.startParameter + (sweep * i) / ELLIPSE_SAMPLES;
    const truth = onEllipse(old, [entity.majorAxisEndPoint.x, entity.majorAxisEndPoint.y], entity.radiusRatio, nz, t);
    const image = frame.at(truth[0], truth[1]);
    const made = onEllipse([center.x, center.y], [major.x, major.y], entity.radiusRatio, nz, t);
    worst = Math.max(worst, Math.hypot(image[0] - made[0], image[1] - made[1]));
  }
  entity.center = center;
  entity.majorAxisEndPoint = major;
  entity.thickness *= local.scale;
  return worst;
}

// -------------------------------------------------------------------------------------------------------------- splines

// The point of a rational B-spline at u, by the basis of the NURBS Book (A2.1, A2.2): the span, then the degree + 1
// basis functions that are not zero there.
function splinePoint(degree: number, knots: readonly number[], points: readonly P[], weights: readonly number[] | null, u: number): P {
  const n = points.length;
  let span = degree;
  while (span < n - 1 && u >= knots[span + 1]) span++;
  const basis = [1];
  const [left, right] = [[0], [0]];
  for (let j = 1; j <= degree; j++) {
    left[j] = u - knots[span + 1 - j];
    right[j] = knots[span + j] - u;
    let saved = 0;
    for (let r = 0; r < j; r++) {
      const denominator = right[r + 1] + left[j - r];
      const term = denominator === 0 ? 0 : basis[r] / denominator;
      basis[r] = saved + right[r + 1] * term;
      saved = left[j - r] * term;
    }
    basis[j] = saved;
  }
  let [x, y, w] = [0, 0, 0];
  for (let j = 0; j <= degree; j++) {
    const index = span - degree + j;
    const weight = (weights === null ? 1 : weights[index]) * basis[j];
    x += weight * points[index][0];
    y += weight * points[index][1];
    w += weight;
  }
  return w === 0 ? [points[span][0], points[span][1]] : [x / w, y / w];
}

/**
 * A spline's deviation: the largest distance of the image of a point of the curve from the point at the same parameter
 * of the curve over the images of its control points. A B-spline is affine invariant, so only a map that is not one
 * (everything but a similarity) makes the two differ. A spline without a usable knot vector is measured by the bend of
 * its control polygon instead.
 */
function splineDeviation(frame: Frame, degree: number, knots: readonly number[], old: readonly P[], images: readonly P[], weights: readonly number[]): number {
  const n = old.length;
  const usable = n > degree && degree >= 1 && knots.length === n + degree + 1;
  if (!usable) {
    let worst = 0;
    for (let i = 0; i + 1 < n; i++) worst = Math.max(worst, bend(frame, old[i], old[i + 1]));
    return worst;
  }
  const w = weights.length === n ? weights : null;
  const [from, to] = [knots[degree], knots[n]];
  let worst = 0;
  for (let i = 0; i <= SPLINE_SAMPLES; i++) {
    // Just short of the last knot, where a span is no longer open at its end.
    const u = i === SPLINE_SAMPLES ? to - (to - from) * 1e-12 : from + ((to - from) * i) / SPLINE_SAMPLES;
    const truth = splinePoint(degree, knots, old, w, u);
    const image = frame.at(truth[0], truth[1]);
    const made = splinePoint(degree, knots, images, w, u);
    worst = Math.max(worst, Math.hypot(image[0] - made[0], image[1] - made[1]));
  }
  return worst;
}

function convertSpline(entity: Spline, frame: Frame): number {
  const old = entity.controlPoints.map((p): P => [p.x, p.y]);
  const controls = entity.controlPoints.map((p) => frame.xyz(p));
  const worst = splineDeviation(frame, entity.degree, entity.knots, old, controls.map((p): P => [p.x, p.y]), entity.weights);
  const start = entity.controlPoints[0] ?? entity.fitPoints[0];
  const end = entity.controlPoints[entity.controlPoints.length - 1] ?? entity.fitPoints[entity.fitPoints.length - 1];
  const [startLocal, endLocal] = start === undefined || end === undefined ? [null, null] : [frame.local(start.x, start.y), frame.local(end.x, end.y)];
  entity.controlPoints = controls;
  entity.fitPoints = entity.fitPoints.map((p) => frame.xyz(p));
  if (startLocal !== null && endLocal !== null) {
    entity.startTangent = directionOf(entity.startTangent, startLocal);
    entity.endTangent = directionOf(entity.endTangent, endLocal);
  }
  return worst;
}

// ----------------------------------------------------------------------------------------------------------- polylines

// A polyline's vertex: the segment it starts has its bulge, and its widths and curve tangent belong to the place it is at.
interface Corner {
  location: XYZ | XY;
  bulge: number;
  startWidth: number;
  endWidth: number;
  curveTangent: number;
}

/**
 * Converts the vertices of a polyline: each moves to its image, each bulge is refitted (`fitSegment`), the widths and the
 * curve tangent follow the map where the vertex stands. Returns the largest deviation of its segments.
 */
function convertCorners(corners: readonly Corner[], closed: boolean, frame: Frame): number {
  const olds = corners.map((corner): P => [corner.location.x, corner.location.y]);
  const images = olds.map((p) => frame.at(p[0], p[1]));
  let worst = 0;
  const count = closed ? corners.length : corners.length - 1;
  const bulges: number[] = [];
  for (let i = 0; i < count; i++) {
    const fitted = fitSegment(frame, olds[i], olds[(i + 1) % corners.length], corners[i].bulge, images[i], images[(i + 1) % corners.length]);
    bulges.push(fitted.bulge);
    worst = Math.max(worst, fitted.deviation);
  }
  corners.forEach((corner, i) => {
    const local = frame.local(olds[i][0], olds[i][1]);
    corner.location = corner.location instanceof XYZ ? new XYZ(images[i][0], images[i][1], corner.location.z) : new XY(images[i][0], images[i][1]);
    if (i < bulges.length) corner.bulge = bulges[i];
    corner.startWidth *= local.scale;
    corner.endWidth *= local.scale;
    if (corner.curveTangent !== 0) corner.curveTangent += local.angle;
  });
  return worst;
}

// ----------------------------------------------------------------------------------------------------------- the rules

/**
 * Whether `convertEntity` takes an entity: null, or the refusal. The same types as `transformEntity` take it, and the
 * same entities are refused: a type it has no rules for, or an entity in its OCS (or an ellipse) tilted out of the plan.
 */
export function convertRefusal(entity: Entity): TransformRefused | null {
  const name = entity.objectName();
  if (entity instanceof Line || entity instanceof Point || entity instanceof Ray || entity instanceof XLine || entity instanceof Spline) return null;
  if (entity instanceof Face3D || entity instanceof Polyline3D || entity instanceof PolyfaceMesh || entity instanceof PolygonMesh) return null;
  if (entity instanceof MText || entity instanceof Mesh || entity instanceof CadWipeoutBase || entity instanceof MultiLeader) return null;
  const planar = entity instanceof Circle || entity instanceof Ellipse || entity instanceof LwPolyline || entity instanceof Polyline2D
    || entity instanceof Solid || entity instanceof TextEntity || entity instanceof Insert || entity instanceof Hatch
    || entity instanceof Dimension || entity instanceof Leader || entity instanceof Tolerance || entity instanceof MLine
    || entity instanceof Shape || entity instanceof UnderlayEntity;
  if (!planar) return new TransformRefused(name);
  const normal = (entity as unknown as { normal: XYZ }).normal;
  if (!(Math.abs(normal.x) < 1e-9 && Math.abs(normal.y) < 1e-9 && normal.z !== 0)) return new TransformRefused(name, 'tilted out of the plan has no transform');
  if (entity instanceof Insert) {
    for (const attribute of entity.attributes) {
      const refused = convertRefusal(attribute);
      if (refused !== null) return refused;
    }
  }
  return null;
}

/**
 * Converts an entity, and what travels with it (an insert's attributes, a polyline's vertices), in place, through
 * `map`; and returns the largest deviation the conversion caused, in drawing units: how far the new shape is from the
 * true image of the old one.
 *
 * - A line or a polyline's straight segment keeps its ends; its deviation is how far the image of its inner points
 *   lies from it. An arc, a circle and a polyline's bulge stay arcs (D26); an ellipse and a spline stay what they are.
 * - What has a size and a direction (a text, a block, a hatch's pattern, a point) is placed at the image of its anchor,
 *   turned and scaled by the map's rotation and scale there. That counts as no deviation: it is a similarity where the
 *   entity is, and the map's departure from one grows with the square of its size (measure it from `map`, if it is large).
 * - A block's definition is not converted here, only its inserts. A block that holds a map in world coordinates is the
 *   caller's to find and convert entity by entity.
 *
 * It throws {@link TransformRefused} for an entity `transformEntity` refuses, and for a point the map has no answer for;
 * the second leaves it partly converted, so give it a copy (`PartialDocument.detached`), not a document's own entity.
 */
export function convertEntity(entity: Entity, map: PointFunction, options: ConvertOptions = {}): number {
  const refused = convertRefusal(entity);
  if (refused !== null) throw refused;
  const frame = new Frame(map, options.step ?? 1, entity.objectName());
  return apply(entity, frame, options);
}

function apply(entity: Entity, world: Frame, options: ConvertOptions): number {
  if (entity instanceof Line) {
    const worst = bend(world, [entity.startPoint.x, entity.startPoint.y], [entity.endPoint.x, entity.endPoint.y]);
    entity.thickness *= world.local(entity.startPoint.x, entity.startPoint.y).scale;
    entity.startPoint = world.xyz(entity.startPoint);
    entity.endPoint = world.xyz(entity.endPoint);
    return worst;
  }
  if (entity instanceof Point) {
    const local = world.local(entity.location.x, entity.location.y);
    entity.location = world.xyz(entity.location);
    entity.rotation += local.angle;
    entity.thickness *= local.scale;
    return 0;
  }
  if (entity instanceof Ray) {
    const local = world.local(entity.startPoint.x, entity.startPoint.y);
    entity.startPoint = world.xyz(entity.startPoint);
    entity.direction = directionOf(entity.direction, local);
    return 0;
  }
  if (entity instanceof XLine) {
    const local = world.local(entity.firstPoint.x, entity.firstPoint.y);
    entity.firstPoint = world.xyz(entity.firstPoint);
    entity.direction = directionOf(entity.direction, local);
    return 0;
  }
  if (entity instanceof Spline) return convertSpline(entity, world);
  if (entity instanceof Ellipse) return convertEllipse(entity, world);
  if (entity instanceof Face3D) return corners([entity.firstCorner, entity.secondCorner, entity.thirdCorner, entity.fourthCorner], [[0, 1], [1, 2], [2, 3], [3, 0]], world, (c) => {
    [entity.firstCorner, entity.secondCorner, entity.thirdCorner, entity.fourthCorner] = c;
  });
  if (entity instanceof MText) return convertMText(entity, world);
  if (entity instanceof Mesh) return convertMesh(entity, world);
  if (entity instanceof CadWipeoutBase) return convertImage(entity, world);
  if (entity instanceof MultiLeader) return convertMultiLeader(entity, world);
  if (entity instanceof Polyline && !(entity instanceof Polyline2D)) {
    // 3D polylines and meshes: their vertices in world coordinates; a polyline's straight edges bend.
    const edges = entity instanceof Polyline3D ? entity.vertices.length - 1 + (entity.isClosed() ? 1 : 0) : 0;
    let worst = 0;
    for (let i = 0; i < edges; i++) {
      const [a, b] = [entity.vertices[i].location, entity.vertices[(i + 1) % entity.vertices.length].location];
      worst = Math.max(worst, bend(world, [a.x, a.y], [b.x, b.y]));
    }
    for (const vertex of entity.vertices) vertex.location = world.xyz(vertex.location);
    return worst;
  }
  return planar(entity, world.inOcs((entity as unknown as { normal: XYZ }).normal), world, options);
}

// Corner points of a face or a solid: each goes to its image, and the straight edges between them are measured.
function corners(points: readonly XYZ[], edges: readonly (readonly [number, number])[], frame: Frame, set: (images: [XYZ, XYZ, XYZ, XYZ]) => void): number {
  let worst = 0;
  for (const [i, j] of edges) worst = Math.max(worst, bend(frame, [points[i].x, points[i].y], [points[j].x, points[j].y]));
  set(points.map((p) => frame.xyz(p)) as [XYZ, XYZ, XYZ, XYZ]);
  return worst;
}

// An entity in its OCS, whose normal is ±Z: `frame` is the map there, `world` the map in the world (an insert's attributes).
function planar(entity: Entity, frame: Frame, world: Frame, options: ConvertOptions): number {
  if (entity instanceof Circle) return convertCircle(entity, frame);
  if (entity instanceof LwPolyline || entity instanceof Polyline2D) {
    const first = entity.vertices[0]?.location;
    const scale = first === undefined ? 1 : frame.local(first.x, first.y).scale;
    const worst = convertCorners(entity.vertices, entity instanceof LwPolyline ? entity.isClosed : entity.isClosed(), frame);
    if (entity instanceof LwPolyline) {
      entity.constantWidth *= scale;
    } else {
      entity.startWidth *= scale;
      entity.endWidth *= scale;
    }
    entity.thickness *= scale;
    return worst;
  }
  if (entity instanceof Solid) {
    const scale = frame.local(entity.firstCorner.x, entity.firstCorner.y).scale;
    entity.thickness *= scale;
    // A solid's corners run 1, 2, 4, 3 around its outline.
    return corners([entity.firstCorner, entity.secondCorner, entity.thirdCorner, entity.fourthCorner], [[0, 1], [1, 3], [3, 2], [2, 0]], frame, (c) => {
      [entity.firstCorner, entity.secondCorner, entity.thirdCorner, entity.fourthCorner] = c;
    });
  }
  if (entity instanceof TextEntity) return convertText(entity, frame);
  if (entity instanceof TableEntity) return convertTable(entity, frame, world);
  if (entity instanceof Insert) return convertInsert(entity, frame, world, options);
  if (entity instanceof Dimension) return convertDimension(entity, frame, world);
  if (entity instanceof Leader) return convertLeader(entity, frame);
  if (entity instanceof Tolerance) return convertTolerance(entity, frame);
  if (entity instanceof MLine) return convertMLine(entity, frame);
  if (entity instanceof Shape) return convertShape(entity, frame);
  if (entity instanceof UnderlayEntity) return convertUnderlay(entity, frame);
  if (entity instanceof Hatch) return convertHatch(entity, frame);
  return 0;
}

function convertCircle(entity: Circle, frame: Frame): number {
  const center: P = [entity.center.x, entity.center.y];
  const arc = entity instanceof Arc;
  const start = arc ? entity.startAngle : 0;
  const sweep = arc ? normalized(entity.endAngle - entity.startAngle) || TURN : TURN;
  const fitted = fitCircle(frame, center, entity.radius, start, sweep);
  const scale = frame.local(center[0], center[1]).scale;
  if (arc) {
    const from = endAngle(frame, center, entity.radius, entity.startAngle, fitted.center);
    const to = endAngle(frame, center, entity.radius, entity.endAngle, fitted.center);
    [entity.startAngle, entity.endAngle] = [from, to];
  }
  entity.center = new XYZ(fitted.center[0], fitted.center[1], entity.center.z);
  entity.radius = fitted.radius;
  entity.thickness *= scale;
  return fitted.deviation;
}

// ------------------------------------------------------------------------------------------------------- text and blocks

// Whether an alignment point holds a place (a left, baseline text ignores it, and a writer leaves it at the origin).
const aligned = (entity: TextEntity): boolean => entity.horizontalAlignment !== TextHorizontalAlignment.Left || entity.verticalAlignment !== TextVerticalAlignmentType.Baseline;

/** A text: its points to their images, its rotation by the map's, its height by its scale. It deviates by nothing. */
function convertText(entity: TextEntity, frame: Frame): number {
  const local = frame.local(entity.insertPoint.x, entity.insertPoint.y);
  const sameAsInsert = entity.alignmentPoint.x === entity.insertPoint.x && entity.alignmentPoint.y === entity.insertPoint.y;
  const alignment = aligned(entity) ? frame.xyz(entity.alignmentPoint) : null;
  entity.insertPoint = frame.xyz(entity.insertPoint);
  // A plain text ignores its alignment point; one that was left at the insertion point follows it.
  if (alignment !== null) entity.alignmentPoint = alignment;
  else if (sameAsInsert) entity.alignmentPoint = entity.insertPoint;
  entity.rotation += local.angle;
  // The height stays what it was: an annotation's size is not geometry, and 2.5 must not become 2.49998.
  entity.thickness *= local.scale;
  return 0;
}

// A multiline text: its insertion goes to its image, its direction by the map's rotation; its sizes stay.
function convertMText(entity: MText, frame: Frame): number {
  const local = frame.local(entity.insertPoint.x, entity.insertPoint.y);
  entity.insertPoint = frame.xyz(entity.insertPoint);
  const direction = entity.alignmentPoint;
  const rotation = direction.x === 0 && direction.y === 0 ? 0 : Math.atan2(direction.y, direction.x);
  entity.alignmentPoint = new XYZ(Math.cos(rotation + local.angle), Math.sin(rotation + local.angle), 0);
  if (entity.attachmentPoint < AttachmentPointType.TopLeft || entity.attachmentPoint > AttachmentPointType.BottomRight) {
    entity.attachmentPoint = AttachmentPointType.TopLeft;
  }
  return 0;
}

/**
 * An insert of a symbol: its point goes to its image and its rotation grows by the map's. Its scales stay exactly (a symbol's
 * size is not geometry, and a mirrored insert stays mirrored); the spacing of an array is a distance, and scales. Its
 * attributes are texts, kept rigid beside it. Its block is not converted here.
 *
 * Mercator's north arrow alone does not turn: it points at the grid's north, and after a conversion that is the new grid's.
 */
function convertInsert(entity: Insert, frame: Frame, world: Frame, options: ConvertOptions): number {
  const centre = options.convertedBlockCentre?.(entity) ?? null;
  if (centre !== null) return convertBlockInsert(entity, frame, world, centre);
  const rigid = rigidFor(entity, entity.insertPoint, world);
  const local = frame.local(entity.insertPoint.x, entity.insertPoint.y);
  entity.insertPoint = frame.xyz(entity.insertPoint);
  if (!isNorthArrow(entity)) entity.rotation += local.angle;
  entity.columnSpacing *= local.scale;
  entity.rowSpacing *= local.scale;
  // The attributes keep their place beside the insert: a survey point's label stays where it was drawn (surveying PRD D26).
  for (const attribute of entity.attributes) convertText(attribute, rigid.inOcs(attribute.normal));
  return 0;
}

// The world map made rigid at a point of an insert's OCS (x runs the other way for a normal along −Z): what its attributes follow.
function rigidFor(entity: Insert, at: XYZ, world: Frame): Frame {
  return world.rigidAt(entity.normal.z < 0 ? -at.x : at.x, at.y);
}

/**
 * An insert of a block that was converted (it holds a map in real coordinates): the block's content has gone through the
 * map, so the insert is I' = L(I(c)) ∘ I ∘ L(c)⁻¹ about the block's centre c, with L the map's local similarity: what
 * takes the converted content to the image of where I put the old one. The image of c goes where the map puts I(c), and an
 * insert that was the identity (a map inserted at the origin) stays exactly the identity. The remaining product of a
 * rotation, a non-uniform scale and a rotation is taken as its first and last angle added, which is exact for a uniform
 * scale and off by the scale's difference times the small angle for any other.
 */
function convertBlockInsert(entity: Insert, frame: Frame, world: Frame, centre: P): number {
  const base = entity.block?.blockEntity.basePoint ?? new XYZ(0, 0, 0);
  const [cos, sin] = [Math.cos(entity.rotation), Math.sin(entity.rotation)];
  const [ox, oy] = [entity.xScale * (centre[0] - base.x), entity.yScale * (centre[1] - base.y)];
  const inserted: P = [entity.insertPoint.x + cos * ox - sin * oy, entity.insertPoint.y + sin * ox + cos * oy];
  const content = world.local(centre[0], centre[1]);
  const placed = frame.local(inserted[0], inserted[1]);
  const ratio = placed.scale / content.scale;
  const mirrored = entity.xScale * entity.yScale < 0;
  const rotation = entity.rotation + (mirrored ? placed.angle + content.angle : placed.angle - content.angle);
  const [xScale, yScale] = [entity.xScale * ratio, entity.yScale * ratio];
  const centreImage = world.at(centre[0], centre[1]);
  const insertedImage = frame.at(inserted[0], inserted[1]);
  // The new insertion point puts the converted centre at the image of the old one: I'(c') = image(I(c)).
  const [vx, vy] = [base.x - centreImage[0], base.y - centreImage[1]];
  const [rx, ry] = [xScale * vx, yScale * vy];
  const rigid = rigidFor(entity, new XYZ(inserted[0], inserted[1], 0), world);
  entity.insertPoint = new XYZ(insertedImage[0] + Math.cos(rotation) * rx - Math.sin(rotation) * ry, insertedImage[1] + Math.sin(rotation) * rx + Math.cos(rotation) * ry, entity.insertPoint.z);
  entity.rotation = rotation;
  entity.xScale = xScale;
  entity.yScale = yScale;
  entity.columnSpacing *= ratio;
  entity.rowSpacing *= ratio;
  for (const attribute of entity.attributes) convertText(attribute, rigid.inOcs(attribute.normal));
  return 0;
}

// ---------------------------------------------------------------------------------------------- annotations and the rest

// A point a writer leaves at the origin when it has none (a dimension's clone point, a leader's block offset): not a place.
const set = (p: XYZ): boolean => p.x !== 0 || p.y !== 0;
const placeOf = (frame: Frame, p: XYZ): XYZ => (set(p) ? frame.xyz(p) : p);

// A vector turned by the map's rotation, its length kept: a direction that is not a unit (an MLINE's miter).
const rotatedOf = (v: XYZ, l: Local): XYZ => {
  const [x, y] = turned(v.x, v.y, { scale: 1, angle: l.angle });
  return new XYZ(x, y, v.z);
};

/**
 * A dimension: its definition points go to their images and its angles by the map's rotation; what it says does not
 * change. The stored measurement and its text, an override or not, stay exactly as they are: the geometry changes by parts
 * per million (grid to grid), and a surveyor's "12.345" must not become "12.3449" because the system changed. A reader
 * that measures again, as AutoCAD does when it regenerates, shows what the points give. The text's place and rotation
 * follow. A zero horizontal direction or text rotation stays zero: it means "by default", not an angle.
 */
function convertDimension(entity: Dimension, frame: Frame, world: Frame): number {
  const local = world.local(entity.definitionPoint.x, entity.definitionPoint.y);
  entity.definitionPoint = world.xyz(entity.definitionPoint);
  entity.textMiddlePoint = placeOf(frame, entity.textMiddlePoint);
  entity.insertionPoint = placeOf(frame, entity.insertionPoint);
  if (entity.horizontalDirection !== 0) entity.horizontalDirection += local.angle;
  if (entity.textRotation !== 0) entity.textRotation += local.angle;
  if (entity instanceof DimensionAligned) {
    entity.firstPoint = world.xyz(entity.firstPoint);
    entity.secondPoint = world.xyz(entity.secondPoint);
    if (entity.extLineRotation !== 0) entity.extLineRotation += local.angle;
    if (entity instanceof DimensionLinear) entity.rotation += local.angle;
  } else if (entity instanceof DimensionAngular2Line) {
    for (const member of ['angleVertex', 'dimensionArc', 'firstPoint', 'secondPoint'] as const) entity[member] = world.xyz(entity[member]);
  } else if (entity instanceof DimensionAngular3Pt) {
    for (const member of ['angleVertex', 'firstPoint', 'secondPoint'] as const) entity[member] = world.xyz(entity[member]);
  } else if (entity instanceof DimensionArc) {
    for (const member of ['center', 'firstPoint', 'secondPoint'] as const) entity[member] = world.xyz(entity[member]);
    entity.leaderPoint1 = placeOf(world, entity.leaderPoint1);
    entity.leaderPoint2 = placeOf(world, entity.leaderPoint2);
    entity.startAngle += local.angle;
    entity.endAngle += local.angle;
  } else if (entity instanceof DimensionOrdinate) {
    entity.featureLocation = world.xyz(entity.featureLocation);
    entity.leaderEndpoint = world.xyz(entity.leaderEndpoint);
  } else if ('angleVertex' in entity) {
    // A diameter's or a radius's far point; its leader length is a length the way a measurement is, and stays.
    (entity as { angleVertex: XYZ }).angleVertex = world.xyz((entity as { angleVertex: XYZ }).angleVertex);
  }
  return 0;
}

/** A leader: its vertices go to their images, its offsets and direction by the map's rotation and scale where it starts. */
function convertLeader(entity: Leader, frame: Frame): number {
  const first = entity.vertices[0];
  const local = first === undefined ? { scale: 1, angle: 0 } : frame.local(first.x, first.y);
  entity.vertices = entity.vertices.map((v) => frame.xyz(v));
  entity.annotationOffset = vectorOf(entity.annotationOffset, local);
  entity.blockOffset = vectorOf(entity.blockOffset, local);
  entity.horizontalDirection = directionOf(entity.horizontalDirection, local);
  return 0;
}

/** A feature control frame: its insertion point to its image, its direction by the map's rotation. */
function convertTolerance(entity: Tolerance, frame: Frame): number {
  const local = frame.local(entity.insertionPoint.x, entity.insertionPoint.y);
  entity.insertionPoint = frame.xyz(entity.insertionPoint);
  entity.direction = directionOf(entity.direction, local);
  return 0;
}

/**
 * A multiline: its start and vertices to their images, its directions and miters by the map's rotation, its width and
 * the offsets of its elements by the map's scale. The deviation is how far its straight segments bend.
 */
function convertMLine(entity: MLine, frame: Frame): number {
  const local = frame.local(entity.startPoint.x, entity.startPoint.y);
  let worst = 0;
  for (let i = 0; i + 1 < entity.vertices.length; i++) {
    const [a, b] = [entity.vertices[i].position, entity.vertices[i + 1].position];
    worst = Math.max(worst, bend(frame, [a.x, a.y], [b.x, b.y]));
  }
  entity.startPoint = frame.xyz(entity.startPoint);
  // The scale factor stays (a 1 stays 1); the element offsets, which it multiplies, carry the map's scale, so the picture is right.
  for (const vertex of entity.vertices) {
    vertex.position = frame.xyz(vertex.position);
    vertex.direction = directionOf(vertex.direction, local);
    vertex.miter = rotatedOf(vertex.miter, local);
    for (const segment of vertex.segments) {
      segment.parameters = segment.parameters.map((p) => p * local.scale);
      segment.areaFillParameters = segment.areaFillParameters.map((p) => p * local.scale);
    }
  }
  return worst;
}

/** A subdivision mesh: its vertices to their images. */
function convertMesh(entity: Mesh, frame: Frame): number {
  let worst = 0;
  for (const edge of entity.edges) {
    const [a, b] = [entity.vertices[edge.start], entity.vertices[edge.end]];
    if (a !== undefined && b !== undefined) worst = Math.max(worst, bend(frame, [a.x, a.y], [b.x, b.y]));
  }
  entity.vertices = entity.vertices.map((v) => frame.xyz(v));
  return worst;
}

/**
 * A raster image or a wipeout: its insertion point goes to its image and its U and V vectors (one pixel's step, in
 * drawing units) by the map's rotation and scale there. Its size in pixels and its clip boundary, which is in pixels, stay.
 */
function convertImage(entity: CadWipeoutBase, frame: Frame): number {
  const local = frame.local(entity.insertPoint.x, entity.insertPoint.y);
  entity.insertPoint = frame.xyz(entity.insertPoint);
  entity.uVector = vectorOf(entity.uVector, local);
  entity.vVector = vectorOf(entity.vVector, local);
  return 0;
}

/** A shape (an entity of an SHX file): its point, its rotation by the map's, its size by its scale. */
function convertShape(entity: Shape, frame: Frame): number {
  const local = frame.local(entity.insertionPoint.x, entity.insertionPoint.y);
  entity.insertionPoint = frame.xyz(entity.insertionPoint);
  entity.rotation += local.angle;
  entity.thickness *= local.scale;
  return 0;
}

/** An underlay (a PDF, a DWF, a DGN): placed as an insert is. Its clip boundary is in the underlay's own space and stays. */
function convertUnderlay(entity: UnderlayEntity, frame: Frame): number {
  const local = frame.local(entity.insertPoint.x, entity.insertPoint.y);
  entity.insertPoint = frame.xyz(entity.insertPoint);
  entity.rotation += local.angle;
  return 0;
}

/**
 * A table: its insertion point goes to its image, its rotation and direction by the map's rotation. Its rows, columns and
 * cells are measures of the table itself and stay, as the text in it stays.
 */
function convertTable(entity: TableEntity, frame: Frame, world: Frame): number {
  const local = frame.local(entity.insertPoint.x, entity.insertPoint.y);
  entity.insertPoint = frame.xyz(entity.insertPoint);
  entity.rotation += local.angle;
  if (set(entity.horizontalDirection)) entity.horizontalDirection = directionOf(entity.horizontalDirection, local);
  void world;
  return 0;
}

/**
 * A multileader: the places of its content, its leader lines and their roots go to their images, its directions by the map's
 * rotation. Its sizes and its `transformationMatrix`, which Mercator does not read, stay as they are.
 */
function convertMultiLeader(entity: MultiLeader, frame: Frame): number {
  const data = entity.contextData;
  const local = frame.local(data.basePoint.x, data.basePoint.y);
  for (const member of ['basePoint', 'contentBasePoint', 'textLocation', 'blockContentLocation'] as const) data[member] = placeOf(frame, data[member]);
  for (const member of ['baseDirection', 'baseVertical', 'direction'] as const) data[member] = directionOf(data[member], local);
  // The angle of the text and of a block content turns with the map as the directions do (annotation PRD D29).
  data.textRotation = data.textRotation + local.angle;
  data.blockContentRotation = data.blockContentRotation + local.angle;
  entity.blockContentRotation = entity.blockContentRotation + local.angle;
  for (const root of data.leaderRoots) {
    root.connectionPoint = placeOf(frame, root.connectionPoint);
    root.direction = directionOf(root.direction, local);
    for (const line of root.lines) line.points = line.points.map((p) => frame.xyz(p));
    for (const pair of root.breakStartEndPointsPairs) {
      pair.startPoint = frame.xyz(pair.startPoint);
      pair.endPoint = frame.xyz(pair.endPoint);
    }
  }
  return 0;
}

// ---------------------------------------------------------------------------------------------------------------- hatch

/**
 * A hatch: its boundary's edges are converted as the entities they are (an edge's arc stays an arc, its polyline's
 * bulges are refitted), its seed points go to their images, and its pattern is turned and scaled by the map where the
 * hatch starts. The pattern keeps its origin: it is anchored to the OCS origin, which the map need not cover, and a
 * pattern is the same wherever it starts. Returns the largest deviation of the boundary.
 */
function convertHatch(entity: Hatch, frame: Frame): number {
  const first = entity.paths[0]?.edges[0];
  const anchor = entity.seedPoints[0] ?? (first instanceof HatchLineEdge ? first.start : first instanceof HatchArcEdge || first instanceof HatchEllipseEdge ? first.center : first instanceof HatchPolylineEdge ? first.vertices[0] : null);
  const local = anchor === null || anchor === undefined ? { scale: 1, angle: 0 } : frame.local(anchor.x, anchor.y);
  let worst = 0;
  for (const path of entity.paths) {
    for (const edge of path.edges) {
      if (edge instanceof HatchLineEdge) {
        worst = Math.max(worst, bend(frame, [edge.start.x, edge.start.y], [edge.end.x, edge.end.y]));
        edge.start = frame.xy(edge.start);
        edge.end = frame.xy(edge.end);
      } else if (edge instanceof HatchArcEdge) {
        worst = Math.max(worst, convertHatchArc(edge, frame));
      } else if (edge instanceof HatchEllipseEdge) {
        const at = frame.local(edge.center.x, edge.center.y);
        const major = vectorOf(new XYZ(edge.majorAxisEndPoint.x, edge.majorAxisEndPoint.y, 0), at);
        edge.center = frame.xy(edge.center);
        edge.majorAxisEndPoint = new XY(major.x, major.y);
      } else if (edge instanceof HatchPolylineEdge) {
        worst = Math.max(worst, convertHatchPolyline(edge, frame));
      } else if (edge instanceof HatchSplineEdge) {
        const old = edge.controlPoints.map((p): P => [p.x, p.y]);
        const images = edge.controlPoints.map((p) => frame.xyz(p));
        worst = Math.max(worst, splineDeviation(frame, edge.degree, edge.knots, old, images.map((p): P => [p.x, p.y]), []));
        edge.controlPoints = images;
        edge.fitPoints = edge.fitPoints.map((p) => frame.xy(p));
        const [start, end] = [directionOf(new XYZ(edge.startTangent.x, edge.startTangent.y, 0), local), directionOf(new XYZ(edge.endTangent.x, edge.endTangent.y, 0), local)];
        edge.startTangent = new XY(start.x, start.y);
        edge.endTangent = new XY(end.x, end.y);
      }
    }
  }
  entity.seedPoints = entity.seedPoints.map((p) => frame.xy(p));
  for (const line of entity.pattern.lines) {
    line.angle += local.angle;
    // A pattern is a tiling, not geometry: its spacing, dashes and scale stay (a 1 stays 1) and it only turns, so it looks the same.
    const rigid = { scale: 1, angle: local.angle };
    const [bx, by] = turned(line.basePoint.x, line.basePoint.y, rigid);
    line.basePoint = new XY(bx, by);
    const [ox, oy] = turned(line.offset.x, line.offset.y, rigid);
    line.offset = new XY(ox, oy);
  }
  entity.patternAngle += local.angle;
  return worst;
}

// A boundary arc: a clockwise edge keeps its angles negated, so its true angles are read first, and written the same way.
function convertHatchArc(edge: HatchArcEdge, frame: Frame): number {
  const ccw = edge.counterClockWise;
  const [from, to] = [ccw ? edge.startAngle : -edge.startAngle, ccw ? edge.endAngle : -edge.endAngle];
  const center: P = [edge.center.x, edge.center.y];
  const sweep = ccw ? normalized(to - from) || TURN : -(normalized(from - to) || TURN);
  const fitted = fitCircle(frame, center, edge.radius, from, sweep);
  const [start, end] = [endAngle(frame, center, edge.radius, from, fitted.center), endAngle(frame, center, edge.radius, to, fitted.center)];
  edge.center = new XY(fitted.center[0], fitted.center[1]);
  edge.radius = fitted.radius;
  edge.startAngle = ccw ? normalized(start) : normalized(-start);
  edge.endAngle = ccw ? normalized(end) : normalized(-end);
  return fitted.deviation;
}

// A boundary polyline: its vertices are (x, y, bulge).
function convertHatchPolyline(edge: HatchPolylineEdge, frame: Frame): number {
  const olds = edge.vertices.map((v): P => [v.x, v.y]);
  const images = olds.map((p) => frame.at(p[0], p[1]));
  const count = edge.isClosed ? olds.length : olds.length - 1;
  let worst = 0;
  const bulges = edge.vertices.map((v) => v.z);
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % olds.length;
    const fitted = fitSegment(frame, olds[i], olds[j], edge.vertices[i].z, images[i], images[j]);
    bulges[i] = fitted.bulge;
    worst = Math.max(worst, fitted.deviation);
  }
  edge.vertices = images.map((p, i) => new XYZ(p[0], p[1], bulges[i]));
  return worst;
}
