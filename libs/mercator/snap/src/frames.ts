import {
  Dimension,
  Leader,
  MultiLeader,
  DimensionAngular2Line,
  DimensionAngular3Pt,
  DimensionArc,
  DimensionAligned,
  DimensionDiameter,
  DimensionOrdinate,
  DimensionRadius,
  PdfUnderlay,
  UnderlayDisplayFlags,
  RasterImage,
  Viewport,
  type Entity,
  type XYZ,
} from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { pageSizeOf } from './underlay-plans';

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
 * The frame of a PDF underlay on the drawing (D26): its clip's box in the page when it is clipped, else the whole page, whose size the
 * definition's Mercator data keeps (`pageSizeOf`). The corners are the page's, turned and scaled as the underlay is, so they follow its
 * turn. Null for an underlay with no clip and no known page size (another program's: nothing to take the size from).
 */
export function underlayFrame(underlay: PdfUnderlay): Frame | null {
  const vertices = underlay.clipBoundaryVertices;
  let box: [number, number, number, number] | null = null;
  if ((underlay.flags & UnderlayDisplayFlags.ClippingOn) !== 0 && vertices.length >= 2) {
    const [xs, ys] = [vertices.map((v) => v.x), vertices.map((v) => v.y)];
    box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  } else {
    const size = pageSizeOf(underlay);
    if (size !== null) box = [0, 0, size[0], size[1]];
  }
  if (box === null) return null;
  const [c, s] = [Math.cos(underlay.rotation), Math.sin(underlay.rotation)];
  const world = (x: number, y: number): Vec2 => {
    const [px, py] = [x * underlay.xScale, y * underlay.yScale];
    return [underlay.insertPoint.x + px * c - py * s, underlay.insertPoint.y + px * s + py * c];
  };
  const corners: [Vec2, Vec2, Vec2, Vec2] = [world(box[0], box[1]), world(box[2], box[1]), world(box[2], box[3]), world(box[0], box[3])];
  return { corners, center: world((box[0] + box[2]) / 2, (box[1] + box[3]) / 2) };
}

/** The frame of an entity that has one; null for any other. */
export function frameOf(entity: Entity): Frame | null {
  if (entity instanceof Viewport) return viewportFrame(entity);
  if (entity instanceof RasterImage) return imageFrame(entity);
  if (entity instanceof PdfUnderlay) return underlayFrame(entity);
  return null;
}

/** The points a LEADER or a MULTILEADER hangs on: its vertices, or the tips of its lines, their landings and the text's place. */
export function leaderPoints(entity: Leader | MultiLeader): Vec2[] {
  const points: XYZ[] = [];
  if (entity instanceof Leader) points.push(...entity.vertices);
  else {
    const data = entity.contextData;
    for (const root of data.leaderRoots) {
      points.push(root.connectionPoint);
      for (const line of root.lines) points.push(...line.points);
    }
    if (data.hasTextContents) points.push(data.textLocation);
  }
  return points.map(xy);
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
