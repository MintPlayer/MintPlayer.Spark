import type { Font, FontSet, GlyphShape } from '@mintplayer/mercator-text';
import { SourceFont, type GlyphInfo, type GlyphSource } from './text';

/** Cell size and layout of one atlas page, in pixels: the shader maps a glyph's cell back to its baseline with these. */
export const CELL = 64;
export const CELLS_PER_ROW = 16;
export const ATLAS_SIZE = CELL * CELLS_PER_ROW;
/** The cells of one page. A cell's index counts across pages: page = index / PAGE_CELLS. */
export const PAGE_CELLS = CELLS_PER_ROW * CELLS_PER_ROW;
/**
 * The most pages: a texture array of this many layers is within what every WebGL2 device has (MAX_ARRAY_TEXTURE_LAYERS is
 * at least 256), and each layer is 1024 pixels square, under a mobile GPU's MAX_TEXTURE_SIZE of 4096. 65,536 glyphs.
 */
export const MAX_PAGES = 256;
/** The pen position in a cell: 8 px from the left, the baseline 16 px above the bottom (room for descenders). */
export const CELL_ORIGIN: readonly [number, number] = [8, 16];
const FONT_PX = 44;
/** How far, in atlas pixels, the signed distance reaches on either side of an outline. */
const RADIUS = 8;
/** The cap height in atlas pixels when no canvas has measured one: what Arial at 44 px measures. */
const DEFAULT_CAP_PX = 32;
/** A stroke font's pen in the atlas, in text heights (annotation PRD D2, S3): thin, as a CAD plotter's pen. */
export const STROKE_PEN = 0.085;

/** What tracing a glyph's commands needs of a 2D canvas context, so it can be tested without a canvas. */
export interface PathTarget {
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void;
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void;
  closePath(): void;
}

/** Traces a glyph's shape into a cell: text heights to atlas pixels (`capPx` per height), y up from the baseline. */
export function traceShape(target: PathTarget, shape: GlyphShape, capPx: number): void {
  const px = (x: number): number => CELL_ORIGIN[0] + x * capPx;
  const py = (y: number): number => CELL - CELL_ORIGIN[1] - y * capPx;
  target.beginPath();
  for (const c of shape.commands) {
    if (c[0] === 'M') target.moveTo(px(c[1]), py(c[2]));
    else if (c[0] === 'L') target.lineTo(px(c[1]), py(c[2]));
    else if (c[0] === 'Q') target.quadraticCurveTo(px(c[1]), py(c[2]), px(c[3]), py(c[4]));
    else if (c[0] === 'C') target.bezierCurveTo(px(c[1]), py(c[2]), px(c[3]), py(c[4]), px(c[5]), py(c[6]));
    else target.closePath();
  }
}

/** Turns a character of a font into the alpha of one cell: RGBA bytes, CELL x CELL. */
export interface GlyphRasteriser {
  /** The cap height in atlas pixels. */
  readonly capPx: number;
  /** The default font's advance for a character, in text heights. */
  advance(char: string): number;
  rasterise(font: Font, char: string): Uint8ClampedArray | Uint8Array;
}

/** The canvas's own font, drawn with `fillText`: the stand-in for a drawing without real fonts (today's Arial atlas). */
export class CanvasFont implements Font {
  readonly kind = 'outline';
  readonly oblique = 0;
  readonly lineSpacing = 5 / 3;
  readonly name: string;
  readonly id: string;

  constructor(readonly family: string, private readonly measure: (char: string) => number) {
    this.name = family;
    this.id = `canvas:${family}`;
  }

  has(): boolean {
    return true;
  }

  advance(char: string): number {
    return this.measure(char);
  }

  shape(): GlyphShape | null {
    return null;
  }
}

/** The rasteriser over an OffscreenCanvas: canvas text for a {@link CanvasFont}, the font's outlines and strokes for the rest. */
export class CanvasRasteriser implements GlyphRasteriser {
  readonly capPx: number;
  readonly font: CanvasFont;
  private readonly context: OffscreenCanvasRenderingContext2D;

  constructor(family: string) {
    const canvas = new OffscreenCanvas(CELL, CELL);
    this.context = canvas.getContext('2d', { willReadFrequently: true })!;
    this.context.font = `${FONT_PX}px ${family}`;
    this.capPx = this.context.measureText('H').actualBoundingBoxAscent || DEFAULT_CAP_PX;
    this.font = new CanvasFont(family, (char) => this.advance(char));
  }

  advance(char: string): number {
    this.context.font = `${FONT_PX}px ${this.font.family}`;
    return this.context.measureText(char).width / this.capPx;
  }

  rasterise(font: Font, char: string): Uint8ClampedArray {
    const ctx = this.context;
    ctx.clearRect(0, 0, CELL, CELL);
    ctx.fillStyle = '#000';
    ctx.strokeStyle = '#000';
    if (font instanceof CanvasFont) {
      ctx.font = `${FONT_PX}px ${font.family}`;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(char, CELL_ORIGIN[0], CELL - CELL_ORIGIN[1]);
    } else {
      const shape = font.shape(char);
      if (shape !== null) {
        traceShape(ctx, shape, this.capPx);
        if (shape.kind === 'outline') {
          ctx.fill('nonzero');
        } else {
          ctx.lineWidth = Math.max(1.5, STROKE_PEN * this.capPx);
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.stroke();
        }
      }
    }
    return ctx.getImageData(0, 0, CELL, CELL).data;
  }
}

