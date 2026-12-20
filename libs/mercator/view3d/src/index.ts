// @mintplayer/mercator-view3d: Mercator's framework-free 3D library on WebGL2 (docs/mercator_pcb_PRD.md D20, §5.10).
// Units are mm, right-handed, z up.

export type { Bounds3, Mat4, Rgba, Vec3 } from './math';
export {
  boundsCenter,
  boundsRadius,
  mat4Determinant3,
  mat4Identity,
  mat4Invert,
  mat4LookAt,
  mat4Multiply,
  mat4Ortho,
  mat4Perspective,
  mat4RotateX,
  mat4RotateY,
  mat4RotateZ,
  mat4Scale,
  mat4Translate,
  transformDirection,
  transformPoint,
  unionBounds,
  vec3Add,
  vec3Cross,
  vec3Dot,
  vec3Length,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
} from './math';

export type { Loops, MeshData } from './mesh';
export {
  box,
  computeNormals,
  extrudePolygon,
  flatPolygon,
  mergeMeshes,
  meshBounds,
  strokeOutline,
  transformMesh,
  tube,
} from './mesh';

export type { Prism } from './prisms';
export { meshDefects, meshVolume, prismSolid } from './prisms';
export type { PrintPart } from './print';
export { threeMfFiles, writeStl } from './print';

export type { Drawable, DrawPlan, RayHit } from './scene';
export { SceneNode, planDraw, raycast } from './scene';

export type { OrbitCamera, ViewName } from './camera';
export {
  MAX_PITCH,
  cameraAxes,
  cameraClip,
  cameraEye,
  cameraProjection,
  cameraView,
  cameraViewProjection,
  createCamera,
  fitCamera,
  orbitBy,
  panBy,
  pixelRay,
  viewCamera,
  zoomAt,
} from './camera';

export type { Model3D } from './gltf';
export { readGltf, writeGlb } from './gltf';
export { parseMtl, readObj } from './obj';
export type { OcctMesh, OcctNode, OcctResult } from './step';
export { stepModel } from './step';

export type { PointChunk } from './points';
export { PointCloud, boxInFrustum, chunksToDraw, frustumPlanes } from './points';

export type { Drag, ViewerOptions } from './viewer';
export { Viewer3D } from './viewer';
