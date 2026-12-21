import { ccwSweep, type Vec2 } from '@mintplayer/mercator-core';
import {
  Circle,
  Dimension,
  Leader,
  MultiLeader,
  Ellipse,
  Face3D,
  Insert,
  isSurveyPoint,
  Line,
  LwPolyline,
  MText,
  Point,
  Polyline2D,
  Polyline3D,
  PolylineFlags,
  readKeyValues,
  STYLE_APP,
  surveyPointOf,
  TextEntity,
  VertexFlags,
  type BlockRecord,
  type Entity,
  type Layer,
  type XYZ,
} from '@mintplayer/mercator-cad';
import { dimensionPoints, frameOf, leaderPoints } from './frames';
import { elevationOf, turnedHeight } from './heights';
import { blockBounds, BoundsSink, drawEntity, IDENTITY, type DrawContext, type DrawSink, type DrawStyle, type GlyphRef, type LayerMode, type Matrix } from '@mintplayer/mercator-render';

/**
 * Whether a block is a placed symbol's definition: its STYLE_APP `kind` is `symbol` (styles PRD D24). An INSERT of one
 * snaps at its insertion point and its snap points only (D26).
 */
export const isSymbolBlock = (record: BlockRecord): boolean => readKeyValues(record, STYLE_APP).get('kind') === 'symbol';

// The snap points of a symbol's block, in its own coordinates: the POINTs with STYLE_APP `role` = `snap` (D24).
function snapPointsOf(record: BlockRecord): [number, number][] {
  const points: [number, number][] = [];
  for (const entity of record.entities) {
    if (entity instanceof Point && readKeyValues(entity, STYLE_APP).get('role') === 'snap') points.push([entity.location.x, entity.location.y]);
  }
  return points;
}

/**
 * Where a primitive stands, for the viewer's layer state (§5.21, §5.24): its own layer and its top-level entity's, by
 * their index in the drawing's layers. Left out where the drawing's own state already hid what is hidden.
 */
export interface PrimitiveLayers {
  layer?: number;
  top?: number;
}

/**
 * What a primitive belongs to, for picking (D20): `along` is geometry that a line style draws along its path, `fill` the
 * edge of a plane (a hatch or a solid). Everything else is a line, or a point.
 */
export interface PrimitiveRole {
  along?: true;
  fill?: true;
}

/** What an entity is made of, as far as snapping and picking are concerned. */
export type Primitive = PrimitiveLayers &
  PrimitiveRole &
  (
    /** A point to snap to: a POINT entity (node), a text's or INSERT's insertion point, an end of a curve drawn as chords. */
    | { k: 'point'; p: Vec2; kind: 'node' | 'insertion' | 'endpoint'; z?: number }
    /**
     * `chord`: a piece of a curve (an ellipse, a spline, a fill's edge), whose ends and middle are not the curve's.
     * `ellipse`: the chord belongs to an ELLIPSE entity, whose chords make the chain a point is placed along (point-on-shape PRD D7, D8).
     */
    | { k: 'segment'; a: Vec2; b: Vec2; chord?: true; ellipse?: true; z?: readonly [number | null, number | null] }
    /** A counter-clockwise arc; `full` for a circle, which has no ends. */
    | { k: 'arc'; c: Vec2; r: number; start: number; end: number; full: boolean; z?: number }
  );

export type Box = [number, number, number, number];

/**
 * An entity's primitives are indexed in runs of this many, so a long road edge or a hatch with 10k boundary vertices
 * doesn't make every query near it walk all its segments (S2).
 */
export const RUN = 32;

/**
 * An entity's snap geometry, from the drawing code (`draw.ts`): what it draws, the contents of an INSERT's block
 * included, so snapping, picking, rendering and the cells' boxes share one geometry (D33). What a hidden layer holds
 * draws nothing, so it doesn't snap either; with `layers: 'all'` everything draws, each primitive with its layers, and
 * the viewer hides by its session's state (§5.24).
 */
export class EntityGeometry {
  // The primitives of entities that span more than one run, so a query doesn't redraw a 10k-vertex hatch per run.
  private readonly runs = new WeakMap<Entity, Primitive[]>();

