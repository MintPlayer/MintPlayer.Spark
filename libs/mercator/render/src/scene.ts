import type { CadDocument, Entity } from '@mintplayer/mercator-cad';
import { ByteBuilder, FloatBuilder, IndexBuilder } from './buffers';
import { BoundsSink, DrawContext, drawEntity, type DrawOptions, type DrawSink, type DrawStyle, type FillPattern, type GlyphRef, type LayerMode, type Matrix, type Vec2 } from './draw';
import { fillByte, triangulateFill } from './hatch';
import { layerIndexBits, layerStatesOf, type LayerState } from './layers';
import type { LinetypeTable } from './linetypes';
import { pointSymbolOf, type PointSymbol } from './points';
import { cellOf } from './text';

/**
 * The side of a tile in metres (D10). Vertex data is Float32 relative to its tile's origin; at 512 m a Float32 is exact
 * to 0.06 mm, below a pixel at the deepest zoom (0.1 mm per pixel).
 */
export const TILE_SIZE = 512;

/**
 * Bytes per primitive, beside its floats (PRD §5.21): its colour (RGB plus a linetype or style byte), then its layers:
 * its own layer's index in 15 bits with the ByLayer flag in the 16th, then its top-level layer's index, little-endian.
 * {@link NO_LAYER} for none.
 */
export const PRIMITIVE_BYTES = 8;

/** Floats per instance of each pass, and the byte attributes that go with them ({@link PRIMITIVE_BYTES}). */
// A segment's and an arc's last two: its pen (styles PRD D55), its weight in millimetres and its linetype's factor.
export const SEGMENT_FLOATS = 7; // ax, ay, bx, by, distance along the line at a, weight, linetype factor
export const ARC_FLOATS = 8; // cx, cy, radius, start angle, signed sweep, distance at the start, weight, linetype factor
export const POINT_FLOATS = 2; // x, y
/** x, y (the glyph origin), a, b, c, d (glyph space to world: x' = a gx + c gy, y' = b gx + d gy), atlas cell: 28 bytes, 36 with the attributes. */
export const GLYPH_FLOATS = 7;
export const HATCH_FLOATS = 4; // x, y, pattern angle, pattern phase at the tile origin (spacing in the bytes' pass)

/** One tile's vertex data, ready for the GPU. */
export interface Tile {
  key: string;
  /** The tile's origin, in metres (Float64). */
  ox: number;
  oy: number;
  /** The box of everything drawn from this tile, which may reach beyond the tile itself. */
  bounds: [number, number, number, number];
  segments: Float32Array;
  segmentBytes: Uint8Array;
  arcs: Float32Array;
  arcBytes: Uint8Array;
  points: Float32Array;
  pointBytes: Uint8Array;
  glyphs: Float32Array;
  glyphBytes: Uint8Array;
  hatchVertices: Float32Array;
  hatchBytes: Uint8Array;
  /** Pattern spacing per hatch vertex, in metres; 0 for a solid fill. */
  hatchSpacing: Float32Array;
  hatchIndices: Uint32Array;
  /** The tallest text, so a tile whose text is all below a pixel skips the glyph pass. */
  maxTextHeight: number;
  /**
   * The arcs sorted by radius into classes that double in size, as ranges of instances. Each class is drawn with the
   * steps its largest radius needs, so a bulge of 500 m does not give every small circle in the tile 500 steps (S1).
   */
  arcClasses: ArcClass[];
}

export interface ArcClass {
  start: number;
  count: number;
  maxRadius: number;
}

/** The smallest arc class: radii up to 25 cm; each class above doubles. */
const ARC_CLASS_BASE = 0.25;

export interface SceneStats {
  entities: number;
  tiles: number;
  segments: number;
  arcs: number;
  points: number;
  glyphs: number;
  hatchTriangles: number;
  /** The bytes of vertex data, what the GPU holds. */
  bytes: number;
}

export interface Scene {
  tiles: Tile[];
  bounds: [number, number, number, number];
  stats: SceneStats;
  linetypes: LinetypeTable;
  /** How the drawing shows its points (`$PDMODE`). */
  pointSymbol: PointSymbol;
  /** The drawing's layers as it has them, by the index primitives carry (§5.21). */
  layers: LayerState[];
}

