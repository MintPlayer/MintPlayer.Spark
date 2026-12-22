import {
  axisZ,
  CadWipeoutBase,
  Circle,
  Ellipse,
  Face3D,
  Hatch,
  type Insert,
  InvisibleEdgeFlags,
  Leader,
  Line,
  LwPolyline,
  Mesh,
  MLine,
  ModelerGeometry,
  MText,
  PdfUnderlay,
  Point,
  PolyfaceMesh,
  PolygonMesh,
  Polyline,
  Polyline2D,
  Polyline3D,
  PolylineFlags,
  Ray,
  Solid,
  Spline,
  SplineFlags,
  TextEntity,
  VertexFlags,
  Viewport,
  XLine,
  XYZ,
  type Entity,
} from '@mintplayer/mercator-cad';
import {
  ccwSweep,
  type DrawContext,
  drawEntityInSpace,
  type DrawSink,
  type DrawStyle,
  type FillPattern,
  flattenShape,
  type GlyphRef,
  type Matrix,
  outlineFills,
  type Space,
  splinePoints,
  triangulateFill,
  type Vec2,
} from '@mintplayer/mercator-render';
import type { Font } from '@mintplayer/mercator-text';
import { type Mat4, mat4Identity, mat4Multiply, transformDirection, transformPoint, type Vec3, vec3Add, vec3Cross, vec3Normalize } from '@mintplayer/mercator-view3d';
import { ContentBuilder, type SpaceContent } from './content';
import { basis, heightOf, insertPlace, placeOf, planeOf } from './place';

// A drawing in space (docs/mercator_3d_views_PRD.md D24). What lies in a plane is drawn by the plan's own code in that plane, and lifted from
// there: a circle, a text, a hatch, a dimension. What has a height at each corner is drawn here: lines, 3D polylines, faces, meshes, splines.

export interface SpaceOptions {
  /** Where the numbers are counted from: near what is drawn, in the drawing's coordinates. */
  readonly origin: Vec3;
  /** How far a chord may stray from its curve, in the drawing's unit. */
  readonly tolerance: number;
  /** The most corners to give. */
  readonly most?: number;
}

/** The entities of a piece of a drawing, in space. Layers that are off or frozen are there too: `DrawContext.hides` says which those are. */
export function drawInSpace(entities: Iterable<Entity>, context: DrawContext, options: SpaceOptions): SpaceContent {
  const to = new ContentBuilder(options.origin, options.most);
  const space = new InSpace(to, mat4Identity(), options.tolerance);
  for (const entity of entities) {
    if (to.full) break;
    drawEntityInSpace(entity, space, context);
  }
  return to.done();
}

class InSpace implements Space {
  constructor(
    private readonly to: ContentBuilder,
    private readonly place: Mat4,
    private readonly tolerance: number,
  ) {}

  within(insert: Insert, column: number, row: number): Space {
    return new InSpace(this.to, mat4Multiply(this.place, insertPlace(insert, column, row)), this.tolerance);
  }

  entity(entity: Entity, style: DrawStyle, flat: (lying: Entity, sink: DrawSink) => void): void {
    // A line without an end has no place in a picture that shows everything, and a viewport is a window on a sheet.
    if (entity instanceof Ray || entity instanceof XLine || entity instanceof Viewport) return;
    if (entity instanceof Line) {
      const a = this.at(placeOf(entity.startPoint));
      const b = this.at(placeOf(entity.endPoint));
      this.to.line(a, b, style);
      if (entity.thickness !== 0) this.wall(a, b, transformDirection(mat4Multiply(this.place, planeOf(entity.normal, 0)), [0, 0, entity.thickness]), style);
    } else if (entity instanceof PolyfaceMesh) {
      this.polyface(entity, style);
    } else if (entity instanceof PolygonMesh) {
      this.polygonMesh(entity, style);
    } else if (entity instanceof Polyline3D) {
      this.path(pathVertices(entity), (entity.flags & PolylineFlags.ClosedPolylineOrClosedPolygonMeshInM) !== 0, style);
    } else if (entity instanceof Face3D) {
      this.face3d(entity, style);
    } else if (entity instanceof Mesh) {
      this.mesh(entity, style);
    } else if (entity instanceof Ellipse) {
      this.ellipse(entity, style);
    } else if (entity instanceof Spline) {
      this.path(splineIn(entity), (entity.flags & SplineFlags.Closed) !== 0, style);
    } else if (entity instanceof ModelerGeometry) {
      this.solid(entity, style);
    } else {
      const { place, lying, thickness, closed } = lyingOf(entity);
      const plane = new Plane(this.to, mat4Multiply(this.place, place), this.tolerance, thickness);
      flat(lying, plane);
      plane.finish(closed, style);
    }
  }