  constructor(
    readonly context: DrawContext,
    readonly layers: LayerMode = 'shown',
  ) {}

  /**
   * The entity's index items, each a run of up to RUN primitives, with its box; none when it has nothing to snap. The
   * first run holds the entity's frames (see `PrimitiveSink.frames`), when it has any.
   */
  items(entity: Entity): { sub: number; box: Box; frames?: number[] }[] {
    const { primitives, extra, frames } = this.collect(entity);
    this.runs.delete(entity);
    if (primitives.length > RUN) this.runs.set(entity, primitives);
    const items: { sub: number; box: Box; frames?: number[] }[] = [];
    for (let sub = 0; sub * RUN < Math.max(primitives.length, 1); sub++) {
      const box = new BoundsSink();
      for (const p of primitives.slice(sub * RUN, (sub + 1) * RUN)) grow(box, p);
      // A text's glyphs and a symbol's drawing are picked with its first run.
      if (sub === 0 && extra.minX <= extra.maxX) {
        box.add(extra.minX, extra.minY);
        box.add(extra.maxX, extra.maxY);
      }
      const bounds = box.bounds();
      if (bounds) items.push(sub === 0 && frames.length > 0 ? { sub, box: bounds, frames } : { sub, box: bounds });
    }
    return items;
  }

  /** The primitives of one index item of an entity. */
  primitives(entity: Entity, sub: number, out: Primitive[] = []): Primitive[] {
    const all = this.runs.get(entity) ?? this.collect(entity).primitives;
    for (let i = sub * RUN; i < Math.min(all.length, (sub + 1) * RUN); i++) out.push(all[i]);
    return out;
  }

  /** Forgets what it kept of an entity, which an edit changed. */
  forget(entity: Entity): void {
    this.runs.delete(entity);
  }

  private collect(entity: Entity): { primitives: Primitive[]; extra: BoundsSink; frames: number[] } {
    // A survey point snaps as a symbol does, at the point, whatever its block draws (surveying PRD D1).
    const survey = isSurveyPoint(entity);
    const sink = new PrimitiveSink(this.layers === 'all', { context: this.context, mode: this.layers, layer: entity.layer, survey });
    sink.ellipse = entity instanceof Ellipse;
    const plan = heightPlanOf(entity, survey);
    sink.plan = plan;
    drawEntity(entity, sink, this.context, this.layers);
    sink.endChain();
    // The insertion point of what has one, where it stands itself (not inside an INSERT's block): on its top-level layer.
    // A symbol's INSERT has its own, which the sink took for each cell of an array (D26).
    const symbol = entity instanceof Insert && entity.block !== null && (survey || isSymbolBlock(entity.block));
    const at = !symbol && (entity instanceof Insert || entity instanceof TextEntity || entity instanceof MText) ? entity.insertPoint : null;
    if (at !== null && sink.drew) {
      const z = plan.insertion;
      sink.primitives.push(z === undefined ? { k: 'point', p: [at.x, at.y], kind: 'insertion', ...sink.topLayers() } : { k: 'point', p: [at.x, at.y], kind: 'insertion', z, ...sink.topLayers() });
    }
    // The corners of a viewport, an image and an underlay's clip are endpoints, and a dimension's definition points are nodes, as
    // AutoCAD's Endpoint and Node snaps find them (annotation PRD F1). Left out where nothing is drawn, as the insertion point is.
    if (sink.drew) {
      const frame = frameOf(entity);
      if (frame !== null) for (const p of frame.corners) sink.primitives.push({ k: 'point', p, kind: 'endpoint', ...sink.topLayers() });
      if (entity instanceof Dimension) for (const p of dimensionPoints(entity)) sink.primitives.push({ k: 'point', p, kind: 'node', ...sink.topLayers() });
      // A leader's tips and bends, and where its text hangs (annotation PRD D29), are nodes too.
      if (entity instanceof Leader || entity instanceof MultiLeader) for (const p of leaderPoints(entity)) sink.primitives.push({ k: 'point', p, kind: 'node', ...sink.topLayers() });
    }
    return { primitives: sink.primitives, extra: sink.extra, frames: sink.frames };
  }
}

