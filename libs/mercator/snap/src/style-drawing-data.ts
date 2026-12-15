import {
  Arc,
  Circle,
  Ellipse,
  Hatch,
  HatchArcEdge,
  HatchLineEdge,
  HatchPolylineEdge,
  Line,
  LineWeightType,
  LwPolyline,
  MText,
  Point,
  readKeyValues,
  Solid,
  Spline,
  STYLE_APP,
  TextEntity,
  type Draft,
  type Entity,
} from '@mintplayer/mercator-cad';
import { mtextPlain } from '@mintplayer/mercator-text';
import { textCorners, type TextPlace } from './style-files';
import type { StyleDrawingData, StyleLayerData, StyleShapeData } from './styles-library';

// A style drawing as the worker reads it (docs/mercator_styles_symbols_PRD.md D23): the entities of its cells and edit
// layers become `StyleShapeData`, so `styleItems` can list the items and check them. Plain functions on decoded entities,
// as nodes.ts's are; the worker gives them the entities and the layer records' settings.

/** The handle of an object as the head's records and the cells' names write it. */
const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** The box a text takes, as its outline: the block keeps the text's own records, as a fill's. */
function textOutline(lines: readonly string[], place: TextPlace): Draft {
  return { kind: 'polyline', vertices: textCorners(lines, place).map(([x, y]) => [x, y, 0] as const), closed: true };
}

/**
 * The geometry of an entity as a draft, or null for an entity an item cannot hold (inserts). An ellipse and a spline are
 * kept, so an item that holds one is listed (a pattern skips them, `PatternPlan.skipped`).
 */
export function draftOfEntity(entity: Entity): Draft | null {
  if (entity instanceof Point) return { kind: 'point', at: [entity.location.x, entity.location.y] };
  // A SOLID (a filled disc or triangle of the starter) as its outline: its corners go 1, 2, 4, 3 round it, and a triangle
  // repeats its third. The block keeps the SOLID's own records, so its fill goes with it; the draft is the item's outline.
  if (entity instanceof Solid) {
    const corners = [entity.firstCorner, entity.secondCorner, entity.fourthCorner, entity.thirdCorner].filter(
      (c, i, all) => i === 0 || c.x !== all[i - 1].x || c.y !== all[i - 1].y,
    );
    return { kind: 'polyline', vertices: corners.map((p) => [p.x, p.y, 0] as const), closed: true };
  }
  // A HATCH (an imported symbol's fill, S11) the same way: its outer path's outline, the block keeping its own records.
  if (entity instanceof Hatch) return hatchOutline(entity);
  if (entity instanceof Line) return { kind: 'line', from: [entity.startPoint.x, entity.startPoint.y], to: [entity.endPoint.x, entity.endPoint.y] };
  if (entity instanceof Arc) return { kind: 'arc', center: [entity.center.x, entity.center.y], radius: entity.radius, start: entity.startAngle, end: entity.endAngle };
  if (entity instanceof Circle) return { kind: 'circle', center: [entity.center.x, entity.center.y], radius: entity.radius };
  if (entity instanceof LwPolyline) {
    return { kind: 'polyline', vertices: entity.vertices.map((v) => [v.location.x, v.location.y, v.bulge] as const), closed: entity.isClosed };
  }
  if (entity instanceof Ellipse) {
    return {
      kind: 'ellipse',
      center: [entity.center.x, entity.center.y],
      major: [entity.majorAxisEndPoint.x, entity.majorAxisEndPoint.y],
      ratio: entity.radiusRatio,
      start: entity.startParameter,
      end: entity.endParameter,
    };
  }
  if (entity instanceof Spline) {
    const through = entity.fitPoints.length > 0 ? entity.fitPoints : entity.controlPoints;
    return { kind: 'spline', fit: through.map((p) => [p.x, p.y] as const), closed: false };
  }
  if (entity instanceof MText) {
    // 1 to 9: top left, centre and right, then the middle and the bottom row.
    const point = entity.attachmentPoint - 1;
    return textOutline(mtextPlain(entity.value).split('\n'), {
      at: [entity.insertPoint.x, entity.insertPoint.y],
      height: entity.height,
      angle: Math.atan2(entity.alignmentPoint.y, entity.alignmentPoint.x),
      across: point % 3,
      down: 2 - Math.floor(point / 3),
    });
  }
  if (entity instanceof TextEntity) {
    return textOutline([entity.value], { at: [entity.insertPoint.x, entity.insertPoint.y], height: entity.height, angle: entity.rotation, across: 0, down: 0 });
  }
  return null;
}

