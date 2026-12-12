import { arcSegment, distance, GEOMETRY_TOLERANCE, normalizeAngle, reverseSegment, TAU, type Segment } from '@mintplayer/mercator-core';
import type { Primitive } from './primitives';

// The shape an entity's snap primitives make (docs/mercator_line_tools_PRD.md, S2): a chain of segments in order, open or
// closed. A command that picked an object reads from it whether the object is closed (Split asks a second place, Connect
// refuses), and the end and the end segment an Extend moves, which the one clicked segment of a polyline cannot say.

/** An entity's segments in order along it, and whether it closes on itself. */
export interface ShapeChain {
  /** From one end to the other (open), or all the way round (closed). Arcs carry their bulge. */
  readonly segments: readonly Segment[];
  readonly closed: boolean;
}

const SAME = GEOMETRY_TOLERANCE * 10;

/**
 * The chain the primitives of one entity make: lines and arcs end to end, a circle as two half circles. Null for what is no
 * chain: nothing to follow (a point), a curve drawn as chords (an ellipse, a spline), or pieces that do not meet end to end.
 */
export function chainOf(primitives: readonly Primitive[]): ShapeChain | null {
  const items: Segment[] = [];
  for (const p of primitives) {
    if (p.k === 'point') continue;
    if (p.k === 'segment') {
      if (p.chord === true) return null;
      items.push({ a: p.a, b: p.b, bulge: 0 });
      continue;
    }
    if (p.full) {
      if (primitives.some((q) => q !== p && q.k !== 'point')) return null;
      return { segments: [arcSegment(p.c, p.r, 0, Math.PI), arcSegment(p.c, p.r, Math.PI, Math.PI)], closed: true };
    }
    const sweep = normalizeAngle(p.end - p.start);
    items.push(arcSegment(p.c, p.r, p.start, sweep > 1e-12 ? sweep : TAU - 1e-9));
  }
  if (items.length === 0) return null;
  // An end that no other piece ends at starts the chain; a closed one starts anywhere.
  const dangling = (index: number, end: 'a' | 'b'): boolean => !items.some((other, j) => j !== index && (distance(other.a, items[index][end]) <= SAME || distance(other.b, items[index][end]) <= SAME));
  let start = 0;
  let flip = false;
  for (let i = 0; i < items.length; i++) {
    if (dangling(i, 'a')) {
      start = i;
      break;
    }
    if (dangling(i, 'b')) {
      start = i;
      flip = true;
      break;
    }
  }
  const rest = items.filter((_, i) => i !== start);
  const chain: Segment[] = [flip ? reverseSegment(items[start]) : items[start]];
  while (rest.length > 0) {
    const tail = chain[chain.length - 1].b;
    const at = rest.findIndex((s) => distance(s.a, tail) <= SAME || distance(s.b, tail) <= SAME);
    if (at < 0) return null;
    const [next] = rest.splice(at, 1);
    chain.push(distance(next.a, tail) <= SAME ? next : reverseSegment(next));
  }
  const closed = chain.length > 1 && distance(chain[chain.length - 1].b, chain[0].a) <= SAME;
  return { segments: chain, closed };
}