/**
 * The heights an entity's primitives carry (D28), for the entity's own shapes only: nothing inside an INSERT's block, no
 * fills. A height of exactly 0 is none, except a survey point's.
 */
interface HeightPlan {
  /** The one height of a flat shape: its arcs, its segments, a POINT, an ellipse's chords too. */
  flat?: number;
  /** The heights at the two ends of each straight piece the entity draws, in the order it draws them. */
  pieces?: ([number | null, number | null] | undefined)[];
  /** The insertion point's height of a text or an INSERT. */
  insertion?: number;
  /** A survey point's height; absent when it has none. */
  survey?: number;
}

const heightOrNone = (height: number): number | undefined => (height === 0 ? undefined : height);
const endHeight = (height: number): number | null => (height === 0 ? null : height);

function pieceHeights(from: XYZ, to: XYZ): [number | null, number | null] | undefined {
  const z: [number | null, number | null] = [endHeight(from.z), endHeight(to.z)];
  return z[0] === null && z[1] === null ? undefined : z;
}

function heightPlanOf(entity: Entity, survey: boolean): HeightPlan {
  if (survey) {
    const height = surveyPointOf(entity as Insert).height;
    return height === null ? {} : { survey: height };
  }
  if (entity instanceof Line) return { pieces: [pieceHeights(entity.startPoint, entity.endPoint)] };
  if (entity instanceof Face3D) {
    const corners = [entity.firstCorner, entity.secondCorner, entity.thirdCorner, entity.fourthCorner];
    return { pieces: corners.map((from, i) => pieceHeights(from, corners[(i + 1) % 4])) };
  }
  if (entity instanceof Polyline3D) {
    if ((entity.flags & (PolylineFlags.SplineFit | PolylineFlags.CurveFit)) !== 0) return {};
    // The pieces the drawing code draws: between the corners that are not a spline's control points.
    const corners = entity.vertices.filter((v) => (v.flags & VertexFlags.SplineFrameControlPoint) === 0).map((v) => v.location);
    const closed = (entity.flags & PolylineFlags.ClosedPolylineOrClosedPolygonMeshInM) !== 0;
    const pieces: ([number | null, number | null] | undefined)[] = [];
    if (corners.length > 1) for (let i = 0; i < (closed ? corners.length : corners.length - 1); i++) pieces.push(pieceHeights(corners[i], corners[(i + 1) % corners.length]));
    return { pieces };
  }
  if (entity instanceof Point || entity instanceof Circle || entity instanceof Ellipse || entity instanceof LwPolyline || entity instanceof Polyline2D) {
    const flat = heightOrNone(turnedHeight(entity, elevationOf(entity)));
    return flat === undefined ? {} : { flat };
  }
  if (entity instanceof Insert || entity instanceof TextEntity || entity instanceof MText) {
    const insertion = heightOrNone(turnedHeight(entity, elevationOf(entity)));
    return insertion === undefined ? {} : { insertion };
  }
  return {};
}

// Collects primitives from what an entity draws. A chain of chords (an ellipse, a spline) gets its two ends as
// endpoints, unless it closes; a fill's loops become chords, which snap only to their nearest point (AutoCAD leaves
// hatches out of object snaps by default) and pick.
class PrimitiveSink implements DrawSink {
  readonly primitives: Primitive[] = [];
  readonly extra = new BoundsSink();
  /**
   * The drawn box of each placed symbol (D20), as a frame of six numbers: the box's corner, then its two edges, through the
   * INSERT's matrix. A click inside one picks the symbol, turned as the symbol is.
   */
  readonly frames: number[] = [];
  drew = false;
  // Inside a line style's geometry (`shape`): what is drawn there is `along`.
  private along = false;
  /** The heights the entity's own shapes get (D28). */
  plan: HeightPlan = {};
  private nextPiece = 0;
  private placed = 0;

