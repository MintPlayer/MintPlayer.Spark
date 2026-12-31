import { Ellipse, Ray, Spline, XLine } from './generated/entities/curves';
import { Entity } from './generated/entities/entity';
import { AttachmentPointType, TextHorizontalAlignment, TextVerticalAlignmentType } from './generated/entities/entityenums';
import { Hatch, HatchArcEdge, HatchEllipseEdge, HatchLineEdge, HatchPolylineEdge, HatchSplineEdge } from './generated/entities/hatch';
import { Insert } from './generated/entities/insert';
import { Arc, Circle, Line, Point } from './generated/entities/line';
import { LwPolyline } from './generated/entities/lwpolyline';
import { PolyfaceMesh, Polyline, Polyline2D, Polyline3D, PolygonMesh } from './generated/entities/polyline';
import { Face3D, Solid } from './generated/entities/solid';
import { MText, TextEntity } from './generated/entities/text';
import { XY, XYZ } from './generated/math/points';
import type { Draft } from './edits';
import { isAnnotation, transformDimension, transformLeader, transformMultiLeader } from './transform-annotation';
import { Dimension } from './generated/entities/dimension';
import { Leader } from './generated/entities/leader';
import { transformTracks } from './animation-tracks';
import { MultiLeader } from './generated/entities/multileader';
import { PcbBoardSignal, PcbBoardSymbol, PcbInstrument, PcbJunction, PcbLabel, PcbNoConnect, PcbPad, PcbPin, PcbSheetSymbol, PcbVia } from './generated/pcb/pcbentities';

// Transforms (PRD §5.37, M5b): MOVE, COPY, ROTATE, SCALE and MIRROR change entities by a similarity, in world
// coordinates or in their OCS.

/**
 * A 2D similarity, as the renderer's matrix: x' = a·x + c·y + e, y' = b·x + d·y + f. A move, a rotation, a uniform
 * scale, a mirror, or a product of them.
 */
export type Similarity = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

/** A similarity's linear part: its scale, the angle it turns +x to, and whether it mirrors. */
export interface SimilarityParts {
  readonly scale: number;
  readonly angle: number;
  readonly mirrored: boolean;
}

type P2 = readonly [number, number];

/** The move by (dx, dy). */
export const translation = (dx: number, dy: number): Similarity => [1, 0, 0, 1, dx, dy];

/** The rotation by `angle` (radians, counter-clockwise) about `center`. */
export function rotationAbout(center: P2, angle: number): Similarity {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [cos, sin, -sin, cos, center[0] - (cos * center[0] - sin * center[1]), center[1] - (sin * center[0] + cos * center[1])];
}

/** The scale by `factor` about `center`. */
export function scalingAbout(center: P2, factor: number): Similarity {
  return [factor, 0, 0, factor, center[0] * (1 - factor), center[1] * (1 - factor)];
}

/** The mirror across the line through `from` and `to`. */
export function mirrorAcross(from: P2, to: P2): Similarity {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const length = Math.hypot(dx, dy);
  if (!(length > 0)) throw new Error('A mirror line needs two points apart.');
  const ux = dx / length;
  const uy = dy / length;
  // Reflection across the direction u: 2uuᵀ − I.
  const a = 2 * ux * ux - 1;
  const b = 2 * ux * uy;
  const d = 2 * uy * uy - 1;
  return [a, b, b, d, from[0] - (a * from[0] + b * from[1]), from[1] - (b * from[0] + d * from[1])];
}