  private at(p: Vec3): Vec3 {
    return transformPoint(this.place, p);
  }

  private wall(a: Vec3, b: Vec3, up: Vec3, style: DrawStyle): void {
    const [c, d] = [vec3Add(b, up), vec3Add(a, up)];
    this.to.face([a, b, c, d], style);
    this.to.line(b, c, style);
    this.to.line(c, d, style);
    this.to.line(d, a, style);
  }

  private path(points: readonly Vec3[], closed: boolean, style: DrawStyle): void {
    const all = points.map((p) => this.at(p));
    for (let i = 0; i < (closed ? all.length : all.length - 1); i++) this.to.line(all[i], all[(i + 1) % all.length], style);
  }

  private face3d(face: Face3D, style: DrawStyle): void {
    // A face of three corners has its last one twice.
    const corners = [face.firstCorner, face.secondCorner, face.thirdCorner, face.fourthCorner].map((p) => this.at(placeOf(p)));
    this.to.face(corners, style);
    const hidden = [InvisibleEdgeFlags.First, InvisibleEdgeFlags.Second, InvisibleEdgeFlags.Third, InvisibleEdgeFlags.Fourth];
    corners.forEach((c, i) => {
      if ((face.flags & hidden[i]) === 0) this.to.line(c, corners[(i + 1) % 4], style);
    });
  }

  private polyface(mesh: PolyfaceMesh, style: DrawStyle): void {
    const places = mesh.vertices.map((v) => this.at(placeOf(v.location)));
    for (const face of mesh.faces) {
      const indices = [face.index1, face.index2, face.index3, face.index4].filter((i) => i !== 0 && Math.abs(i) <= places.length);
      this.to.face(indices.map((i) => places[Math.abs(i) - 1]), style);
      // A negative index hides the edge that starts at it.
      indices.forEach((i, n) => {
        if (i > 0) this.to.line(places[i - 1], places[Math.abs(indices[(n + 1) % indices.length]) - 1], style);
      });
    }
  }

  private polygonMesh(mesh: PolygonMesh, style: DrawStyle): void {
    const places = pathVertices(mesh).map((p) => this.at(p));
    const smooth = mesh.mSmoothSurfaceDensity > 0 && mesh.nSmoothSurfaceDensity > 0 && places.length === mesh.mSmoothSurfaceDensity * mesh.nSmoothSurfaceDensity;
    const [m, n] = smooth ? [mesh.mSmoothSurfaceDensity, mesh.nSmoothSurfaceDensity] : [mesh.mVertexCount, mesh.nVertexCount];
    if (m < 2 || n < 2 || places.length < m * n) return;
    const rows = (mesh.flags & PolylineFlags.ClosedPolylineOrClosedPolygonMeshInM) !== 0 ? m : m - 1;
    const columns = (mesh.flags & PolylineFlags.ClosedPolygonMeshInN) !== 0 ? n : n - 1;
    const at = (i: number, j: number): Vec3 => places[(i % m) * n + (j % n)];
    for (let i = 0; i < m; i++) {
      for (let j = 0; j < n; j++) {
        if (i < rows) this.to.line(at(i, j), at(i + 1, j), style);
        if (j < columns) this.to.line(at(i, j), at(i, j + 1), style);
        if (i < rows && j < columns) this.to.face([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], style);
      }
    }
  }

