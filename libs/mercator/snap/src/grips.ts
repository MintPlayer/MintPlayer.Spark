import {
  Arc,
  AttributeFlags,
  Circle,
  Dimension,
  Ellipse,
  Face3D,
  faceCorners,
  Insert,
  isSurveyPoint,
  Leader,
  labelAnchor,
  LayerFlags,
  Line,
  LwPolyline,
  moveLabel,
  MText,
  MultiLeader,
  Point,
  pointLabelOf,
  Polyline2D,
  PdfUnderlay,
  Polyline3D,
  RasterImage,
  setFaceCorners,
  Spline,
  TextEntity,
  Viewport,
  TextHorizontalAlignment,
  TextVerticalAlignmentType,
  TransformRefused,
  transformEntity,
  translation,
  XY,
  XYZ,
  type AttributeEntity,
  type Entity,
} from '@mintplayer/mercator-cad';
import { arcThrough, bulgeOf, ccwSweep, distance, GEOMETRY_TOLERANCE, type Vec2 } from '@mintplayer/mercator-core';
import { dimensionGripEdit, dimensionGrips } from './dimension-edit';
import { leaderGripEdit, leaderGrips } from './leader-edit';
import { frameOf, imageFrame, viewportFrame } from './frames';
import { resizeView } from './view-plans';

// Grips (docs/mercator_PRD.md §5.38, M6): the handles a selected entity shows, as AutoCAD's per type, and what
// dragging one does (STRETCH). The worker holds the entities, so it answers from them; this is the pure part.

/** AutoCAD's GRIPOBJLIMIT: a selection of more entities than this shows no grips. */
export const GRIP_OBJECT_LIMIT = 100;

export type GripKind = 'end' | 'mid' | 'center' | 'quadrant' | 'vertex' | 'insert' | 'alignment' | 'point' | 'fit' | 'control' | 'axis' | 'label' | 'corner';

/** A grip: its kind, its number among the entity's grips of that kind, and where it is in world coordinates. */
export interface Grip {
  readonly kind: GripKind;
  readonly index: number;
  readonly at: Vec2;
}

const isPlan = (normal: XYZ): boolean => Math.abs(normal.x) < 1e-9 && Math.abs(normal.y) < 1e-9 && normal.z !== 0;

// An entity in its OCS, whose normal is ±Z: the OCS x axis runs the other way for −Z, so the same flip maps both ways.
const flipOf = (normal: XYZ): number => (normal.z < 0 ? -1 : 1);

/** A grip dragged to a point: what a grip edit takes, the grip found by where it was. */
export interface GripMove {
  readonly handle: string;
  readonly at: Vec2;
  readonly to: Vec2;
  /** Alt was held (§5.42): a linked vertex is detached and moves alone, instead of moving its node with the others. */
  readonly detach?: true;
  /** The corner's new height (docs/mercator_leftovers_PRD.md D30), null for none; absent where it keeps the one it has. */
  readonly height?: number | null;
}

/** The corner a grip is of (`vertexSlots`), which has a height of its own: a line's end, a polyline's vertex or a 3D face's corner. Null for any other. */
export const gripCorner = (entity: Entity, g: Grip): number | null =>
  (entity instanceof Line && g.kind === 'end') || ((entity instanceof LwPolyline || entity instanceof Polyline3D || entity instanceof Face3D) && g.kind === 'vertex') ? g.index : null;

const grip = (kind: GripKind, index: number, at: Vec2): Grip => ({ kind, index, at });

/** The point at an angle on a circle in its OCS, as a world point. */
const onCircle = (centre: Vec2, radius: number, angle: number, flip: number): Vec2 => [flip * (centre[0] + radius * Math.cos(angle)), centre[1] + radius * Math.sin(angle)];

