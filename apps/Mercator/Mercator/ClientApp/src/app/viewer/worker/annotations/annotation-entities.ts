import type { AnnotColor, AnnotEntity } from '@mintplayer/mercator-annotate';
import {
  Arc,
  changeKeyValues,
  Circle,
  Color,
  Insert,
  Line,
  LwPolyline,
  LwPolylineVertex,
  MText,
  Point,
  Solid,
  TextEntity,
  TextHorizontalAlignment,
  TextVerticalAlignmentType,
  XY,
  XYZ,
  type CadDocument,
  type Entity,
  type XDataValue,
} from '@mintplayer/mercator-cad';

// The builders of the annotate library give plain `AnnotEntity` values (D4: the library does not know the CAD classes). This is the
// one place in the worker that turns them into the entities a drawing holds, with the colour, text style and Mercator's xdata.

const xyz = (p: readonly [number, number, number]): XYZ => new XYZ(p[0], p[1], p[2]);

const colorOf = (color: AnnotColor): Color => (typeof color === 'number' ? Color.fromIndex(color) : Color.fromTrueColor(color.rgb));

const horizontal = { left: TextHorizontalAlignment.Left, center: TextHorizontalAlignment.Center, right: TextHorizontalAlignment.Right, middle: TextHorizontalAlignment.Middle } as const;
const vertical = { baseline: TextVerticalAlignmentType.Baseline, bottom: TextVerticalAlignmentType.Bottom, middle: TextVerticalAlignmentType.Middle, top: TextVerticalAlignmentType.Top } as const;

/**
 * The entity of a spec, or null for an insert of a block the drawing does not have.
 * A fill of three or four points is a SOLID; a longer one is a closed polyline, the outline of the shape.
 */
export function cadEntityOf(spec: AnnotEntity, document: CadDocument): Entity | null {
  const entity = made(spec, document);
  if (entity === null) return null;
  if (spec.color !== undefined) entity.color = colorOf(spec.color);
  if (spec.weight !== undefined && spec.weight >= 0) entity.lineWeight = spec.weight;
  return entity;
}

function made(spec: AnnotEntity, document: CadDocument): Entity | null {
  switch (spec.kind) {
    case 'line': {
      const line = new Line();
      line.startPoint = xyz(spec.a);
      line.endPoint = xyz(spec.b);
      return line;
    }
    case 'polyline': {
      const polyline = new LwPolyline();
      polyline.vertices = spec.points.map((p, i) => {
        const vertex = new LwPolylineVertex(new XY(p[0], p[1]));
        vertex.bulge = spec.bulges?.[i] ?? 0;
        return vertex;
      });
      polyline.elevation = spec.points[0]?.[2] ?? 0;
      polyline.constantWidth = spec.width ?? 0;
      if (spec.closed) polyline.flags |= 1;
      return polyline;
    }
    case 'solid': {
      const solid = new Solid();
      [solid.firstCorner, solid.secondCorner, solid.thirdCorner, solid.fourthCorner] = spec.corners.map(xyz);
      return solid;
    }
    case 'fill': {
      if (spec.points.length === 3 || spec.points.length === 4) {
        const [a, b, c, d = c] = spec.points;
        // A SOLID goes around in the order 1, 2, 4, 3.
        return made({ kind: 'solid', corners: [a, b, d, c] }, document);
      }
      return made({ kind: 'polyline', points: spec.points, closed: true }, document);
    }
    case 'arc': {
      const arc = new Arc();
      arc.center = xyz(spec.center);
      arc.radius = spec.radius;
      arc.startAngle = spec.start;
      arc.endAngle = spec.end;
      return arc;
    }
    case 'circle': {
      const circle = new Circle();
      circle.center = xyz(spec.center);
      circle.radius = spec.radius;
      return circle;
    }
    case 'point': {
      const point = new Point();
      point.location = xyz(spec.at);
      return point;
    }
    case 'mtext': {
      const text = new MText();
      text.value = spec.value;
      text.insertPoint = xyz(spec.at);
      text.height = spec.height;
      text.alignmentPoint = new XYZ(Math.cos(spec.rotation), Math.sin(spec.rotation), 0);
      text.attachmentPoint = spec.attachment;
      text.rectangleWidth = spec.width;
      text.style = spec.style === undefined ? null : (document.textStyles.get(spec.style) ?? null);
      return text;
    }
    case 'text': {
      const text = new TextEntity();
      text.value = spec.value;
      text.insertPoint = xyz(spec.at);
      text.alignmentPoint = xyz(spec.at);
      text.height = spec.height;
      text.rotation = spec.rotation;
      text.horizontalAlignment = horizontal[spec.horizontal];
      text.verticalAlignment = vertical[spec.vertical];
      text.style = spec.style === undefined ? null : (document.textStyles.get(spec.style) ?? null);
      return text;
    }
    case 'insert': {
      const block = document.blockRecords.get(spec.block);
      if (block === null) return null;
      const insert = new Insert();
      insert.block = block;
      insert.insertPoint = xyz(spec.at);
      insert.rotation = spec.rotation;
      insert.xScale = insert.yScale = insert.zScale = spec.scale;
      return insert;
    }
  }
}

/** Mercator's xdata on an entity (`MERCATOR_ANNOT`): the keys that tie it to what it was made for. */
export const stamp = (entity: Entity, app: string, values: Readonly<Record<string, XDataValue>>): void => changeKeyValues(entity, app, values);
