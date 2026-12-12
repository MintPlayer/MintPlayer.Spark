import type { Segment } from './curves';
import { EPSILON } from './geometry';

/**
 * Whether two path pieces that follow each other meet nowhere but at their joint, `first` ending exactly where `second`
 * starts. The offset's self-intersection search passes such a pair by, because `intersectSegments` would find only the
 * joint, which the search ignores anyway. At 10⁵ vertices almost every pair the search compares is a pair of
 * neighbours, and comparing them cost a third of the run (PRD §5.47).
 *
 * The answer is "yes" only on conditions that leave `intersectSegments` (at the same tolerance) nothing else to find.
 * Anything else answers "no", and the pair is compared as before:
 * - two lines that turn by less than a right angle, each longer than the tolerance. Each far end then lies beyond the
 *   joint, as seen from the other line, so its nearest point there is the joint itself. If they are parallel at the
 *   tolerance, their overlap is just the joint; if not, their crossing is the joint exactly (the two cross products
 *   `intersectSegments` divides are the same numbers).
 * - two lines that fold back further: each far end lies off the other's line, so they are not parallel either.
 * - a line and an arc:
 *   - the line touches the arc's circle at the joint (a round join's tangent), so the circle's second crossing with
 *     the line lies within the tolerance of the joint;
 *   - the line's far end lies off the circle;
 *   - the arc's far end lies off the line segment (`intersectSegments` measures to the segment, not to its line).
 * - two arcs: always "no".
 * "Off" means by twice the tolerance, so that rounding cannot put a pair on the other side of `intersectSegments`' own
 * test; the second crossing must be within half of it.
 *
 * Plain arithmetic, no vectors or angles: it runs once for every neighbour pair. The centre and radius are `arcOf`'s,
 * computed the same way.
 */
export function meetOnlyAtJoint(first: Segment, second: Segment, tolerance: number): boolean {
  const jx = first.b[0];
  const jy = first.b[1];
  if (jx !== second.a[0] || jy !== second.a[1]) return false;
  const firstBent = Math.abs(first.bulge) >= EPSILON;
  const secondBent = Math.abs(second.bulge) >= EPSILON;
  if (firstBent && secondBent) return false;
  const margin = 2 * tolerance;

  if (!firstBent && !secondBent) {
    const ix = jx - first.a[0];
    const iy = jy - first.a[1];
    const ox = second.b[0] - jx;
    const oy = second.b[1] - jy;
    const lengthIn = Math.sqrt(ix * ix + iy * iy);
    const lengthOut = Math.sqrt(ox * ox + oy * oy);
    if (ix * ox + iy * oy > 0) return lengthIn > margin && lengthOut > margin;
    // |into × out| / |out| is how far first.a lies off the second line; / |into|, second.b off the first.
    const area = Math.abs(ix * oy - iy * ox);
    return area > margin * lengthOut && area > margin * lengthIn;
  }

  const arc = firstBent ? first : second;
  const lineEnd = firstBent ? second.b : first.a;
  const arcEnd = firstBent ? first.a : second.b;
  const chordX = arc.b[0] - arc.a[0];
  const chordY = arc.b[1] - arc.a[1];
  const chord = Math.sqrt(chordX * chordX + chordY * chordY);
  if (chord < EPSILON) return false;
  const inverse = 1 / chord;
  const ux = chordX * inverse;
  const uy = chordY * inverse;
  const bulge = arc.bulge;
  const k = ((1 - bulge * bulge) / (4 * bulge)) * chord;
  const cx = (arc.a[0] + arc.b[0]) / 2 + -uy * k;
  const cy = (arc.a[1] + arc.b[1]) / 2 + ux * k;
  const radius = (chord * (1 + bulge * bulge)) / (4 * Math.abs(bulge));

  const dx = lineEnd[0] - jx;
  const dy = lineEnd[1] - jy;
  const lineLength = Math.sqrt(dx * dx + dy * dy);
  // The line through the joint crosses the circle a second time 2 (centre − joint) · û from the joint.
  if (Math.abs(2 * ((cx - jx) * dx + (cy - jy) * dy)) > (tolerance / 2) * lineLength) return false;
  const ex = lineEnd[0] - cx;
  const ey = lineEnd[1] - cy;
  if (Math.abs(Math.sqrt(ex * ex + ey * ey) - radius) <= margin) return false;
  // The arc's far end to the line segment: to the joint, to the line's far end, or square to the line between them.
  const px = arcEnd[0] - jx;
  const py = arcEnd[1] - jy;
  const along = px * dx + py * dy;
  if (along <= 0) return Math.sqrt(px * px + py * py) > margin;
  if (along >= lineLength * lineLength) {
    const qx = arcEnd[0] - lineEnd[0];
    const qy = arcEnd[1] - lineEnd[1];
    return Math.sqrt(qx * qx + qy * qy) > margin;
  }
  return Math.abs(dx * py - dy * px) > margin * lineLength;
}
