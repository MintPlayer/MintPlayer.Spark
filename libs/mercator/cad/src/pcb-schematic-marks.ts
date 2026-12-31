import { TextHorizontalAlignment, TextVerticalAlignmentType } from './generated/entities/entityenums';
import { TextEntity } from './generated/entities/text';
import { XYZ } from './generated/math/points';
import { PcbBoardSymbol, PcbInstrument, PcbJunction, PcbLabel, PcbLabelKind, PcbNoConnect, PcbPowerStyle, PcbSheetSymbol, type PcbSheetPort } from './generated/pcb/pcbentities';
import { instrumentShape } from './pcb-instruments';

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

/** A schematic entity as strokes, circles, filled dots and its texts (a label's name; a sheet symbol's name and its ports'). */
export interface SchematicMark {
  readonly lines: readonly MarkLine[];
  readonly circles: readonly { readonly x: number; readonly y: number; readonly radius: number }[];
  readonly dots: readonly { readonly x: number; readonly y: number; readonly radius: number }[];
  readonly texts: readonly MarkText[];
}

/** The gap between a label's point or glyph and its text, in text heights. */
const GAP = 0.3;

/** A junction: a filled dot. */
export function junctionMark(junction: PcbJunction): SchematicMark {
  return { lines: [], circles: [], dots: [{ x: junction.location.x, y: junction.location.y, radius: junction.diameter / 2 }], texts: [] };
}

/** A no-connect flag: a cross of its size. */
export function noConnectMark(flag: PcbNoConnect): SchematicMark {
  const { x, y } = flag.location;
  const h = flag.size / 2;
  return { lines: [[x - h, y - h, x + h, y + h], [x - h, y + h, x + h, y - h]], circles: [], dots: [], texts: [] };
}

/** A unit direction and its left normal. */
const frame = (rotation: number): { ux: number; uy: number; nx: number; ny: number } => {
  const ux = Math.cos(rotation);
  const uy = Math.sin(rotation);
  return { ux, uy, nx: -uy, ny: ux };
};

/** A quarter turn, and how far an angle may be off one and still mean it. */
const QUARTER = Math.PI / 2;
const NEARLY = 1e-6;

/**
 * A pin's angle, exact when it means a quarter turn: 3.141593 for π puts the end of a 3.81 mm pin 1.3 nm off, which is more than the
 * netlist's 1 nm, so a wire on the grid did not join it (#942). Every imported pin's angle goes through this.
 */
export function pinAngle(rotation: number): number {
  const quarter = Math.round(rotation / QUARTER) * QUARTER;
  return Math.abs(rotation - quarter) > NEARLY ? rotation : quarter + 0;
}

/** The unit direction of a pin's angle, exact at a quarter turn, also for one that was stored rounded. */
export function pinDirection(rotation: number): readonly [number, number] {
  const turns = Math.round(rotation / QUARTER);
  if (pinAngle(rotation) !== turns * QUARTER) return [Math.cos(rotation), Math.sin(rotation)];
  return ([[1, 0], [0, 1], [-1, 0], [0, -1]] as const)[((turns % 4) + 4) % 4];
}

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

/** What a pin's mark needs of it. */
export interface PinShape {
  readonly number: string;
  readonly name: string;
  readonly location: { readonly x: number; readonly y: number };
  readonly rotation: number;
  readonly length: number;
  readonly showName: boolean;
  readonly showNumber: boolean;
}

/**
 * The pin's texts in the sizes of the component wizard's preview (part-preview.ts): the number beside the line, the name in the body.
 * The number stands a little further off than there, since a sheet's line has a width and touched it.
 */
const PIN_NUMBER = { height: 0.9, gap: 0.8 };
const PIN_NAME = { height: 1, gap: 0.5 };

/** KiCad's ~{RESET}, a name with a bar over it, in a TEXT's own codes. */
const barred = (name: string): string => name.replace(/~\{([^}]*)\}/g, '%%o$1%%o');