/** `m` after `n`: the similarity that applies `n`, then `m`. */
export function composeSimilarity(m: Similarity, n: Similarity): Similarity {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

/** A similarity's parts; anything else (a shear, a non-uniform or a zero scale) throws. */
export function similarityParts(m: Similarity): SimilarityParts {
  const [a, b, c, d] = m;
  const det = a * d - b * c;
  const scale = Math.sqrt(Math.abs(det));
  const size = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d));
  const tolerance = 1e-9 * Math.max(size, 1e-300);
  const mirrored = det < 0;
  // A rotation's second column is the first turned a quarter; a mirror's is the first turned back a quarter.
  const similar = mirrored ? Math.abs(c - b) <= tolerance && Math.abs(d + a) <= tolerance : Math.abs(c + b) <= tolerance && Math.abs(d - a) <= tolerance;
  if (!(scale > 0) || !Number.isFinite(scale) || !similar) throw new Error('A transform must move, turn, scale uniformly or mirror.');
  return { scale, angle: Math.atan2(b, a), mirrored };
}

/** An entity the transforms have no rules for (§5.37): named by its type, as AutoCAD names it. */
export class TransformRefused extends Error {
  constructor(readonly typeName: string, reason = 'has no transform') {
    super(`A ${typeName} ${reason}.`);
    this.name = 'TransformRefused';
  }
}

// What a similarity does: points and vectors through it, an angle's image, and its parts.
export class Mapping {
  readonly parts: SimilarityParts;

  constructor(readonly m: Similarity) {
    this.parts = similarityParts(m);
  }

  /** The same similarity in the OCS of a normal along ±Z, whose x is the world's, mirrored for −Z. */
  inOcs(normal: XYZ): Mapping {
    return normal.z < 0 ? new Mapping([this.m[0], -this.m[1], -this.m[2], this.m[3], -this.m[4], this.m[5]]) : this;
  }

  xy(x: number, y: number): [number, number] {
    const m = this.m;
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  }

  point(p: XYZ): XYZ {
    const [x, y] = this.xy(p.x, p.y);
    return new XYZ(x, y, p.z);
  }

  point2(p: XY): XY {
    const [x, y] = this.xy(p.x, p.y);
    return new XY(x, y);
  }

  vector(v: XYZ): XYZ {
    const m = this.m;
    return new XYZ(m[0] * v.x + m[2] * v.y, m[1] * v.x + m[3] * v.y, v.z);
  }

  /** A direction (a unit vector, or zero for none) through the linear part, of unit length again. */
  direction(v: XYZ): XYZ {
    if (v.x === 0 && v.y === 0) return new XYZ(v.x, v.y, v.z);
    const w = this.vector(v);
    const length = Math.hypot(w.x, w.y, w.z);
    return new XYZ(w.x / length, w.y / length, w.z / length);
  }

  /** The image of a direction at `angle`: turned, or, mirrored, reflected (φ → θ − φ). */
  angle(angle: number): number {
    return this.parts.mirrored ? this.parts.angle - angle : angle + this.parts.angle;
  }

  /** A counter-clockwise sweep from `start` to `end`: a mirror runs it the other way, so its ends swap. */
  sweep(start: number, end: number): [number, number] {
    return this.parts.mirrored ? [this.angle(end), this.angle(start)] : [this.angle(start), this.angle(end)];
  }
}

const isPlan = (normal: XYZ): boolean => Math.abs(normal.x) < 1e-9 && Math.abs(normal.y) < 1e-9 && normal.z !== 0;

// The normal of an entity in its OCS: every type `planar` takes has one.
const normalOf = (entity: Entity): XYZ => (entity as unknown as { normal: XYZ }).normal;

/**
 * Whether `transformEntity` takes an entity: null, or the refusal. A type without rules, or an entity in its OCS (or an
 * ellipse) tilted out of the plan, is refused; an insert is refused for any of its attributes.
 */
