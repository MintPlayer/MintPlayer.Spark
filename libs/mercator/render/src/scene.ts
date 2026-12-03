import type { CadDocument, Entity } from '@mintplayer/mercator-cad';
import { ByteBuilder, FloatBuilder, IndexBuilder } from './buffers';
import { BoundsSink, DrawContext, drawEntity, type DrawOptions, type DrawSink, type DrawStyle, type FillPattern, type Vec2 } from './draw';
import { triangulateFill } from './hatch';
import type { LinetypeTable } from './linetypes';
import { pointSymbolOf, type PointSymbol } from './points';

/**
 * The side of a tile in metres (D10). Vertex data is Float32 relative to its tile's origin; at 512 m a Float32 is exact
 * to 0.06 mm, below a pixel at the deepest zoom (0.1 mm per pixel).
 */
export const TILE_SIZE = 512;

/** Floats per instance of each pass, and the byte attributes that go with them (RGB plus a linetype or style byte). */
export const SEGMENT_FLOATS = 5; // ax, ay, bx, by, distance along the line at a
export const ARC_FLOATS = 6; // cx, cy, radius, start angle, signed sweep, distance at the start
export const POINT_FLOATS = 2; // x, y
export const GLYPH_FLOATS = 6; // x, y (glyph origin), height, rotation, width factor, atlas cell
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
}

export interface SceneOptions extends DrawOptions {
  /**
   * What a primitive's colour bytes hold: its colour (the default), or its layer for a raster's layer image (D33, PRD
   * §5.16): the layer's index in the draw context, low byte then high, and 255 for a colour the layer sets or 128 for
   * one of its own. Black is no layer. The renderer draws such a scene with `layerPass`.
   */
  colours?: 'rgb' | 'layer';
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

  constructor(
    readonly key: string,
    readonly ox: number,
    readonly oy: number,
    private readonly layers: boolean,
  ) {}

  // A primitive's colour bytes: its colour, or its layer (SceneOptions.colours), then the pass's own byte.
  private colour(bytes: ByteBuilder, style: DrawStyle, fourth: number): void {
    if (this.layers) {
      bytes.push4(style.layer & 0xff, (style.layer >> 8) & 0xff, style.byLayer ? LAYER_BY_LAYER : LAYER_OWN_COLOUR, fourth);
    } else {
      bytes.push4(style.rgb[0], style.rgb[1], style.rgb[2], fourth);
    }
  }

  extend(x0: number, y0: number, x1: number, y1: number): void {
    this.minX = Math.min(this.minX, x0);
    this.minY = Math.min(this.minY, y0);
    this.maxX = Math.max(this.maxX, x1);
    this.maxY = Math.max(this.maxY, y1);
  }

  segment(a: Vec2, b: Vec2, dist: number, style: DrawStyle): void {
    this.segments.push(a[0] - this.ox, a[1] - this.oy, b[0] - this.ox, b[1] - this.oy, dist);
    this.colour(this.segmentBytes, style, style.linetype);
    this.extend(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]));
  }

  arc(center: Vec2, radius: number, start: number, sweep: number, dist: number, style: DrawStyle): void {
    this.arcs.push(center[0] - this.ox, center[1] - this.oy, radius, start, sweep, dist);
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

  glyph(at: Vec2, height: number, rotation: number, width: number, index: number, style: DrawStyle): void {
    this.glyphs.push(at[0] - this.ox, at[1] - this.oy, height, rotation, width, index);
    this.colour(this.glyphBytes, style, 0);
    const reach = height * 1.5 * Math.max(1, width);
    this.extend(at[0] - reach, at[1] - reach, at[0] + reach, at[1] + reach);
    this.maxTextHeight = Math.max(this.maxTextHeight, height);
  }

  fill(loops: number[][], style: DrawStyle, pattern: FillPattern | null, hatchSpacing: number): void {
    const { coords, triangles } = triangulateFill(loops, [this.ox, this.oy]);
    const base = this.hatchVertices.length / HATCH_FLOATS;
    const angle = pattern?.angle ?? 0;
    const spacing = pattern ? pattern.spacing || hatchSpacing : 0;
    // The pattern's phase at the tile origin, in Float64, so pattern lines meet across tiles (the shader adds the
    // Float32 offset within the tile).
    const nx = -Math.sin(angle);
    const ny = Math.cos(angle);
    const phase = spacing ? (((this.ox * nx + this.oy * ny) / spacing) % 1 + 1) % 1 : 0;
    for (let i = 0; i < coords.length; i += 2) {
      this.hatchVertices.push(coords[i], coords[i + 1], angle, phase);
      this.colour(this.hatchBytes, style, spacing ? 1 : 0);
      this.hatchSpacing.push(spacing);
      this.extend(coords[i] + this.ox, coords[i + 1] + this.oy, coords[i] + this.ox, coords[i + 1] + this.oy);
    }
    for (const t of triangles) this.hatchIndices.push(base + t);
  }

  finish(stats: SceneStats): Tile {
    const { arcs, arcBytes, arcClasses } = sortArcs(this.arcs.finish(), this.arcBytes.finish());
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

/** Reorders a tile's arc instances by radius and finds where each radius class starts. */
function sortArcs(arcs: Float32Array, bytes: Uint8Array): { arcs: Float32Array; arcBytes: Uint8Array; arcClasses: ArcClass[] } {
  const n = arcs.length / ARC_FLOATS;
  if (!n) return { arcs, arcBytes: bytes, arcClasses: [] };
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => arcs[a * ARC_FLOATS + 2] - arcs[b * ARC_FLOATS + 2]);
  const sorted = new Float32Array(arcs.length);
  const sortedBytes = new Uint8Array(bytes.length);
  const classes: ArcClass[] = [];
  const classOf = (r: number): number => Math.max(0, Math.ceil(Math.log2(r / ARC_CLASS_BASE)));
  order.forEach((from, to) => {
    sorted.set(arcs.subarray(from * ARC_FLOATS, (from + 1) * ARC_FLOATS), to * ARC_FLOATS);
    sortedBytes.set(bytes.subarray(from * 4, from * 4 + 4), to * 4);
    const r = arcs[from * ARC_FLOATS + 2];
    const last = classes[classes.length - 1];
    if (last && classOf(last.maxRadius) === classOf(r)) {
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
    if (!tile) tiles.set(key, (tile = new TileBuilder(key, tx * TILE_SIZE, ty * TILE_SIZE, options.colours === 'layer')));
    return tile;
  };
  const hatchSpacing = options.hatchSpacing ?? 0.125;
  const sink: DrawSink = {
    segment: (a, b, dist, style) => tileFor(a[0], a[1]).segment(a, b, dist, style),
    arc: (center, radius, start, sweep, dist, style) => tileFor(center[0], center[1]).arc(center, radius, start, sweep, dist, style),
    point: (at, style) => tileFor(at[0], at[1]).point(at, style),
    glyph: (at, height, rotation, width, index, style) => tileFor(at[0], at[1]).glyph(at, height, rotation, width, index, style),
    fill: (loops, style, pattern) => {
      if (loops.length && loops[0].length >= 6) tileFor(loops[0][0], loops[0][1]).fill(loops, style, pattern, hatchSpacing);
    },
  };
  for (const entity of entities ?? document.modelSpace()?.entities ?? []) {
    stats.entities++;
    drawEntity(entity, sink, context);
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
  return { tiles: built, bounds, stats, linetypes: context.linetypes, pointSymbol: pointSymbolOf(document.header.pointDisplayMode) };
}
