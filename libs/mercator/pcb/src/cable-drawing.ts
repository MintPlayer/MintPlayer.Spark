import { TextEntity, type CadDocument } from '@mintplayer/mercator-cad';
import { connectorFootprint, type Connector } from './connectors';
import { DrawingBuilder, polygonHatch, polyline, xyz } from './drawing-builder';
import { PackLayerRole, PackShapeKind } from './generated/pack';

// The drawing a cable between two boards is made by (docs/mercator_multi_board_PRD.md D35): its connectors with pin 1, which wire goes from which pin to which,
// its length, and what it is made of. It is a page in mm, and every text in it comes from the page, in its language.

export interface CableSheetPlug {
  readonly title: string;
  readonly lines: readonly string[];
}

export interface CableSheetWire {
  /** The pin at each plug, in the order of the plugs. */
  readonly pads: readonly string[];
  /** The signal it carries. */
  readonly name: string;
  /** Nothing is on it: a ribbon cable has the wire all the same, and other cables can do without. */
  readonly spare: boolean;
}

export interface CableSheet {
  readonly title: string;
  readonly about: readonly string[];
  readonly connector: Pick<Connector, 'family' | 'rows' | 'pins'>;
  /** The text under the picture of a connector. */
  readonly seen: string;
  readonly plugs: readonly CableSheetPlug[];
  readonly wires: readonly CableSheetWire[];
  /** Whether the spare wires are in the cable too. */
  readonly whole: boolean;
  readonly length: string;
  /** What it is made of, after a heading. */
  readonly parts: readonly string[];
}

export interface CableDrawing {
  readonly document: CadDocument;
  /** The page, from 0, 0. */
  readonly width: number;
  readonly height: number;
}

const MARGIN = 12;
/** A page on its side has room for this many wires. */
const WIDE = 30;
const [INK, SPARE] = ['Cable', 'Spare'];
/** A pin's box in the list of wires. */
const CELL = 10;

/** What a letter takes of a line, in its own height: a little more than the plot's font does. */
const LETTER = 0.86;

type Align = 'left' | 'middle' | 'right';

/** The text in lines that fit in `room`. */
function wrapped(value: string, height: number, room: number): string[] {
  const most = Math.max(1, Math.floor(room / (height * LETTER)));
  const lines: string[] = [];
  for (const word of value.split(' ')) {
    const last = lines.length - 1;
    if (last >= 0 && lines[last].length + 1 + word.length <= most) lines[last] += ` ${word}`;
    else lines.push(word);
  }
  return lines;
}

class Page {
  readonly builder = new DrawingBuilder();

  constructor() {
    this.builder.layer(INK, [0, 0, 0]);
    this.builder.layer(SPARE, [130, 130, 130]);
  }

  /** A text with its middle at `y`, smaller when it doesn't fit in `room`. */
  text(value: string, x: number, y: number, size: number, align: Align = 'left', layer = INK, room = Infinity): void {
    if (value === '') return;
    const height = Math.min(size, room / (value.length * LETTER));
    const text = new TextEntity();
    Object.assign(text, { value, height, insertPoint: xyz(x, y), alignmentPoint: xyz(x, y), horizontalAlignment: align === 'left' ? 0 : align === 'middle' ? 1 : 2, verticalAlignment: 2 });
    this.builder.add(layer, text);
  }

  line(points: readonly number[], closed = false, width = 0, layer = INK): void {
    this.builder.add(layer, polyline(points, closed, width));
  }

  box(x: number, y: number, width: number, height: number, layer = INK): void {
    this.line([x - width / 2, y - height / 2, x + width / 2, y - height / 2, x + width / 2, y + height / 2, x - width / 2, y + height / 2], true, 0, layer);
  }

  /** The connector as it stands on its board, pin 1 filled, with the numbers of its first and its last pin. Its top is at `top`; the answer is where it ends. */
  connector(connector: CableSheet['connector'], x: number, top: number, width: number, height: number): number {
    const { pads, shapes } = connectorFootprint({ ...connector, mount: 'cable' });
    const body = shapes.find(({ kind, role }) => kind === PackShapeKind.Polygon && role === PackLayerRole.FabTop)!.points;
    const xs = [...body.filter((_, at) => at % 2 === 0), ...pads.flatMap((pad) => [pad.x - pad.sizeX / 2, pad.x + pad.sizeX / 2])];
    const ys = [...body.filter((_, at) => at % 2 === 1), ...pads.flatMap((pad) => [pad.y - pad.sizeY / 2, pad.y + pad.sizeY / 2])];
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const scale = Math.min(4, width / (x1 - x0), height / (y1 - y0));
    const at = (px: number, py: number): [number, number] => [x + (px - (x0 + x1) / 2) * scale, top + (py - y1) * scale];
    this.line(Array.from({ length: body.length / 2 }, (_, i) => at(body[2 * i], body[2 * i + 1])).flat(), true);
    const pins = pads.filter(({ number }) => number !== '');
    for (const pad of pads) {
      const [px, py] = at(pad.x, pad.y);
      const [w, h] = [(pad.sizeX / 2) * scale, (pad.sizeY / 2) * scale];
      const corners = [px - w, py - h, px + w, py - h, px + w, py + h, px - w, py + h];
      if (pad === pins[0]) this.builder.add(INK, polygonHatch(corners));
      else this.line(corners, true);
    }
    const last = pins[pins.length - 1];
    this.text(pins[0].number, at(x0, 0)[0] - 1.5, at(0, pins[0].y)[1], 3, 'right');
    this.text(last.number, at(x1, 0)[0] + 1.5, at(0, last.y)[1], 3);
    return top - (y1 - y0) * scale;
  }
}