export interface SceneOptions extends DrawOptions {
  /**
   * Texts are drawn as vectors, not atlas glyphs: outline fonts as filled shapes and stroke fonts as lines (`textMode` 'outlines').
   * For the text twin of large tiles (`TEXT_TWIN_SET`): give `buildScene` only the texts of those tiles.
   */
  vectorText?: boolean;
  /**
   * What a primitive's colour bytes hold: its colour (the default), or its layer for a raster's layer image (D33, PRD
   * §5.16): the layer's index in the draw context, low byte then high, and 255 for a colour the layer sets or 128 for
   * one of its own. Black is no layer. The renderer draws such a scene with `layerPass`.
   */
  colours?: 'rgb' | 'layer';
  /**
   * Which layers to draw, by the drawing's own state (§5.21): the shown ones by default. `hidden-first` draws all of them,
   * the hidden ones first in each pass, so in a raster a shown layer always wins the pixel over a hidden one.
   */
  layers?: LayerMode | 'hidden-first';
}

/** The third byte of a layer image's pixel: the primitive's colour is its layer's. */
export const LAYER_BY_LAYER = 255;
/** The third byte of a layer image's pixel: the primitive has a colour of its own. */
export const LAYER_OWN_COLOUR = 128;

class TileBuilder {
  readonly segments = new FloatBuilder();
  readonly segmentBytes = new ByteBuilder();
  readonly arcs = new FloatBuilder();
  readonly arcBytes = new ByteBuilder();
  readonly points = new FloatBuilder();
  readonly pointBytes = new ByteBuilder();
  readonly glyphs = new FloatBuilder();
  readonly glyphBytes = new ByteBuilder();
  readonly hatchVertices = new FloatBuilder();
  readonly hatchBytes = new ByteBuilder();
  readonly hatchSpacing = new FloatBuilder();
  readonly hatchIndices = new IndexBuilder();
  minX = Infinity;
  minY = Infinity;
  maxX = -Infinity;
  maxY = -Infinity;
  maxTextHeight = 0;
  /** Where the shown layers' arcs start (`hidden-first`): the radius sort keeps them after the hidden ones. */
  shownArcsFrom = 0;

  constructor(
    readonly key: string,
    readonly ox: number,
    readonly oy: number,
    private readonly context: DrawContext,
    private readonly layers: boolean,
  ) {}

  // A primitive's bytes (PRIMITIVE_BYTES): its colour, or its layer (SceneOptions.colours), then the pass's own byte;
  // then its layers.
  private colour(bytes: ByteBuilder, style: DrawStyle, fourth: number): void {
    if (this.layers) {
      // The layer that decides the pixel: the top-level one when the drawing has it frozen, which hides the block's
      // whole content (§5.21).
      const top = this.context.layers[style.top] ?? null;
      const decides = style.top !== style.layer && this.context.frozen(top);
      const index = decides ? style.top : style.layer;
      bytes.push4(index & 0xff, (index >> 8) & 0xff, style.byLayer && !decides ? LAYER_BY_LAYER : LAYER_OWN_COLOUR, fourth);
    } else {
      bytes.push4(style.rgb[0], style.rgb[1], style.rgb[2], fourth);
    }
    const own = layerIndexBits(style.layer);
    const top = layerIndexBits(style.top);
    bytes.push4(own & 0xff, (own >> 8) | (style.byLayer ? 0x80 : 0), top & 0xff, top >> 8);
  }

  extend(x0: number, y0: number, x1: number, y1: number): void {
    this.minX = Math.min(this.minX, x0);
    this.minY = Math.min(this.minY, y0);
    this.maxX = Math.max(this.maxX, x1);
    this.maxY = Math.max(this.maxY, y1);
  }