function refusal(entity: Entity): TransformRefused | null {
  const name = entity.objectName();
  if (entity instanceof Line || entity instanceof Point || entity instanceof Ray || entity instanceof XLine || entity instanceof Spline) return null;
  if (entity instanceof PcbPad || entity instanceof PcbVia || entity instanceof PcbPin) return null;
  if (entity instanceof PcbJunction || entity instanceof PcbNoConnect || entity instanceof PcbLabel || entity instanceof PcbSheetSymbol || entity instanceof PcbBoardSymbol || entity instanceof PcbInstrument) return null;
  if (entity instanceof Face3D || entity instanceof Polyline3D || entity instanceof PolyfaceMesh || entity instanceof PolygonMesh) return null;
  if (entity instanceof MText || entity instanceof MultiLeader) return null;
  const planar = isAnnotation(entity) || entity instanceof Circle || entity instanceof Ellipse || entity instanceof LwPolyline || entity instanceof Polyline2D
    || entity instanceof Solid || entity instanceof TextEntity || entity instanceof Insert || entity instanceof Hatch;
  if (!planar) return new TransformRefused(name);
  if (!isPlan(normalOf(entity))) return new TransformRefused(name, 'tilted out of the plan has no transform');
  if (entity instanceof Insert) {
    for (const attribute of entity.attributes) {
      const refused = refusal(attribute);
      if (refused !== null) return refused;
    }
  }
  return null;
}

/**
 * Transforms an entity, and what travels with it (an insert's attributes, a polyline's vertices), in place (§5.37).
 * A type it has no rules for, or an entity tilted out of the plan, throws {@link TransformRefused} and is left as it
 * was. Give it a copy (`PartialDocument.detached`), not a document's own entity.
 */
export function transformEntity(entity: Entity, m: Similarity): void {
  const refused = refusal(entity);
  if (refused !== null) throw refused;
  const mapping = new Mapping(m);
  // A shape with a PCB side has the size its rules and its footprint give it: it moves, turns and mirrors, but is never scaled
  // (docs/mercator_pcb_PRD.md S1d).
  const pcb = entity instanceof PcbPad || entity instanceof PcbVia || entity instanceof PcbPin || entity instanceof PcbJunction
    || entity instanceof PcbNoConnect || entity instanceof PcbLabel || entity instanceof PcbSheetSymbol || entity instanceof PcbBoardSymbol
    || entity instanceof PcbInstrument || entity.pcb !== null;
  if (pcb && Math.abs(mapping.parts.scale - 1) > 1e-9) throw new TransformRefused(entity.objectName(), 'on a PCB keeps its size');
  apply(entity, mapping);
  // The shape's motion goes with it (R2): a moved shape keeps its animation.
  if (entity.animation !== null) transformTracks(entity.animation.tracks, m);
}

