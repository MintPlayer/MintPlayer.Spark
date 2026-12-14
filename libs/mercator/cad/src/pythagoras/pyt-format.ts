// A Pythagoras drawing, `.pyt` (the Belgian surveying CAD). Reverse engineered from three real drawings and 120 more; the
// format is undocumented, so everything below is what was found, not a specification.
//
// CONTAINER ("SFS_ADW1"). Little-endian.
//   0x00      "SFS_ADW1", u16 3, "STI FT1P", then header bytes that are not used.
//   0x11e     u32 N, the number of streams; 32 bytes follow that are not used (a hash or a GUID).
//   0x142     N directory entries of 20 bytes: u32 type, u32 id, u32 offset, u32 0 (the high half of a 64-bit offset), u32 size.
//             The streams follow the directory one after the other, in directory order, each at its offset.
//   stream    u32 0x4a3a2a1a, u32 type, u32 id, u32 0x4b3b2b1b, then the payload. A stream is at least 16 bytes.
//             The types seen: 1 = settings (1/1: sheets, the layer table, a table per object stream), 2 = definitions of
//             the symbols and line styles the drawing uses (2/1), 3 = objects (stream 3/k, one per group of objects; an
//             object's layer is in its own header, not in the stream number), 4 = bulk data (raster tiles, not read here),
//             11 and 18 = a signature (encrypted, not read).
//
// PAYLOAD: A TREE OF TAGGED VALUES. Every item starts with a tag byte whose top two bits give its kind and whose low six
// bits are a field number or a group id:
//   00 gg    group g (0..63): a varint N, then N items, each a value or a nested group. The group id says what it is.
//   01 ff    a varint (LEB128, 7 bits per byte, low first) in field f.
//   10 ff    an IEEE 754 double, 8 bytes little-endian, in field f.
//   11 ff    a string in field f: a varint length, then that many Latin-1 bytes. A few strings are binary blobs.
// A payload is a sequence of such items, not one root. An object stream starts with a fixed prelude (a group 30 of one
// item, a dozen descriptor groups with ids 48..63, and a group 17 of 18 children), then one group per object. The stream ends
// where a group 30 without children starts: after it come 236 bytes of signature and 12 bytes per object (an index).
//
// OBJECTS. The group id is the kind. Its first child is always a header, group 1: v1 sequence number (unique, the objects
// refer to one another by it), v2 flags, v3 string (the point's code), v6 255 on the sheet layout's objects, v8 layer (an
// index into the layer table, absent means 0), v9 10, v10 id, v11 the sequence number of a parent object.
//   group 1   point:   g1 header, g5 {d1 x, d2 y}, d6 z, s8 the point number as text, d9 angle, g7 {v1 symbol id, d3/d4
//                      scale, g2 colour}. A v1 that is left out is 1, the cross; no symbol is written as 0 (2,348 and 160,307
//                      points of older drawings saved again, docs/mercator_old_pythagoras_PRD.md F8). The symbol ids 0..12 are
//                      the built-in symbols of the DWG export, 32 and up are the library's (PYTHAGOR.LIB), 678 and up are the
//                      ones stored in the drawing (stream 2/1).
//   group 2   line:    g1 header, g9 pen {v1 line style id, g2 colour, v3 pen width, d4 scale}, v5/v6 the sequence numbers of
//                      the two end points, g7 {d1 x, d2 y} the start, g8 the end. A width that is left out is 1; the usual 10 is
//                      always written (F8 there).
//   group 16  polyline:g1 header, g5 pen, v6 the number of segments, g7 and g8 the bounding box corners (three doubles each,
//                      NOT vertices), then g10 segments: g1 {d1 x, d2 y, d3 z} the start (the first segment only), g2 the
//                      end. A segment with v3 = 3 carries two more groups, g5 and g6 {d1, d2}: the two control points of a
//                      cubic curve from the previous vertex to its g2. In a straight step of a curve they are empty (F7 there).
//   group 6   arc:     g1 header, g5 pen, g6 {d1 x, d2 y} the centre, v7 and v8 the sequence numbers of the two end points
//                      (the arc runs counter-clockwise from v7 to v8), d9 the radius. Confirmed against the DWG export.
//   group 4   text:    g1 header, g15 {d1 x, d2 y} its centre, s20 the string, v8 the size on paper (10 left out), d17 the
//                      angle in radians (0 left out; v16 = 255 comes with it), g9 {v1 r, v2 g, v3 b} its own colour. Compared
//                      with the DWG export on 49 texts of two surveys: same place, height, angle and centring (S12).
// An object of any kind whose header writes v6 (255) belongs to the sheet layout (frame, legend, scale box), in the sheet's
// metres: in two surveys every object under 1000 units writes it, and no other object does.
// Strings are UTF-8 ("ë" is C3 AB); a plane's member list is the one binary string.
//   group 17  label:   an automatic text of another object: g1 header, v2 the parent's sequence number, g4 {d1 x, d2 y} its
//                      centre, g20 its text style {v4 the size on paper (10 left out), g5 {v1 r, v2 g, v3 b} its colour},
//                      d24 the angle in radians (with v22 = 255; only a label along its object, such as a line's length,
//                      writes it), g25 {s1 "^PointNumber", "^Z", "^Comment", "^LineLength" and the like, s2 the text}.
//                      The DWG export writes each as an MTEXT in a *D block, centred there, as high as a text of that
//                      size, along d24 or else the drawing's rotation; all 374 labels of two surveys (styles PRD S12).
//                      g6, g7, g11 and g12 (a frame or leader, by the look of them) are not read.
//   group 9   path:    a chain of lines and arcs, open: g1 header, g6 {its middle}, d7 half its length, g9 {s2 a blob of u32
//                      little-endian sequence numbers: its points and arcs}, g10 pen. The DWG export draws it as an open polyline
//                      in that pen, an arc a bulge (docs/mercator_old_pythagoras_PRD.md F10; it was taken for a plane before).
//   group 3   plane:   g1 header, v5 the member count, g7 {colour} its colour, fill and outline, g8 a corner,
//                      g20 {v1, s2 the members}. The DWG export outlines it (0.05 mm) when v1 is 2; when v1 is 3 the plane lies
//                      on a polyline the drawing holds anyway. g16 is a second colour, white wherever it was looked at: the
//                      export gave g7's to all 182 hatches of a survey (docs/mercator_pythagoras_PRD.md F8).
//   group 7   circle:  g1 header, g5 pen, g6 {d1 x, d2 y} the centre, g7 {d1 x, d2 y} a point on it.
//   group 5   user coordinate system: g1 header, v5 and v6 the sequence numbers of its origin point and its X axis point,
//                      g7 and g8 {d1 x, d2 y} their places. The DWG export leaves it out.
//   group 12  text box: g1 header, g2 {d1 x, d2 y} its place, d3 and d4 its width and height on paper, v5 and v6 which point
//                      of it that is (v5: 0 left, 1 centre, 2 right; v6: 0 bottom, 1 middle, 2 top), g13 the text: g4 the
//                      fonts (g1 {s3 name} each, numbered from 0), g7 one per row, with a g2 per cell {v4 row, v5 column, g8
//                      its words: g2 {d5 the ascent, g8 runs: g1 {g2 {v1 font, v2 the size, s3 one byte of flags: 1
//                      italic, 2 bold, 4 underlined}, s3 the text}}}. These three kinds were read from synthetic drawings
//                      with known values (docs/mercator_pythagoras_PRD.md F11-F13).
//   group 14  a group: a header alone (layer 4095); the other objects name it in their header's v11. Two surveys: every
//                      object with a v11 names one (125,364 and 254,004). Nothing to draw, so it is passed over, not counted.
//   group 10  raster image, and 18, a mesh: counted as `unread`, not decoded. An image's pixels are a file beside the drawing
//                      or a stream of type 4 in a format of its own (docs/mercator_pythagoras_PRD.md F14, F15).
// A drawing keeps no handle: the sequence number is the identity.
//
// SETTINGS (1/1). The layer table is a group 5 whose first child is a group 2 of 4094 slots; slot i is a group 1 with a
// string s1, the layer's name, or is empty. Layer colours were not found. The sheets ("Planblad_1", "A4", sizes in metres)
// are a group 3. The coordinate system was not found.
//
// DEFINITIONS (2/1). Group 1 is a symbol: v1 id, s2 group, s3 name, g4 {v11 0 when it takes the point's colour, left out when
// it keeps its own; the box, d8 radius, v9 the count of elements}, then elements g5: v5 = 0 moves, v2 = the pen width draws,
// to (d6 = y, d7 = x; a missing coordinate is 0); v5 = 2 is a circle of radius d9 round the current position; v5 = 3 an arc
// round it, counter-clockwise from g10 {d1 x, d2 y} to g11; v5 = 4 a solid fill of the v12 corners that follow (v1 = 1, g15
// {d1 x, d2 y}, the last repeating the first). An element's g4 is its own colour. The symbol's texts are groups g6: g1 {d1 x,
// d2 y} the place, g3 {g5 the colour, v6 across, v7 down}, d4 the height of a line, d7 the angle, s8 the text (F8 there). All of
// it as the DWG export draws it, block for block, on the three surveys it exported (styles PRD S12). Group 2 is a line style: v1 id, s2
// group, s3 name, v10, then g12 pieces (one per line of the style, 1 to 3): g8 {v1 pen, d8 the period, d9 the offset} and g9
// steps: d7 is a position along the period, a step with v8 draws up to it and one without moves; v5 = 2 with d9 is a
// perpendicular offset (the symbol part of a complex style). Group 3 is a pattern (not read).