export interface AtlasOptions {
  /** The canvas font family of the default font. */
  family?: string;
  /** Replaces the canvas: a test's, or a worker's own. The default font is then a fixed-width one. */
  rasteriser?: GlyphRasteriser;
  maxPages?: number;
}

/**
 * A signed-distance atlas of glyphs (S7, annotation PRD D2), rasterised on demand and turned into distances with an exact
 * Euclidean distance transform (Felzenszwalb and Huttenlocher). One cell per glyph of a (font, character), across as many
 * pages as the drawing needs: a page is 1024 pixels square (1 MB at one byte a pixel) of 256 cells, and the renderer holds
 * the pages as the layers of a texture array. The shader draws any text height from a cell, sharp at the sizes CAD text is
 * read at. A font's outline is filled and a stroke font's strokes are drawn with a thin pen ({@link STROKE_PEN}); the
 * canvas's own font stands in for text without a font of its own.
 *
 * Stroke fonts are better drawn as segments where the sink can (a plot: `DrawSink.textMode`): a distance field rounds a
 * line's ends and corners a little, and a segment is exact at every size. The atlas keeps them cheap on screen: a text of
 * 1000 characters is 1000 instances of 36 bytes, where its strokes would be about 10,000 segments of 36 bytes.
 */
export class GlyphAtlas implements GlyphSource {
  /** Page 0, one byte per pixel: 0.5 (128) on the outline, more inside. Later pages are in {@link pages}. */
  readonly pixels: Uint8Array;
  readonly pages: Uint8Array[] = [];
  /** Moves each time a page of its own changes: a renderer re-uploads the pages whose number moved. */
  readonly pageVersions: number[] = [];
  readonly capPx: number;
  /** Moves with every glyph added: each renderer drawing from the atlas uploads it again when it has moved. */
  version = 1;
  readonly defaultFont: Font;
  private readonly cells = new Map<string, number>();
  private readonly rasteriser: GlyphRasteriser;
  private readonly maxPages: number;
  private readonly fallback: number;

  constructor(options: AtlasOptions | string = {}) {
    const given: AtlasOptions = typeof options === 'string' ? { family: options } : options;
    this.maxPages = Math.min(MAX_PAGES, given.maxPages ?? MAX_PAGES);
    this.addPage();
    this.pixels = this.pages[0];
    if (given.rasteriser) {
      this.rasteriser = given.rasteriser;
      this.defaultFont = new SourceFont({ glyph: (char) => ({ index: 0, advance: given.rasteriser!.advance(char) }) }, 'atlas:default', 'default');
    } else {
      const canvas = new CanvasRasteriser(given.family ?? 'Arial, Helvetica, sans-serif');
      this.rasteriser = canvas;
      this.defaultFont = canvas.font;
    }
    this.capPx = this.rasteriser.capPx;
    this.fallback = this.cell(this.defaultFont, '?');
  }

  /** The number of pages in use, and the bytes they hold. */
  get pageCount(): number {
    return this.pages.length;
  }

  get bytes(): number {
    return this.pages.length * ATLAS_SIZE * ATLAS_SIZE;
  }

  /** The default font's glyph: what a drawing without text fonts is laid out with. */
  glyph(char: string): GlyphInfo {
    return { index: this.cell(this.defaultFont, char), advance: this.defaultFont.advance(char) };
  }

  /**
   * The cell of a font's character, rasterised when first asked: its index across pages, from which the renderer takes the
   * layer and the place on it. When the atlas is full, the cell of a question mark.
   */
  cell(font: Font, char: string): number {
    const key = `${font.id}\u0000${char}`;
    const known = this.cells.get(key);
    if (known !== undefined) return known;
    if (this.cells.size >= this.maxPages * PAGE_CELLS) return this.fallback;
    const index = this.cells.size;
    this.cells.set(key, index);
    this.paint(index, font, char);
    return index;
  }

  /** Whether a (font, character) has a cell already. */
  has(font: Font, char: string): boolean {
    return this.cells.has(`${font.id}\u0000${char}`);
  }

  get size(): number {
    return this.cells.size;
  }

  private addPage(): void {
    this.pages.push(new Uint8Array(ATLAS_SIZE * ATLAS_SIZE));
    this.pageVersions.push(1);
  }

  private paint(index: number, font: Font, char: string): void {
    const page = Math.floor(index / PAGE_CELLS);
    while (this.pages.length <= page) this.addPage();
    const alpha = this.rasteriser.rasterise(font, char);
    const sdf = signedDistance(alpha, CELL, CELL, RADIUS);
    const local = index % PAGE_CELLS;
    const cx = (local % CELLS_PER_ROW) * CELL;
    const cy = Math.floor(local / CELLS_PER_ROW) * CELL;
    for (let y = 0; y < CELL; y++) this.pages[page].set(sdf.subarray(y * CELL, (y + 1) * CELL), (cy + y) * ATLAS_SIZE + cx);
    this.pageVersions[page]++;
    this.version++;
  }
}

/**
 * Lays texts out again when fonts arrive (annotation PRD D2: asking a font set never waits, a stand-in is used and the font
 * loads): `relayout` is called once after the changes of one tick. The atlas needs nothing: the loaded font has its own id,
 * so its cells are new ones, and the stand-in's stay for the texts not laid out again yet.
 */
export function relayoutOnFonts(fonts: Pick<FontSet, 'onChange'>, relayout: () => void): () => void {
  let pending = false;
  return fonts.onChange(() => {
    if (pending) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      relayout();
    });
  });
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
