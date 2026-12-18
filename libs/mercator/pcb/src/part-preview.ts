import { PackLayerRole, PackPadKind, PackPadShape, PackShapeKind, type PackFootprint, PackPin, type PackPad, type PackShape, type PackSymbol } from './generated/pack';

// SVG-ready previews of a library part (docs/mercator_pcb_PRD.md §5.4 L7): a symbol or a footprint as plain shapes, which the app
// draws with its own `<svg>` template (Angular strips an SVG set through innerHTML, so no markup is made here).
//
// Units are mm. A part has y up and SVG has y down, so every y is negated and the preview is not mirrored. A CAD rotation is
// counter-clockwise in radians; a preview's text rotation is in degrees, clockwise, as SVG's `rotate` takes it.

/** What an item is, so the app can colour it: a symbol's body and pins, a footprint's copper, holes, silk, fab and courtyard. */
export type PreviewLayer = 'body' | 'pin' | 'pinText' | 'copperTop' | 'copperBottom' | 'hole' | 'silk' | 'fab' | 'courtyard' | 'other';

/** A path: `d` is SVG path data in mm, y down. `key` ties it to a pin or pad number, for highlighting. */
export interface PreviewPath {
  readonly kind: 'path';
  readonly d: string;
  readonly width: number;
  readonly filled: boolean;
  readonly layer: PreviewLayer;
  readonly key?: string;
}

export interface PreviewCircle {
  readonly kind: 'circle';
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly width: number;
  readonly filled: boolean;
  readonly layer: PreviewLayer;
  readonly key?: string;
}

/** A text at (x, y), y down; `rotation` is in degrees, clockwise. */
export interface PreviewText {
  readonly kind: 'text';
  readonly x: number;
  readonly y: number;
  readonly text: string;
  readonly size: number;
  readonly anchor: 'start' | 'middle' | 'end';
  readonly baseline: 'auto' | 'middle' | 'hanging';
  readonly rotation: number;
  readonly layer: PreviewLayer;
  readonly key?: string;
}

export type PreviewItem = PreviewPath | PreviewCircle | PreviewText;

export interface PartPreview {
  readonly viewBox: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly items: readonly PreviewItem[];
}

/** The width a stroke of width 0 (the thinnest line) is drawn with. */
const HAIRLINE = 0.15;
const PIN_WIDTH = 0.225;
const NUMBER_SIZE = 0.9;
const NAME_SIZE = 1;
/** How far a pin's name sits inside the body, and how far its number sits off the pin line. */
const NAME_GAP = 0.5;
const NUMBER_GAP = 0.6;
/** A text's width per character, as a fraction of its size, for the bounds only. */
const CHAR_WIDTH = 0.6;
/** A font's capitals, as a fraction of its size. A shape's text height is its capitals', as on a drawing; SVG takes the font's size (#895). */
const CAPITALS = 0.7;
const OCTAGON_CUT = 1 / (2 + Math.SQRT2);

type Point = readonly [number, number];

/** A number as path data: 4 decimals at most, no trailing zeros, no "-0". */
function fmt(value: number): string {
  const text = value.toFixed(4).replace(/\.?0+$/, '');
  return text === '-0' || text === '' ? '0' : text;
}

const round4 = (value: number): number => Number(fmt(value));

const degrees = (radians: number): number => (radians * 180) / Math.PI;

/** Collects items and the box around them. */
class Sketch {
  readonly items: PreviewItem[] = [];
  private minX = Infinity;
  private minY = Infinity;
  private maxX = -Infinity;
  private maxY = -Infinity;

  private grow(x: number, y: number, margin: number): void {
    this.minX = Math.min(this.minX, x - margin);
    this.maxX = Math.max(this.maxX, x + margin);
    this.minY = Math.min(this.minY, y - margin);
    this.maxY = Math.max(this.maxY, y + margin);
  }

  /** `points` are the path's corners and arc extremes, in SVG coordinates, for the bounds. */
  path(d: string, points: readonly Point[], width: number, filled: boolean, layer: PreviewLayer, key?: string): void {
    for (const [x, y] of points) this.grow(x, y, filled ? 0 : width / 2);
    this.items.push({ kind: 'path', d, width, filled, layer, ...(key === undefined ? {} : { key }) });
  }

  circle(cx: number, cy: number, r: number, width: number, filled: boolean, layer: PreviewLayer, key?: string): void {
    this.grow(cx, cy, r + (filled ? 0 : width / 2));
    this.items.push({ kind: 'circle', cx: round4(cx), cy: round4(cy), r: round4(r), width, filled, layer, ...(key === undefined ? {} : { key }) });
  }