import { symbolText } from './elements';
import { decodePytText } from './pyt-text';
import { segmentOf, ShapeBuilder, type PythagorasFillEntry, type PythagorasPen, type PythagorasPoint, type PythagorasSegment, type PythagorasShape, type PythagorasText } from './shapes';

/** A problem met while reading: what and where (a file offset, or -1). */
export interface PytProblem {
  readonly offset: number;
  readonly message: string;
}

/** A colour as 0xRRGGBB, or null for "the layer's". */
export type PytColor = number | null;

export interface PytPen {
  /** The line style's id (stream 2/1, or a library one), or null for solid. */
  readonly lineStyle: number | null;
  readonly color: PytColor;
  /** The pen width, 10 being the default. */
  readonly width: number;
  readonly scale: number;
}

export interface PytLayer {
  readonly index: number;
  readonly name: string;
}

interface PytObjectBase {
  /** The sequence number: the objects refer to one another by it. */
  readonly seq: number;
  readonly id: number;
  /** An index into `layers`. */
  readonly layer: number;
  /**
   * True for an object of the sheet layout (its frame, legend, scale box), drawn in the sheet's own metres, not the survey's:
   * its header writes v6 (styles PRD S12; no survey object writes it).
   */
  readonly onSheet: boolean;
}

export interface PytPoint extends PytObjectBase {
  readonly kind: 'point';
  readonly x: number;
  readonly y: number;
  readonly z: number | null;
  /** The point number, as text. */
  readonly number: string | null;
  readonly code: string | null;
  readonly symbol: number;
  readonly angle: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly color: PytColor;
}

export interface PytLine extends PytObjectBase {
  readonly kind: 'line';
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  /** The sequence numbers of the two points the line ends in (0 when it names none). The document takes their heights. */
  readonly fromPoint: number;
  readonly toPoint: number;
  readonly pen: PytPen;
}

export interface PytVertex {
  readonly x: number;
  readonly y: number;
  readonly z: number | null;
  /** True when the vertex came from sampling a curve. */
  readonly curve: boolean;
}

export interface PytPolyline extends PytObjectBase {
  readonly kind: 'polyline';
  readonly vertices: readonly PytVertex[];
  readonly pen: PytPen;
}