  segment(a: Vec2, b: Vec2, dist: number, style: DrawStyle): void {
    this.segments.push(a[0] - this.ox, a[1] - this.oy, b[0] - this.ox, b[1] - this.oy, dist, style.weight, style.pattern);
    this.colour(this.segmentBytes, style, style.linetype);
    this.extend(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]));
  }

  arc(center: Vec2, radius: number, start: number, sweep: number, dist: number, style: DrawStyle): void {
    this.arcs.push(center[0] - this.ox, center[1] - this.oy, radius, start, sweep, dist, style.weight, style.pattern);
    this.colour(this.arcBytes, style, style.linetype);
    const box = new BoundsSink();
    box.arc(center, radius, start, sweep);
    this.extend(box.minX, box.minY, box.maxX, box.maxY);
  }

  point(at: Vec2, style: DrawStyle): void {
    this.points.push(at[0] - this.ox, at[1] - this.oy);
    this.colour(this.pointBytes, style, 0);
    this.extend(at[0], at[1], at[0], at[1]);
  }

  glyph(matrix: Matrix, glyph: GlyphRef, style: DrawStyle): void {
    this.glyphs.push(matrix[4] - this.ox, matrix[5] - this.oy, matrix[0], matrix[1], matrix[2], matrix[3], cellOf(this.context.glyphs, glyph.font, glyph.char));
    this.colour(this.glyphBytes, style, 0);
    // The cell's box: the advance wide, from under the baseline to over the capitals, with a margin for the lean.
    const advance = Math.max(glyph.font.advance(glyph.char), 0.3) + 0.15;
    for (const [x, y] of [[-0.15, -0.4], [advance, -0.4], [advance, 1.3], [-0.15, 1.3]] as const) {
      const wx = matrix[0] * x + matrix[2] * y + matrix[4];
      const wy = matrix[1] * x + matrix[3] * y + matrix[5];
      this.extend(wx, wy, wx, wy);
    }
    this.maxTextHeight = Math.max(this.maxTextHeight, Math.hypot(matrix[2], matrix[3]));
  }

  fill(loops: number[][], style: DrawStyle, pattern: FillPattern | null, hatchSpacing: number, alpha?: number): void {
    const { coords, triangles } = triangulateFill(loops, [this.ox, this.oy]);
    const base = this.hatchVertices.length / HATCH_FLOATS;
    const angle = pattern?.angle ?? 0;
    // The pattern's spacing in the drawing, which its phase is counted in.
    const world = pattern ? pattern.spacing || hatchSpacing : 0;
    // The spacing the shader gets: a print-size family's millimetres, which it scales by the display mode (D31).
    const spacing = pattern?.mm ?? world;
    const byte = fillByte(pattern?.mm === undefined ? undefined : pattern.display, alpha);
    // The pattern's phase at the tile origin, in Float64, so pattern lines meet across tiles (the shader adds the
    // Float32 offset within the tile).
    const nx = -Math.sin(angle);
    const ny = Math.cos(angle);
    const phase = world ? (((this.ox * nx + this.oy * ny) / world) % 1 + 1) % 1 : 0;
    for (let i = 0; i < coords.length; i += 2) {
      this.hatchVertices.push(coords[i], coords[i + 1], angle, phase);
      this.colour(this.hatchBytes, style, byte);
      this.hatchSpacing.push(spacing);
      this.extend(coords[i] + this.ox, coords[i + 1] + this.oy, coords[i] + this.ox, coords[i + 1] + this.oy);
    }
    for (const t of triangles) this.hatchIndices.push(base + t);
  }

  finish(stats: SceneStats): Tile {
    const { arcs, arcBytes, arcClasses } = sortArcs(this.arcs.finish(), this.arcBytes.finish(), this.shownArcsFrom);
    const tile: Tile = {
      key: this.key,
      ox: this.ox,
      oy: this.oy,
      bounds: [this.minX, this.minY, this.maxX, this.maxY],
      segments: this.segments.finish(),
      segmentBytes: this.segmentBytes.finish(),
      arcs,
      arcBytes,
      arcClasses,
      points: this.points.finish(),
      pointBytes: this.pointBytes.finish(),
      glyphs: this.glyphs.finish(),
      glyphBytes: this.glyphBytes.finish(),
      hatchVertices: this.hatchVertices.finish(),
      hatchBytes: this.hatchBytes.finish(),
      hatchSpacing: this.hatchSpacing.finish(),
      hatchIndices: this.hatchIndices.finish(),
      maxTextHeight: this.maxTextHeight,
    };
    stats.segments += tile.segments.length / SEGMENT_FLOATS;
    stats.arcs += tile.arcs.length / ARC_FLOATS;
    stats.points += tile.points.length / POINT_FLOATS;
    stats.glyphs += tile.glyphs.length / GLYPH_FLOATS;
    stats.hatchTriangles += tile.hatchIndices.length / 3;
    stats.bytes += tileBytes(tile);
    return tile;
  }
}

/** A tile's vertex data in bytes: what uploading it hands the GPU. */
export function tileBytes(tile: Tile): number {
  let bytes = 0;
  for (const array of [tile.segments, tile.segmentBytes, tile.arcs, tile.arcBytes, tile.points, tile.pointBytes, tile.glyphs, tile.glyphBytes, tile.hatchVertices, tile.hatchBytes, tile.hatchSpacing, tile.hatchIndices]) {
    bytes += array.byteLength;
  }
  return bytes;
}

/**
 * Reorders a tile's arc instances by radius and finds where each radius class starts. The arcs from `shownFrom` on stay
 * after the ones before it, which are the hidden layers' in a raster's scene (§5.21): their classes follow.
 */
