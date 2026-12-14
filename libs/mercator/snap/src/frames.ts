import {
  Dimension,
  DimensionAngular2Line,
  DimensionAngular3Pt,
  DimensionArc,
  DimensionAligned,
  DimensionDiameter,
  DimensionOrdinate,
  DimensionRadius,
  PdfUnderlay,
  RasterImage,
  Viewport,
  type Entity,
  type XYZ,
} from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';

// The frames of what has one on the drawing (annotation PRD F1, D17): a viewport's rectangle on the sheet, an image, and an
// underlay's clip. Their corners and centre are what the grips show and what snaps find; a dimension's definition points are
// what AutoCAD's Node snap finds on it. One place for both, so a grip and a snap never disagree.

/** The corners of a frame, counter-clockwise from the lower left, and its centre. */
export interface Frame {
  readonly corners: readonly [Vec2, Vec2, Vec2, Vec2];
  readonly center: Vec2;
}

const xy = (p: XYZ): Vec2 => [p.x, p.y];

/** A viewport's rectangle on the paper. A viewport with an own boundary (a polygon) has no rectangle: null. */
export function viewportFrame(viewport: Viewport): Frame | null {
  if (viewport.boundary !== null || !(viewport.width > 0) || !(viewport.height > 0)) return null;
  const [cx, cy] = [viewport.center.x, viewport.center.y];
  const [hw, hh] = [viewport.width / 2, viewport.height / 2];
  return { corners: [[cx - hw, cy - hh], [cx + hw, cy - hh], [cx + hw, cy + hh], [cx - hw, cy + hh]], center: [cx, cy] };
}

/** An image's rectangle: its insertion point is the lower left corner, its pixel vectors run along the sides. */
export function imageFrame(image: RasterImage): Frame | null {
  if (!(image.size.x > 0) || !(image.size.y > 0)) return null;
  const origin = xy(image.insertPoint);
  const across: Vec2 = [image.uVector.x * image.size.x, image.uVector.y * image.size.x];
  const up: Vec2 = [image.vVector.x * image.size.y, image.vVector.y * image.size.y];
  const corners: [Vec2, Vec2, Vec2, Vec2] = [origin, [origin[0] + across[0], origin[1] + across[1]], [origin[0] + across[0] + up[0], origin[1] + across[1] + up[1]], [origin[0] + up[0], origin[1] + up[1]]];
  return { corners, center: [(corners[0][0] + corners[2][0]) / 2, (corners[0][1] + corners[2][1]) / 2] };
}

/**
 * The box of a PDF underlay's clip, in the drawing: the clip's vertices turned and scaled as the underlay is. An underlay without a
 * clip has no frame here: the size of its page is in the PDF, which this library does not read (a page size on the definition would give one).
 */
export function underlayFrame(underlay: PdfUnderlay): Frame | null {
  const vertices = underlay.clipBoundaryVertices;
  if (vertices.length < 2) return null;
  const [c, s] = [Math.cos(underlay.rotation), Math.sin(underlay.rotation)];
  const world = vertices.map((v): Vec2 => {
    const [x, y] = [v.x * underlay.xScale, v.y * underlay.yScale];
    return [underlay.insertPoint.x + x * c - y * s, underlay.insertPoint.y + x * s + y * c];
  });
  const xs = world.map((p) => p[0]);
  const ys = world.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return { corners: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], center: [(x0 + x1) / 2, (y0 + y1) / 2] };
}

/** The frame of an entity that has one; null for any other. */
export function frameOf(entity: Entity): Frame | null {
  if (entity instanceof Viewport) return viewportFrame(entity);
  if (entity instanceof RasterImage) return imageFrame(entity);
  if (entity instanceof PdfUnderlay) return underlayFrame(entity);
  return null;
}

/**
 * The definition points of a dimension (what DIMENSION's Node snap finds): the points its measurement and its extension lines hang
 * on, and the middle of its text. A point the dimension does not have is left out.
 */
export function dimensionPoints(dimension: Dimension): Vec2[] {
  const points: XYZ[] = [dimension.definitionPoint, dimension.textMiddlePoint];
  if (dimension instanceof DimensionAligned) points.push(dimension.firstPoint, dimension.secondPoint);
  else if (dimension instanceof DimensionAngular2Line) points.push(dimension.firstPoint, dimension.secondPoint, dimension.angleVertex, dimension.dimensionArc);
  else if (dimension instanceof DimensionAngular3Pt) points.push(dimension.firstPoint, dimension.secondPoint, dimension.angleVertex);
  else if (dimension instanceof DimensionArc) points.push(dimension.firstPoint, dimension.secondPoint, dimension.center);
  else if (dimension instanceof DimensionRadius || dimension instanceof DimensionDiameter) points.push(dimension.angleVertex);
  else if (dimension instanceof DimensionOrdinate) points.push(dimension.featureLocation, dimension.leaderEndpoint);
  const seen = new Set<string>();
  return points.flatMap((p): Vec2[] => {
    const key = `${p.x}/${p.y}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [xy(p)];
  });
}