  /** `angle` is the text's counter-clockwise rotation in radians (CAD's); the item keeps it as SVG degrees. */
  text(x: number, y: number, text: string, size: number, anchor: PreviewText['anchor'], baseline: PreviewText['baseline'], angle: number, layer: PreviewLayer, key?: string): void {
    const width = size * CHAR_WIDTH * text.length;
    const left = anchor === 'start' ? 0 : anchor === 'middle' ? -width / 2 : -width;
    const bottom = baseline === 'auto' ? 0 : baseline === 'middle' ? -size / 2 : -size;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    for (const lx of [left, left + width]) {
      for (const ly of [bottom, bottom + size]) {
        this.grow(x + lx * cos - ly * sin, y - (lx * sin + ly * cos), 0);
      }
    }
    const rotation = round4(-degrees(angle)) || 0;
    this.items.push({ kind: 'text', x: round4(x), y: round4(y), text, size, anchor, baseline, rotation, layer, ...(key === undefined ? {} : { key }) });
  }

  /** The preview: the viewBox is the items' bounds with a margin of 5% of the larger side, 0.5 mm at least. */
  done(): PartPreview {
    if (this.items.length === 0) return { viewBox: { x: -5, y: -5, width: 10, height: 10 }, items: [] };
    const width = this.maxX - this.minX;
    const height = this.maxY - this.minY;
    const margin = Math.max(0.5, 0.05 * Math.max(width, height));
    return {
      viewBox: { x: round4(this.minX - margin), y: round4(this.minY - margin), width: round4(width + 2 * margin), height: round4(height + 2 * margin) },
      items: this.items,
    };
  }
}

const pair = (p: Point): string => `${fmt(p[0])} ${fmt(p[1])}`;

/** A closed polygon as path data. */
function polygonPath(points: readonly Point[]): string {
  return `M${points.map(pair).join(' L')} Z`;
}

/** An arc of a circle in CAD terms (radians, counter-clockwise, y up) as path data and the points that bound it, y down. */
function arcPath(cx: number, cy: number, r: number, start: number, end: number): { d: string; points: Point[] } | null {
  const turn = Math.PI * 2;
  let span = (((end - start) % turn) + turn) % turn;
  if (span < 1e-9) return null;
  const at = (angle: number): Point => [cx + r * Math.cos(angle), -(cy + r * Math.sin(angle))];
  const from = at(start);
  const to = at(start + span);
  const points: Point[] = [from, to];
  for (let k = Math.ceil(start / (Math.PI / 2)); k * (Math.PI / 2) < start + span; k++) {
    if (k * (Math.PI / 2) > start) points.push(at(k * (Math.PI / 2)));
  }
  // Counter-clockwise in a y-up part stays counter-clockwise on screen once y is negated, which is SVG's sweep flag 0.
  return { d: `M${pair(from)} A${fmt(r)} ${fmt(r)} 0 ${span > Math.PI ? 1 : 0} 0 ${pair(to)}`, points };
}

const anchorOf = (align: number): PreviewText['anchor'] => (align < 0 ? 'start' : align === 0 ? 'middle' : 'end');
const baselineOf = (align: number): PreviewText['baseline'] => (align < 0 ? 'auto' : align === 0 ? 'middle' : 'hanging');

/** Draws one graphic of a part on `layer`. */
function addShape(sketch: Sketch, shape: PackShape, layer: PreviewLayer): void {
  const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = shape.points;
  const width = shape.width > 0 ? shape.width : HAIRLINE;
  switch (shape.kind) {
    case PackShapeKind.Line: {
      const a: Point = [x1, -y1];
      const b: Point = [x2, -y2];
      sketch.path(`M${pair(a)} L${pair(b)}`, [a, b], width, false, layer);
      return;
    }
    case PackShapeKind.Arc: {
      const arc = arcPath(x1, y1, shape.radius, shape.startAngle, shape.endAngle);
      if (arc === null) sketch.circle(x1, -y1, shape.radius, width, false, layer);
      else sketch.path(arc.d, arc.points, width, false, layer);
      return;
    }
    case PackShapeKind.Circle:
      sketch.circle(x1, -y1, shape.radius, width, shape.filled, layer);
      return;
    case PackShapeKind.Rect: {
      const corners: Point[] = [[x1, -y1], [x2, -y1], [x2, -y2], [x1, -y2]];
      sketch.path(polygonPath(corners), corners, width, shape.filled, layer);
      return;
    }
    case PackShapeKind.Polygon: {
      const corners: Point[] = [];
      for (let i = 0; i + 1 < shape.points.length; i += 2) corners.push([shape.points[i], -shape.points[i + 1]]);
      if (corners.length > 0) sketch.path(polygonPath(corners), corners, width, shape.filled, layer);
      return;
    }
    case PackShapeKind.Text:
      if (shape.text !== '') sketch.text(x1, -y1, shape.text, round4(shape.height / CAPITALS), anchorOf(shape.alignX), baselineOf(shape.alignY), shape.rotation, layer);
      return;
  }
}

