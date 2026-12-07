import { layerIndexBits } from './layers';
import type { Rgb } from './draw';

/**
 * Print-size symbols the GPU places each frame (styles PRD D31, spike S1). A symbol drawn "as printed" goes into the
 * tiles like any INSERT; one drawn at a fixed size on screen, or "as printed but at least 8 px", changes size with the
 * zoom, so it cannot sit in a tile. It is an instance of its geometry instead, as the `$PDMODE` points are (§5.18 of the
 * main PRD): the geometry is set once, in millimetres around the hotspot, the instances are 28 bytes each, and a frame
 * costs two draw calls a symbol however many instances it has.
 */

/** How a symbol is sized (D4): with the drawing, a fixed size on screen, or with the drawing but never under 8 px. */
export type SymbolDisplay = 'printed' | 'fixed' | 'printedMin';

/** The Navigate toggle (D30): the item's own mode, or one of the three for the whole view. */
export type SymbolDisplayOverride = 'item' | SymbolDisplay;

/** "At least about 8 px" (D4), in CSS pixels. */
export const MIN_SYMBOL_PX = 8;

/** A millimetre at 96 dpi, in CSS pixels (D31). */
export const CSS_PX_PER_MM = 96 / 25.4;

/**
 * A symbol's geometry in millimetres on paper around its hotspot at 0, 0 (D31): `lines` are segments (x0, y0, x1, y1),
 * `triangles` filled triangles (x0, y0, x1, y1, x2, y2). Lines are drawn one pixel wide whatever the size, as the
 * point symbols are.
 */
export interface SymbolGeometry {
  readonly lines: readonly number[];
  readonly triangles: readonly number[];
}

/** What a symbol item says of itself (D4, D5, the Pythagoras flags). */
export interface SymbolStyle {
  display: SymbolDisplay;
  /** False: upright on the screen, whatever the insert's rotation or the view's. */
  rotatable: boolean;
  /** True: pointing to the world's north whatever the insert's rotation, so it turns with the drawing under a turned view. */
  north: boolean;
}

/** One placed symbol. */
export interface SymbolInstance {
  /** The hotspot in drawing units (Float64: the buffer keeps offsets from the first instance). */
  x: number;
  y: number;
  /** The insert's rotation in radians, counter-clockwise. */
  rotation: number;
  /** The insert's own scale factor, on top of the display mode's size. */
  scale: number;
  rgb: Rgb;
  /** The layer's index in the draw context's order (§5.21); -1 for none. A hidden layer hides the instance. */
  layer: number;
  /** Whether the colour is the layer's (the default). */
  byLayer?: boolean;
  /** Drawn in the selection colour. */
  selected: boolean;
}

/** What the size of a symbol depends on, apart from its own mode. */
export interface SymbolSizing {
  /** The drawing's scale as the `n` of 1:n (D29). */
  drawingScale: number;
  /** World units per device pixel. */
  pixel: number;
  devicePixelRatio: number;
}

/** The farthest a vertex is from the hotspot, in millimetres: what a symbol's size and its culling are measured by. */
export function symbolExtent(geometry: SymbolGeometry): number {
  let farthest = 0;
  for (const list of [geometry.lines, geometry.triangles]) {
    for (let i = 0; i + 1 < list.length; i += 2) farthest = Math.max(farthest, Math.hypot(list[i], list[i + 1]));
  }
  return farthest;
}

/** The mode a symbol is drawn in: the view-wide override when it names one (D30), the item's own otherwise. */
export function resolveSymbolDisplay(own: SymbolDisplay, override: SymbolDisplayOverride): SymbolDisplay {
  return override === 'item' ? own : override;
}

/**
 * World units per millimetre of the symbol's geometry (D4, D31):
 * - printed: the paper's millimetre at the drawing's scale, n ÷ 1000 metres;
 * - fixed: a millimetre at 96 dpi on screen, so it keeps its size whatever the zoom;
 * - printedMin: printed, but no smaller than {@link MIN_SYMBOL_PX} CSS pixels across (twice the extent).
 */
export function symbolWorldPerMm(display: SymbolDisplay, extentMm: number, sizing: SymbolSizing): number {
  const printed = sizing.drawingScale / 1000;
  if (display === 'printed') return printed;
  const devicePixelsPerMm = CSS_PX_PER_MM * sizing.devicePixelRatio;
  if (display === 'fixed') return devicePixelsPerMm * sizing.pixel;
  if (!(extentMm > 0)) return printed;
  return Math.max(printed, (MIN_SYMBOL_PX * sizing.devicePixelRatio * sizing.pixel) / (2 * extentMm));
}