function apply(entity: Entity, world: Mapping): void {
  const s = world.parts.scale;
  if (entity instanceof Line) {
    entity.startPoint = world.point(entity.startPoint);
    entity.endPoint = world.point(entity.endPoint);
    entity.thickness *= s;
  } else if (entity instanceof Point) {
    entity.location = world.point(entity.location);
    entity.rotation = world.angle(entity.rotation);
    entity.thickness *= s;
  } else if (entity instanceof PcbPad) {
    entity.location = world.point(entity.location);
    entity.rotation = world.angle(entity.rotation);
    // Mirrored, the pad's own frame is reflected across its x axis, so a custom outline's y flips.
    if (world.parts.mirrored) entity.outline = entity.outline.map((value, i) => (i % 2 === 1 ? -value : value));
  } else if (entity instanceof PcbPin) {
    entity.location = world.point(entity.location);
    entity.rotation = world.angle(entity.rotation);
  } else if (entity instanceof PcbVia || entity instanceof PcbJunction || entity instanceof PcbNoConnect) {
    entity.location = world.point(entity.location);
  } else if (entity instanceof PcbSheetSymbol) {
    // A sheet symbol stays upright with its ports on their edges (§5.9 A9): its centre goes where the transform takes it.
    const centre = world.point(new XYZ(entity.location.x + entity.width / 2, entity.location.y + entity.height / 2, entity.location.z));
    entity.location = new XYZ(centre.x - entity.width / 2, centre.y - entity.height / 2, centre.z);
  } else if (entity instanceof PcbBoardSymbol) {
    // Its signals turn with it, so their ends stay where the wires are that turn along.
    const { location } = entity;
    const at = world.point(location);
    const placed = (x: number, y: number): XYZ => world.point(new XYZ(location.x + x, location.y + y, location.z));
    entity.signals = entity.signals.map(({ ax, ay, bx, by, name }) => {
      const [a, b] = [placed(ax, ay), placed(bx, by)];
      return Object.assign(new PcbBoardSignal(), { ax: a.x - at.x, ay: a.y - at.y, bx: b.x - at.x, by: b.y - at.y, name });
    });
    entity.location = at;
  } else if (entity instanceof PcbInstrument) {
    // Its terminals go where the transform takes them, so the wires that move with it stay on them.
    entity.location = world.point(entity.location);
    entity.rotation = world.angle(entity.rotation);
    if (world.parts.mirrored) entity.mirrored = !entity.mirrored;
  } else if (entity instanceof PcbLabel) {
    // The label's text keeps reading upright (its mark turns it), so only its point and its direction change.
    entity.location = world.point(entity.location);
    entity.rotation = world.angle(entity.rotation);
  } else if (entity instanceof Ray) {
    entity.startPoint = world.point(entity.startPoint);
    entity.direction = world.direction(entity.direction);
  } else if (entity instanceof XLine) {
    entity.firstPoint = world.point(entity.firstPoint);
    entity.direction = world.direction(entity.direction);
  } else if (entity instanceof Spline) {
    entity.controlPoints = entity.controlPoints.map((p) => world.point(p));
    entity.fitPoints = entity.fitPoints.map((p) => world.point(p));
    entity.startTangent = world.direction(entity.startTangent);
    entity.endTangent = world.direction(entity.endTangent);
  } else if (entity instanceof Ellipse) {
    entity.center = world.point(entity.center);
    entity.majorAxisEndPoint = world.vector(entity.majorAxisEndPoint);
    entity.thickness *= s;
    if (world.parts.mirrored) {
      // Its points at t go to the mirrored ellipse's at −t: the sweep runs the other way.
      const full = Math.abs(entity.endParameter - entity.startParameter) >= 2 * Math.PI - 1e-12;
      if (!full) [entity.startParameter, entity.endParameter] = [-entity.endParameter, -entity.startParameter];
    }
  } else if (entity instanceof Face3D) {
    entity.firstCorner = world.point(entity.firstCorner);
    entity.secondCorner = world.point(entity.secondCorner);
    entity.thirdCorner = world.point(entity.thirdCorner);
    entity.fourthCorner = world.point(entity.fourthCorner);
  } else if (entity instanceof Dimension) {
    transformDimension(entity, world);
  } else if (entity instanceof Leader) {
    transformLeader(entity, world);
  } else if (entity instanceof MultiLeader) {
    transformMultiLeader(entity, world);
  } else if (entity instanceof MText) {
    mtext(entity, world);
  } else if (entity instanceof Polyline && !(entity instanceof Polyline2D)) {
    // 3D polylines and meshes: their vertices in world coordinates.
    for (const vertex of entity.vertices) vertex.location = world.point(vertex.location);
  } else {
    planar(entity, world.inOcs(normalOf(entity)));
  }
}

