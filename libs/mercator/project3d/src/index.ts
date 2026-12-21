// @mintplayer/mercator-project3d: bodies in 3D as line drawings (docs/mercator_3d_views_PRD.md D13, D14). It knows no app, no board
// and no screen: triangles go in, and lines, arcs and ellipses on a sheet come out, at true size.

export type { Body, Vec3 } from './body';
export type { RoundShape, StraightShape, ViewShape } from './drawing';
export { viewShapes } from './drawing';
export type { Feature, Features } from './features';
export { featuresOf } from './features';
export type { Facing, LineKind, LineOptions, ViewLine } from './lines';
export { viewLines } from './lines';
export type { Anchor, Mark, Measure, NamedPrism, Place } from './names';
export { NamedBody, measured } from './names';
