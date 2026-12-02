import type { GlyphInfo, GlyphSource } from './text';

/** Cell size and layout of the atlas, in pixels: the shader maps a glyph's cell back to its baseline with these. */
export const CELL = 64;
export const CELLS_PER_ROW = 16;
export const ATLAS_SIZE = CELL * CELLS_PER_ROW;
/** The pen position in a cell: 8 px from the left, the baseline 16 px above the bottom (room for descenders). */
export const CELL_ORIGIN: readonly [number, number] = [8, 16];
const FONT_PX = 44;
/** How far, in atlas pixels, the signed distance reaches on either side of an outline. */
const RADIUS = 8;

/**
 * A signed-distance atlas of glyphs (S7), rasterised on demand from a canvas font and turned into distances with an
 * exact Euclidean distance transform (Felzenszwalb and Huttenlocher). One atlas cell per glyph; the shader draws any
 * text height from it, sharp at the sizes CAD text is read at. TTF and SHX fonts from text styles rasterise into the
 * same atlas later (opentype.js paths drawn on the same canvas, Stage 1).
 */
export class GlyphAtlas implements GlyphSource {
  /** One byte per pixel: 0.5 (128) on the outline, more inside. */
  readonly pixels = new Uint8Array(ATLAS_SIZE * ATLAS_SIZE);
  readonly capPx: number;
  /** Moves with every glyph added: each renderer drawing from the atlas uploads it again when it has moved. */
  version = 1;
  private readonly glyphs = new Map<string, GlyphInfo>();
  private readonly context: OffscreenCanvasRenderingContext2D;
  private readonly fallback: GlyphInfo;

  constructor(private readonly family = 'Arial, Helvetica, sans-serif') {
    const canvas = new OffscreenCanvas(CELL, CELL);
    this.context = canvas.getContext('2d', { willReadFrequently: true })!;
    this.context.font = `${FONT_PX}px ${family}`;
    this.capPx = this.context.measureText('H').actualBoundingBoxAscent || FONT_PX * 0.72;
    this.fallback = this.rasterise('?', 0);
    this.glyphs.set('?', this.fallback);
  }

  glyph(char: string): GlyphInfo {
    const known = this.glyphs.get(char);
    if (known) return known;
    if (this.glyphs.size >= CELLS_PER_ROW * CELLS_PER_ROW) return this.fallback;
    const info = this.rasterise(char, this.glyphs.size);
    this.glyphs.set(char, info);
    return info;
  }

  private rasterise(char: string, index: number): GlyphInfo {
    const ctx = this.context;
    ctx.clearRect(0, 0, CELL, CELL);
    ctx.fillStyle = '#000';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(char, CELL_ORIGIN[0], CELL - CELL_ORIGIN[1]);
    const alpha = ctx.getImageData(0, 0, CELL, CELL).data;
    const sdf = signedDistance(alpha, CELL, CELL, RADIUS);
    const cx = (index % CELLS_PER_ROW) * CELL;
    const cy = Math.floor(index / CELLS_PER_ROW) * CELL;
    for (let y = 0; y < CELL; y++) this.pixels.set(sdf.subarray(y * CELL, (y + 1) * CELL), (cy + y) * ATLAS_SIZE + cx);
    this.version++;
    return { index, advance: ctx.measureText(char).width / this.capPx };
  }
}

/** The signed distance of an RGBA image's alpha as bytes: 128 on the edge, 255 at `radius` inside, 0 at `radius` out. */
export function signedDistance(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const n = width * height;
  const outer = new Float64Array(n);
  const inner = new Float64Array(n);
  const INF = 1e20;
  for (let i = 0; i < n; i++) {
    const a = rgba[i * 4 + 3] / 255;
    if (a >= 1) {
      outer[i] = 0;
      inner[i] = INF;
    } else if (a <= 0) {
      outer[i] = INF;
      inner[i] = 0;
    } else {
      // Anti-aliased edge pixels sit part-way: their coverage gives the sub-pixel distance to the edge.
      const d = 0.5 - a;
      outer[i] = d > 0 ? d * d : 0;
      inner[i] = d < 0 ? d * d : 0;
    }
  }
  const size = Math.max(width, height);
  const f = new Float64Array(size);
  const v = new Uint16Array(size);
  const z = new Float64Array(size + 1);
  edt(outer, width, height, f, v, z);
  edt(inner, width, height, f, v, z);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const d = Math.sqrt(outer[i]) - Math.sqrt(inner[i]);
    out[i] = Math.max(0, Math.min(255, Math.round(255 * (0.5 - d / (2 * radius)))));
  }
  return out;
}

function edt(grid: Float64Array, width: number, height: number, f: Float64Array, v: Uint16Array, z: Float64Array): void {
  for (let x = 0; x < width; x++) edt1d(grid, x, width, height, f, v, z);
  for (let y = 0; y < height; y++) edt1d(grid, y * width, 1, width, f, v, z);
}

/** The 1D squared-distance transform along one row or column (lower envelope of parabolas). */
function edt1d(grid: Float64Array, offset: number, stride: number, length: number, f: Float64Array, v: Uint16Array, z: Float64Array): void {
  v[0] = 0;
  z[0] = -1e20;
  z[1] = 1e20;
  f[0] = grid[offset];
  for (let q = 1, k = 0, s = 0; q < length; q++) {
    f[q] = grid[offset + q * stride];
    const q2 = q * q;
    do {
      const r = v[k];
      s = (f[q] - f[r] + q2 - r * r) / (q - r) / 2;
    } while (s <= z[k] && --k > -1);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = 1e20;
  }
  for (let q = 0, k = 0; q < length; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    grid[offset + q * stride] = f[r] + (q - r) * (q - r);
  }
}