export interface PytArc extends PytObjectBase {
  readonly kind: 'arc';
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  /** The sequence numbers of the end points; the angles are in `startAngle`/`endAngle` when they could be resolved. */
  readonly from: number;
  readonly to: number;
  readonly startAngle: number | null;
  readonly endAngle: number | null;
  readonly pen: PytPen;
}

export interface PytText extends PytObjectBase {
  readonly kind: 'text';
  readonly x: number;
  readonly y: number;
  readonly text: string;
  /** The size on paper (v8, 10 when left out), in the unit the DWG export turns into 0.18875 mm of text height. */
  readonly size: number;
  /** The angle in radians in the model (d17, 0 when left out), counter-clockwise. */
  readonly angle: number;
  /** Its own colour (g9), null when it takes its layer's. */
  readonly color: PytColor;
}

/** An automatic label: a text another object shows, such as a point's number or Z, or a line's length. */
export interface PytLabel extends PytObjectBase {
  readonly kind: 'label';
  /** Its centre (g4). */
  readonly x: number;
  readonly y: number;
  /** What it shows (g25's s1): `^PointNumber`, `^Z`, `^Comment`, `^LineLength` and the like. */
  readonly name: string;
  /** The text as the file stores it (g25's s2). */
  readonly text: string;
  /** The size on paper (its text style g20's v4; 10 when left out), as a text's. */
  readonly size: number;
  /** The angle in radians in the model (d24), written only for a label along its object; null when it lies along the sheet. */
  readonly angle: number | null;
  /** Its colour (g20's g5), null when the text style has none. */
  readonly color: PytColor;
  /** The sequence number of the object it labels (v2). */
  readonly parent: number;
}

export interface PytPlane extends PytObjectBase {
  readonly kind: 'plane';
  readonly x: number;
  readonly y: number;
  readonly area: number;
  /** Its boundary: the sequence numbers of points, arcs and the like, or of one circle. */
  readonly boundary: readonly number[];
  readonly pen: PytPen;
  /** The pen its outline is drawn in, in its own colour, or null when the DWG export draws none (styles PRD D52). */
  readonly outline: PytPen | null;
}

/** A chain of lines and arcs, which Pythagoras measures and draws cross sections along ("pad"). */
export interface PytPath extends PytObjectBase {
  readonly kind: 'path';
  /** The point halfway. */
  readonly x: number;
  readonly y: number;
  readonly length: number;
  /** The sequence numbers of its points and arcs, in their order. */
  readonly members: readonly number[];
  readonly pen: PytPen;
}

export interface PytCircle extends PytObjectBase {
  readonly kind: 'circle';
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly pen: PytPen;
}

/** A user coordinate system: an origin point, and a point on its X axis. */
export interface PytSystem extends PytObjectBase {
  readonly kind: 'system';
  readonly x: number;
  readonly y: number;
  /** Radians, its X axis from the drawing's, counter-clockwise. */
  readonly angle: number;
  /** The sequence numbers of its two points. */
  readonly from: number;
  readonly to: number;
}

/** A stretch of a text box's text in one style. */
export interface PytRun {
  readonly text: string;
  /** The font's name, null when the file names none. */
  readonly font: string | null;
  /** The size on paper, as a text's. */
  readonly size: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underlined: boolean;
}

export interface PytTextBox extends PytObjectBase {
  readonly kind: 'textBox';
  /** The place of its anchor. */
  readonly x: number;
  readonly y: number;
  /** Its size on paper, in metres. */
  readonly width: number;
  readonly height: number;
  /** Which point of the box lies on its place: 0 left, 1 centre, 2 right. */
  readonly across: number;
  /** And 0 bottom, 1 middle, 2 top. */
  readonly down: number;
  /** The height of its first word above the base line, on paper, in metres. */
  readonly ascent: number;
  /** Its text: the rows, each its cells from left to right. A box that is no table is one cell. */
  readonly rows: readonly (readonly (readonly PytRun[])[])[];
}

export type PytObject = PytPoint | PytLine | PytPolyline | PytArc | PytText | PytLabel | PytPlane | PytPath | PytCircle | PytSystem | PytTextBox;

export interface PytSymbol {
  readonly id: number;
  readonly group: string;
  readonly name: string;
  readonly radius: number;
  /**
   * Whether the symbol keeps its own colours, a shape without one being black (the DWG export's colour 7), or takes the
   * point's (ByBlock). The head's g4.v11 is written as 0 in the symbols the export draws ByBlock and left out in the one
   * it draws in colour 7; a field is left out at its default, so the default is not 0 (styles PRD S12).
   */
  readonly ownColors: boolean;
  readonly shapes: readonly PythagorasShape[];
}

export interface PytLineStyle extends PythagorasSegment {
  readonly id: number;
  readonly group: string;
  readonly name: string;
}

export interface PytSheet {
  readonly name: string;
  readonly format: string;
  readonly width: number;
  readonly height: number;
  /** The sheet's scale as a fraction of the model (0.005 is 1:200), from its group 15's d1. */
  readonly scale: number;
  /** The drawing's rotation in radians (group 15's d2): the symbols are drawn turned by it. */
  readonly rotation: number;
}

export interface PythagorasDrawing {
  /** The rotation of the first sheet, 0 when there is none. */
  readonly rotation: number;
  readonly layers: readonly PytLayer[];
  readonly symbols: readonly PytSymbol[];
  readonly lineStyles: readonly PytLineStyle[];
  readonly objects: readonly PytObject[];
  readonly sheets: readonly PytSheet[];
  /** The index of the current sheet in `sheets` (the settings' sheet group's v2, 0 when left out). */
  readonly currentSheet: number;
  /** Objects of kinds that are counted but not decoded, by group id. */
  readonly unread: Readonly<Record<number, number>>;
  readonly problems: readonly PytProblem[];
}

export interface PytStreamEntry {
  readonly type: number;
  readonly id: number;
  readonly offset: number;
  readonly size: number;
}

// ---- the tree ----

interface Group {
  readonly g: number;
  readonly kids: Item[];
}
interface Value {
  readonly g: undefined;
  readonly kind: 'v' | 'd' | 's';
  readonly f: number;
  readonly n: number;
  readonly s: string;
}
type Item = Group | Value;