// The midpoint of the segment from a to b with a bulge: on the arc when it has one (to the right of a→b for a positive
// bulge, as DXF draws it).
function segmentMidpoint(a: Vec2, b: Vec2, bulge: number): Vec2 {
  const mid: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  if (bulge === 0) return mid;
  const chord = distance(a, b);
  if (chord === 0) return mid;
  const sagitta = (bulge * chord) / 2;
  return [mid[0] + ((b[1] - a[1]) / chord) * sagitta, mid[1] - ((b[0] - a[0]) / chord) * sagitta];
}

const arcMiddle = (arc: Arc): number => arc.startAngle + ccwSweep(arc.startAngle, arc.endAngle) / 2;

const hasAlignmentPoint = (text: TextEntity): boolean =>
  text.horizontalAlignment !== TextHorizontalAlignment.Left || text.verticalAlignment !== TextVerticalAlignmentType.Baseline;

/**
 * The grips of an entity, in world coordinates (§5.38): a line's ends and midpoint; an arc's ends, midpoint and centre;
 * a circle's centre and quadrants; an ellipse's centre and axis ends; a polyline's vertices and, for a lightweight one,
 * each segment's midpoint; a 3D face's corners; a spline's fit points, else its control points; the insertion point of a text, an mtext or
 * an insert (and a text's alignment point); a point; each label of a survey point that shows (surveying PRD D7). Anything
 * else, a hatch among it, has none.
 */
export function entityGrips(entity: Entity): Grip[] {
  if (entity instanceof Line) {
    return [grip('end', 0, [entity.startPoint.x, entity.startPoint.y]), grip('end', 1, [entity.endPoint.x, entity.endPoint.y]), grip('mid', 0, [(entity.startPoint.x + entity.endPoint.x) / 2, (entity.startPoint.y + entity.endPoint.y) / 2])];
  }
  if (entity instanceof Point) return [grip('point', 0, [entity.location.x, entity.location.y])];
  if (entity instanceof Ellipse) {
    const { center, majorAxisEndPoint: major } = entity;
    const minor: Vec2 = [-major.y * entity.radiusRatio, major.x * entity.radiusRatio];
    return [
      grip('center', 0, [center.x, center.y]),
      grip('axis', 0, [center.x + major.x, center.y + major.y]),
      grip('axis', 1, [center.x + minor[0], center.y + minor[1]]),
      grip('axis', 2, [center.x - major.x, center.y - major.y]),
      grip('axis', 3, [center.x - minor[0], center.y - minor[1]]),
    ];
  }
  if (entity instanceof Spline) {
    const fit = entity.fitPoints.length > 0;
    return (fit ? entity.fitPoints : entity.controlPoints).map((p, i) => grip(fit ? 'fit' : 'control', i, [p.x, p.y]));
  }
  if (entity instanceof MText) return [grip('insert', 0, [entity.insertPoint.x, entity.insertPoint.y])];
  // A dimension: its text, its line and its definition points (annotation PRD D5); the worker builds its block again after.
  if (entity instanceof Dimension) return dimensionGrips(entity);
  // A leader: the tip of each line and the content (annotation PRD D29, M12); drawn from its own geometry, so nothing is built again.
  if (entity instanceof MultiLeader || entity instanceof Leader) return leaderGrips(entity);
  // A viewport, an image and an underlay's clip: the corners and the centre (annotation PRD F1).
  if (entity instanceof Viewport || entity instanceof RasterImage || entity instanceof PdfUnderlay) {
    const frame = frameOf(entity);
    if (entity instanceof PdfUnderlay) return [grip('insert', 0, [entity.insertPoint.x, entity.insertPoint.y]), ...(frame === null ? [] : [...frame.corners.map((corner, i) => grip('corner', i, corner)), grip('center', 0, frame.center)])];
    return frame === null ? [] : [...frame.corners.map((corner, i) => grip('corner', i, corner)), grip('center', 0, frame.center)];
  }
  if (entity instanceof Polyline3D) return entity.vertices.map((v, i) => grip('vertex', i, [v.location.x, v.location.y]));
  if (entity instanceof Face3D) return faceCorners(entity).map(({ x, y }, i) => grip('vertex', i, [x, y]));
  if (!('normal' in entity) || !isPlan((entity as unknown as { normal: XYZ }).normal)) return [];
  const flip = flipOf((entity as unknown as { normal: XYZ }).normal);
  if (entity instanceof Arc) {
    const centre: Vec2 = [entity.center.x, entity.center.y];
    return [
      grip('end', 0, onCircle(centre, entity.radius, entity.startAngle, flip)),
      grip('end', 1, onCircle(centre, entity.radius, entity.endAngle, flip)),
      grip('mid', 0, onCircle(centre, entity.radius, arcMiddle(entity), flip)),
      grip('center', 0, [flip * centre[0], centre[1]]),
    ];
  }
  if (entity instanceof Circle) {
    const centre: Vec2 = [entity.center.x, entity.center.y];
    return [grip('center', 0, [flip * centre[0], centre[1]]), ...[0, 1, 2, 3].map((q) => grip('quadrant', q, onCircle(centre, entity.radius, (q * Math.PI) / 2, flip)))];
  }
  if (entity instanceof LwPolyline) {
    const vertices = entity.vertices;
    const grips = vertices.map((v, i) => grip('vertex', i, [flip * v.location.x, v.location.y]));
    const segments = entity.isClosed ? vertices.length : vertices.length - 1;
    for (let i = 0; i < segments; i++) {
      const a = vertices[i];
      const b = vertices[(i + 1) % vertices.length];
      const mid = segmentMidpoint([a.location.x, a.location.y], [b.location.x, b.location.y], a.bulge);
      grips.push(grip('mid', i, [flip * mid[0], mid[1]]));
    }
    return grips;
  }
  if (entity instanceof Polyline2D) return entity.vertices.map((v, i) => grip('vertex', i, [flip * v.location.x, v.location.y]));
  if (entity instanceof TextEntity) {
    const grips = [grip('insert', 0, [flip * entity.insertPoint.x, entity.insertPoint.y])];
    if (hasAlignmentPoint(entity)) grips.push(grip('alignment', 0, [flip * entity.alignmentPoint.x, entity.alignmentPoint.y]));
    return grips;
  }
  if (entity instanceof Insert) return [grip('insert', 0, [flip * entity.insertPoint.x, entity.insertPoint.y]), ...labelGrips(entity)];
  return [];
}