  /** As it was made, without the subdivision that a program shows it rounder with. */
  private mesh(mesh: Mesh, style: DrawStyle): void {
    const places = mesh.vertices.map((v) => this.at(placeOf(v)));
    const drawn = new Set<number>();
    for (const face of mesh.faces) {
      const indices = face.filter((i) => i >= 0 && i < places.length);
      this.to.face(indices.map((i) => places[i]), style);
      indices.forEach((a, n) => {
        const b = indices[(n + 1) % indices.length];
        const key = Math.min(a, b) * places.length + Math.max(a, b);
        if (!drawn.has(key)) this.to.line(places[a], places[b], style);
        drawn.add(key);
      });
    }
  }

  private ellipse(ellipse: Ellipse, style: DrawStyle): void {
    const centre = placeOf(ellipse.center);
    const major = placeOf(ellipse.majorAxisEndPoint);
    const { x, y, z } = ellipse.normal;
    const minor = vec3Cross(vec3Normalize([x, y, z]), major).map((v) => v * ellipse.radiusRatio);
    const sweep = ellipse.endParameter > ellipse.startParameter ? ellipse.endParameter - ellipse.startParameter : ccwSweep(ellipse.startParameter, ellipse.endParameter);
    const n = chords(sweep, Math.hypot(...major), this.tolerance);
    const points: Vec3[] = [];
    for (let i = 0; i <= n; i++) {
      const t = ellipse.startParameter + (sweep * i) / n;
      const [cos, sin] = [Math.cos(t), Math.sin(t)];
      points.push([centre[0] + major[0] * cos + minor[0] * sin, centre[1] + major[1] * cos + minor[1] * sin, centre[2] + major[2] * cos + minor[2] * sin]);
    }
    this.path(points, false, style);
  }

  /** Its shape is in a modeller's own format, which nothing here reads: its wires when the file has them, or else a mark where it stands. */
  private solid(solid: ModelerGeometry, style: DrawStyle): void {
    this.to.solids++;
    for (const wire of solid.wires) this.path(wire.points.map(placeOf), false, style);
    if (solid.wires.length === 0) this.to.point(this.at(placeOf(solid.point)), style);
  }
}

/** The vertices that are on the path: not the frame a fitted curve or surface was made from. */
const pathVertices = (path: Polyline): Vec3[] => path.vertices.filter((v) => (v.flags & VertexFlags.SplineFrameControlPoint) === 0).map((v) => placeOf(v.location));

/** The plan's points along a spline, and once more with the heights in the place of x: both are at the same parameters. */
function splineIn(spline: Spline): Vec3[] {
  const { degree, knots, weights } = spline;
  const along = (of: (p: XYZ) => { x: number; y: number }): [number, number][] =>
    splinePoints({ degree, knots, weights, controlPoints: spline.controlPoints.map((p) => new XYZ(of(p).x, of(p).y, 0)), fitPoints: spline.fitPoints.map(of) });
  const heights = along((p) => ({ x: heightOf(p.z), y: 0 }));
  return along((p) => p).map(([x, y], i) => [x, y, heights[i][0]]);
}

/** An entity that lies in a plane: where that is, and the entity with its coordinates in it. */
interface Lying {
  readonly place: Mat4;
  readonly lying: Entity;
  readonly thickness: number;
  /** With a thickness it is a body, with a bottom and a lid. */
  readonly closed: boolean;
}

function lyingOf(entity: Entity): Lying {
  // The same entity in its own plane: its normal is flat there, and its elevation is in the place already.
  const on = (normal: XYZ, height: number, thickness = 0, closed = false): Lying => ({
    place: planeOf(normal, heightOf(height)),
    lying: as(entity, { normal: axisZ, elevation: 0 }),
    thickness,
    closed,
  });
  if (entity instanceof Circle) return on(entity.normal, entity.center.z, entity.thickness, entity.constructor === Circle);
  if (entity instanceof LwPolyline) return on(entity.normal, entity.elevation, entity.thickness, entity.isClosed);
  if (entity instanceof Polyline2D) return on(entity.normal, entity.elevation !== 0 ? entity.elevation : entity.vertices[0]?.location.z ?? 0, entity.thickness, entity.isClosed());
  if (entity instanceof Solid) return on(entity.normal, entity.firstCorner.z, entity.thickness, true);
  if (entity instanceof Hatch) return on(entity.normal, entity.elevation);
  if (entity instanceof TextEntity || entity instanceof MText || entity instanceof PdfUnderlay) return on(entity.normal, entity.insertPoint.z);
  if (entity instanceof MLine) return on(entity.normal, entity.startPoint.z);
  if (entity instanceof CadWipeoutBase) return pictureOf(entity);
  // These have their places in the world, whatever their normal.
  if (entity instanceof Leader) return on(axisZ, entity.vertices[0]?.z ?? 0);
  if (entity instanceof Point) return on(axisZ, entity.location.z);
  return on(axisZ, 0);
}