/** A pin: its line from the body to its free end, its number beside the line and its name just inside the body, both upright. */
export function pinMark(pin: PinShape): SchematicMark {
  const { x, y } = pin.location;
  const [dx, dy] = pinDirection(pin.rotation);
  const texts: MarkText[] = [];
  if (pin.showNumber && pin.number !== '') {
    const { rotation } = runningText('', 0, 0, pin.rotation, 1, 'middle');
    const { nx, ny } = frame(rotation);
    const { height, gap } = PIN_NUMBER;
    const half = pin.length / 2;
    texts.push({ value: pin.number, x: x + dx * half + nx * gap, y: y + dy * half + ny * gap, rotation, height, horizontal: 'center', vertical: 'middle' });
  }
  if (pin.showName && pin.name !== '' && pin.name !== '~') {
    const { height, gap } = PIN_NAME;
    texts.push(runningText(barred(pin.name), x - dx * gap, y - dy * gap, pin.rotation + Math.PI, height, 'middle'));
  }
  return { lines: [[x, y, x + dx * pin.length, y + dy * pin.length]], circles: [], dots: [], texts };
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
    return { lines: [], circles: [], dots: [], texts: [runningText(label.name, tx, ty, label.rotation, h, 'bottom')] };
  }
  if (label.kind === PcbLabelKind.Global) {
    // A pentagon: its point on the label's point, as long as 1.2 heights and as wide as 1.2.
    const w = 0.6 * h;
    const corners = [at(0, 0), at(0.6 * h, w), at(1.8 * h, w), at(1.8 * h, -w), at(0.6 * h, -w)];
    const lines = corners.map((corner, i) => line(corner, corners[(i + 1) % corners.length]));
    const [tx, ty] = at((1.8 + GAP) * h, 0);
    return { lines, circles: [], dots: [], texts: [runningText(label.name, tx, ty, label.rotation, h, 'middle')] };
  }
  if (label.kind === PcbLabelKind.Hierarchical) {
    // A flag (§5.9 A9): a triangle whose point is on the label's point, unlike a global label's pentagon, so a sheet's ports stand out.
    const w = 0.6 * h;
    const corners = [at(0, 0), at(1.2 * h, w), at(1.2 * h, -w)];
    const lines = corners.map((corner, i) => line(corner, corners[(i + 1) % corners.length]));
    const [tx, ty] = at((1.2 + GAP) * h, 0);
    return { lines, circles: [], dots: [], texts: [runningText(label.name, tx, ty, label.rotation, h, 'middle')] };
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
  return { lines, circles, dots: [], texts: [tipText(label.name, tx, ty, label.rotation, h)] };
}

/** Which edge of a sheet symbol a port is on, by its place from the bottom-left corner: the nearest. */
export function portSide(symbol: PcbSheetSymbol, port: PcbSheetPort): 'left' | 'right' | 'bottom' | 'top' {
  const gaps = { left: Math.abs(port.x), right: Math.abs(symbol.width - port.x), bottom: Math.abs(port.y), top: Math.abs(symbol.height - port.y) };
  return (Object.keys(gaps) as (keyof typeof gaps)[]).reduce((best, side) => (gaps[side] < gaps[best] ? side : best), 'left');
}

/**
 * A sheet symbol (§5.9 A9): its box, the child sheet's name above its top-left corner, and each port as a small flag pointing out of
 * the edge it is on, with its name inside the box. A port's point, where a wire joins, is on the edge.
 */
export function sheetSymbolMark(symbol: PcbSheetSymbol): SchematicMark {
  const { x, y } = symbol.location;
  const w = symbol.width;
  const hh = symbol.height;
  const h = symbol.textHeight;
  const lines: MarkLine[] = [[x, y, x + w, y], [x + w, y, x + w, y + hh], [x + w, y + hh, x, y + hh], [x, y + hh, x, y]];
  const texts: MarkText[] = [{ value: symbol.sheet, x, y: y + hh + GAP * h, rotation: 0, height: h, horizontal: 'left', vertical: 'bottom' }];
  for (const port of symbol.ports) {
    const px = x + port.x;
    const py = y + port.y;
    const side = portSide(symbol, port);
    // The flag points out of the box: along `out`, as wide as half a text height.
    const out = side === 'left' ? [-1, 0] : side === 'right' ? [1, 0] : side === 'bottom' ? [0, -1] : [0, 1];
    const across = [-out[1], out[0]];
    const tip: readonly [number, number] = [px + out[0] * 0.6 * h, py + out[1] * 0.6 * h];
    const a: readonly [number, number] = [px + across[0] * 0.4 * h, py + across[1] * 0.4 * h];
    const b: readonly [number, number] = [px - across[0] * 0.4 * h, py - across[1] * 0.4 * h];
    lines.push([a[0], a[1], tip[0], tip[1]], [tip[0], tip[1], b[0], b[1]]);
    // The name inside, reading away from the edge: along +x from the left edge, -x from the right, and up or down the side edges.
    const inward = Math.atan2(-out[1], -out[0]);
    texts.push(runningText(port.name, px - out[0] * GAP * h, py - out[1] * GAP * h, inward, h, 'middle'));
  }
  return { lines, circles: [], dots: [], texts };
}

/** Half the width of a board connection symbol's box, across its signals' direction, and how far it reaches past its first and last signal. */
export const BOARD_SYMBOL_REACH = 1.27;

