import type { ShapeGeometry } from '@mintplayer/mercator-annotate';
import type { Primitive } from '@mintplayer/mercator-snap';

// The geometry of a shape for the link of a dimension (annotation PRD D6), from the pieces the page's snaps hold of it: a line, an arc,
// a circle, a point, or a chain of lines and arcs as a polyline. The chain runs in the order the drawing has the pieces.

const SAME = 1e-9;
const near = (a: readonly number[], b: readonly number[]): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) <= SAME * Math.max(1, Math.abs(a[0]), Math.abs(a[1]));

const sweepOf = (start: number, end: number): number => {
  const sweep = (end - start) % (2 * Math.PI);
  return sweep <= 0 ? sweep + 2 * Math.PI : sweep;
};

/** The shape these pieces make, or undefined when they make none a link can follow (pieces apart, an ellipse's chords). */
export function geometryOfPrimitives(pieces: readonly Primitive[]): ShapeGeometry | undefined {
  const drawn = pieces.filter((piece) => piece.k !== 'point' || piece.kind === 'node');
  if (drawn.length === 1) {
    const only = drawn[0];
    if (only.k === 'point') return { kind: 'point', at: [only.p[0], only.p[1]] };
    if (only.k === 'segment') return only.chord === true ? undefined : { kind: 'line', a: [only.a[0], only.a[1]], b: [only.b[0], only.b[1]] };
    return only.full ? { kind: 'circle', center: [only.c[0], only.c[1]], radius: only.r } : { kind: 'arc', center: [only.c[0], only.c[1]], radius: only.r, start: only.start, end: only.end };
  }
  const chain = drawn.filter((piece): piece is Exclude<Primitive, { k: 'point' }> => piece.k !== 'point');
  if (chain.length < 2 || chain.some((piece) => (piece.k === 'segment' && piece.chord === true) || (piece.k === 'arc' && piece.full))) return undefined;
  const points: [number, number][] = [];
  const bulges: number[] = [];
  let end: readonly number[] | null = null;
  for (const piece of chain) {
    const [from, to, bulge] =
      piece.k === 'segment'
        ? [piece.a, piece.b, 0]
        : [[piece.c[0] + piece.r * Math.cos(piece.start), piece.c[1] + piece.r * Math.sin(piece.start)], [piece.c[0] + piece.r * Math.cos(piece.end), piece.c[1] + piece.r * Math.sin(piece.end)], Math.tan(sweepOf(piece.start, piece.end) / 4)];
    if (end !== null && !near(end, from)) return undefined;
    if (end === null) points.push([from[0], from[1]]);
    bulges.push(bulge as number);
    end = to;
    points.push([to[0], to[1]]);
  }
  const closed = points.length > 2 && near(points[0], points[points.length - 1]);
  if (closed) points.pop();
  else bulges.push(0);
  return { kind: 'polyline', points, closed, bulges };
}