/** An entity with some of its properties replaced, without a copy of the rest. */
const as = (entity: Entity, instead: Record<string, unknown>): Entity =>
  Object.create(entity, Object.fromEntries(Object.entries(instead).map(([name, value]) => [name, { value }]))) as Entity;

/** A picture has no normal but two edges, so it can stand upright: a photo of a wall. */
function pictureOf(picture: CadWipeoutBase): Lying {
  const u = placeOf(picture.uVector);
  const v = placeOf(picture.vVector);
  const x = vec3Normalize(u);
  const z = vec3Normalize(vec3Cross(u, v));
  const y = vec3Cross(z, x);
  const inPlane = (p: Vec3): XYZ => new XYZ(p[0] * x[0] + p[1] * x[1] + p[2] * x[2], p[0] * y[0] + p[1] * y[1] + p[2] * y[2], 0);
  return {
    place: basis(x, y, z, placeOf(picture.insertPoint)),
    lying: as(picture, { insertPoint: new XYZ(0, 0, 0), uVector: inPlane(u), vVector: inPlane(v) }),
    thickness: 0,
    closed: false,
  };
}

/** How many chords an arc needs to stay within the tolerance: 4 to 512, a multiple of 4 as the plan has them. */
function chords(sweep: number, radius: number, tolerance: number): number {
  const angle = radius > tolerance ? 2 * Math.acos(1 - Math.max(1e-5, tolerance / radius)) : Math.PI / 2;
  return Math.min(512, Math.max(4, 4 * Math.ceil(Math.abs(sweep) / angle / 4)));
}

/** What the plan's code draws of a flat entity, lifted into space, and given a thickness. */
class Plane implements DrawSink {
  readonly hatchLines = true;
  private readonly up: Vec3 | null;
  // Where the entity's pieces start, in the plane, for its bottom and its lid.
  private readonly ring: Vec2[] = [];
  private last: Vec2 | null = null;

  constructor(
    private readonly to: ContentBuilder,
    private readonly place: Mat4,
    private readonly tolerance: number,
    thickness: number,
  ) {
    this.up = thickness === 0 ? null : transformDirection(place, [0, 0, thickness]);
  }

  segment(a: Vec2, b: Vec2, _dist: number, style: DrawStyle, chord = false): void {
    const [p, q] = [this.at(a), this.at(b)];
    this.to.line(p, q, style);
    if (this.up === null) return;
    const [r, s] = [vec3Add(q, this.up), vec3Add(p, this.up)];
    this.to.line(r, s, style);
    this.to.face([p, q, r, s], style);
    // An upright edge at each corner, not at the chords of a round.
    if (!chord) this.to.line(p, s, style);
    this.ring.push(a);
    this.last = b;
  }

  arc(centre: Vec2, radius: number, start: number, sweep: number, dist: number, style: DrawStyle): void {
    const n = chords(sweep, radius * Math.hypot(this.place[0], this.place[1], this.place[2]), this.tolerance);
    let from: Vec2 = [centre[0] + radius * Math.cos(start), centre[1] + radius * Math.sin(start)];
    for (let i = 1; i <= n; i++) {
      const t = start + (sweep * i) / n;
      const to: Vec2 = [centre[0] + radius * Math.cos(t), centre[1] + radius * Math.sin(t)];
      this.segment(from, to, dist, style, i > 1 || Math.abs(sweep) > 2 * Math.PI - 1e-9);
      from = to;
    }
  }