/** The two ends of each signal of a board connection symbol, where wires join it. */
export const boardSignalEnds = ({ location, signals }: PcbBoardSymbol): { readonly a: readonly [number, number]; readonly b: readonly [number, number] }[] =>
  signals.map(({ ax, ay, bx, by }) => ({ a: [location.x + ax, location.y + ay], b: [location.x + bx, location.y + by] }));

/**
 * A board connection symbol (docs/mercator_multi_board_PRD.md D44): a narrow box across its signals, with a dashed line through it where the
 * boards may part, a stub to each side per signal, and the signal's name on both sides, so a printed sheet reads without pointing.
 */
export function boardSymbolMark(symbol: PcbBoardSymbol): SchematicMark {
  const h = symbol.textHeight;
  const reach = BOARD_SYMBOL_REACH;
  const lines: MarkLine[] = [];
  const texts: MarkText[] = [];
  const ends = boardSignalEnds(symbol);
  if (ends.length === 0) return { lines, circles: [], dots: [], texts };
  const [first] = ends;
  const along = Math.atan2(first.b[1] - first.a[1], first.b[0] - first.a[0]);
  const { ux, uy, nx, ny } = frame(along);
  const { x, y } = symbol.location;
  // Each end as it lies along the signals and across them, from the symbol's middle.
  const own = ([px, py]: readonly [number, number]): [number, number] => [(px - x) * ux + (py - y) * uy, (px - x) * nx + (py - y) * ny];
  const at = (u: number, v: number): readonly [number, number] => [x + ux * u + nx * v, y + uy * u + ny * v];
  const line = (from: readonly [number, number], to: readonly [number, number]): void => void lines.push([from[0], from[1], to[0], to[1]]);
  const rows = ends.map(({ a, b }) => ({ a: own(a), b: own(b) }));
  const low = Math.min(...rows.flatMap(({ a, b }) => [a[1], b[1]])) - reach;
  const high = Math.max(...rows.flatMap(({ a, b }) => [a[1], b[1]])) + reach;
  const half = Math.min(reach, ...rows.map(({ a, b }) => Math.abs(b[0] - a[0]) / 2));
  line(at(-half, low), at(half, low));
  line(at(half, low), at(half, high));
  line(at(half, high), at(-half, high));
  line(at(-half, high), at(-half, low));
  for (let v = low; v < high - 1e-9; v += 1.6 * reach) line(at(0, v), at(0, Math.min(high, v + 0.8 * reach)));
  rows.forEach(({ a, b }, i) => {
    const [from, to] = a[0] <= b[0] ? [a, b] : [b, a];
    if (from[0] < -half - 1e-9) line(at(from[0], from[1]), at(-half, from[1]));
    if (to[0] > half + 1e-9) line(at(half, to[1]), at(to[0], to[1]));
    const { name } = symbol.signals[i];
    if (name === '') return;
    const [ax, ay] = at(-half - GAP * h, from[1] + GAP * h);
    const [bx, by] = at(half + GAP * h, to[1] + GAP * h);
    texts.push(runningText(name, ax, ay, along + Math.PI, h, 'bottom'), runningText(name, bx, by, along, h, 'bottom'));
  });
  return { lines, circles: [], dots: [], texts };
}

/** An instrument (docs/mercator_simulation_PRD.md D2): its own drawing where it stands, with every text upright. */
export function instrumentMark(instrument: PcbInstrument): SchematicMark {
  const { lines, circles, texts, at } = instrumentShape(instrument);
  return {
    lines: lines.map(([x0, y0, x1, y1]): MarkLine => [...at(x0, y0), ...at(x1, y1)]),
    circles: circles.map(([x, y, radius]) => { const [cx, cy] = at(x, y); return { x: cx, y: cy, radius }; }),
    dots: [],
    texts: texts.map(([value, x, y, height]): MarkText => { const [tx, ty] = at(x, y); return { value, x: tx, y: ty, rotation: 0, height, horizontal: 'center', vertical: 'middle' }; }),
  };
}

/** The mark of any of the schematic's own entities; null for another entity. */
export function schematicMark(entity: unknown): SchematicMark | null {
  if (entity instanceof PcbJunction) return junctionMark(entity);
  if (entity instanceof PcbNoConnect) return noConnectMark(entity);
  if (entity instanceof PcbLabel) return labelMark(entity);
  if (entity instanceof PcbSheetSymbol) return sheetSymbolMark(entity);
  if (entity instanceof PcbBoardSymbol) return boardSymbolMark(entity);
  if (entity instanceof PcbInstrument) return instrumentMark(entity);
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
