import { arcBounds, bulgeToArc, ccwSweep, distance, type Entity, type Tables, type Vec2 } from '@mintplayer/mercator-core';
import { ByteBuilder, FloatBuilder, IndexBuilder } from './buffers';
import { resolveColor } from './colors';
import { triangulateHatch } from './hatch';
import { LinetypeTable } from './linetypes';
import { layoutText, type GlyphSource } from './text';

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
}

export interface SceneOptions {
  tables?: Tables;
  background?: 'dark' | 'light';
  glyphs: GlyphSource;
  /** Hatch pattern spacing in metres per unit of a hatch's scale. */
  hatchSpacing?: number;
}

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
  ) {}

  extend(x0: number, y0: number, x1: number, y1: number): void {
    this.minX = Math.min(this.minX, x0);
    this.minY = Math.min(this.minY, y0);
    this.maxX = Math.max(this.maxX, x1);
    this.maxY = Math.max(this.maxY, y1);
  }

  segment(a: Vec2, b: Vec2, dist: number, rgb: [number, number, number], lt: number): void {
    this.segments.push(a[0] - this.ox, a[1] - this.oy, b[0] - this.ox, b[1] - this.oy, dist);
    this.segmentBytes.push4(rgb[0], rgb[1], rgb[2], lt);
    this.extend(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]));
  }

  arc(center: Vec2, radius: number, start: number, sweep: number, dist: number, rgb: [number, number, number], lt: number): void {
    this.arcs.push(center[0] - this.ox, center[1] - this.oy, radius, start, sweep, dist);
    this.arcBytes.push4(rgb[0], rgb[1], rgb[2], lt);
    const s = sweep >= 0 ? start : start + sweep;
    const [min, max] = Math.abs(sweep) >= 2 * Math.PI - 1e-9
      ? [[center[0] - radius, center[1] - radius], [center[0] + radius, center[1] + radius]]
      : arcBounds({ center, radius, start: s, end: s + Math.abs(sweep) });
    this.extend(min[0], min[1], max[0], max[1]);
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
    for (const array of [tile.segments, tile.segmentBytes, tile.arcs, tile.arcBytes, tile.points, tile.pointBytes, tile.glyphs, tile.glyphBytes, tile.hatchVertices, tile.hatchBytes, tile.hatchSpacing, tile.hatchIndices]) {
      stats.bytes += array.byteLength;
    }
    return tile;
  }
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
 * Turns a drawing into tiles of GPU-ready vertex data (S1). An entity goes to the tile of its first point and may reach
 * beyond it; the tile's bounds grow to match, so culling stays correct.
 */
