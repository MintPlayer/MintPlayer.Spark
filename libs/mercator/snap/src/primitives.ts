import { ccwSweep, type Vec2 } from '@mintplayer/mercator-core';
import { Insert, MText, TextEntity, type Entity } from '@mintplayer/mercator-cad';
import { BoundsSink, drawEntity, type DrawContext, type DrawSink } from '@mintplayer/mercator-render';

/** What an entity is made of, as far as snapping and picking are concerned. */
export type Primitive =
  /** A point to snap to: a POINT entity (node), a text's or INSERT's insertion point, an end of a curve drawn as chords. */
  | { k: 'point'; p: Vec2; kind: 'node' | 'insertion' | 'endpoint' }
  /** `chord`: a piece of a curve (an ellipse, a spline, a fill's edge), whose ends and middle are not the curve's. */
  | { k: 'segment'; a: Vec2; b: Vec2; chord?: true }
  /** A counter-clockwise arc; `full` for a circle, which has no ends. */
  | { k: 'arc'; c: Vec2; r: number; start: number; end: number; full: boolean };

export type Box = [number, number, number, number];

/**
 * An entity's primitives are indexed in runs of this many, so a long road edge or a hatch with 10k boundary vertices
 * doesn't make every query near it walk all its segments (S2).
 */
export const RUN = 32;

/**
 * An entity's snap geometry, from the drawing code (`draw.ts`): what it draws, the contents of an INSERT's block
 * included, so snapping, picking, rendering and the cells' boxes share one geometry (D33). What a hidden layer holds
 * draws nothing, so it doesn't snap either.
 */
export class EntityGeometry {
  // The primitives of entities that span more than one run, so a query doesn't redraw a 10k-vertex hatch per run.
  private readonly runs = new WeakMap<Entity, Primitive[]>();

  constructor(readonly context: DrawContext) {}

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
    const sink = new PrimitiveSink();
    drawEntity(entity, sink, this.context);
    sink.endChain();
    // The insertion point of what has one, where it stands itself (not inside an INSERT's block).
    const at = entity instanceof Insert || entity instanceof TextEntity || entity instanceof MText ? entity.insertPoint : null;
    if (at !== null && sink.drew) sink.primitives.push({ k: 'point', p: [at.x, at.y], kind: 'insertion' });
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
  private chainStart: Vec2 | null = null;
  private chainEnd: Vec2 | null = null;

  segment(a: Vec2, b: Vec2, _dist: number, _style: unknown, chord?: boolean): void {
    this.drew = true;
    if (!chord) {
      this.endChain();
      this.primitives.push({ k: 'segment', a, b });
      return;
    }
    if (this.chainEnd === null || this.chainEnd[0] !== a[0] || this.chainEnd[1] !== a[1]) {
      this.endChain();
      this.chainStart = a;
    }
    this.chainEnd = b;
    this.primitives.push({ k: 'segment', a, b, chord: true });
  }

  arc(center: Vec2, radius: number, start: number, sweep: number): void {
    this.drew = true;
    this.endChain();
    const full = Math.abs(sweep) >= 2 * Math.PI - 1e-12;
    const from = sweep >= 0 ? start : start + sweep;
    this.primitives.push({ k: 'arc', c: center, r: radius, start: normalize(from), end: normalize(from + Math.abs(sweep)), full });
  }

  point(at: Vec2): void {
    this.drew = true;
    this.endChain();
    this.primitives.push({ k: 'point', p: at, kind: 'node' });
  }

  glyph(at: Vec2, height: number): void {
    this.drew = true;
    this.extra.glyph(at, height);
  }

  fill(loops: number[][]): void {
    this.drew = true;
    this.endChain();
    for (const loop of loops) {
      for (let i = 0; i < loop.length; i += 2) {
        const j = (i + 2) % loop.length;
        this.primitives.push({ k: 'segment', a: [loop[i], loop[i + 1]], b: [loop[j], loop[j + 1]], chord: true });
      }
    }
  }

  endChain(): void {
    if (this.chainStart !== null && this.chainEnd !== null) {
      // A whole ellipse ends where it began, up to rounding (cos 2π is not quite cos 0).
      const scale = 1 + Math.abs(this.chainStart[0]) + Math.abs(this.chainStart[1]);
      const closed = Math.hypot(this.chainStart[0] - this.chainEnd[0], this.chainStart[1] - this.chainEnd[1]) <= 1e-12 * scale;
      if (!closed) {
        this.primitives.push({ k: 'point', p: this.chainStart, kind: 'endpoint' });
        this.primitives.push({ k: 'point', p: this.chainEnd, kind: 'endpoint' });
      }
    }
    this.chainStart = null;
    this.chainEnd = null;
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
