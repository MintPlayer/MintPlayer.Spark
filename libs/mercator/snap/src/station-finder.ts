import { distance, GEOMETRY_TOLERANCE, type Vec2 } from '@mintplayer/mercator-core';
import type { MeasureContext } from './measure-tool';
import type { Box, Primitive } from './primitives';
import { boxDistance, intersect, type SnapOn } from './snap-index';
import { chainTrack, stationOf, trackOf, type Station, type Track } from './stations';

// The station a snap's shape gives (point-on-shape PRD D7, S2): the snap carries its curve (`SnapResult.on`); this adds what
// a circle or an ellipse needs besides it, the nearest crossings either side, and keeps the last shape's, since a hover
// stays on one shape for many moves.

interface Base {
  readonly track: Track;
  /** Where other snappable shapes cross a closed track, by its `s`; null for an open one. */
  readonly crossings: number[] | null;
}

/** A shape's neighbouring points, kept for the shape the cursor stays on. */
export class StationFinder {
  private key = '';
  private revision = -1;
  private hidden: unknown = null;
  private edits: string | undefined;
  private base: Base | null = null;

  /** The station of the curve a snap lies on, for the click at `click`; null for a shape with no two neighbours. */
  stationFor(on: SnapOn, click: Vec2, context: MeasureContext): Station | null {
    const base = this.baseOf(on, context);
    return base === null ? null : stationOf(base.track, click, base.crossings);
  }

  private baseOf(on: SnapOn, context: MeasureContext): Base | null {
    const p = on.primitive;
    const key = p.k === 'segment' ? (p.chord === true ? `${on.id}|chain` : `${on.id}|${p.a}|${p.b}`) : `${on.id}|${p.c}|${p.r}|${p.start}|${p.end}|${p.full}`;
    const revision = context.snaps.revision;
    if (key === this.key && revision === this.revision && context.snapHidden === this.hidden && context.edits === this.edits) return this.base;
    this.key = key;
    this.revision = revision;
    this.hidden = context.snapHidden;
    this.edits = context.edits;
    this.base = this.build(on, context);
    return this.base;
  }

  private build(on: SnapOn, context: MeasureContext): Base | null {
    const p = on.primitive;
    if (p.k === 'segment' && p.chord === true) return p.ellipse === true ? this.ellipse(on.id, context) : null;
    const track = trackOf(p);
    if (track === null) return null;
    if (!track.closed) return { track, crossings: null };
    // A circle: the shapes that cross it are those whose box reaches the ring.
    const arc = p as Extract<Primitive, { k: 'arc' }>;
    const [cx, cy] = arc.c;
    const window: Box = [cx - arc.r, cy - arc.r, cx + arc.r, cy + arc.r];
    const slack = GEOMETRY_TOLERANCE;
    const accept = (box: Box): boolean => {
      const farthest = Math.hypot(Math.max(Math.abs(cx - box[0]), Math.abs(cx - box[2])), Math.max(Math.abs(cy - box[1]), Math.abs(cy - box[3])));
      return boxDistance(arc.c, box) <= arc.r + slack && farthest >= arc.r - slack;
    };
    const others = context.snaps.primitivesIn(window, accept, on.id, context.drawn, context.snapHidden, context.edits);
    const crossings: number[] = [];
    for (const other of others) for (const point of intersect(arc, other)) crossings.push(track.param(point));
    return { track, crossings };
  }

  /** An ellipse: its chords, in order, are the chain; crossed by the other snappable shapes. */
  private ellipse(id: string, context: MeasureContext): Base | null {
    const found = context.snaps.primitivesByEntity(new Set([id]), context.drawn, context.edits, context.snapHidden).get(id) ?? [];
    const chords = found.filter((q): q is Extract<Primitive, { k: 'segment' }> => q.k === 'segment' && q.chord === true && q.ellipse === true);
    if (chords.length === 0) return null;
    const tolerance = GEOMETRY_TOLERANCE;
    const points: Vec2[] = [chords[0].a];
    for (const chord of chords) {
      // A chord a hidden layer took out leaves a gap: there is no chain then.
      if (distance(points[points.length - 1], chord.a) > tolerance) return null;
      points.push(chord.b);
    }
    const closed = distance(points[0], points[points.length - 1]) <= tolerance;
    if (closed) points.pop();
    const track = chainTrack(points, closed);
    if (track === null) return null;
    if (!closed) return { track, crossings: null };
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of points) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
    const window: Box = [minX, minY, maxX, maxY];
    const others = context.snaps.primitivesIn(window, () => true, id, context.drawn, context.snapHidden, context.edits);
    const crossings: number[] = [];
    for (const other of others) {
      if (other.k === 'point') continue;
      for (let i = 0; i < points.length; i++) {
        const chord: Primitive = { k: 'segment', a: points[i], b: points[(i + 1) % points.length] };
        for (const point of intersect(chord, other)) crossings.push(track.param(point));
      }
    }
    return { track, crossings };
  }
}