// The labels of a survey point that show, and the attributes of any other insert, by their place in the insert's attributes: one
// moves alone, where the insert takes them along. An attribute whose position is locked has none (annotation PRD F1).
function labelGrips(insert: Insert): Grip[] {
  if (!isSurveyPoint(insert)) return insert.attributes.flatMap((attribute, i) => (labelShows(attribute) && !attribute.isLocked ? [grip('label', i, labelAnchor(attribute))] : []));
  return insert.attributes.flatMap((label, i) => (pointLabelOf(label.tagName) !== null && labelShows(label) ? [grip('label', i, labelAnchor(label))] : []));
}

/** Whether a label draws: it holds a text, it is not hidden, and its layer shows. */
export const labelShows = (label: AttributeEntity): boolean =>
  label.value !== '' && !label.isInvisible && (label.flags & AttributeFlags.Hidden) === 0 && (label.layer === null || (label.layer.isOn && (label.layer.layerFlags & LayerFlags.Frozen) === 0));

/** The grip of an entity at a point (what the page sends back), or null. */
export function findGrip(entity: Entity, at: Vec2): Grip | null {
  return entityGrips(entity).find((g) => Math.abs(g.at[0] - at[0]) <= GEOMETRY_TOLERANCE && Math.abs(g.at[1] - at[1]) <= GEOMETRY_TOLERANCE) ?? null;
}