/**
 * Draws a pin. A pin's location is where it meets the body and its free end is location + length along its rotation (pack.pg), so
 * the line runs from the body outwards. The number sits beside the line and the name just inside the body; both read left to right
 * or bottom to top, never upside down.
 */
function addPin(sketch: Sketch, pin: PackPin): void {
  const dx = Math.cos(pin.rotation);
  const dy = Math.sin(pin.rotation);
  const from: Point = [pin.x, -pin.y];
  const to: Point = [pin.x + dx * pin.length, -(pin.y + dy * pin.length)];
  sketch.path(`M${pair(from)} L${pair(to)}`, [from, to], PIN_WIDTH, false, 'pin', pin.number);

  // The text runs along the pin's axis, turned into (-90, 90] degrees so it is never upside down.
  let axis = pin.rotation;
  const turn = Math.PI * 2;
  axis = ((((axis % turn) + turn) % turn) + turn) % turn;
  if (axis > Math.PI) axis -= turn;
  if (axis > Math.PI / 2 + 1e-9) axis -= Math.PI;
  else if (axis <= -Math.PI / 2 + 1e-9) axis += Math.PI;
  const ax = Math.cos(axis);
  const ay = Math.sin(axis);

  if (pin.showNumber && pin.number !== '') {
    const mid: Point = [pin.x + (dx * pin.length) / 2, pin.y + (dy * pin.length) / 2];
    // Up from the text's baseline, in the part's frame.
    sketch.text(mid[0] - ay * NUMBER_GAP, -(mid[1] + ax * NUMBER_GAP), pin.number, NUMBER_SIZE, 'middle', 'middle', axis, 'pinText', pin.number);
  }
  if (pin.showName && pin.name !== '' && pin.name !== '~') {
    // The body is behind the pin's location: the name starts there and runs into it.
    const bx = -dx;
    const by = -dy;
    const along = bx * ax + by * ay >= 0 ? 'start' : 'end';
    sketch.text(pin.x + bx * NAME_GAP, -(pin.y + by * NAME_GAP), pin.name, NAME_SIZE, along, 'middle', axis, 'pinText', pin.number);
  }
}

/** A symbol's shapes, pins and their texts. */
export function symbolPreview(symbol: PackSymbol): PartPreview {
  const sketch = new Sketch();
  for (const shape of symbol.shapes) addShape(sketch, shape, 'body');
  for (const pin of symbol.pins) addPin(sketch, pin);
  return sketch.done();
}

/** A symbol as a small picture, for a button: its lines and pins without any text, so the picture is as large as they are. */
export function symbolPicture(symbol: PackSymbol): PartPreview {
  const sketch = new Sketch();
  for (const shape of symbol.shapes) if (shape.kind !== PackShapeKind.Text) addShape(sketch, shape, 'body');
  for (const pin of symbol.pins) addPin(sketch, Object.assign(new PackPin(), pin, { showName: false, showNumber: false }));
  return sketch.done();
}

/** The layer a footprint's shape is drawn on, or null when the preview leaves it out (mask and paste). */
function layerOfShape(shape: PackShape): PreviewLayer | null {
  switch (shape.role) {
    case PackLayerRole.SilkTop:
    case PackLayerRole.SilkBottom:
      return 'silk';
    case PackLayerRole.FabTop:
    case PackLayerRole.FabBottom:
      return 'fab';
    case PackLayerRole.CourtyardTop:
    case PackLayerRole.CourtyardBottom:
      return 'courtyard';
    case PackLayerRole.Copper:
      return shape.copper < 0 ? 'copperBottom' : 'copperTop';
    case PackLayerRole.MaskTop:
    case PackLayerRole.MaskBottom:
    case PackLayerRole.PasteTop:
    case PackLayerRole.PasteBottom:
      return null;
    default:
      return 'other';
  }
}

