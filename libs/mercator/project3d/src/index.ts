// @mintplayer/mercator-project3d: bodies in 3D as line drawings (docs/mercator_3d_views_PRD.md D13). It knows no app, no board and
// no screen: triangles go in, and lines on a sheet come out, at true size.

export type { Body, Vec3 } from './body';
export type { Facing, LineKind, LineOptions, ViewLine } from './lines';
export { viewLines } from './lines';