// The whole entity moved: the transform's own rules keep what travels with it (an insert's attributes) with it.
function moveBy(entity: Entity, dx: number, dy: number): boolean {
  try {
    transformEntity(entity, translation(dx, dy));
    return true;
  } catch (error) {
    if (error instanceof TransformRefused) return false;
    throw error;
  }
}

/**
 * Drags a grip to a point, in place (§5.38, STRETCH): a line's end moves, its midpoint moves the whole line; an arc's end
 * moves along the new arc through the other end and the midpoint, its midpoint bends it through the new point, its
 * centre moves it; a circle's quadrant sets the radius; a polyline's vertex moves, a straight segment's midpoint moves
 * the segment, an arc segment's sets the bulge; a text, an insert and a point move. False, and the entity as it was,
 * when the grip does nothing there (three points on a line, a radius of 0, an entity without grips). Give it a copy
 * (`PartialDocument.detached`), not a document's own entity.
 */
export function gripEdit(entity: Entity, g: Grip, to: Vec2): boolean {
  const dx = to[0] - g.at[0];
  const dy = to[1] - g.at[1];
  if (entity instanceof Line) {
    if (g.kind === 'mid') return moveBy(entity, dx, dy);
    if (g.kind !== 'end') return false;
    const end = g.index === 0 ? entity.startPoint : entity.endPoint;
    const moved = new XYZ(to[0], to[1], end.z);
    if (g.index === 0) entity.startPoint = moved;
    else entity.endPoint = moved;
    return true;
  }
  if (entity instanceof Point) return g.kind === 'point' && moveBy(entity, dx, dy);
  if (entity instanceof Ellipse) return ellipse(entity, g, to, dx, dy);
  if (entity instanceof Spline) {
    const points = g.kind === 'fit' ? entity.fitPoints : g.kind === 'control' ? entity.controlPoints : null;
    const old = points?.[g.index];
    if (points === null || old === undefined) return false;
    points[g.index] = new XYZ(to[0], to[1], old.z);
    return true;
  }
  if (entity instanceof MText) return g.kind === 'insert' && moveBy(entity, dx, dy);
  if (entity instanceof Dimension) return dimensionGripEdit(entity, g, to);
  if (entity instanceof MultiLeader || entity instanceof Leader) return leaderGripEdit(entity, g, to);
  if (entity instanceof Viewport) return viewportGrip(entity, g, to, dx, dy);
  if (entity instanceof RasterImage) return imageGrip(entity, g, to, dx, dy);
  if (entity instanceof PdfUnderlay) return underlayGrip(entity, g, to, dx, dy);
  if (entity instanceof Polyline3D) {
    const vertex = g.kind === 'vertex' ? entity.vertices[g.index] : undefined;
    if (vertex === undefined) return false;
    vertex.location = new XYZ(to[0], to[1], vertex.location.z);
    return true;
  }
  if (entity instanceof Face3D) {
    const corners = faceCorners(entity);
    if (g.kind !== 'vertex' || corners[g.index] === undefined) return false;
    corners[g.index] = new XYZ(to[0], to[1], corners[g.index].z);
    setFaceCorners(entity, corners);
    return true;
  }
  if (!('normal' in entity) || !isPlan((entity as unknown as { normal: XYZ }).normal)) return false;
  const flip = flipOf((entity as unknown as { normal: XYZ }).normal);
  const p: Vec2 = [flip * to[0], to[1]];
  if (entity instanceof Arc) return arc(entity, g, p, dx, dy);
  if (entity instanceof Circle) {
    if (g.kind === 'center') return moveBy(entity, dx, dy);
    if (g.kind !== 'quadrant') return false;
    const radius = distance([entity.center.x, entity.center.y], p);
    if (!(radius > GEOMETRY_TOLERANCE)) return false;
    entity.radius = radius;
    return true;
  }
  if (entity instanceof LwPolyline) return lwPolyline(entity, g, p, dx, dy);
  if (entity instanceof Polyline2D) {
    const vertex = g.kind === 'vertex' ? entity.vertices[g.index] : undefined;
    if (vertex === undefined) return false;
    vertex.location = new XYZ(p[0], p[1], vertex.location.z);
    return true;
  }
  if (entity instanceof TextEntity) return (g.kind === 'insert' || g.kind === 'alignment') && moveBy(entity, dx, dy);
  if (entity instanceof Insert) {
    const label = g.kind === 'label' ? entity.attributes[g.index] : undefined;
    if (label === undefined) return g.kind === 'insert' && moveBy(entity, dx, dy);
    moveLabel(label, dx, dy);
    return true;
  }
  return false;
}