/** A rounded rectangle, whose corners are circles of radius r, counter-clockwise; r = half the short side makes a stadium. */
function roundedPath(hx: number, hy: number, r: number, at: (lx: number, ly: number) => Point): string {
  const arc = (lx: number, ly: number): string => `A${fmt(r)} ${fmt(r)} 0 0 0 ${pair(at(lx, ly))}`;
  return [
    `M${pair(at(-hx + r, -hy))}`,
    `L${pair(at(hx - r, -hy))}`,
    arc(hx, -hy + r),
    `L${pair(at(hx, hy - r))}`,
    arc(hx - r, hy),
    `L${pair(at(-hx + r, hy))}`,
    arc(-hx, hy - r),
    `L${pair(at(-hx, -hy + r))}`,
    arc(-hx + r, -hy),
    'Z',
  ].join(' ');
}

/** Draws a pad's copper, or just its hole (kind Hole), and its drill on top. */
function addPad(sketch: Sketch, pad: PackPad): void {
  if (pad.kind === PackPadKind.Aperture) return;
  const cos = Math.cos(pad.rotation);
  const sin = Math.sin(pad.rotation);
  const at = (lx: number, ly: number): Point => [pad.x + lx * cos - ly * sin, -(pad.y + lx * sin + ly * cos)];
  const hx = pad.sizeX / 2;
  const hy = pad.sizeY / 2;
  const layer: PreviewLayer = pad.bottom ? 'copperBottom' : 'copperTop';
  const key = pad.number;
  const box: Point[] = [at(-hx, -hy), at(hx, -hy), at(hx, hy), at(-hx, hy)];

  if (pad.kind !== PackPadKind.Hole) {
    switch (pad.shape) {
      case PackPadShape.Round:
        if (Math.abs(pad.sizeX - pad.sizeY) < 1e-9) {
          const [cx, cy] = at(0, 0);
          sketch.circle(cx, cy, hx, 0, true, layer, key);
        } else {
          // An ellipse as two half arcs, turned with the pad.
          const turn = fmt(-degrees(pad.rotation));
          const arc = (p: Point): string => `A${fmt(hx)} ${fmt(hy)} ${turn} 0 0 ${pair(p)}`;
          sketch.path(`M${pair(at(hx, 0))} ${arc(at(-hx, 0))} ${arc(at(hx, 0))} Z`, box, 0, true, layer, key);
        }
        break;
      case PackPadShape.RoundRect: {
        const r = Math.min(pad.sizeX, pad.sizeY) * Math.min(Math.max(pad.cornerRatio, 0), 0.5);
        sketch.path(r > 0 ? roundedPath(hx, hy, r, at) : polygonPath(box), box, 0, true, layer, key);
        break;
      }
      case PackPadShape.Oblong:
        sketch.path(roundedPath(hx, hy, Math.min(hx, hy), at), box, 0, true, layer, key);
        break;
      case PackPadShape.Octagon: {
        const c = Math.min(pad.sizeX, pad.sizeY) * OCTAGON_CUT;
        const corners = [at(-hx + c, -hy), at(hx - c, -hy), at(hx, -hy + c), at(hx, hy - c), at(hx - c, hy), at(-hx + c, hy), at(-hx, hy - c), at(-hx, -hy + c)];
        sketch.path(polygonPath(corners), corners, 0, true, layer, key);
        break;
      }
      case PackPadShape.Custom: {
        const corners: Point[] = [];
        for (let i = 0; i + 1 < pad.outline.length; i += 2) corners.push(at(pad.outline[i], pad.outline[i + 1]));
        if (corners.length >= 3) sketch.path(polygonPath(corners), corners, 0, true, layer, key);
        else sketch.path(polygonPath(box), box, 0, true, layer, key);
        break;
      }
      default:
        sketch.path(polygonPath(box), box, 0, true, layer, key);
    }
  }

  if (pad.drill > 0) {
    const [cx, cy] = at(0, 0);
    if (pad.slotLength > pad.drill) {
      const sx = pad.slotLength / 2;
      const sy = pad.drill / 2;
      sketch.path(roundedPath(sx, sy, sy, at), [at(-sx, -sy), at(sx, -sy), at(sx, sy), at(-sx, sy)], 0, true, 'hole', key);
    } else {
      sketch.circle(cx, cy, pad.drill / 2, 0, true, 'hole', key);
    }
  }
}

/** A footprint's graphics, then its pads with their drills on top. */
export function footprintPreview(footprint: PackFootprint): PartPreview {
  const sketch = new Sketch();
  for (const shape of footprint.shapes) {
    const layer = layerOfShape(shape);
    if (layer !== null) addShape(sketch, shape, layer);
  }
  for (const pad of footprint.pads) addPad(sketch, pad);
  return sketch.done();
}
