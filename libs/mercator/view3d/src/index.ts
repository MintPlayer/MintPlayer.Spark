// @mintplayer/mercator-view3d: Mercator's framework-free 3D library on WebGL2 (docs/mercator_pcb_PRD.md D20, §5.10).
// Units are mm, right-handed, z up.

export type { Bounds3, Mat4, Rgba, Vec3 } from './math';
export {
  boundsCenter,
  boundsRadius,
  distanceToBox,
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

export type { RayHit, SurfacePoint } from './scene';
export { SceneNode, raycast } from './scene';

export type { OrbitCamera, ViewName } from './camera';
export { MAX_PITCH, cameraAxes, cameraEye, createCamera, facingCamera, fitCamera, orbitBy, panBy, viewCamera, zoomAt } from './camera';

export type { PlacedCamera, WindowFrame } from './placed-camera';
export { MAX_FRAME, MAX_LENS, MIN_LENS, cameraAfterWindow, cameraFromWindow, cornersAt, frameInWindow, lookOfCamera, movedCamera, windowThrough } from './placed-camera';

export type { Lens, Look, PicturePart } from './look';
export type { BoxCut, StripFrame, StripLine } from './strip';
export { fromStrip, movedOn, stripBounds, stripBox, stripFrame, stripOf, turnedAlong, turnedRound } from './strip';
export type { ViewDirection } from './view-look';
export { lookOfView } from './view-look';
export { clipRange, depthOf, lookAt, lookMatrix, lookOfOrbit, onScreen, pixelSize, rayThrough } from './look';

export type { Cut, CutPlane } from './cut';
export { MAX_CUT_PLANES, boxAfterCut, cutPlanes, planesIn, staysAfter } from './cut';
export type { CutGrip, CutNumbers } from './cut-shape';
export { THINNEST_CUT, cutGrips, cutOnSurface, cutOutline, flipped, numbersOf, stretchedCut, withNumbers, withThickness } from './cut-shape';
export { openBodies } from './open-bodies';
export type { BodyCut, CutBody } from './cut-faces';
export { cutBodies, cutMesh, cutPieces, isClosedMesh } from './cut-faces';

export type { FlatFaces, SceneAnswer, SceneAsk, ScenePart, SceneSource } from './source';
export { NodeSource } from './source';
export type { HeightRange } from './height-colors';
export { HEIGHT_OUTSIDE, HEIGHT_STOPS, heightColor, heightRange } from './height-colors';

export type { Model3D } from './gltf';
export { readGltf, writeGlb } from './gltf';
export { parseMtl, readObj } from './obj';
export type { OcctMesh, OcctNode, OcctResult } from './step';
export { stepModel } from './step';

export type { Bend } from './bend';
export { bentBlock, bentBounds, bentMove } from './bend';
export type { PointBlock, PointMoves } from './points';
export { boxInFrustum, frustumPlanes, movedPoints } from './points';
export type { CloudStore, CloudTile } from './tiled-cloud';
export { TiledCloud } from './tiled-cloud';

export type { Drawn, Picture, Target } from './renderer';
export { Renderer3D } from './renderer';
export type { Still, StillPicture } from './still';
export { renderStill } from './still';

export type { Drag, ViewerOptions, ViewRay } from './viewer';
export { Viewer3D } from './viewer';