const isGroup = (item: Item): item is Group => item.g !== undefined;

/** Thrown for bytes that are not an item; the reader resynchronises after it. */
class FormatError extends Error {}

const MAGIC = 'SFS_ADW1';
const DIRECTORY_COUNT_AT = 0x11e;
const DIRECTORY_AT = 0x142;
const STREAM_HEADER = 16;

/** The directory of a drawing: its streams, and what was wrong with it. */
export function readPytDirectory(bytes: Uint8Array): { entries: PytStreamEntry[]; problems: PytProblem[] } {
  const entries: PytStreamEntry[] = [];
  const problems: PytProblem[] = [];
  const magic = String.fromCharCode(...bytes.subarray(0, 8));
  if (bytes.length < DIRECTORY_AT || magic !== MAGIC) {
    problems.push({ offset: 0, message: 'not a Pythagoras drawing (no SFS_ADW1 header)' });
    return { entries, problems };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(DIRECTORY_COUNT_AT, true);
  if (count > 100_000 || DIRECTORY_AT + count * 20 > bytes.length) {
    problems.push({ offset: DIRECTORY_COUNT_AT, message: `the directory claims ${count} streams` });
    return { entries, problems };
  }
  for (let i = 0; i < count; i++) {
    const at = DIRECTORY_AT + i * 20;
    const offset = view.getUint32(at + 8, true);
    const size = view.getUint32(at + 16, true);
    if (view.getUint32(at + 12, true) !== 0 || offset + size > bytes.length || size < STREAM_HEADER) {
      problems.push({ offset: at, message: `stream ${i} lies outside the file` });
      continue;
    }
    if (view.getUint32(offset, true) !== 0x4a3a2a1a) {
      problems.push({ offset, message: `stream ${i} has no start marker` });
      continue;
    }
    entries.push({ type: view.getUint32(at, true), id: view.getUint32(at + 4, true), offset, size });
  }
  return { entries, problems };
}

/** A reader of the tagged items of one stream. */
class TreeReader {
  at: number;
  private readonly view: DataView;

  constructor(
    private readonly bytes: Uint8Array,
    readonly end: number,
    start: number,
  ) {
    this.at = start;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  private varint(): number {
    let value = 0;
    let scale = 1;
    for (let i = 0; i < 9; i++) {
      if (this.at >= this.end) throw new FormatError('past the end');
      const c = this.bytes[this.at++];
      value += (c & 127) * scale;
      scale *= 128;
      if ((c & 128) === 0) return value;
    }
    throw new FormatError('varint too long');
  }

  item(depth = 0): Item {
    if (this.at >= this.end) throw new FormatError('past the end');
    if (depth > 24) throw new FormatError('too deep');
    const tag = this.bytes[this.at++];
    const kind = tag >> 6;
    const f = tag & 63;
    if (kind === 0) {
      const count = this.varint();
      if (count > this.end - this.at) throw new FormatError('group larger than the stream');
      const kids: Item[] = [];
      for (let i = 0; i < count; i++) kids.push(this.item(depth + 1));
      return { g: f, kids };
    }
    if (kind === 1) return { g: undefined, kind: 'v', f, n: this.varint(), s: '' };
    if (kind === 2) {
      if (this.at + 8 > this.end) throw new FormatError('past the end');
      const n = this.view.getFloat64(this.at, true);
      this.at += 8;
      return { g: undefined, kind: 'd', f, n, s: '' };
    }
    const length = this.varint();
    if (length > this.end - this.at) throw new FormatError('string past the end');
    let s = '';
    for (let i = 0; i < length; i++) s += String.fromCharCode(this.bytes[this.at + i]);
    this.at += length;
    return { g: undefined, kind: 's', f, n: 0, s };
  }

  /** Whether an object (a header group 1 of 5 to 9 children whose first is v1) may start at p. */
  plausibleObject(p: number): boolean {
    const b = this.bytes;
    return p + 6 < this.end && b[p] >= 1 && b[p] < 48 && b[p + 1] >= 2 && b[p + 1] <= 12 && b[p + 2] === 0x01 && b[p + 3] >= 4 && b[p + 3] <= 9 && b[p + 4] === 0x41;
  }
}

const num = (group: Group, kind: 'v' | 'd', f: number): number | undefined => {
  for (const k of group.kids) if (!isGroup(k) && k.kind === kind && k.f === f) return k.n;
  return undefined;
};
/** A string field as text (UTF-8). */
const str = (group: Group, f: number): string | undefined => {
  const raw = rawStr(group, f);
  return raw === undefined ? undefined : decodePytText(raw);
};
/** A string field's bytes, one per character: a plane's members are a binary string. */
const rawStr = (group: Group, f: number): string | undefined => {
  for (const k of group.kids) if (!isGroup(k) && k.kind === 's' && k.f === f) return k.s;
  return undefined;
};
const sub = (group: Group, g: number): Group | undefined => {
  for (const k of group.kids) if (isGroup(k) && k.g === g) return k;
  return undefined;
};
const subs = (group: Group, g: number): Group[] => group.kids.filter((k): k is Group => isGroup(k) && k.g === g);

/**
 * A colour group: red, green and blue as v1, v2 and v3. The file leaves out a field at its default, and a component's
 * default is 0: `{v1=255}` is pure red (styles PRD S12; 22 million of the corpus' 24 million colours leave one out).
 */
function colorOf(group: Group | undefined): PytColor {
  if (group === undefined) return null;
  const r = num(group, 'v', 1) ?? 0;
  const g = num(group, 'v', 2) ?? 0;
  const b = num(group, 'v', 3) ?? 0;
  if (r > 255 || g > 255 || b > 255) return null;
  return (r << 16) | (g << 8) | b;
}

function penOf(group: Group | undefined): PytPen {
  if (group === undefined) return { lineStyle: null, color: null, width: 10, scale: 1 };
  return {
    lineStyle: num(group, 'v', 1) ?? null,
    color: colorOf(sub(group, 2)),
    width: num(group, 'v', 3) ?? 1,
    scale: num(group, 'd', 4) ?? 1,
  };
}

interface Header {
  seq: number;
  id: number;
  layer: number;
  code: string | null;
  parent: number;
  /** v6 is written (255) on the objects of the sheet layout, and on no others (styles PRD S12). */
  onSheet: boolean;
}

function headerOf(object: Group): Header | null {
  const h = sub(object, 1);
  if (h === undefined) return null;
  return {
    seq: num(h, 'v', 1) ?? 0,
    id: num(h, 'v', 10) ?? 0,
    layer: num(h, 'v', 8) ?? 0,
    code: str(h, 3) ?? null,
    parent: num(h, 'v', 11) ?? 0,
    onSheet: num(h, 'v', 6) !== undefined,
  };
}

/** What every object takes from its header. */
const base = (h: Header): PytObjectBase => ({ seq: h.seq, id: h.id, layer: h.layer, onSheet: h.onSheet });

const CURVE_SAMPLES = 8;

/** The places between the ends of a cubic curve. */
export function bezier(a: readonly [number, number], b: readonly [number, number], c: readonly [number, number], d: readonly [number, number]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 1; i < CURVE_SAMPLES; i++) {
    const t = i / CURVE_SAMPLES;
    const u = 1 - t;
    out.push([u * u * u * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * c[0] + t * t * t * d[0], u * u * u * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * c[1] + t * t * t * d[1]]);
  }
  return out;
}

function pointOf(object: Group, h: Header): PytPoint | null {
  const xy = sub(object, 5);
  if (xy === undefined) return null;
  const symbol = sub(object, 7);
  return {
    kind: 'point',
    ...base(h),
    x: num(xy, 'd', 1) ?? 0,
    y: num(xy, 'd', 2) ?? 0,
    z: num(object, 'd', 6) ?? null,
    number: str(object, 8) ?? null,
    code: h.code,
    // Left out it is 1, the cross; "no symbol" is written as 0.
    symbol: symbol === undefined ? 0 : (num(symbol, 'v', 1) ?? 1),
    angle: num(object, 'd', 9) ?? 0,
    scaleX: symbol === undefined ? 1 : (num(symbol, 'd', 3) ?? 1),
    scaleY: symbol === undefined ? 1 : (num(symbol, 'd', 4) ?? 1),
    color: symbol === undefined ? null : colorOf(sub(symbol, 2)),
  };
}

function polylineOf(object: Group, h: Header): PytPolyline | null {
  const vertices: PytVertex[] = [];
  for (const segment of subs(object, 10)) {
    const start = sub(segment, 1);
    const end = sub(segment, 2);
    if (end === undefined) continue;
    const at = (g: Group): PytVertex => ({ x: num(g, 'd', 1) ?? 0, y: num(g, 'd', 2) ?? 0, z: num(g, 'd', 3) ?? null, curve: false });
    if (start !== undefined && (vertices.length === 0 || vertices[vertices.length - 1].x !== at(start).x || vertices[vertices.length - 1].y !== at(start).y)) {
      vertices.push(at(start));
    }
    const to = at(end);
    const c1 = sub(segment, 5);
    const c2 = sub(segment, 6);
    // A straight step of a curve has its controls without a place.
    if (num(segment, 'v', 3) === 3 && c1 !== undefined && c2 !== undefined && c1.kids.length > 0 && c2.kids.length > 0 && vertices.length > 0) {
      const from = vertices[vertices.length - 1];
      for (const [x, y] of bezier([from.x, from.y], [num(c1, 'd', 1) ?? 0, num(c1, 'd', 2) ?? 0], [num(c2, 'd', 1) ?? 0, num(c2, 'd', 2) ?? 0], [to.x, to.y])) {
        vertices.push({ x, y, z: null, curve: true });
      }
    }
    vertices.push(to);
  }
  if (vertices.length < 2) return null;
  return { kind: 'polyline', ...base(h), vertices, pen: penOf(sub(object, 5)) };
}

/** A run's flags, the one byte of its style's s3. */
const RUN_ITALIC = 1;
const RUN_BOLD = 2;
const RUN_UNDERLINED = 4;

function textBoxOf(object: Group, h: Header): PytTextBox | null {
  const at = sub(object, 2);
  const body = sub(object, 13);
  if (at === undefined || body === undefined) return null;
  const fonts = subs(sub(body, 4) ?? { g: 4, kids: [] }, 1).map((font) => str(font, 3) ?? null);
  const runsOf = (word: Group): PytRun[] =>
    subs(sub(word, 8) ?? { g: 8, kids: [] }, 1).map((run) => {
      const style = sub(run, 2);
      const flags = style === undefined ? 0 : (rawStr(style, 3) ?? '').charCodeAt(0) || 0;
      return {
        text: str(run, 3) ?? '',
        font: style === undefined ? null : (fonts[num(style, 'v', 1) ?? 0] ?? null),
        size: (style === undefined ? undefined : num(style, 'v', 2)) ?? 10,
        bold: (flags & RUN_BOLD) !== 0,
        italic: (flags & RUN_ITALIC) !== 0,
        underlined: (flags & RUN_UNDERLINED) !== 0,
      };
    });
  const cells = subs(body, 7).flatMap((row) => subs(row, 2));
  const wordsOf = (cell: Group): Group[] => subs(sub(cell, 8) ?? { g: 8, kids: [] }, 2);
  const rows = new Map<number, { column: number; runs: PytRun[] }[]>();
  for (const cell of cells) {
    const row = num(cell, 'v', 4) ?? 0;
    if (!rows.has(row)) rows.set(row, []);
    rows.get(row)!.push({ column: num(cell, 'v', 5) ?? 0, runs: wordsOf(cell).flatMap(runsOf).filter((run) => run.text !== '') });
  }
  const first = cells.flatMap(wordsOf)[0];
  return {
    kind: 'textBox',
    ...base(h),
    x: num(at, 'd', 1) ?? 0,
    y: num(at, 'd', 2) ?? 0,
    width: num(object, 'd', 3) ?? 0,
    height: num(object, 'd', 4) ?? 0,
    across: num(object, 'v', 5) ?? 0,
    down: num(object, 'v', 6) ?? 0,
    ascent: first === undefined ? 0 : (num(first, 'd', 5) ?? 0),
    rows: [...rows].sort(([a], [b]) => a - b).map(([, row]) => row.sort((a, b) => a.column - b.column).map((cell) => cell.runs)),
  };
}

function decodeObject(object: Group, unread: Record<number, number>): PytObject | null {
  const h = headerOf(object);
  if (h === null) {
    unread[object.g] = (unread[object.g] ?? 0) + 1;
    return null;
  }
  switch (object.g) {
    case 1:
      return pointOf(object, h);
    case 2: {
      const a = sub(object, 7);
      const b = sub(object, 8);
      if (a === undefined || b === undefined) return null;
      const x1 = num(a, 'd', 1) ?? 0;
      const y1 = num(a, 'd', 2) ?? 0;
      const x2 = num(b, 'd', 1) ?? 0;
      const y2 = num(b, 'd', 2) ?? 0;
      return { kind: 'line', ...base(h), x1, y1, x2, y2, fromPoint: num(object, 'v', 5) ?? 0, toPoint: num(object, 'v', 6) ?? 0, pen: penOf(sub(object, 9)) };
    }
    case 16:
      return polylineOf(object, h);
    case 6: {
      const c = sub(object, 6);
      const radius = num(object, 'd', 9);
      if (c === undefined || radius === undefined) return null;
      return { kind: 'arc', ...base(h), x: num(c, 'd', 1) ?? 0, y: num(c, 'd', 2) ?? 0, radius, from: num(object, 'v', 7) ?? 0, to: num(object, 'v', 8) ?? 0, startAngle: null, endAngle: null, pen: penOf(sub(object, 5)) };
    }
    case 4: {
      const at = sub(object, 15);
      const text = str(object, 20);
      if (at === undefined || text === undefined) return null;
      const x = num(at, 'd', 1) ?? 0;
      const y = num(at, 'd', 2) ?? 0;
      return { kind: 'text', ...base(h), x, y, text, size: num(object, 'v', 8) ?? 10, angle: num(object, 'd', 17) ?? 0, color: colorOf(sub(object, 9)) };
    }
    case 17: {
      const at = sub(object, 4);
      const label = sub(object, 25);
      if (at === undefined || label === undefined) return null;
      const style = sub(object, 20);
      return {
        kind: 'label',
        ...base(h),
        x: num(at, 'd', 1) ?? 0,
        y: num(at, 'd', 2) ?? 0,
        name: str(label, 1) ?? '',
        text: str(label, 2) ?? '',
        size: (style === undefined ? undefined : num(style, 'v', 4)) ?? 10,
        angle: num(object, 'd', 24) ?? null,
        color: style === undefined ? null : colorOf(sub(style, 5)),
        parent: num(object, 'v', 2) ?? 0,
      };
    }
    case 9:
    case 3: {
      // A path (its middle g6, half its length d7, members in g9's s2, pen g10) and a plane (a corner g8, members in g20's s2,
      // colour g7).
      const c = sub(object, object.g === 9 ? 6 : 8);
      const blob = sub(object, object.g === 9 ? 9 : 20);
      const members: number[] = [];
      const raw = blob === undefined ? undefined : rawStr(blob, 2);
      if (raw !== undefined) {
        for (let i = 0; i + 4 <= raw.length; i += 4) members.push((raw.charCodeAt(i) | (raw.charCodeAt(i + 1) << 8) | (raw.charCodeAt(i + 2) << 16) | (raw.charCodeAt(i + 3) << 24)) >>> 0);
      }
      const place = { x: c === undefined ? 0 : (num(c, 'd', 1) ?? 0), y: c === undefined ? 0 : (num(c, 'd', 2) ?? 0) };
      const number = num(object, 'd', 7) ?? 0;
      if (object.g === 9) return { kind: 'path', ...base(h), ...place, length: 2 * number, members, pen: penOf(sub(object, 10)) };
      const pen = { lineStyle: null, color: colorOf(sub(object, 7)), width: 10, scale: 1 };
      // The DWG export outlines a plane whose members' v1 is 2 in its colour at 0.05 mm; one whose v1 is 3 lies on a polyline
      // the drawing has anyway (S12, D52).
      const outline = blob !== undefined && num(blob, 'v', 1) === 2 ? { ...pen, width: 5 } : null;
      return { kind: 'plane', ...base(h), ...place, area: number, boundary: members, pen, outline };
    }
    case 7:
    case 5: {
      // A circle, its centre and a point on it; or a coordinate system, its origin and a point on its X axis.
      const from = sub(object, object.g === 7 ? 6 : 7);
      const to = sub(object, object.g === 7 ? 7 : 8);
      if (from === undefined || to === undefined) return null;
      const x = num(from, 'd', 1) ?? 0;
      const y = num(from, 'd', 2) ?? 0;
      const dx = (num(to, 'd', 1) ?? 0) - x;
      const dy = (num(to, 'd', 2) ?? 0) - y;
      if (dx === 0 && dy === 0) return null;
      if (object.g === 7) return { kind: 'circle', ...base(h), x, y, radius: Math.hypot(dx, dy), pen: penOf(sub(object, 5)) };
      return { kind: 'system', ...base(h), x, y, angle: Math.atan2(dy, dx), from: num(object, 'v', 5) ?? 0, to: num(object, 'v', 6) ?? 0 };
    }
    case 12:
      return textBoxOf(object, h);
    case 14:
      // A group has nothing to draw, and its members are not kept as one: it is counted, so the notes name it.
      unread[object.g] = (unread[object.g] ?? 0) + 1;
      return null;
    default:
      unread[object.g] = (unread[object.g] ?? 0) + 1;
      return null;
  }
}

/** Reads the objects of one stream: the callback gets each decoded object; undecodable bytes are skipped and reported. */
function readObjects(bytes: Uint8Array, entry: PytStreamEntry, unread: Record<number, number>, problems: PytProblem[], emit: (object: PytObject) => void): void {
  const end = entry.offset + entry.size;
  const reader = new TreeReader(bytes, end, entry.offset + STREAM_HEADER);
  let preludeDone = false;
  let failures = 0;
  while (reader.at < end - 12) {
    const at = reader.at;
    // The tail starts with a group 30 that is not the prelude's (the prelude's has one child).
    if (preludeDone && bytes[at] === 0x1e) return;
    let item: Item;
    try {
      item = reader.item();
    } catch (error) {
      if (failures++ >= 20) {
        problems.push({ offset: at, message: `stream ${entry.type}/${entry.id}: too many unreadable objects, the rest is skipped` });
        return;
      }
      problems.push({ offset: at, message: `stream ${entry.type}/${entry.id}: ${error instanceof Error ? error.message : String(error)}; resynchronising` });
      let p = at + 1;
      while (p < end - 12 && !reader.plausibleObject(p)) p++;
      reader.at = p;
      continue;
    }
    if (!isGroup(item)) continue;
    if (item.g === 30 && item.kids.length === 0) return;
    if (!preludeDone) {
      if (item.g === 30 || item.g >= 48) continue;
      if (item.g === 17 && item.kids.length === 18) {
        preludeDone = true;
        continue;
      }
      // A stream without the prelude: the first object ends it.
      preludeDone = true;
    }
    const object = decodeObject(item, unread);
    if (object !== null) emit(object);
  }
}

function layersOf(bytes: Uint8Array, entry: PytStreamEntry, problems: PytProblem[]): PytLayer[] {
  const layers: PytLayer[] = [];
  const reader = new TreeReader(bytes, entry.offset + entry.size, entry.offset + STREAM_HEADER);
  for (let guard = 0; guard < 64 && reader.at < entry.offset + entry.size - 12; guard++) {
    let item: Item;
    try {
      item = reader.item();
    } catch {
      break;
    }
    if (!isGroup(item) || item.g !== 5) continue;
    const table = sub(item, 2);
    if (table === undefined) continue;
    table.kids.forEach((slot, index) => {
      if (isGroup(slot) && slot.g === 1) {
        const name = str(slot, 1);
        if (name !== undefined && name !== '') layers.push({ index, name });
      }
    });
    return layers;
  }
  problems.push({ offset: entry.offset, message: 'no layer table found in the settings stream' });
  return layers;
}

/**
 * The sheets of the settings stream (its group 3: one group 3 per sheet, and v2 the index of the current one, 0 left out).
 * A drawing with two sheets lists both; the DWG export sizes its texts by the current sheet's scale.
 */
function sheetsOf(bytes: Uint8Array, entry: PytStreamEntry): { sheets: PytSheet[]; current: number } {
  const sheets: PytSheet[] = [];
  let current = 0;
  const reader = new TreeReader(bytes, entry.offset + entry.size, entry.offset + STREAM_HEADER);
  for (let guard = 0; guard < 64 && reader.at < entry.offset + entry.size - 12; guard++) {
    try {
      const item = reader.item();
      if (isGroup(item) && item.g === 3) {
        current = num(item, 'v', 2) ?? 0;
        for (const inner of subs(item, 3)) {
          if (str(inner, 1) === undefined) continue;
          const frame = sub(inner, 15);
          sheets.push({ name: str(inner, 1) ?? '', format: str(inner, 2) ?? '', width: num(inner, 'd', 3) ?? 0, height: num(inner, 'd', 4) ?? 0, scale: frame === undefined ? 0 : (num(frame, 'd', 1) ?? 0), rotation: frame === undefined ? 0 : (num(frame, 'd', 2) ?? 0) });
        }
      }
    } catch {
      break;
    }
  }
  return { sheets, current: current < sheets.length ? current : 0 };
}

const pairOf = (group: Group | undefined): PythagorasPoint => (group === undefined ? [0, 0] : [num(group, 'd', 1) ?? 0, num(group, 'd', 2) ?? 0]);

/**
 * The elements of a symbol or of one of a line style's lines, which are the library's (docs/mercator_pythagoras_PRD.md F19):
 * v5 is the tag, and a line's is left out; v2 the pen's width, 0 when left out; g4 its own colour; d7 and d6 the place.
 * - 0 a move, 2 a circle (d9 its radius), 3 an arc (from g10 to g11);
 * - 4 a fill of v12 entries (1 when left out), the elements with v1=1 after it: a corner (g15); with v14=1 an arc (its centre
 *   g17, its start g18 and its end g19); with v14=2 a circle (its centre g21, its radius d22).
 */
function shapesOf(elements: readonly Group[]): readonly PythagorasShape[] {
  const builder = new ShapeBuilder();
  for (let i = 0; i < elements.length; i++) {
    const element = elements[i];
    const to: PythagorasPoint = [num(element, 'd', 7) ?? 0, num(element, 'd', 6) ?? 0];
    const pen: PythagorasPen = { width: num(element, 'v', 2) ?? 0, color: colorOf(sub(element, 4)) };
    const tag = num(element, 'v', 5);
    if (tag === undefined) builder.draw(to, pen);
    else if (tag === 0) builder.move(to);
    else if (tag === 2) builder.circle(num(element, 'd', 9) ?? 0, pen);
    else if (tag === 3) builder.arc(pairOf(sub(element, 10)), pairOf(sub(element, 11)), pen);
    else if (tag === 4) {
      const entries: PythagorasFillEntry[] = [];
      const count = num(element, 'v', 12) ?? 1;
      while (entries.length < count && i + 1 < elements.length && num(elements[i + 1], 'v', 1) === 1) {
        const entry = elements[++i];
        const kind = num(entry, 'v', 14) ?? 0;
        if (kind === 1) entries.push({ center: pairOf(sub(entry, 17)), start: pairOf(sub(entry, 18)), end: pairOf(sub(entry, 19)) });
        else if (kind === 2) entries.push({ center: pairOf(sub(entry, 21)), radius: num(entry, 'd', 22) ?? 0 });
        else entries.push({ corner: pairOf(sub(entry, 15)) });
      }
      builder.fill(entries, pen);
    }
  }
  return builder.shapes;
}

/** A symbol's text (g6): its place g1, its style g3 (g5 the colour, v6 across and v7 down), d4 the height of its line, d7 its angle and s8 the text. */
function textOf(group: Group): PythagorasText {
  const style = sub(group, 3);
  return symbolText(str(group, 8) ?? '', pairOf(sub(group, 1)), num(group, 'd', 4) ?? 0, num(group, 'd', 7) ?? 0, style === undefined ? 0 : (num(style, 'v', 6) ?? 0), style === undefined ? 0 : (num(style, 'v', 7) ?? 0), style === undefined ? null : colorOf(sub(style, 5)));
}

/** A stored symbol (stream 2/1, group 1): its head (id v1, group s2, name s3, g4: the box, d8 its radius, v11 the colour flag), its elements (g5) and its texts (g6). */
function symbolOf(group: Group): PytSymbol {
  const box = sub(group, 4);
  return {
    id: num(group, 'v', 1) ?? 0,
    group: str(group, 2) ?? '',
    name: str(group, 3) ?? '',
    radius: box === undefined ? 0 : (num(box, 'd', 8) ?? 0),
    ownColors: box === undefined || num(box, 'v', 11) === undefined,
    shapes: [...shapesOf(subs(group, 5)), ...subs(group, 6).map(textOf)],
  };
}

/**
 * A stored line style (stream 2/1, group 2): a g12 for each of the lines it draws side by side, with a head (g8: v6 written
 * when it is scale dependent, d8 its period, d9 its height) and its elements (g9).
 */
function lineStyleOf(group: Group): PytLineStyle {
  const lines = subs(group, 12).map((line) => {
    const head = sub(line, 8);
    const of = (f: number): number | undefined => (head === undefined ? undefined : num(head, 'd', f));
    return { period: of(8) ?? Infinity, height: of(9) ?? 0, shapes: shapesOf(subs(line, 9)), scaled: head !== undefined && num(head, 'v', 6) !== undefined };
  });
  return { id: num(group, 'v', 1) ?? 0, group: str(group, 2) ?? '', name: str(group, 3) ?? '', ...segmentOf(lines, lines.some((line) => line.scaled)) };
}

/** The objects with the arcs' angles, worked out from their end points' places. Only points are looked up: the arcs run between points. */
export function withArcAngles(objects: PytObject[], problems: PytProblem[]): PytObject[] {
  const arcs = objects.filter((o): o is PytArc => o.kind === 'arc');
  if (arcs.length === 0) return objects;
  const wanted = new Set<number>();
  for (const a of arcs) {
    wanted.add(a.from);
    wanted.add(a.to);
  }
  const at = new Map<number, PytPoint>();
  for (const o of objects) if (o.kind === 'point' && wanted.has(o.seq)) at.set(o.seq, o);
  return objects.map((o) => {
    if (o.kind !== 'arc') return o;
    const p = at.get(o.from);
    const q = at.get(o.to);
    if (p === undefined || q === undefined) {
      problems.push({ offset: -1, message: `an arc's end points (${o.from}, ${o.to}) were not found: its angles are unknown` });
      return o;
    }
    const angle = (r: PytPoint): number => (Math.atan2(r.y - o.y, r.x - o.x) + 2 * Math.PI) % (2 * Math.PI);
    return { ...o, startAngle: angle(p), endAngle: angle(q) };
  });
}

/**
 * Reads a Pythagoras drawing. It never throws on a bad object: the bytes are skipped, and `problems` says where. Objects
 * come in stream order. Arc angles are resolved from the end points' positions.
 */
export function parsePythagorasDrawing(bytes: Uint8Array): PythagorasDrawing {
  const directory = readPytDirectory(bytes);
  const problems = directory.problems.slice();
  const objects: PytObject[] = [];
  const unread: Record<number, number> = {};
  const symbols: PytSymbol[] = [];
  const lineStyles: PytLineStyle[] = [];
  let layers: PytLayer[] = [];
  let sheets: PytSheet[] = [];
  let currentSheet = 0;
  for (const entry of directory.entries) {
    try {
      if (entry.type === 1 && entry.id === 1) {
        layers = layersOf(bytes, entry, problems);
        ({ sheets, current: currentSheet } = sheetsOf(bytes, entry));
      } else if (entry.type === 2) {
        const reader = new TreeReader(bytes, entry.offset + entry.size, entry.offset + STREAM_HEADER);
        while (reader.at < entry.offset + entry.size - 12) {
          const at = reader.at;
          let item: Item;
          try {
            item = reader.item();
          } catch (error) {
            // After the last definition comes the signature, which is not a tree: that ends the stream.
            if (symbols.length + lineStyles.length === 0) problems.push({ offset: at, message: `definitions ${entry.id}: ${error instanceof Error ? error.message : String(error)}` });
            break;
          }
          if (!isGroup(item)) continue;
          if (item.g === 1 && str(item, 3) !== undefined) symbols.push(symbolOf(item));
          else if (item.g === 2 && str(item, 3) !== undefined) lineStyles.push(lineStyleOf(item));
          else if (item.g === 30 && item.kids.length === 0) break;
        }
      } else if (entry.type === 3) {
        readObjects(bytes, entry, unread, problems, (object) => {
          objects.push(object);
        });
      }
    } catch (error) {
      problems.push({ offset: entry.offset, message: `stream ${entry.type}/${entry.id}: ${error instanceof Error ? error.message : String(error)}` });
    }
  }
  return { rotation: sheets.length > 0 ? sheets[0].rotation : 0, layers, symbols, lineStyles, objects: withArcAngles(objects, problems), sheets, currentSheet, unread, problems };
}
