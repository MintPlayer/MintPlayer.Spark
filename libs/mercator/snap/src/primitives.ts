import { ccwSweep, type Vec2 } from '@mintplayer/mercator-core';
import { Ellipse, Insert, isSurveyPoint, MText, Point, readKeyValues, STYLE_APP, TextEntity, type BlockRecord, type Entity, type Layer } from '@mintplayer/mercator-cad';
import { BoundsSink, drawEntity, type DrawContext, type DrawSink, type DrawStyle, type LayerMode, type Matrix } from '@mintplayer/mercator-render';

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

/** What an entity is made of, as far as snapping and picking are concerned. */
export type Primitive = PrimitiveLayers &
  (
    /** A point to snap to: a POINT entity (node), a text's or INSERT's insertion point, an end of a curve drawn as chords. */
    | { k: 'point'; p: Vec2; kind: 'node' | 'insertion' | 'endpoint' }
    /**
     * `chord`: a piece of a curve (an ellipse, a spline, a fill's edge), whose ends and middle are not the curve's.
     * `ellipse`: the chord belongs to an ELLIPSE entity, whose chords make the chain a point is placed along (point-on-shape PRD D7, D8).
     */
    | { k: 'segment'; a: Vec2; b: Vec2; chord?: true; ellipse?: true }
    /** A counter-clockwise arc; `full` for a circle, which has no ends. */
    | { k: 'arc'; c: Vec2; r: number; start: number; end: number; full: boolean }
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

  /** The entity's index items, each a run of up to RUN primitives, with its box; none when it has nothing to snap. */
  items(entity: Entity): { sub: number; box: Box }[] {
    const { primitives, extra } = this.collect(entity);
    this.runs.delete(entity);
    if (primitives.length > RUN) this.runs.set(entity, primitives);
    const items: { sub: number; box: Box }[] = [];
    for (let sub = 0; sub * RUN < Math.max(primitives.length, 1); sub++) {
      const box = new BoundsSink();
      for (const p of primitives.slice(sub * RUN, (sub + 1) * RUN)) grow(box, p);
      // A text's glyphs are picked with its first run.
      if (sub === 0 && extra.minX <= extra.maxX) {
        box.add(extra.minX, extra.minY);
        box.add(extra.maxX, extra.maxY);
      }
      const bounds = box.bounds();
      if (bounds) items.push({ sub, box: bounds });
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

  private collect(entity: Entity): { primitives: Primitive[]; extra: BoundsSink } {
    // A survey point snaps as a symbol does, at the point, whatever its block draws (surveying PRD D1).
    const survey = isSurveyPoint(entity);
    const sink = new PrimitiveSink(this.layers === 'all', { context: this.context, mode: this.layers, layer: entity.layer, survey });
    sink.ellipse = entity instanceof Ellipse;
    drawEntity(entity, sink, this.context, this.layers);
    sink.endChain();
    // The insertion point of what has one, where it stands itself (not inside an INSERT's block): on its top-level layer.
    // A symbol's INSERT has its own, which the sink took for each cell of an array (D26).
    const symbol = entity instanceof Insert && entity.block !== null && (survey || isSymbolBlock(entity.block));
    const at = !symbol && (entity instanceof Insert || entity instanceof TextEntity || entity instanceof MText) ? entity.insertPoint : null;
    if (at !== null && sink.drew) sink.primitives.push({ k: 'point', p: [at.x, at.y], kind: 'insertion', ...sink.topLayers() });
    return { primitives: sink.primitives, extra: sink.extra };
  }
}

// Collects primitives from what an entity draws. A chain of chords (an ellipse, a spline) gets its two ends as
// endpoints, unless it closes; a fill's loops become chords, which snap only to their nearest point (AutoCAD leaves
// hatches out of object snaps by default) and pick.
class PrimitiveSink implements DrawSink {
  readonly primitives: Primitive[] = [];
  readonly extra = new BoundsSink();
  drew = false;
  /** The entity is an ELLIPSE: its chords are marked, so a station can follow the chain. */
  ellipse = false;
  private chainStart: Vec2 | null = null;
  private chainEnd: Vec2 | null = null;
  private chainLayers: PrimitiveLayers = {};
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
    const layers: PrimitiveLayers = {};
    if (this.keepLayers && where !== undefined && where.layer !== null) {
      const index = where.context.indexOf(where.layer);
      this.top ??= index;
      layers.layer = index;
      layers.top = index;
    }
    const place = (x: number, y: number): Vec2 => [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]];
    const base = record.begin.basePoint;
    // A survey point is a node, as the POINT it would be without a number; a symbol has an insertion point.
    this.primitives.push({ k: 'point', p: place(base.x, base.y), kind: where?.survey === true ? 'node' : 'insertion', ...layers });
    for (const [x, y] of snapPointsOf(record)) this.primitives.push({ k: 'point', p: place(x, y), kind: 'node', ...layers });
    return true;
  }

  /** The entity's own layer where it stands, for its insertion point. */
  topLayers(): PrimitiveLayers {
    return this.top === null ? {} : { layer: this.top, top: this.top };
  }

  private layersOf(style: DrawStyle): PrimitiveLayers {
    if (!this.keepLayers) return {};
    this.top ??= style.top;
    return { layer: style.layer, top: style.top };
  }

  segment(a: Vec2, b: Vec2, _dist: number, style: DrawStyle, chord?: boolean): void {
    this.drew = true;
    const layers = this.layersOf(style);
    if (!chord) {
      this.endChain();
      this.primitives.push({ k: 'segment', a, b, ...layers });
      return;
    }
    if (this.chainEnd === null || this.chainEnd[0] !== a[0] || this.chainEnd[1] !== a[1]) {
      this.endChain();
      this.chainStart = a;
      this.chainLayers = layers;
    }
    this.chainEnd = b;
    this.primitives.push(this.ellipse ? { k: 'segment', a, b, chord: true, ellipse: true, ...layers } : { k: 'segment', a, b, chord: true, ...layers });
  }

  arc(center: Vec2, radius: number, start: number, sweep: number, _dist: number, style: DrawStyle): void {
    this.drew = true;
    this.endChain();
    const full = Math.abs(sweep) >= 2 * Math.PI - 1e-12;
    const from = sweep >= 0 ? start : start + sweep;
    this.primitives.push({ k: 'arc', c: center, r: radius, start: normalize(from), end: normalize(from + Math.abs(sweep)), full, ...this.layersOf(style) });
  }

  point(at: Vec2, style: DrawStyle): void {
    this.drew = true;
    this.endChain();
    this.primitives.push({ k: 'point', p: at, kind: 'node', ...this.layersOf(style) });
  }

  glyph(at: Vec2, height: number, _rotation: number, _width: number, _index: number, style: DrawStyle): void {
    this.drew = true;
    this.layersOf(style);
    this.extra.glyph(at, height);
  }

  fill(loops: number[][], style: DrawStyle): void {
    this.drew = true;
    this.endChain();
    const layers = this.layersOf(style);
    for (const loop of loops) {
      for (let i = 0; i < loop.length; i += 2) {
        const j = (i + 2) % loop.length;
        this.primitives.push({ k: 'segment', a: [loop[i], loop[i + 1]], b: [loop[j], loop[j + 1]], chord: true, ...layers });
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