// An entity in its OCS, whose normal is ±Z: `m` is the similarity there.
function planar(entity: Entity, m: Mapping): void {
  const s = m.parts.scale;
  if (entity instanceof Circle) {
    entity.center = m.point(entity.center);
    entity.radius *= s;
    entity.thickness *= s;
    if (entity instanceof Arc) [entity.startAngle, entity.endAngle] = m.sweep(entity.startAngle, entity.endAngle);
  } else if (entity instanceof LwPolyline) {
    for (const vertex of entity.vertices) {
      vertex.location = m.point2(vertex.location);
      vertex.startWidth *= s;
      vertex.endWidth *= s;
      if (m.parts.mirrored) vertex.bulge = -vertex.bulge;
      if (vertex.curveTangent !== 0) vertex.curveTangent = m.angle(vertex.curveTangent);
    }
    entity.constantWidth *= s;
    entity.thickness *= s;
  } else if (entity instanceof Polyline2D) {
    for (const vertex of entity.vertices) {
      vertex.location = m.point(vertex.location);
      vertex.startWidth *= s;
      vertex.endWidth *= s;
      if (m.parts.mirrored) vertex.bulge = -vertex.bulge;
      if (vertex.curveTangent !== 0) vertex.curveTangent = m.angle(vertex.curveTangent);
    }
    entity.startWidth *= s;
    entity.endWidth *= s;
    entity.thickness *= s;
  } else if (entity instanceof Solid) {
    entity.firstCorner = m.point(entity.firstCorner);
    entity.secondCorner = m.point(entity.secondCorner);
    entity.thirdCorner = m.point(entity.thirdCorner);
    entity.fourthCorner = m.point(entity.fourthCorner);
    entity.thickness *= s;
  } else if (entity instanceof TextEntity) {
    text(entity, m);
  } else if (entity instanceof Insert) {
    insert(entity, m);
  } else if (entity instanceof Hatch) {
    hatch(entity, m);
  }
}

// The nearer of two angles to `to`, the first on a tie.
function nearer(first: number, second: number, to: number): 0 | 1 {
  const gap = (angle: number) => Math.abs(Math.atan2(Math.sin(angle - to), Math.cos(angle - to)));
  return gap(second) < gap(first) - 1e-9 ? 1 : 0;
}

/**
 * A mirrored text stays readable (§5.37, AutoCAD's MIRRTEXT 0). The mirror image reads backward; of the two readable
 * frames in its box, the one whose rotation is nearer the text's own is taken: its baseline reversed (justification
 * left ↔ right), or its up reversed (top ↔ bottom). An aligned or fitted text reverses its baseline, swapping its points.
 */
function text(entity: TextEntity, m: Mapping): void {
  const s = m.parts.scale;
  const h = entity.horizontalAlignment;
  const v = entity.verticalAlignment;
  const plain = h === TextHorizontalAlignment.Left && v === TextVerticalAlignmentType.Baseline;
  const twoPoints = h === TextHorizontalAlignment.Aligned || h === TextHorizontalAlignment.Fit;
  entity.height *= s;
  entity.thickness *= s;
  if (!m.parts.mirrored) {
    entity.insertPoint = m.point(entity.insertPoint);
    entity.alignmentPoint = m.point(entity.alignmentPoint);
    entity.rotation = m.angle(entity.rotation);
    return;
  }
  const mirroredBaseline = m.angle(entity.rotation);
  const reversed = mirroredBaseline + Math.PI;
  if (twoPoints) {
    [entity.insertPoint, entity.alignmentPoint] = [m.point(entity.alignmentPoint), m.point(entity.insertPoint)];
    entity.rotation = reversed;
    return;
  }
  const anchor = m.point(plain ? entity.insertPoint : entity.alignmentPoint);
  if (nearer(reversed, mirroredBaseline, entity.rotation) === 0) {
    // The baseline reversed: the text reads from the other end.
    entity.rotation = reversed;
    entity.horizontalAlignment = h === TextHorizontalAlignment.Left ? TextHorizontalAlignment.Right : h === TextHorizontalAlignment.Right ? TextHorizontalAlignment.Left : h;
  } else {
    // The up reversed: the text hangs from the other side of its baseline.
    entity.rotation = mirroredBaseline;
    if (h !== TextHorizontalAlignment.Middle) {
      entity.verticalAlignment = v === TextVerticalAlignmentType.Top ? TextVerticalAlignmentType.Baseline : v === TextVerticalAlignmentType.Middle ? v : TextVerticalAlignmentType.Top;
    }
  }
  // A left, baseline text stands at its insertion point; any other at its alignment point.
  entity.insertPoint = anchor;
  entity.alignmentPoint = anchor;
}