/**
 * The angle a symbol is drawn at in the world. A view turned by θ shows a world angle φ at φ − θ, so a symbol that
 * stays upright on screen is drawn at θ, and one that points to the north is drawn at 0 and turns with the drawing.
 * North wins over upright, as in Pythagoras.
 */
export function symbolAngle(style: Pick<SymbolStyle, 'rotatable' | 'north'>, insertRotation: number, viewRotation: number): number {
  if (style.north) return 0;
  return style.rotatable ? insertRotation : viewRotation;
}

/** A symbol's geometry as vertices (see {@link packSymbolGeometry}). */
export interface PackedSymbolGeometry {
  /** Five floats a vertex: x0, y0, x1, y1 and the vertex's kind. */
  vertices: Float32Array;
  /** The fills' vertices, first. */
  fillVertices: number;
  /** The lines' vertices after them: six a segment. */
  lineVertices: number;
}

/** The vertex kind of a filled triangle's corner; a line's corners are 0–3: bit 0 is the end, bit 1 the side. */
export const FILL_KIND = 4;
const LINE_QUAD = [0, 1, 2, 1, 3, 2] as const;
export const SYMBOL_VERTEX_FLOATS = 5;

/**
 * The vertices of a symbol: its triangles' corners, then each segment as a quad of two triangles. A segment's vertex
 * carries both its ends, and its kind says which corner of the quad it is: the shader turns the ends into pixels and
 * gives the line its width there, so a symbol's lines stay one pixel wide at any size.
 */
export function packSymbolGeometry(geometry: SymbolGeometry): PackedSymbolGeometry {
  const fills = Math.floor(geometry.triangles.length / 6) * 3;
  const segments = Math.floor(geometry.lines.length / 4);
  const vertices = new Float32Array((fills + segments * 6) * SYMBOL_VERTEX_FLOATS);
  let at = 0;
  for (let i = 0; i < fills; i++) {
    vertices.set([geometry.triangles[i * 2], geometry.triangles[i * 2 + 1], 0, 0, FILL_KIND], at);
    at += SYMBOL_VERTEX_FLOATS;
  }
  for (let s = 0; s < segments; s++) {
    for (const kind of LINE_QUAD) {
      vertices.set(geometry.lines.slice(s * 4, s * 4 + 4), at);
      vertices[at + 4] = kind;
      at += SYMBOL_VERTEX_FLOATS;
    }
  }
  return { vertices, fillVertices: fills, lineVertices: segments * 6 };
}

/** An instance is 4 floats (x, y, rotation, scale), a colour, the layers (§5.21) and the flags, 4 bytes each. */
export const SYMBOL_INSTANCE_BYTES = 28;

/** A symbol's instances as the GPU reads them: positions are Float32 offsets from `origin`, which stays in Float64. */
export interface PackedSymbolInstances {
  origin: [number, number];
  count: number;
  data: ArrayBuffer;
}

/** The selection's flag, the first of the instance's flag bytes. */
const SELECTED = 1;

/**
 * Packs instances into one buffer. Offsets are from the first instance, so a Float32 keeps a millimetre across
 * 100 km (D10). The layer bytes are the vector passes': the layer in 15 bits with ByLayer in the sixteenth, then no
 * top-level layer, so the layer state hides an instance as it hides a point.
 */
export function packSymbolInstances(instances: readonly SymbolInstance[]): PackedSymbolInstances {
  const count = instances.length;
  const data = new ArrayBuffer(count * SYMBOL_INSTANCE_BYTES);
  const floats = new Float32Array(data);
  const bytes = new Uint8Array(data);
  const origin: [number, number] = count === 0 ? [0, 0] : [instances[0].x, instances[0].y];
  const none = layerIndexBits(-1);
  instances.forEach((item, i) => {
    const f = (i * SYMBOL_INSTANCE_BYTES) / 4;
    floats[f] = item.x - origin[0];
    floats[f + 1] = item.y - origin[1];
    floats[f + 2] = item.rotation;
    floats[f + 3] = item.scale;
    const b = i * SYMBOL_INSTANCE_BYTES + 16;
    bytes[b] = item.rgb[0];
    bytes[b + 1] = item.rgb[1];
    bytes[b + 2] = item.rgb[2];
    bytes[b + 3] = 255;
    const own = layerIndexBits(item.layer);
    bytes[b + 4] = own & 0xff;
    bytes[b + 5] = (own >> 8) | (item.byLayer !== false ? 0x80 : 0);
    bytes[b + 6] = none & 0xff;
    bytes[b + 7] = none >> 8;
    bytes[b + 8] = item.selected ? SELECTED : 0;
  });
  return { origin, count, data };
}