  point(at: Vec2, style: DrawStyle): void {
    this.to.point(this.at(at), style);
  }

  glyph(matrix: Matrix, glyph: GlyphRef, style: DrawStyle): void {
    const shape = shapeOf(glyph.font, glyph.char);
    if (shape === null) return;
    const at = (x: number, y: number): Vec3 => this.at([matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]]);
    const places: Vec3[] = [];
    for (let i = 0; i < shape.coords.length; i += 2) places.push(at(shape.coords[i], shape.coords[i + 1]));
    if (shape.triangles !== null) this.to.fill(places, shape.triangles, style, 1);
    else for (let i = 0; i + 1 < places.length; i += 2) this.to.line(places[i], places[i + 1], style);
  }

  fill(loops: number[][], style: DrawStyle, pattern: FillPattern | null, alpha?: number): void {
    if (loops.length === 0 || loops[0].length < 6) return;
    if (this.up !== null) {
      // A SOLID with a thickness: its outline makes the walls, and `finish` the bottom and the lid.
      const loop = loops[0];
      for (let i = 0; i < loop.length; i += 2) this.segment([loop[i], loop[i + 1]], [loop[(i + 2) % loop.length], loop[(i + 3) % loop.length]], 0, style);
      return;
    }
    const { coords, triangles } = triangulateFill(loops, [loops[0][0], loops[0][1]]);
    const places: Vec3[] = [];
    for (let i = 0; i < coords.length; i += 2) places.push(this.at([coords[i] + loops[0][0], coords[i + 1] + loops[0][1]]));
    // The plan's own washes: a solid fill, and a pattern whose lines are too close together to draw.
    this.to.fill(places, triangles, style, alpha ?? (pattern === null ? 0.35 : 0.2));
  }

  /** After the entity: the bottom and the lid of a closed one, or the last upright edge of an open one. */
  finish(closed: boolean, style: DrawStyle): void {
    const { up, last, ring } = this;
    if (up === null || last === null) return;
    if (!closed) {
      const end = this.at(last);
      this.to.line(end, vec3Add(end, up), style);
      return;
    }
    if (ring.length < 3) return;
    const { coords, triangles } = triangulateFill([ring.flat()], ring[0]);
    const bottom: Vec3[] = [];
    for (let i = 0; i < coords.length; i += 2) bottom.push(this.at([coords[i] + ring[0][0], coords[i + 1] + ring[0][1]]));
    this.to.surface(bottom, triangles, style);
    this.to.surface(bottom.map((p) => vec3Add(p, up)), triangles, style);
  }

  private at(p: Vec2): Vec3 {
    return transformPoint(this.place, [p[0], p[1], 0]);
  }
}

/** A letter once, in text heights: its triangles, or its strokes as pairs of ends. */
interface Letter {
  readonly coords: readonly number[];
  readonly triangles: readonly number[] | null;
}

const LETTERS = new WeakMap<Font, Map<string, Letter | null>>();

function shapeOf(font: Font, char: string): Letter | null {
  let letters = LETTERS.get(font);
  if (letters === undefined) LETTERS.set(font, (letters = new Map()));
  let letter = letters.get(char);
  if (letter === undefined) letters.set(char, (letter = letterOf(font, char)));
  return letter;
}

function letterOf(font: Font, char: string): Letter | null {
  const shape = font.shape(char);
  if (shape === null) return null;
  // Three pieces to a curve: a letter is small in a drawing that is seen in space.
  const lines = flattenShape(shape, 3);
  if (shape.kind === 'stroke') {
    const coords = lines.flatMap((line) => line.slice(1).flatMap((p, i) => [line[i][0], line[i][1], p[0], p[1]]));
    return { coords, triangles: null };
  }
  const coords: number[] = [];
  const triangles: number[] = [];
  for (const loops of outlineFills(lines)) {
    const filled = triangulateFill(loops.map((loop) => loop.flatMap(([x, y]) => [x, y])), [0, 0]);
    const first = coords.length / 2;
    coords.push(...filled.coords);
    triangles.push(...filled.triangles.map((t) => first + t));
  }
  return { coords, triangles };
}