// A multiline text's insertion and direction are in world coordinates; mirrored, it stays readable as a text does,
// its attachment mirrored across the axis that flipped.
function mtext(entity: MText, m: Mapping): void {
  const s = m.parts.scale;
  entity.insertPoint = m.point(entity.insertPoint);
  entity.height *= s;
  entity.rectangleWidth *= s;
  entity.rectangleHeight *= s;
  const direction = entity.alignmentPoint;
  const rotation = direction.x === 0 && direction.y === 0 ? 0 : Math.atan2(direction.y, direction.x);
  let turned = m.angle(rotation);
  if (m.parts.mirrored) {
    const column = (entity.attachmentPoint - 1) % 3;
    const row = Math.floor((entity.attachmentPoint - 1) / 3);
    const reversed = turned + Math.PI;
    if (nearer(reversed, turned, rotation) === 0) {
      turned = reversed;
      entity.attachmentPoint = row * 3 + (2 - column) + 1;
    } else {
      entity.attachmentPoint = (2 - row) * 3 + column + 1;
    }
  }
  entity.alignmentPoint = new XYZ(Math.cos(turned), Math.sin(turned), 0);
  if (entity.attachmentPoint < AttachmentPointType.TopLeft || entity.attachmentPoint > AttachmentPointType.BottomRight) {
    entity.attachmentPoint = AttachmentPointType.TopLeft;
  }
}

/**
 * An insert: its matrix T·R(rotation)·S(x, y) after the similarity. Mirrored, s·R(θ)·diag(1, −1)·R(r)·S is
 * s·R(θ − r + π)·diag(−x, y): a negative X scale, as AutoCAD's MIRROR leaves it. Its attributes go as texts do.
 */
function insert(entity: Insert, m: Mapping): void {
  const s = m.parts.scale;
  entity.insertPoint = m.point(entity.insertPoint);
  if (m.parts.mirrored) {
    entity.rotation = m.parts.angle - entity.rotation + Math.PI;
    entity.xScale = -entity.xScale * s;
    entity.columnSpacing = -entity.columnSpacing * s;
  } else {
    entity.rotation += m.parts.angle;
    entity.xScale *= s;
    entity.columnSpacing *= s;
  }
  entity.yScale *= s;
  entity.zScale *= s;
  entity.rowSpacing *= s;
  for (const attribute of entity.attributes) planar(attribute, attributeMapping(m, entity, attribute));
}

// A plane (styles PRD D33, D35): its boundary's edges, its seed points and its pattern's lines, all in the hatch's OCS. A
// copy's `path.entities` still name the originals: the caller drops them (a copy is not associative).
function hatch(entity: Hatch, m: Mapping): void {
  const s = m.parts.scale;
  const turned = (angle: number): number => normalizedAngle(m.angle(angle));
  for (const path of entity.paths) {
    for (const edge of path.edges) {
      if (edge instanceof HatchLineEdge) {
        edge.start = m.point2(edge.start);
        edge.end = m.point2(edge.end);
      } else if (edge instanceof HatchArcEdge) {
        // A clockwise edge keeps its angles negated (`edgeOf` in the snap library): its true angles run the other way.
        const ccw = edge.counterClockWise;
        const from = turned(ccw ? edge.startAngle : -edge.startAngle);
        const to = turned(ccw ? edge.endAngle : -edge.endAngle);
        edge.center = m.point2(edge.center);
        edge.radius *= s;
        edge.counterClockWise = m.parts.mirrored ? !ccw : ccw;
        edge.startAngle = edge.counterClockWise ? from : normalizedAngle(-from);
        edge.endAngle = edge.counterClockWise ? to : normalizedAngle(-to);
      } else if (edge instanceof HatchEllipseEdge) {
        edge.center = m.point2(edge.center);
        const major = m.vector(new XYZ(edge.majorAxisEndPoint.x, edge.majorAxisEndPoint.y, 0));
        edge.majorAxisEndPoint = new XY(major.x, major.y);
        if (m.parts.mirrored) [edge.startAngle, edge.endAngle] = [normalizedAngle(-edge.endAngle), normalizedAngle(-edge.startAngle)];
      } else if (edge instanceof HatchPolylineEdge) {
        edge.vertices = edge.vertices.map((v) => new XYZ(m.xy(v.x, v.y)[0], m.xy(v.x, v.y)[1], m.parts.mirrored ? -v.z : v.z));
      } else if (edge instanceof HatchSplineEdge) {
        edge.controlPoints = edge.controlPoints.map((p) => m.point(p));
        edge.fitPoints = edge.fitPoints.map((p) => m.point2(p));
        const start = m.direction(new XYZ(edge.startTangent.x, edge.startTangent.y, 0));
        const end = m.direction(new XYZ(edge.endTangent.x, edge.endTangent.y, 0));
        edge.startTangent = new XY(start.x, start.y);
        edge.endTangent = new XY(end.x, end.y);
      }
    }
  }
  entity.seedPoints = entity.seedPoints.map((p) => m.point2(p));
  for (const line of entity.pattern.lines) {
    line.angle = m.angle(line.angle);
    line.basePoint = m.point2(line.basePoint);
    const offset = m.vector(new XYZ(line.offset.x, line.offset.y, 0));
    line.offset = new XY(offset.x, offset.y);
    line.dashLengths = line.dashLengths.map((d) => d * s);
  }
  entity.patternAngle = m.angle(entity.patternAngle);
  entity.patternScale *= s;
  entity.pixelSize *= s;
}