function sortArcs(arcs: Float32Array, bytes: Uint8Array, shownFrom = 0): { arcs: Float32Array; arcBytes: Uint8Array; arcClasses: ArcClass[] } {
  const n = arcs.length / ARC_FLOATS;
  if (!n) return { arcs, arcBytes: bytes, arcClasses: [] };
  const phase = (i: number): number => (i < shownFrom ? 0 : 1);
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => phase(a) - phase(b) || arcs[a * ARC_FLOATS + 2] - arcs[b * ARC_FLOATS + 2]);
  const sorted = new Float32Array(arcs.length);
  const sortedBytes = new Uint8Array(bytes.length);
  const classes: ArcClass[] = [];
  const classOf = (r: number): number => Math.max(0, Math.ceil(Math.log2(r / ARC_CLASS_BASE)));
  order.forEach((from, to) => {
    sorted.set(arcs.subarray(from * ARC_FLOATS, (from + 1) * ARC_FLOATS), to * ARC_FLOATS);
    sortedBytes.set(bytes.subarray(from * PRIMITIVE_BYTES, (from + 1) * PRIMITIVE_BYTES), to * PRIMITIVE_BYTES);
    const r = arcs[from * ARC_FLOATS + 2];
    const last = classes[classes.length - 1];
    if (last && classOf(last.maxRadius) === classOf(r) && phase(order[last.start]) === phase(from)) {
      last.count++;
      last.maxRadius = r;
    } else {
      classes.push({ start: to, count: 1, maxRadius: r });
    }
  });
  return { arcs: sorted, arcBytes: sortedBytes, arcClasses: classes };
}

/**
 * Turns a drawing into tiles of GPU-ready vertex data (S1), through the same drawing as boxes and snapping (`draw.ts`).
 * Each primitive goes to the tile of its anchor (a segment's start, an arc's centre, a glyph's origin, a fill's first
 * vertex) and may reach beyond it; the tile's bounds grow to match, so culling stays correct. `entities` defaults to the
 * model space's.
 */
export function buildScene(document: CadDocument, options: SceneOptions, entities?: Iterable<Entity>): Scene {
  const context = new DrawContext(document, options);
  const tiles = new Map<string, TileBuilder>();
  const stats: SceneStats = { entities: 0, tiles: 0, segments: 0, arcs: 0, points: 0, glyphs: 0, hatchTriangles: 0, bytes: 0 };
  const tileFor = (x: number, y: number): TileBuilder => {
    const tx = Math.floor(x / TILE_SIZE);
    const ty = Math.floor(y / TILE_SIZE);
    const key = `${tx},${ty}`;
    let tile = tiles.get(key);
    if (!tile) tiles.set(key, (tile = new TileBuilder(key, tx * TILE_SIZE, ty * TILE_SIZE, context, options.colours === 'layer')));
    return tile;
  };
  const hatchSpacing = options.hatchSpacing ?? 0.125;
  let pen: [number, number] | null = null;
  const sink: DrawSink = {
    textMode: options.vectorText === true ? 'outlines' : undefined,
    // A vector glyph goes to the tile its atlas instance would be in (the pen's), so a tile's twin holds that tile's glyphs.
    pen: (x, y) => void (pen = [x, y]),
    text: (begin) => void (begin || (pen = null)),
    segment: (a, b, dist, style) => (pen === null ? tileFor(a[0], a[1]) : tileFor(pen[0], pen[1])).segment(a, b, dist, style),
    arc: (center, radius, start, sweep, dist, style) => tileFor(center[0], center[1]).arc(center, radius, start, sweep, dist, style),
    point: (at, style) => tileFor(at[0], at[1]).point(at, style),
    glyph: (matrix, glyph, style) => tileFor(matrix[4], matrix[5]).glyph(matrix, glyph, style),
    fill: (loops, style, pattern, alpha) => {
      if (loops.length && loops[0].length >= 6) (pen === null ? tileFor(loops[0][0], loops[0][1]) : tileFor(pen[0], pen[1])).fill(loops, style, pattern, hatchSpacing, alpha);
    },
  };
  const list = entities ?? document.modelSpace()?.entities ?? [];
  if (options.layers === 'hidden-first') {
    const all = [...list];
    for (const entity of all) drawEntity(entity, sink, context, 'hidden');
    for (const tile of tiles.values()) tile.shownArcsFrom = tile.arcs.length / ARC_FLOATS;
    for (const entity of all) drawEntity(entity, sink, context, 'shown');
    stats.entities = all.length;
  } else {
    for (const entity of list) {
      stats.entities++;
      drawEntity(entity, sink, context, options.layers);
    }
  }

  const built = [...tiles.values()].map((t) => t.finish(stats));
  stats.tiles = built.length;
  const bounds: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const t of built) {
    bounds[0] = Math.min(bounds[0], t.bounds[0]);
    bounds[1] = Math.min(bounds[1], t.bounds[1]);
    bounds[2] = Math.max(bounds[2], t.bounds[2]);
    bounds[3] = Math.max(bounds[3], t.bounds[3]);
  }
  return {
    tiles: built,
    bounds,
    stats,
    linetypes: context.linetypes,
    pointSymbol: pointSymbolOf(document.header.pointDisplayMode),
    layers: layerStatesOf(context),
  };
}
