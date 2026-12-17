import { TextHorizontalAlignment, TextVerticalAlignmentType } from './generated/entities/entityenums';
import { TextEntity } from './generated/entities/text';
import { XYZ } from './generated/math/points';
import { PcbJunction, PcbLabel, PcbLabelKind, PcbNoConnect, PcbPowerStyle } from './generated/pcb/pcbentities';

// The geometry of the schematic's own entities (docs/mercator_pcb_PRD.md §5.5 C1): a junction's dot, a no-connect's cross, a label's
// text with a global label's tag or a power port's glyph. One description serves both who draw them: the renderer (draw.ts) and the
// DXF and DWG lowering (pcb-xrecord.ts), so a file opened elsewhere shows what Mercator shows.

/** A straight stroke, x0, y0, x1, y1. */
export type MarkLine = readonly [number, number, number, number];

/** What a mark's text is: where it stands, which way it reads and which side of the point it keeps. */
export interface MarkText {
  readonly value: string;
  readonly x: number;
  readonly y: number;
  /** Always upright: between -π/2 and π/2. */
  readonly rotation: number;
  readonly height: number;
  readonly horizontal: 'left' | 'center' | 'right';
  readonly vertical: 'bottom' | 'middle';
}

/** A schematic entity as strokes, circles, filled dots and a text. */
export interface SchematicMark {
  readonly lines: readonly MarkLine[];
  readonly circles: readonly { readonly x: number; readonly y: number; readonly radius: number }[];
  readonly dots: readonly { readonly x: number; readonly y: number; readonly radius: number }[];
  readonly text: MarkText | null;
}

/** The gap between a label's point or glyph and its text, in text heights. */
const GAP = 0.3;

/** A junction: a filled dot. */
export function junctionMark(junction: PcbJunction): SchematicMark {
  return { lines: [], circles: [], dots: [{ x: junction.location.x, y: junction.location.y, radius: junction.diameter / 2 }], text: null };
}

/** A no-connect flag: a cross of its size. */
export function noConnectMark(flag: PcbNoConnect): SchematicMark {
  const { x, y } = flag.location;
  const h = flag.size / 2;
  return { lines: [[x - h, y - h, x + h, y + h], [x - h, y + h, x + h, y - h]], circles: [], dots: [], text: null };
}

/** A unit direction and its left normal. */
const frame = (rotation: number): { ux: number; uy: number; nx: number; ny: number } => {
  const ux = Math.cos(rotation);
  const uy = Math.sin(rotation);
  return { ux, uy, nx: -uy, ny: ux };
};

/** An angle in (-π, π]. */
const normal = (angle: number): number => {
  let a = angle % (2 * Math.PI);
  if (a > Math.PI) a -= 2 * Math.PI;
  if (a <= -Math.PI) a += 2 * Math.PI;
  return a;
};

/**
 * A text that starts at (x, y) and runs along `rotation`, kept upright: pointing left it is turned half round and set to end at the
 * point instead (right aligned), so it never reads upside down.
 */
function runningText(value: string, x: number, y: number, rotation: number, height: number, vertical: MarkText['vertical']): MarkText {
  const a = normal(rotation);
  const flipped = a > Math.PI / 2 + 1e-9 || a < -Math.PI / 2 + 1e-9;
  return { value, x, y, rotation: flipped ? normal(a + Math.PI) : a, height, horizontal: flipped ? 'right' : 'left', vertical };
}

/** A text centred on (x, y) beyond a power glyph, upright and across the stem when the stem is vertical. */
function tipText(value: string, x: number, y: number, rotation: number, height: number): MarkText {
  const a = normal(rotation);
  const vertical = Math.abs(Math.abs(a) - Math.PI / 2) < 1e-6;
  if (vertical) return { value, x, y: y + Math.sin(a) * height * 0.5, rotation: 0, height, horizontal: 'center', vertical: 'middle' };
  return runningText(value, x, y, a, height, 'middle');
}