// A viewport: the centre moves its frame on the sheet; a corner drags that corner, the opposite one staying. The view keeps its
// scale, so a taller frame shows more of the model, and the model's centre stays.
function viewportGrip(viewport: Viewport, g: Grip, to: Vec2, dx: number, dy: number): boolean {
  const frame = viewportFrame(viewport);
  if (frame === null) return false;
  if (g.kind === 'center') {
    viewport.center = new XYZ(viewport.center.x + dx, viewport.center.y + dy, viewport.center.z);
    return true;
  }
  if (g.kind !== 'corner') return false;
  const opposite = frame.corners[(g.index + 2) % 4];
  const [width, height] = [Math.abs(to[0] - opposite[0]), Math.abs(to[1] - opposite[1])];
  if (!(width > GEOMETRY_TOLERANCE) || !(height > GEOMETRY_TOLERANCE)) return false;
  // The scale stays and the model under the opposite corner stays: the frame shows more or less, never another scale (D9).
  return resizeView(viewport, [Math.min(to[0], opposite[0]), Math.min(to[1], opposite[1]), Math.max(to[0], opposite[0]), Math.max(to[1], opposite[1])], opposite);
}

// An underlay: the insertion point and the centre move it; a corner scales it about the opposite corner, its turn staying.
function underlayGrip(underlay: PdfUnderlay, g: Grip, to: Vec2, dx: number, dy: number): boolean {
  if (g.kind === 'insert' || g.kind === 'center') {
    underlay.insertPoint = new XYZ(underlay.insertPoint.x + dx, underlay.insertPoint.y + dy, underlay.insertPoint.z);
    return true;
  }
  const frame = frameOf(underlay);
  if (g.kind !== 'corner' || frame === null) return false;
  const opposite = frame.corners[(g.index + 2) % 4];
  const before = distance(frame.corners[g.index], opposite);
  const k = before > 0 ? distance(to, opposite) / before : 0;
  if (!(k > GEOMETRY_TOLERANCE)) return false;
  [underlay.xScale, underlay.yScale, underlay.zScale] = [underlay.xScale * k, underlay.yScale * k, underlay.zScale * k];
  underlay.insertPoint = new XYZ(opposite[0] + k * (underlay.insertPoint.x - opposite[0]), opposite[1] + k * (underlay.insertPoint.y - opposite[1]), underlay.insertPoint.z);
  return true;
}

// An image: the centre moves it; a corner resizes it about the opposite corner, its pixels staying square.
function imageGrip(image: RasterImage, g: Grip, to: Vec2, dx: number, dy: number): boolean {
  const frame = imageFrame(image);
  if (frame === null) return false;
  if (g.kind === 'center') {
    image.insertPoint = new XYZ(image.insertPoint.x + dx, image.insertPoint.y + dy, image.insertPoint.z);
    return true;
  }
  if (g.kind !== 'corner') return false;
  const opposite = frame.corners[(g.index + 2) % 4];
  const corner = frame.corners[g.index];
  const before = distance(corner, opposite);
  const k = before > 0 ? distance(to, opposite) / before : 0;
  if (!(k > GEOMETRY_TOLERANCE)) return false;
  image.uVector = new XYZ(image.uVector.x * k, image.uVector.y * k, image.uVector.z * k);
  image.vVector = new XYZ(image.vVector.x * k, image.vVector.y * k, image.vVector.z * k);
  image.insertPoint = new XYZ(opposite[0] + k * (image.insertPoint.x - opposite[0]), opposite[1] + k * (image.insertPoint.y - opposite[1]), image.insertPoint.z);
  return true;
}