/** A hatch's first path as its outline, or null for a hatch with no path. */
const hatchOutline = (hatch: Hatch): Draft | null => (hatch.paths[0] === undefined ? null : pathOutline(hatch.paths[0]));

/** A fill's other paths, which cut holes in the first one or stand beside it. */
const holesOf = (hatch: Hatch): Draft[] => hatch.paths.slice(1).flatMap((path) => pathOutline(path) ?? []);

/** A path of a hatch as a closed polyline: a polyline edge's vertices with their bulges, every other edge's start (an arc edge's by its angle). */
function pathOutline(path: Hatch['paths'][number]): Draft | null {
  const vertices: (readonly [number, number, number])[] = [];
  for (const edge of path.edges) {
    if (edge instanceof HatchPolylineEdge) vertices.push(...edge.vertices.map((v) => [v.x, v.y, v.z] as const));
    else if (edge instanceof HatchLineEdge) vertices.push([edge.start.x, edge.start.y, 0]);
    else if (edge instanceof HatchArcEdge) vertices.push([edge.center.x + edge.radius * Math.cos(edge.startAngle), edge.center.y + edge.radius * Math.sin(edge.startAngle), 0]);
  }
  return vertices.length < 2 ? null : { kind: 'polyline', vertices, closed: true };
}

/** The role of a hotspot or snap point: a POINT's STYLE_APP `role`, or null. */
function roleOf(entity: Entity): 'hotspot' | 'snap' | null {
  if (!(entity instanceof Point)) return null;
  const role = readKeyValues(entity, STYLE_APP).get('role');
  return role === 'hotspot' || role === 'snap' ? role : null;
}

const FOLLOWS_LINE_TYPE: ReadonlySet<string> = new Set(['BYLAYER', 'BYBLOCK']);

/**
 * An entity as a shape of its layer, or null when it has no layer or no geometry an item holds. ByBlock counts as ByLayer: a
 * shape of a placed symbol's block says ByBlock for what the style drawing says ByLayer.
 */
export function styleShapeOf(entity: Entity): StyleShapeData | null {
  const draft = draftOfEntity(entity);
  if (draft === null || entity.layer === null) return null;
  const { color, lineWeight } = entity;
  const byLayer = {
    color: color.isByLayer || color.isByBlock,
    lineType: entity.lineType === null || FOLLOWS_LINE_TYPE.has(entity.lineType.name.toUpperCase()),
    lineWeight: lineWeight === LineWeightType.ByLayer || lineWeight === LineWeightType.ByBlock,
  };
  const holes = entity instanceof Hatch ? holesOf(entity) : [];
  return {
    handle: hex(entity.handle),
    layer: hex(entity.layer.handle),
    draft,
    role: roleOf(entity),
    ...(entity instanceof MText || entity instanceof TextEntity ? { text: entity.value } : {}),
    ...(byLayer.color ? {} : color.isTrueColor ? { color: (color.r << 16) | (color.g << 8) | color.b } : { index: color.index }),
    ...(byLayer.lineWeight ? {} : { weight: lineWeight }),
    ...(entity instanceof Solid || entity instanceof Hatch ? { filled: true as const } : {}),
    ...(holes.length === 0 ? {} : { holes }),
    byLayer,
  };
}

/**
 * The style drawing's data: its layers (with the settings the head's records carry) and its entities' shapes. `id` and
 * `version` name the drawing as a copy's source does (D25).
 */
export function styleDrawingData(id: string, name: string, version: string, layers: readonly StyleLayerData[], entities: Iterable<Entity>): StyleDrawingData {
  const shapes: StyleShapeData[] = [];
  for (const entity of entities) {
    const shape = styleShapeOf(entity);
    if (shape !== null) shapes.push(shape);
  }
  return { id, name, version, layers, shapes };
}