/**
 * A label (D4):
 * - **local:** its name, on the wire just above the point, running along the rotation;
 * - **global:** a small tag (a pentagon pointing at the point) and the name after it;
 * - **power port:** a stem along the rotation ending in its glyph (ground's bars, a bar, an arrow or a circle), and the name beyond.
 */
export function labelMark(label: PcbLabel): SchematicMark {
  const { x, y } = label.location;
  const h = label.height;
  const { ux, uy, nx, ny } = frame(label.rotation);
  const at = (along: number, across: number): readonly [number, number] => [x + ux * along + nx * across, y + uy * along + ny * across];
  const line = (a: readonly [number, number], b: readonly [number, number]): MarkLine => [a[0], a[1], b[0], b[1]];
  if (label.kind === PcbLabelKind.Local) {
    const [tx, ty] = at(GAP * h, GAP * h);
    return { lines: [], circles: [], dots: [], text: runningText(label.name, tx, ty, label.rotation, h, 'bottom') };
  }
  if (label.kind === PcbLabelKind.Global) {
    // A pentagon: its point on the label's point, as long as 1.2 heights and as wide as 1.2.
    const w = 0.6 * h;
    const corners = [at(0, 0), at(0.6 * h, w), at(1.8 * h, w), at(1.8 * h, -w), at(0.6 * h, -w)];
    const lines = corners.map((corner, i) => line(corner, corners[(i + 1) % corners.length]));
    const [tx, ty] = at((1.8 + GAP) * h, 0);
    return { lines, circles: [], dots: [], text: runningText(label.name, tx, ty, label.rotation, h, 'middle') };
  }
  // A power port: the stem, then the glyph at its end.
  const stem = h;
  const lines: MarkLine[] = [line(at(0, 0), at(stem, 0))];
  const circles: { x: number; y: number; radius: number }[] = [];
  let tip = stem;
  switch (label.style) {
    case PcbPowerStyle.Ground: {
      const bars = [2 * h, 1.3 * h, 0.6 * h];
      bars.forEach((width, i) => lines.push(line(at(stem + i * 0.4 * h, width / 2), at(stem + i * 0.4 * h, -width / 2))));
      tip = stem + 0.8 * h;
      break;
    }
    case PcbPowerStyle.Bar:
      lines.push(line(at(stem, h), at(stem, -h)));
      break;
    case PcbPowerStyle.Arrow: {
      const base = at(stem, 0.6 * h);
      const other = at(stem, -0.6 * h);
      const point = at(stem + h, 0);
      lines.push(line(base, point), line(point, other), line(other, base));
      tip = stem + h;
      break;
    }
    case PcbPowerStyle.Circle: {
      const [cx, cy] = at(stem + 0.4 * h, 0);
      circles.push({ x: cx, y: cy, radius: 0.4 * h });
      tip = stem + 0.8 * h;
      break;
    }
  }
  const [tx, ty] = at(tip + GAP * h + 0.5 * h, 0);
  return { lines, circles, dots: [], text: tipText(label.name, tx, ty, label.rotation, h) };
}

/** The mark of any of the schematic's own entities; null for another entity. */
export function schematicMark(entity: unknown): SchematicMark | null {
  if (entity instanceof PcbJunction) return junctionMark(entity);
  if (entity instanceof PcbNoConnect) return noConnectMark(entity);
  if (entity instanceof PcbLabel) return labelMark(entity);
  return null;
}

/** A mark's text as a TEXT entity, aligned on its point, for a renderer or a writer to draw as any text. */
export function markTextEntity(text: MarkText): TextEntity {
  const entity = new TextEntity();
  entity.value = text.value;
  entity.height = text.height;
  entity.rotation = text.rotation;
  entity.horizontalAlignment = text.horizontal === 'left' ? TextHorizontalAlignment.Left
    : text.horizontal === 'center' ? TextHorizontalAlignment.Center : TextHorizontalAlignment.Right;
  entity.verticalAlignment = text.vertical === 'bottom' ? TextVerticalAlignmentType.Bottom : TextVerticalAlignmentType.Middle;
  entity.insertPoint = new XYZ(text.x, text.y, 0);
  entity.alignmentPoint = new XYZ(text.x, text.y, 0);
  return entity;
}