// An ellipse: the centre moves it; a major axis end sets the major radius and direction, the ratio kept; a minor axis
// end sets the ratio.
function ellipse(entity: Ellipse, g: Grip, to: Vec2, dx: number, dy: number): boolean {
  if (g.kind === 'center') return moveBy(entity, dx, dy);
  if (g.kind !== 'axis') return false;
  const { center, majorAxisEndPoint: major } = entity;
  const from: Vec2 = [to[0] - center.x, to[1] - center.y];
  if (g.index === 0 || g.index === 2) {
    const sign = g.index === 0 ? 1 : -1;
    if (!(Math.hypot(from[0], from[1]) > GEOMETRY_TOLERANCE)) return false;
    entity.majorAxisEndPoint = new XYZ(sign * from[0], sign * from[1], major.z);
    return true;
  }
  const length = Math.hypot(major.x, major.y);
  if (!(length > 0)) return false;
  // The minor axis runs along the major turned a quarter.
  const along = (from[0] * -major.y + from[1] * major.x) / length;
  const ratio = ((g.index === 1 ? 1 : -1) * along) / length;
  if (!(ratio > GEOMETRY_TOLERANCE)) return false;
  entity.radiusRatio = ratio;
  return true;
}

// An arc: its ends and midpoint are three points of the new arc through the two that stay; the centre moves it.
function arc(entity: Arc, g: Grip, p: Vec2, dx: number, dy: number): boolean {
  if (g.kind === 'center') return moveBy(entity, dx, dy);
  const centre: Vec2 = [entity.center.x, entity.center.y];
  const start = onCircle(centre, entity.radius, entity.startAngle, 1);
  const end = onCircle(centre, entity.radius, entity.endAngle, 1);
  const mid = onCircle(centre, entity.radius, arcMiddle(entity), 1);
  let through: ReturnType<typeof arcThrough> = null;
  if (g.kind === 'end' && g.index === 0) through = arcThrough(p, mid, end);
  else if (g.kind === 'end' && g.index === 1) through = arcThrough(start, mid, p);
  else if (g.kind === 'mid') through = arcThrough(start, p, end);
  else return false;
  if (through === null || !(through.radius > GEOMETRY_TOLERANCE)) return false;
  entity.center = new XYZ(through.center[0], through.center[1], entity.center.z);
  entity.radius = through.radius;
  entity.startAngle = through.start;
  entity.endAngle = through.end;
  return true;
}

// A lightweight polyline: a vertex moves; a straight segment's midpoint moves both its ends; an arc segment's midpoint
// sets the bulge so the arc passes through the point (a point on the chord straightens it).
function lwPolyline(entity: LwPolyline, g: Grip, p: Vec2, dx: number, dy: number): boolean {
  const vertices = entity.vertices;
  if (g.kind === 'vertex') {
    const vertex = vertices[g.index];
    if (vertex === undefined) return false;
    vertex.location = new XY(p[0], p[1]);
    return true;
  }
  if (g.kind !== 'mid') return false;
  const a = vertices[g.index];
  const b = vertices[(g.index + 1) % vertices.length];
  if (a === undefined || b === undefined) return false;
  if (a.bulge === 0) {
    // The grip's displacement, in the OCS (its x runs the other way for a normal facing down).
    const flip = flipOf(entity.normal);
    for (const vertex of a === b ? [a] : [a, b]) vertex.location = new XY(vertex.location.x + flip * dx, vertex.location.y + dy);
    return true;
  }
  const through = arcThrough([a.location.x, a.location.y], p, [b.location.x, b.location.y]);
  a.bulge = through === null ? 0 : bulgeOf(ccwSweep(through.start, through.end), through.ccw);
  return true;
}