const normalizedAngle = (angle: number): number => {
  const turn = 2 * Math.PI;
  const a = angle % turn;
  return a < 0 ? a + turn : a;
};

// An attribute's OCS against its insert's: the same, unless their normals point opposite ways.
function attributeMapping(m: Mapping, insert: Insert, attribute: TextEntity): Mapping {
  return Math.sign(insert.normal.z) === Math.sign(attribute.normal.z) ? m : new Mapping([m.m[0], -m.m[1], -m.m[2], m.m[3], -m.m[4], m.m[5]]);
}

/** A draft through a similarity: a command's preview of what it would change (§5.37). */
export function transformDraft(draft: Draft, m: Similarity): Draft {
  const map = new Mapping(m);
  const at = (p: readonly [number, number]): [number, number] => map.xy(p[0], p[1]);
  const along = (v: readonly [number, number]): [number, number] => [m[0] * v[0] + m[2] * v[1], m[1] * v[0] + m[3] * v[1]];
  switch (draft.kind) {
    case 'point':
      return { ...draft, at: at(draft.at) };
    case 'line':
      return { kind: 'line', from: at(draft.from), to: at(draft.to) };
    case 'circle':
      return { kind: 'circle', center: at(draft.center), radius: draft.radius * map.parts.scale };
    case 'arc': {
      const [start, end] = map.sweep(draft.start, draft.end);
      return { kind: 'arc', center: at(draft.center), radius: draft.radius * map.parts.scale, start, end };
    }
    case 'polyline':
      return {
        kind: 'polyline',
        vertices: draft.vertices.map(([x, y, bulge]): [number, number, number] => [...map.xy(x, y), map.parts.mirrored ? -bulge : bulge]),
        closed: draft.closed,
      };
    case 'ray':
      return { kind: 'ray', from: at(draft.from), direction: along(draft.direction) };
    case 'xline':
      return { kind: 'xline', through: at(draft.through), direction: along(draft.direction) };
    case 'ellipse': {
      // As the entity: a mirrored arc's points at t go to the mirrored ellipse's at −t, so its sweep runs the other way.
      const full = Math.abs(draft.end - draft.start) >= 2 * Math.PI - 1e-12;
      const [start, end] = map.parts.mirrored && !full ? [-draft.end, -draft.start] : [draft.start, draft.end];
      return { kind: 'ellipse', center: at(draft.center), major: along(draft.major), ratio: draft.ratio, start, end };
    }
    case 'spline':
      return { kind: 'spline', fit: draft.fit.map(at), closed: draft.closed };
    case 'face':
      return { kind: 'face', corners: draft.corners.map(at) };
  }
}
