import type { AnnotColor, AnnotEntity, Pt3 } from '@mintplayer/mercator-annotate';
import { Arc, Circle, Insert, Line, LwPolyline, MText, Point, Solid, TextEntity, TextHorizontalAlignment, TextVerticalAlignmentType, type BlockRecord, type Color, type Entity, type XYZ } from '@mintplayer/mercator-cad';

// A dimension's block as the builder's plain entities (D28): what the old look is read back from. The inverse of `cadEntityOf`; a
// shape it does not know (a hatch, a spline) is left out, and `rebuildDimension` then judges the block by what it could read.

const p = (v: XYZ): Pt3 => [v.x, v.y, v.z];

const colorOf = (color: Color): AnnotColor => (color.isTrueColor ? { rgb: color.trueColor } : color.index);

const horizontal = new Map<number, 'left' | 'center' | 'right' | 'middle'>([
  [TextHorizontalAlignment.Left, 'left'],
  [TextHorizontalAlignment.Center, 'center'],
  [TextHorizontalAlignment.Right, 'right'],
  [TextHorizontalAlignment.Middle, 'middle'],
]);
const vertical = new Map<number, 'baseline' | 'bottom' | 'middle' | 'top'>([
  [TextVerticalAlignmentType.Baseline, 'baseline'],
  [TextVerticalAlignmentType.Bottom, 'bottom'],
  [TextVerticalAlignmentType.Middle, 'middle'],
  [TextVerticalAlignmentType.Top, 'top'],
]);

/** The plain entity of one shape of a block, with its colour and weight; undefined for a kind that is not read. */
export function annotEntityOf(entity: Entity): AnnotEntity | undefined {
  const base = { color: colorOf(entity.color), weight: entity.lineWeight, layer: entity.layer?.name };
  if (entity instanceof Line) return { kind: 'line', a: p(entity.startPoint), b: p(entity.endPoint), ...base };
  if (entity instanceof LwPolyline) {
    return {
      kind: 'polyline',
      points: entity.vertices.map((v) => [v.location.x, v.location.y, entity.elevation] as const),
      closed: (entity.flags & 1) !== 0,
      width: entity.constantWidth || undefined,
      bulges: entity.vertices.some((v) => v.bulge !== 0) ? entity.vertices.map((v) => v.bulge) : undefined,
      ...base,
    };
  }
  if (entity instanceof Solid) return { kind: 'solid', corners: [p(entity.firstCorner), p(entity.secondCorner), p(entity.thirdCorner), p(entity.fourthCorner)], ...base };
  if (entity instanceof Arc) return { kind: 'arc', center: p(entity.center), radius: entity.radius, start: entity.startAngle, end: entity.endAngle, ...base };
  if (entity instanceof Circle) return { kind: 'circle', center: p(entity.center), radius: entity.radius, ...base };
  if (entity instanceof Point) return { kind: 'point', at: p(entity.location), ...base };
  if (entity instanceof MText) {
    return {
      kind: 'mtext',
      value: entity.value,
      at: p(entity.insertPoint),
      height: entity.height,
      rotation: Math.atan2(entity.alignmentPoint.y, entity.alignmentPoint.x),
      attachment: entity.attachmentPoint,
      width: entity.rectangleWidth,
      style: entity.style?.name,
      ...base,
    };
  }
  if (entity instanceof TextEntity) {
    return {
      kind: 'text',
      value: entity.value,
      at: p(entity.insertPoint),
      height: entity.height,
      rotation: entity.rotation,
      horizontal: horizontal.get(entity.horizontalAlignment) ?? 'left',
      vertical: vertical.get(entity.verticalAlignment) ?? 'baseline',
      style: entity.style?.name,
      ...base,
    };
  }
  if (entity instanceof Insert && entity.block !== null) return { kind: 'insert', block: entity.block.name, at: p(entity.insertPoint), rotation: entity.rotation, scale: entity.xScale, ...base };
  return undefined;
}

/** The shapes of a dimension's block as plain entities; undefined for a dimension with no block. */
export function annotEntitiesOfBlock(block: BlockRecord | null): AnnotEntity[] | undefined {
  if (block === null) return undefined;
  return block.entities.flatMap((entity) => annotEntityOf(entity) ?? []);
}