/** The page of a cable: A4, on its side while the list of wires fits there. */
export function cableDocument(sheet: CableSheet): CableDrawing {
  const { about, connector, plugs, wires, parts } = sheet;
  const wide = wires.length <= WIDE;
  const [width, height] = wide ? [297, 210] : [210, 297];
  const picture = wide ? 52 : 32;
  const page = new Page();

  let y = height - MARGIN - 3;
  const across = width - 2 * MARGIN;
  page.text(sheet.title, MARGIN, y, 5.5, 'left', INK, across);
  y -= 8;
  for (const line of about.flatMap((text) => wrapped(text, 2.8, across))) {
    page.text(line, MARGIN, y, 2.8);
    y -= 4.6;
  }
  y -= 5;

  // What it is made of is at the bottom, and above it the length.
  const made = parts.flatMap((line) => wrapped(line, 2.8, across));
  const partsTop = MARGIN + 1.5 + 4.6 * Math.max(0, made.length - 1);
  made.forEach((line, at) => page.text(line, MARGIN, partsTop - 4.6 * at, at === 0 ? 3.2 : 2.8));
  const lengthAt = partsTop + 10;

  const side = MARGIN + picture + 16 + CELL / 2;
  const columns = plugs.map((_, at) => side + ((width - 2 * side) * at) / Math.max(1, plugs.length - 1));
  const apart = Math.min(2 * side - 2 * MARGIN, (width - 2 * side) / Math.max(1, plugs.length - 1)) - 4;
  const lines = Math.max(0, ...plugs.map((plug) => plug.lines.length));
  plugs.forEach(({ title, lines: own }, at) => {
    page.text(title, columns[at], y, 3.2, 'middle', INK, apart);
    own.forEach((line, row) => page.text(line, columns[at], y - 4.4 * (row + 1), 2.5, 'middle', INK, apart));
  });
  const top = y - 4.4 * (lines + 1) + 1;
  const row = Math.min(8, (top - lengthAt - 8) / Math.max(1, wires.length));

  wires.forEach(({ pads, name, spare }, at) => {
    const middle = top - row * (at + 0.5);
    const layer = spare ? SPARE : INK;
    const small = Math.min(2.8, row * 0.5);
    pads.forEach((pad, plug) => {
      page.box(columns[plug], middle, CELL, row * 0.84, layer);
      page.text(pad, columns[plug], middle, small, 'middle', layer);
      if (plug === 0) return;
      const [from, to] = [columns[plug - 1] + CELL / 2, columns[plug] - CELL / 2];
      // The line goes under the signal's name.
      if (!spare || sheet.whole) page.line([from, middle - row * 0.28, to, middle - row * 0.28], false, 0, layer);
      page.text(name, (from + to) / 2, middle + row * 0.08, Math.min(2.6, row * 0.46), 'middle', layer, to - from - 4);
    });
  });

  const bottom = top - row * wires.length;
  for (const x of [MARGIN + picture / 2 + 4, width - MARGIN - picture / 2 - 4].slice(0, plugs.length)) {
    const end = page.connector(connector, x, top, picture - 14, Math.max(20, top - lengthAt - 8));
    wrapped(sheet.seen, 2.3, picture - 8).forEach((line, at) => page.text(line, x, end - 5 - 3.8 * at, 2.3, 'middle'));
  }
  const dimension = Math.min(bottom - 4, lengthAt + 2);
  const [first, last] = [columns[0], columns[columns.length - 1]];
  for (const x of [first, last]) page.line([x, dimension - 1.8, x, dimension + 1.8]);
  page.line([first, dimension, last, dimension]);
  page.text(sheet.length, (first + last) / 2, dimension + 2.6, 2.8, 'middle');
  page.line([MARGIN / 2, MARGIN / 2, width - MARGIN / 2, MARGIN / 2, width - MARGIN / 2, height - MARGIN / 2, MARGIN / 2, height - MARGIN / 2], true);
  return { document: page.builder.done(), width, height };
}