export function buildScene(entities: Iterable<Entity>, options: SceneOptions): Scene {
  const linetypes = new LinetypeTable(options.tables?.linetypes);
  const background = options.background ?? 'dark';
  const tiles = new Map<string, TileBuilder>();
  const stats: SceneStats = { entities: 0, tiles: 0, segments: 0, arcs: 0, points: 0, glyphs: 0, hatchTriangles: 0, bytes: 0 };
  const tileFor = (x: number, y: number): TileBuilder => {
    const tx = Math.floor(x / TILE_SIZE);
    const ty = Math.floor(y / TILE_SIZE);
    const key = `${tx},${ty}`;
    let tile = tiles.get(key);
    if (!tile) tiles.set(key, (tile = new TileBuilder(key, tx * TILE_SIZE, ty * TILE_SIZE)));
    return tile;
  };

  for (const entity of entities) {
    stats.entities++;
    const rgb = resolveColor(entity, options.tables, background);
    const lt = linetypes.index(entity.linetype && entity.linetype !== 'ByLayer' ? entity.linetype : options.tables?.layers[entity.layer]?.linetype);
    switch (entity.type) {
      case 'line': {
        const a: Vec2 = [entity.a[0], entity.a[1]];
        tileFor(a[0], a[1]).segment(a, [entity.b[0], entity.b[1]], 0, rgb, lt);
        break;
      }
      case 'polyline': {
        if (entity.vertices.length === 0) break;
        const tile = tileFor(entity.vertices[0][0], entity.vertices[0][1]);
        const n = entity.vertices.length;
        let dist = 0;
        for (let i = 0; i < (entity.closed ? n : n - 1); i++) {
          const v = entity.vertices[i];
          const w = entity.vertices[(i + 1) % n];
          const a: Vec2 = [v[0], v[1]];
          const b: Vec2 = [w[0], w[1]];
          const arc = bulgeToArc(a, b, v[2]);
          if (arc) {
            const sweep = ccwSweep(arc.start, arc.end);
            // A clockwise segment runs from the arc's end back to its start (DirectedArc).
            tile.arc(arc.center, arc.radius, arc.ccw ? arc.start : arc.end, arc.ccw ? sweep : -sweep, dist, rgb, lt);
            dist += arc.radius * sweep;
          } else {
            tile.segment(a, b, dist, rgb, lt);
            dist += distance(a, b);
          }
        }
        break;
      }
      case 'arc':
        tileFor(entity.center[0], entity.center[1]).arc([entity.center[0], entity.center[1]], entity.radius, entity.start, ccwSweep(entity.start, entity.end), 0, rgb, lt);
        break;
      case 'circle':
        tileFor(entity.center[0], entity.center[1]).arc([entity.center[0], entity.center[1]], entity.radius, 0, 2 * Math.PI, 0, rgb, lt);
        break;
      case 'point': {
        const tile = tileFor(entity.at[0], entity.at[1]);
        tile.points.push(entity.at[0] - tile.ox, entity.at[1] - tile.oy);
        tile.pointBytes.push4(rgb[0], rgb[1], rgb[2], 0);
        tile.extend(entity.at[0], entity.at[1], entity.at[0], entity.at[1]);
        break;
      }
      case 'text': {
        const tile = tileFor(entity.at[0], entity.at[1]);
        const rotation = entity.rotation ?? 0;
        const cos = Math.cos(rotation);
        const sin = Math.sin(rotation);
        const width = entity.widthFactor ?? 1;
        let reach = 0;
        for (const g of layoutText(entity, options.glyphs)) {
          const x = entity.at[0] + g.dx * cos - g.dy * sin;
          const y = entity.at[1] + g.dx * sin + g.dy * cos;
          tile.glyphs.push(x - tile.ox, y - tile.oy, entity.height, rotation, width, g.index);
          tile.glyphBytes.push4(rgb[0], rgb[1], rgb[2], 0);
          reach = Math.max(reach, Math.hypot(g.dx, g.dy) + entity.height * 1.5);
        }
        tile.extend(entity.at[0] - reach, entity.at[1] - reach, entity.at[0] + reach, entity.at[1] + reach);
        tile.maxTextHeight = Math.max(tile.maxTextHeight, entity.height);
        break;
      }
      case 'hatch': {
        if (!entity.loops.length || !entity.loops[0].length) break;
        const tile = tileFor(entity.loops[0][0][0], entity.loops[0][0][1]);
        const { coords, triangles } = triangulateHatch(entity.loops, [tile.ox, tile.oy]);
        const base = tile.hatchVertices.length / HATCH_FLOATS;
        const angle = (entity.angle ?? 0) + Math.PI / 4;
        const spacing = entity.solid ? 0 : (entity.scale ?? 1) * (options.hatchSpacing ?? 0.125);
        // The pattern's phase at the tile origin, in Float64, so pattern lines meet across tiles (the shader adds the
        // Float32 offset within the tile).
        const nx = -Math.sin(angle);
        const ny = Math.cos(angle);
        const phase = spacing ? (((tile.ox * nx + tile.oy * ny) / spacing) % 1 + 1) % 1 : 0;
        for (let i = 0; i < coords.length; i += 2) {
          tile.hatchVertices.push(coords[i], coords[i + 1], angle, phase);
          tile.hatchBytes.push4(rgb[0], rgb[1], rgb[2], entity.solid ? 0 : 1);
          tile.hatchSpacing.push(spacing);
          tile.extend(coords[i] + tile.ox, coords[i + 1] + tile.oy, coords[i] + tile.ox, coords[i + 1] + tile.oy);
        }
        for (const t of triangles) tile.hatchIndices.push(base + t);
        break;
      }
      case 'unknown':
        break;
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
  return { tiles: built, bounds, stats, linetypes };
}
