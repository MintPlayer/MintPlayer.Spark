import type { SnapKind } from './snap-index';

/**
 * AutoCAD's object-snap markers (PRD §5.24), as SVG paths in CSS pixels around the snap at (0, 0), to be stroked: the
 * square endpoint, the triangle midpoint, the circle centre, and so on.
 */
const CIRCLE = 'M-6,0A6,6 0 1,0 6,0A6,6 0 1,0 -6,0';

export const SNAP_GLYPHS: Readonly<Record<SnapKind, string>> = {
  endpoint: 'M-6,-6H6V6H-6Z',
  midpoint: 'M0,-7L7,5H-7Z',
  center: CIRCLE,
  node: `${CIRCLE}M-4,-4L4,4M-4,4L4,-4`,
  quadrant: 'M0,-7L7,0L0,7L-7,0Z',
  intersection: 'M-6,-6L6,6M-6,6L6,-6',
  insertion: 'M-6,-6H2V-2H6V6H-2V2H-6Z',
  perpendicular: 'M-6,-6V6H6M-6,0H0V6',
  tangent: `${CIRCLE}M-6,-6H6`,
  nearest: 'M-6,-6H6L-6,6H6Z',
  // A dotted-line cross with a dash through it, and two parallel strokes.
  extension: 'M-6,0H-2M2,0H6M0,-3V3',
  parallel: 'M-6,2L2,-6M-2,6L6,-2',
  // Point-on-shape PRD D16: a line with three ticks, the shape cut in parts.
  division: 'M-7,0H7M-4,-4V4M0,-4V4M4,-4V4',
};