  // The height of the next segment the entity draws itself: a piece of its own, or the one height of a flat shape.
  private segmentZ(chord: boolean): readonly [number | null, number | null] | undefined {
    if (this.along) return undefined;
    const { pieces, flat } = this.plan;
    if (pieces !== undefined) return chord ? undefined : pieces[this.nextPiece++];
    return flat !== undefined && (!chord || this.ellipse) ? [flat, flat] : undefined;
  }
  /** The entity is an ELLIPSE: its chords are marked, so a station can follow the chain. */
  ellipse = false;
  private chainStart: Vec2 | null = null;
  private chainEnd: Vec2 | null = null;
  private chainLayers: PrimitiveLayers & PrimitiveRole = {};
  /** The top-level layer, from the first primitive drawn. */
  private top: number | null = null;

  /**
   * `keepLayers`: each primitive carries its layers (§5.24). `where` is the entity being collected, whose layer a placed
   * symbol's primitives take: the sink is offered the block, not the style it is drawn in (D26).
   */
  constructor(
    private readonly keepLayers = false,
    private readonly where?: { readonly context: DrawContext; readonly mode: LayerMode; readonly layer: Layer | null; readonly survey?: boolean },
  ) {}

  /**
   * A placed symbol (D26): its INSERT's cell snaps at its insertion point (the block's base point) and its snap points,
   * and what it draws is not offered. True when the block is a symbol's, so the block's entities are not drawn.
   * Everything on the INSERT's own layer, nested or not: the layer state hides it as it hides the INSERT.
   */
  block(record: BlockRecord, matrix: Matrix): boolean {
    if (this.where?.survey !== true && !isSymbolBlock(record)) return false;
    const where = this.where;
    // The layer filter (`drawEntity`'s mode) hides what the drawing's own layer state hides.
    if (where !== undefined && where.mode !== 'all') {
      const hides = where.context.hidden(where.layer) || where.context.frozen(where.layer);
      if (hides !== (where.mode === 'hidden')) return true;
    }
    this.drew = true;
    this.frame(record, matrix);
    const layers: PrimitiveLayers & PrimitiveRole = this.along ? { along: true } : {};
    if (this.keepLayers && where !== undefined && where.layer !== null) {
      const index = where.context.indexOf(where.layer);
      this.top ??= index;
      layers.layer = index;
      layers.top = index;
    }
    const place = (x: number, y: number): Vec2 => [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]];
    const base = record.begin.basePoint;
    // A survey point is a node, as the POINT it would be without a number; a symbol has an insertion point.
    const z = this.along || this.placed++ > 0 ? undefined : where?.survey === true ? this.plan.survey : this.plan.insertion;
    const hotspot: Primitive = { k: 'point', p: place(base.x, base.y), kind: where?.survey === true ? 'node' : 'insertion', ...layers };
    if (z !== undefined) hotspot.z = z;
    this.primitives.push(hotspot);
    for (const [x, y] of snapPointsOf(record)) this.primitives.push({ k: 'point', p: place(x, y), kind: 'node', ...layers });
    return true;
  }

  // The symbol's drawn box (D20): the block's contents through the matrix, kept as a frame and in the entity's box.
  private frame(record: BlockRecord, matrix: Matrix): void {
    const context = this.where?.context;
    if (context === undefined || this.along) return;
    const local = blockBounds(record, IDENTITY, context);
    if (local === null) return;
    const [x0, y0, x1, y1] = local;
    const at = (x: number, y: number): Vec2 => [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]];
    const o = at(x0, y0);
    const e1: Vec2 = [matrix[0] * (x1 - x0), matrix[1] * (x1 - x0)];
    const e2: Vec2 = [matrix[2] * (y1 - y0), matrix[3] * (y1 - y0)];
    this.frames.push(o[0], o[1], e1[0], e1[1], e2[0], e2[1]);
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) this.extra.add(o[0] + u * e1[0] + v * e2[0], o[1] + u * e1[1] + v * e2[1]);
  }

  /** What a line style draws along a path comes between `shape(true)` and `shape(false)`. */
  shape(inside: boolean): void {
    this.along = inside;
  }

  /** The entity's own layer where it stands, for its insertion point. */
  topLayers(): PrimitiveLayers {
    return this.top === null ? {} : { layer: this.top, top: this.top };
  }

  private layersOf(style: DrawStyle): PrimitiveLayers & PrimitiveRole {
    if (!this.keepLayers) return this.along ? { along: true } : {};
    this.top ??= style.top;
    return this.along ? { layer: style.layer, top: style.top, along: true } : { layer: style.layer, top: style.top };
  }

  segment(a: Vec2, b: Vec2, _dist: number, style: DrawStyle, chord?: boolean): void {
    this.drew = true;
    const layers = this.layersOf(style);
    const z = this.segmentZ(chord === true);
    if (!chord) {
      this.endChain();
      this.primitives.push(z === undefined ? { k: 'segment', a, b, ...layers } : { k: 'segment', a, b, z, ...layers });
      return;
    }
    if (this.chainEnd === null || this.chainEnd[0] !== a[0] || this.chainEnd[1] !== a[1]) {
      this.endChain();
      this.chainStart = a;
      this.chainLayers = layers;
    }
    this.chainEnd = b;
    const chordPrimitive: Primitive = this.ellipse ? { k: 'segment', a, b, chord: true, ellipse: true, ...layers } : { k: 'segment', a, b, chord: true, ...layers };
    if (z !== undefined) chordPrimitive.z = z;
    this.primitives.push(chordPrimitive);
  }

  arc(center: Vec2, radius: number, start: number, sweep: number, _dist: number, style: DrawStyle): void {
    this.drew = true;
    this.endChain();
    const full = Math.abs(sweep) >= 2 * Math.PI - 1e-12;
    const from = sweep >= 0 ? start : start + sweep;
    const z = this.along ? undefined : this.plan.flat;
    const arc: Primitive = { k: 'arc', c: center, r: radius, start: normalize(from), end: normalize(from + Math.abs(sweep)), full, ...this.layersOf(style) };
    if (z !== undefined) arc.z = z;
    this.primitives.push(arc);
  }

  point(at: Vec2, style: DrawStyle): void {
    this.drew = true;
    this.endChain();
    const z = this.along ? undefined : this.plan.flat;
    const node: Primitive = { k: 'point', p: at, kind: 'node', ...this.layersOf(style) };
    if (z !== undefined) node.z = z;
    this.primitives.push(node);
  }

  glyph(matrix: Matrix, glyph: GlyphRef, style: DrawStyle): void {
    this.drew = true;
    this.layersOf(style);
    this.extra.glyph(matrix, glyph);
  }

  fill(loops: number[][], style: DrawStyle): void {
    this.drew = true;
    this.endChain();
    const layers = this.layersOf(style);
    for (const loop of loops) {
      for (let i = 0; i < loop.length; i += 2) {
        const j = (i + 2) % loop.length;
        this.primitives.push({ k: 'segment', a: [loop[i], loop[i + 1]], b: [loop[j], loop[j + 1]], chord: true, fill: true, ...layers });
      }
    }
  }

  endChain(): void {
    if (this.chainStart !== null && this.chainEnd !== null) {
      // A whole ellipse ends where it began, up to rounding (cos 2π is not quite cos 0).
      const scale = 1 + Math.abs(this.chainStart[0]) + Math.abs(this.chainStart[1]);
      const closed = Math.hypot(this.chainStart[0] - this.chainEnd[0], this.chainStart[1] - this.chainEnd[1]) <= 1e-12 * scale;
      if (!closed) {
        this.primitives.push({ k: 'point', p: this.chainStart, kind: 'endpoint', ...this.chainLayers });
        this.primitives.push({ k: 'point', p: this.chainEnd, kind: 'endpoint', ...this.chainLayers });
      }
    }
    this.chainStart = null;
    this.chainEnd = null;
    this.chainLayers = {};
  }
}

const normalize = (angle: number): number => ((angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);

function grow(box: BoundsSink, p: Primitive): void {
  if (p.k === 'point') box.add(p.p[0], p.p[1]);
  else if (p.k === 'segment') box.segment(p.a, p.b);
  else box.arc(p.c, p.r, p.start, p.full ? 2 * Math.PI : ccwSweep(p.start, p.end));
}

/** The angle halfway along a counter-clockwise arc. */
export const arcMiddle = (start: number, end: number): number => start + ccwSweep(start, end) / 2;
