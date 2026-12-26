import { pass, type Pass } from './gl-pass';
import { triangulateFill } from './hatch';
import { ImagePass, type ImagePassOptions } from './image-pass';
import type { ImagePlacement, ImageTileSource } from './image-tiles';
import { sheetQuads, type Sheet } from './layouts';
import { ATLAS_SIZE, CELL, CELL_ORIGIN, CELLS_PER_ROW, type GlyphAtlas } from './glyph-atlas';
import { LAYER_TEXTURE_WIDTH, layerStatePixels, type LayerState } from './layers';
import {
  DEFAULT_DRAWING_SCALE,
  LINE_WEIGHT_CODES,
  lineWidthPx,
  LinetypeTable,
  MAX_LINE_WEIGHT_MM,
  OVERRIDE_CODES,
  ROW_FLOATS,
  type DisplayOverride,
  type LineWeightDisplay,
} from './linetypes';
import { DEFAULT_POINT_SIZE, DOT, type PointSymbol } from './points';
import {
  packSymbolGeometry,
  resolveSymbolDisplay,
  SYMBOL_INSTANCE_BYTES,
  SYMBOL_VERTEX_FLOATS,
  symbolAngle,
  symbolExtent,
  symbolWorldPerMm,
  type PackedSymbolInstances,
  type SymbolDisplayOverride,
  type SymbolGeometry,
  type SymbolStyle,
} from './symbols';
import { boxTouchesView, viewMatrix, viewRotation } from './view-math';
import { ARC_FLOATS, GLYPH_FLOATS, HATCH_FLOATS, POINT_FLOATS, PRIMITIVE_BYTES, SEGMENT_FLOATS, type Scene, type Tile } from './scene';
import { ARC_FS, ARC_VS, CLIP_FS, CLIP_VS, FLAT_FS, GLYPH_FS, GLYPH_VS, HATCH_FS, HATCH_VS, IMPOSTOR_FS, IMPOSTOR_VS, POINT_FS, POINT_VS, RASTER_FS, SEGMENT_FS, SEGMENT_VS, SYMBOL_FS, SYMBOL_VS } from './shaders';

/**
 * What the view shows: its centre in drawing metres (Float64), the metres per device pixel, and its rotation
 * (radians; the world direction at that angle points to the screen's right, so Plan view of a coordinate system at
 * angle α is `rotation: α`; absent is 0; styles PRD D9, `view-math.ts`). `mirror` shows it as seen from behind: left
 * and right change places on the screen, after the turn (a circuit board seen from below, docs/mercator_pcb_quality_PRD.md Q-D24).
 */
export interface View {
  x: number;
  y: number;
  pixel: number;
  rotation?: number;
  mirror?: boolean;
}

/**
 * What the renderer draws on: a page's canvas, or an OffscreenCanvas in a worker (D33's rasters). Named by what it
 * needs, so the package also compiles for a worker, which has no HTMLCanvasElement.
 */
export interface RenderCanvas {
  width: number;
  height: number;
  getContext(contextId: 'webgl2', options?: WebGLContextAttributes): WebGL2RenderingContext | null;
}

export interface RendererOptions {
  background?: 'dark' | 'light';
  /** Line width in device pixels: every line's, or with weights shown, the thinnest one's. */
  lineWidth?: number;
  /**
   * How lines show their weights (styles PRD D55): `off` by default, every line `lineWidth` wide, as rasters and the
   * lab draw them. The editor's view shows them as its user chose (`setLineWeights`).
   */
  lineWeights?: LineWeightDisplay;
  /**
   * A point symbol's size in device pixels: 0.25rem on a page (`pointSizeInPixels`, D16), `DEFAULT_POINT_SIZE` when
   * unset, as a raster is drawn.
   */
  pointSize?: number;
  /** Device pixels per CSS pixel: a fixed-size symbol is millimetres at 96 dpi on screen (D31). Default 1. */
  devicePixelRatio?: number;
  /** Linetype scale: metres per linetype unit. */
  linetypeScale?: number;
  /** The drawing's scale `1:n` (styles PRD D29): print-size dashes and patterns are millimetres times n over 1000 metres. */
  drawingScale?: number;
  /** The view-wide override of each print-size item's display mode (D30): 'item', the default, leaves them. */
  displayMode?: DisplayOverride;
  /**
   * A stored raster's colour image (D33): the frame keeps an alpha channel and clears to transparent, so what is read
   * back is the drawing's colour, premultiplied, with its coverage.
   */
  transparent?: boolean;
}

export interface FrameStats {
  tiles: number;
  drawCalls: number;
  instances: number;
  /** The CPU time to cull and submit the frame (the GPU runs after it). */
  cpuMs: number;
  /** Tiles drawn from their overview raster. */
  impostorsDrawn: number;
  /** Overview rasters (re)rendered this frame. */
  impostorsRendered: number;
}

/** A tile's overview raster: its texture covers `width` × `height` pixels of `lod` metres from (x0, y0). */
interface Impostor {
  /** The tile is too large for a raster at this level, and is drawn as vectors. */
  vector: boolean;
  lod: number;
  used: number;
  texture: WebGLTexture;
  x0: number;
  y0: number;
  width: number;
  height: number;
}

/** Tiles are drawn from rasters from one metre per pixel up: a 512 m tile then spans 512 pixels or fewer. */
/** The texture unit of the layer state (§5.21): 0 is the glyph atlas, 1 an image, 2 a raster's layer image. */
const LAYER_STATE_UNIT = 3;
/** The texture unit of the linetype table (D22). */
const DASH_UNIT = 4;

/**
 * The key of the tile set that holds the text of large tiles as vectors (annotation PRD D2, Stage 4): a tile whose tallest text is
 * more than {@link LARGE_TEXT_PIXELS} device pixels high is drawn from this set's tile of the same key, when it has one.
 */
export const TEXT_TWIN_SET = '~text';

/**
 * The text height in device pixels above which the glyph atlas (cells of 64 pixels, a distance field) is not sharp enough: its
 * corners round and its curves facet from about 120 pixels a text height, clearly at 200. A tile with text that tall is drawn
 * from vectors instead (outline fonts as filled shapes, stroke fonts as lines, as AutoCAD draws shape fonts at any size).
 */
export const LARGE_TEXT_PIXELS = 120;

/** The stencil bit a viewport's clip polygon is written on (the vectors' squares use bit 1, a picture's own clip bit 3). */
const CLIP_BIT = 0x2;

/** All of it, the points that lie under everything else (`LayerState.under`), or what is over them. */
type DrawnPart = 'all' | 'under' | 'over';
/** As the shaders have them in `u_part`. */
const PART_CODES: Record<DrawnPart, number> = { all: 0, under: 1, over: 2 };

const IMPOSTOR_PIXEL = 1;
/**
 * The rasters rendered in one frame, in instances drawn: the GPU does that work after the calls return, so a CPU clock
 * would let a frame queue far more than it can draw in time.
 */
const IMPOSTOR_BUDGET_INSTANCES = 80_000;
const IMPOSTOR_BUDGET_BYTES = 96 * 1024 * 1024;
const MAX_IMPOSTOR_SIZE = 2048;
/** How many levels up and down a tile without a raster at this level looks for one to stand in. */
const IMPOSTOR_FALLBACK_LEVELS = 6;

function impostorKey(t: GpuTile, lod: number): string {
  return `${t.tile.key}@${lod}`;
}

function distanceToView(t: GpuTile, x: number, y: number): number {
  const b = t.tile.bounds;
  return Math.hypot((b[0] + b[2]) / 2 - x, (b[1] + b[3]) / 2 - y);
}

export interface GpuInfo {
  vendor: string;
  renderer: string;
  /** Bytes of vertex, index and texture data the renderer has handed the GPU. */
  gpuBytes: number;
  maxTextureSize: number;
}

/**
 * What the renderer reads of a glyph atlas: a worker's atlas mirrored on the page (D33, §5.17) serves as well as the
 * atlas itself.
 */
export type GlyphPixels = Pick<GlyphAtlas, 'pixels' | 'version' | 'capPx'> & {
  /** All pages, the texture array's layers; absent for an atlas of one page, `pixels`. */
  readonly pages?: readonly Uint8Array[];
  /** Per page, a number that moves when the page changes; absent, `version` stands for the one page. */
  readonly pageVersions?: readonly number[];
};

/**
 * A frame of a tiled view (D33, PRD §5.17): squares drawn from stored rasters, and squares drawn from the vectors of
 * the tile sets named, which show only inside those squares.
 */
export interface TiledFrame {
  /**
   * The raster tiles: the raster's key (`setRaster`), its square in drawing units, and the part of the raster the square
   * shows, from 0 to 1 with y up (the whole raster when left out; a part when an ancestor's stands in).
   */
  rasters: readonly { key: string; square: readonly [number, number, number, number]; crop?: readonly [number, number, number, number] }[];
  /** The vector tiles' squares, and the tile sets (`setTileSet`) drawn in them. */
  vectors: { squares: readonly (readonly [number, number, number, number])[]; sets: readonly string[] };
  /**
   * Tile sets drawn last, everywhere, over the rasters too: the edit layer (PRD §5.33), which no raster holds yet.
   */
  overlay?: readonly string[];
  /**
   * Tile sets drawn first, everywhere, under the vectors and over the pictures: a PCB board's pour fills, which lie under its
   * tracks (docs/mercator_pcb_followups_PRD.md D20).
   */
  underlay?: readonly string[];
  /** The pictures (images, underlay pages) of this frame, drawn under the vectors in the order of their `order` (D17, D26). */
  images?: readonly ImagePlacement[];
  /** What lies under a faded picture, which fades towards it: `'light'` on a layout's white sheet. The default is the renderer's own. */
  background?: 'dark' | 'light';
}

/**
 * One pass of a frame drawn in passes (§5.23): a layout's viewport, or its paper space over them. Its view is for the
 * whole canvas, and only its scissor (device pixels, from the bottom left) is drawn; nothing is cleared but the stencil.
 */
export interface TiledPass {
  view: View;
  scissor: readonly [x: number, y: number, width: number, height: number];
  /**
   * A clip that is not the scissor's rectangle (a viewport's boundary, annotation PRD D9): flat x, y pairs in device pixels
   * from the bottom left. Rasters, pictures and vectors show only inside it.
   */
  clip?: readonly number[];
  /**
   * A colour the pass clears its scissor to before it draws (annotation PRD D47): a sheet's view drawn over another view that
   * AROUND draws whole shows only its own model. Without it the pass draws over what is there.
   */
  clear?: readonly [number, number, number];
  /**
   * The print scale of what this pass draws (print spaces round): the units of its space in one metre of paper, which the display mode of
   * print-size dashes, hatches and weights turns millimetres on paper into. A sheet's own pass gives `1000 / mmPerUnit`; without it the pass
   * uses the model's (`setSizing`), which is right for a drawing's own space and for the views of a sheet (they draw the model).
   */
  printScale?: number;
}

interface Batch {
  vao: WebGLVertexArrayObject;
  count: number;
}

/** GPU buffers uploaded together, released together: the scene's, or one tile set's. */
interface GpuAccount {
  buffers: WebGLBuffer[];
  bytes: number;
}

interface TileSet {
  tiles: GpuTile[];
  account: GpuAccount;
}

/** A symbol on the GPU (styles PRD D31): its geometry, and its instances when it has some. */
interface GpuSymbol {
  vao: WebGLVertexArrayObject;
  geometryBuffer: WebGLBuffer;
  instanceBuffer: WebGLBuffer;
  fillVertices: number;
  lineVertices: number;
  extentMm: number;
  style: SymbolStyle;
  /** The instances' origin, in Float64, and how many there are. */
  origin: readonly [number, number];
  count: number;
  bytes: number;
}

interface RasterTexture {
  texture: WebGLTexture;
  /** Its layer image (§5.21), when given: without one, the raster shows as drawn. */
  layer: WebGLTexture | null;
  bytes: number;
}

interface GpuTile {
  tile: Pick<Tile, 'key' | 'bounds' | 'ox' | 'oy' | 'maxTextHeight'>;
  segments?: Batch;
  /** One batch per radius class; its largest radius sets how many steps its strips need at the current zoom. */
  arcs: (Batch & { maxRadius: number })[];
  points?: Batch;
  glyphs?: Batch;
  hatch?: Batch;
}

/** A selected symbol's colour, as GL colour: the viewer's selection blue. */
const SELECTION_COLOR = [0.2, 0.6, 1] as const;

/** The background a frame clears to, per theme, as GL colour (0 to 1). */
export const BACKGROUND = {
  dark: [0.118, 0.118, 0.118],
  light: [1, 1, 1],
} as const;

/**
 * What lies around a layout's white sheet (annotation PRD D9): a grey, as AutoCAD shows it. What is drawn there is drawn for
 * paper, so a colour 7 off the sheet is black, as on it; on the model's dark background it could not be seen.
 */
export const SHEET_SURROUND = [0.5, 0.5, 0.5] as const;

/**
 * Mercator's WebGL2 renderer (S1, D10, D16). The scene's tiles hold Float32 offsets from Float64 tile origins; each
 * frame sets `u_origin` to the tile origin minus the view centre, subtracted in Float64 here, so the GPU never sees a
 * Lambert magnitude and a millimetre stays a millimetre at x = 250,000. Lines, arcs, points and glyphs are instanced
 * quads with their own anti-aliasing; hatches are earcut's triangles.
 */
export class Renderer {
  readonly gl: WebGL2RenderingContext;
  private readonly segmentPass: Pass;
  private readonly arcPass: Pass;
  private readonly pointPass: Pass;
  private readonly glyphPass: Pass;
  private readonly hatchPass: Pass;
  private readonly symbolPass: Pass;
  private readonly symbols = new Map<string, GpuSymbol>();
  private symbolBytes = 0;
  private symbolOverride: SymbolDisplayOverride = 'item';
  private atlasTexture: WebGLTexture;
  /** The layers the atlas texture has, and the version of each page it holds. */
  private atlasLayers = 0;
  private atlasPageVersions: number[] = [];
  private readonly sceneAccount: GpuAccount = { buffers: [], bytes: 0 };
  /** Where `buffer` records what it uploads: the scene's account, or a tile set's while it is uploaded. */
  private account = this.sceneAccount;
  private pointSymbol: PointSymbol = DOT;
  private tiles: GpuTile[] = [];
  private scene?: Scene;
  /** The dash patterns: the scene's, or the document's that a tiled view's sets were built from. */
  private linetypes: { readonly data: Float32Array } = new LinetypeTable();
  /** The linetypes as a data texture (D22): a row each, uploaded when the table changes. */
  private dashTexture: WebGLTexture | null = null;
  /** `setSizing`'s: they win over the options', which are the renderer's first. */
  private drawingScale?: number;
  /** The print scale a tiled pass gave for itself (`TiledPass.printScale`); null for the model's. */
  private passPrintScale: number | null = null;
  private displayMode?: DisplayOverride;
  private lineWeights?: LineWeightDisplay;
  private readonly sets = new Map<string, TileSet>();
  private setBytes = 0;
  private readonly rasters = new Map<string, RasterTexture>();
  private rasterBytes = 0;
  private view: View = { x: 0, y: 0, pixel: 1 };
  private atlasBytes = 0;
  private atlasVersion = 0;
  private readonly impostorPass: Pass;
  private readonly rasterPass: Pass;
  private readonly sheetPass: Pass;
  private readonly clipPass: Pass;
  private clipBuffer: WebGLBuffer | null = null;
  /** Images and underlay pages (D17, D26): made by `setImages`. */
  private images: ImagePass | undefined;
  private readonly framebuffer: WebGLFramebuffer;
  private readonly emptyVao: WebGLVertexArrayObject;
  private readonly impostors = new Map<string, Impostor>();
  private impostorBytes = 0;
  private frame = 0;
  /** Which passes draw: the bench turns them off one at a time to see what each costs. */
  readonly passes = { hatch: true, segment: true, arc: true, point: true, glyph: true };
  /** Whether the overview draws tiles from their rasters (on by default; the bench compares both). */
  impostorsEnabled = true;
  /**
   * The layer pass of a stored raster (D33, PRD §5.16): the scene was built with `colours: 'layer'`, so each colour is a
   * layer's id. The frame clears to black (no layer), draws with hard edges and no blending, so each pixel keeps the
   * topmost primitive's id whole.
   */
  layerPass = false;
  /**
   * Whether the layer state (`setLayers`, §5.21) hides and recolours what is drawn. A raster's colour pass turns it off:
   * it draws the hidden layers on purpose, under the shown ones.
   */
  applyLayers = true;
  private layerTexture: WebGLTexture | null = null;
  /** A layer's points lie under everything else (`LayerState.under`). */
  private under = false;
  private size: readonly [number, number] | null = null;

  constructor(
    readonly canvas: RenderCanvas,
    private readonly atlas: GlyphPixels,
    private readonly options: RendererOptions = {},
  ) {
    const gl = canvas.getContext('webgl2', {
      alpha: options.transparent ?? false,
      antialias: false,
      depth: false,
      // A tiled view masks its vectors to their squares (§5.17).
      stencil: true,
      premultipliedAlpha: true,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 is not available.');
    this.gl = gl;
    this.segmentPass = pass(gl, SEGMENT_VS, SEGMENT_FS);
    this.arcPass = pass(gl, ARC_VS, ARC_FS);
    this.pointPass = pass(gl, POINT_VS, POINT_FS);
    this.glyphPass = pass(gl, GLYPH_VS, GLYPH_FS);
    this.hatchPass = pass(gl, HATCH_VS, HATCH_FS);
    this.symbolPass = pass(gl, SYMBOL_VS, SYMBOL_FS);
    this.impostorPass = pass(gl, IMPOSTOR_VS, IMPOSTOR_FS);
    this.rasterPass = pass(gl, IMPOSTOR_VS, RASTER_FS);
    this.sheetPass = pass(gl, IMPOSTOR_VS, FLAT_FS);
    this.clipPass = pass(gl, CLIP_VS, CLIP_FS);
    this.framebuffer = gl.createFramebuffer()!;
    this.emptyVao = gl.createVertexArray()!;
    this.atlasTexture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.atlasTexture);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    // The built-in linetypes, until a scene or a tiled view brings its own.
    this.setLinetypes(this.linetypes);
  }

  /** Uploads a scene's tiles, replacing the previous scene. */
  setScene(scene: Scene): void {
    this.releaseTiles();
    this.scene = scene;
    this.setLinetypes(scene.linetypes);
    this.pointSymbol = scene.pointSymbol;
    this.setLayers(scene.layers);
    this.tiles = scene.tiles.map((tile) => this.upload(tile));
  }

  /**
   * The layer state (§5.21): each layer's colour and whether it is shown, off or frozen, by the index primitives and
   * raster pixels carry. One small upload: a toggle redraws at once, at any size.
   */
  setLayers(states: readonly LayerState[]): void {
    const gl = this.gl;
    const pixels = layerStatePixels(states);
    this.under = states.some((state) => state.under === true);
    this.layerTexture ??= gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.layerTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, LAYER_TEXTURE_WIDTH, pixels.length / 4 / LAYER_TEXTURE_WIDTH, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    // Texels are read by index (texelFetch), never filtered.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    // The overview's impostors were drawn under the old state.
    for (const key of [...this.impostors.keys()]) this.releaseImpostor(key);
  }

  /** The drawing's point symbol (`Scene.pointSymbol`), for a tiled view whose sets come without their scene. */
  setPointSymbol(symbol: PointSymbol): void {
    this.pointSymbol = symbol;
  }

  /** A point symbol's size in device pixels. */
  private get pointSize(): number {
    return this.options.pointSize ?? DEFAULT_POINT_SIZE;
  }

  /** The dash patterns a tiled view's sets were built with: the document's (`DrawContext.linetypes`), or its data. */
  setLinetypes(linetypes: { readonly data: Float32Array }): void {
    const gl = this.gl;
    this.linetypes = linetypes;
    // One RGBA32F texel row per four floats: a linetype is `ROW_FLOATS / 4` texels wide, so row r starts at texel (0, r).
    const texels = ROW_FLOATS / 4;
    this.dashTexture ??= gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0 + DASH_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, this.dashTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, texels, linetypes.data.length / ROW_FLOATS, 0, gl.RGBA, gl.FLOAT, linetypes.data);
    // Rows are read by index (texelFetch), never filtered; float textures cannot be.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.activeTexture(gl.TEXTURE0);
    // The overview's impostors were drawn with the old patterns.
    for (const key of [...this.impostors.keys()]) this.releaseImpostor(key);
  }

  /**
   * The drawing's scale `1:n` and the view-wide display mode of print-size dashes and patterns (styles PRD D29–D31).
   * Both change what is drawn at every zoom, so the overview's impostors go.
   */
  setSizing(scale: number, mode: DisplayOverride): void {
    this.drawingScale = scale;
    this.displayMode = mode;
    for (const key of [...this.impostors.keys()]) this.releaseImpostor(key);
  }

  /** Uploads one set of tiles under a key (a cell's scene, §5.17), replacing what the key held. */
  setTileSet(key: string, tiles: readonly Tile[]): void {
    this.deleteTileSet(key);
    const account: GpuAccount = { buffers: [], bytes: 0 };
    this.account = account;
    try {
      this.sets.set(key, { tiles: tiles.map((tile) => this.upload(tile)), account });
    } finally {
      this.account = this.sceneAccount;
    }
    this.setBytes += account.bytes;
  }

  deleteTileSet(key: string): void {
    const set = this.sets.get(key);
    if (set === undefined) return;
    this.setBytes -= set.account.bytes;
    this.release(set.tiles, set.account);
    this.sets.delete(key);
  }

  hasTileSet(key: string): boolean {
    return this.sets.has(key);
  }

  /** The vertex bytes of a set, what it holds on the GPU; 0 when the key holds none. */
  tileSetBytes(key: string): number {
    return this.sets.get(key)?.account.bytes ?? 0;
  }

  /**
   * Uploads a stored raster's colour image under a key (§5.17). The image is premultiplied, rows from the top, as
   * `createImageBitmap(blob, { premultiplyAlpha: 'premultiply' })` gives it. No mipmaps: a view draws a raster at one to
   * two screen pixels per raster pixel, so only a view above the top node shrinks one, and the drawing is small there.
   */
  setRaster(key: string, image: TexImageSource & { width: number; height: number }, layer?: TexImageSource & { width: number; height: number }): void {
    this.deleteRaster(key);
    const gl = this.gl;
    const texture = this.rasterTexture(image, gl.LINEAR);
    // The layer image's ids are read whole: never filtered, never blended (§5.21).
    const layerTexture = layer === undefined ? null : this.rasterTexture(layer, gl.NEAREST);
    const bytes = image.width * image.height * 4 + (layer === undefined ? 0 : layer.width * layer.height * 4);
    this.rasters.set(key, { texture, layer: layerTexture, bytes });
    this.rasterBytes += bytes;
  }

  private rasterTexture(image: TexImageSource, filter: number): WebGLTexture {
    const gl = this.gl;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  /** The bytes of a raster's texture; 0 when the key holds none. */
  rasterBytesOf(key: string): number {
    return this.rasters.get(key)?.bytes ?? 0;
  }

  deleteRaster(key: string): void {
    const raster = this.rasters.get(key);
    if (raster === undefined) return;
    this.gl.deleteTexture(raster.texture);
    if (raster.layer !== null) this.gl.deleteTexture(raster.layer);
    this.rasterBytes -= raster.bytes;
    this.rasters.delete(key);
  }

  hasRaster(key: string): boolean {
    return this.rasters.has(key);
  }

  /**
   * Draws a tiled view's frame (D33, PRD §5.17) at the current view. The vector squares are marked in the stencil, so
   * the sets' vectors show only there and never over a raster that already holds them; then the rasters are drawn.
   */
  renderTiles(frame: TiledFrame, pass?: TiledPass): FrameStats {
    const started = performance.now();
    const gl = this.gl;
    const view = pass?.view ?? this.view;
    this.passPrintScale = pass?.printScale ?? null;
    const { x, y } = view;
    const [width, height] = this.drawnSize();
    const stats: FrameStats = { tiles: 0, drawCalls: 0, instances: 0, cpuMs: 0, impostorsDrawn: 0, impostorsRendered: 0 };
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.clearStencil(0);
    if (pass === undefined) {
      this.clearFrame();
    } else {
      // A pass draws over what is there, within its scissor, on a stencil of its own (§5.23).
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(pass.scissor[0], pass.scissor[1], pass.scissor[2], pass.scissor[3]);
      if (pass.clear === undefined) gl.clear(gl.STENCIL_BUFFER_BIT);
      else {
        // The scissor holds the clear to the pass's rectangle.
        gl.clearColor(pass.clear[0], pass.clear[1], pass.clear[2], 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      }
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    // A viewport whose boundary is not its rectangle (D9): the boundary on the stencil's bit 2, which what is drawn below
    // tests, with the vectors' own squares on bit 1.
    const clipped = pass?.clip !== undefined && pass.clip.length >= 6;
    if (clipped) this.stencilPolygon(pass!.clip!, width, height);
    const background = BACKGROUND[frame.background ?? this.options.background ?? 'dark'];
    const { squares, sets } = frame.vectors;
    // The points of a strip go first, under the pictures (3D views PRD D45). A square's own stencil isn't needed: a raster has the same points.
    if (this.under) {
      if (clipped) {
        gl.enable(gl.STENCIL_TEST);
        gl.stencilMask(0);
        gl.stencilFunc(gl.EQUAL, CLIP_BIT, CLIP_BIT);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      }
      const first = squares.length > 0 ? this.visibleTiles(sets, view, width, height) : [];
      if (first.length > 0) this.drawTiles(first, view, width, height, stats, 'under');
      this.drawRasters(frame, view, width, height, stats, false, 'under');
      if (clipped) {
        gl.stencilMask(0xff);
        gl.disable(gl.STENCIL_TEST);
      }
    }
    // The pictures go under everything else in the pass, in the order of their entities (D17, D26).
    if (frame.images !== undefined && frame.images.length > 0 && this.images !== undefined) {
      this.images.draw(view, width, height, background, frame.images, clipped ? CLIP_BIT : 0);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
    // What lies under the vectors, with no stencil, as the edit layer lies over them (followups PRD D20).
    if (frame.underlay !== undefined && frame.underlay.length > 0) {
      const under = this.visibleTiles(frame.underlay, view, width, height);
      stats.tiles += under.length;
      if (under.length > 0) this.drawTiles(under, view, width, height, stats);
    }

    const p = this.impostorPass;
    const quad = (square: readonly number[], crop: readonly number[]): void => {
      gl.uniform2f(p.uniform('u_origin'), square[0] - x, square[1] - y);
      gl.uniform2f(p.uniform('u_size'), square[2] - square[0], square[3] - square[1]);
      gl.uniform4f(p.uniform('u_crop'), crop[0], crop[1], crop[2], crop[3]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      stats.drawCalls++;
    };
    const quads = (): void => {
      gl.useProgram(p.program);
      gl.uniformMatrix2fv(p.uniform('u_view'), false, viewMatrix(view, width, height));
      gl.uniform1i(p.uniform('u_image'), 1);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindVertexArray(this.emptyVao);
    };

    if (squares.length > 0 && sets.length > 0) {
      gl.enable(gl.STENCIL_TEST);
      if (clipped) {
        // The squares count only inside the clip: bit 1 is written where bit 2 is set, bit 2 itself stays.
        gl.stencilMask(0x1);
        gl.stencilFunc(gl.EQUAL, 3, CLIP_BIT);
      } else {
        gl.stencilFunc(gl.ALWAYS, 1, 0xff);
      }
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
      gl.colorMask(false, false, false, false);
      quads();
      for (const square of squares) quad(square, [0, 0, 1, 1]);
      gl.activeTexture(gl.TEXTURE0);
      gl.colorMask(true, true, true, true);
      gl.stencilMask(0xff);
      gl.stencilFunc(gl.EQUAL, clipped ? 3 : 1, clipped ? 3 : 0xff);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      const visible = this.visibleTiles(sets, view, width, height);
      stats.tiles += visible.length;
      if (visible.length > 0) this.drawTiles(visible, view, width, height, stats, this.under ? 'over' : 'all');
      gl.disable(gl.STENCIL_TEST);
    }

    this.drawRasters(frame, view, width, height, stats, clipped, this.under ? 'over' : 'all');

    // The edit layer over everything, with no stencil: a raster drawn before the edit does not hold it (§5.33).
    if (frame.overlay !== undefined && frame.overlay.length > 0) {
      const visible = this.visibleTiles(frame.overlay, view, width, height);
      stats.tiles += visible.length;
      if (visible.length > 0) this.drawTiles(visible, view, width, height, stats);
    }
    // The symbols belong to the model's view, not to a layout's viewports (§5.23).
    if (pass === undefined) this.drawSymbols(width, height, stats);
    gl.bindVertexArray(null);
    gl.disable(gl.SCISSOR_TEST);
    stats.cpuMs = performance.now() - started;
    return stats;
  }

  /**
   * Sets the pictures' source (annotation PRD D17, D26, D27): the bitmaps of tiles of 512 pixels, asked for as a view needs
   * them, in textures held within `options.budget`. Replaces an earlier source and drops its textures.
   */
  setImages(source: ImageTileSource, options?: ImagePassOptions): void {
    this.images?.dispose();
    this.images = new ImagePass(this.gl, source, options);
  }

  /** The pictures `render` draws under the scene's tiles; a tiled frame brings its own (`TiledFrame.images`). */
  setImagePlacements(placements: readonly ImagePlacement[]): void {
    this.images?.setPlacements(placements);
  }

  /** Forgets a picture's textures, when its file changed or it went. */
  forgetImage(imageId: string): void {
    this.images?.forget(imageId);
  }

  /** The bytes of picture tiles on the GPU, and the tiles still on their way. */
  imageStats(): { bytes: number; pending: number } {
    return { bytes: this.images?.textureBytes ?? 0, pending: this.images?.pending ?? 0 };
  }

  /**
   * Draws a layout's paper sheet (annotation PRD D9): the shadow, the white sheet and the printable area's edge, in paper
   * units, through a paper view. Call it after `clearFrame` and before the viewports' passes, so they draw over it. `framed`
   * (annotation PRD D47, AROUND) draws only the page's edges, for a white screen: after the passes, so the edge stays on top.
   */
  drawSheet(sheet: Sheet, view: View, framed = false): void {
    const gl = this.gl;
    const [width, height] = this.drawnSize();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const p = this.sheetPass;
    gl.useProgram(p.program);
    gl.uniformMatrix2fv(p.uniform('u_view'), false, viewMatrix(view, width, height));
    gl.uniform4f(p.uniform('u_crop'), 0, 0, 1, 1);
    gl.bindVertexArray(this.emptyVao);
    for (const [x0, y0, x1, y1, r, g, b, a] of sheetQuads(sheet, view.pixel * 1.5, framed)) {
      gl.uniform2f(p.uniform('u_origin'), x0 - view.x, y0 - view.y);
      gl.uniform2f(p.uniform('u_size'), x1 - x0, y1 - y0);
      // Premultiplied, as everything drawn here.
      gl.uniform4f(p.uniform('u_flat'), r * a, g * a, b * a, a);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.bindVertexArray(null);
  }

  /** A polygon's triangles on the stencil's bit 2, in device pixels from the bottom left (a viewport's clip). */
  private stencilPolygon(clip: readonly number[], width: number, height: number): void {
    const gl = this.gl;
    const { coords, triangles } = triangulateFill([clip], [0, 0]);
    const vertices = new Float32Array(triangles.length * 2);
    triangles.forEach((t, i) => {
      vertices[i * 2] = coords[t * 2];
      vertices[i * 2 + 1] = coords[t * 2 + 1];
    });
    this.clipBuffer ??= gl.createBuffer()!;
    gl.enable(gl.STENCIL_TEST);
    gl.stencilMask(CLIP_BIT);
    gl.stencilFunc(gl.ALWAYS, CLIP_BIT, CLIP_BIT);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    gl.colorMask(false, false, false, false);
    gl.useProgram(this.clipPass.program);
    // Device pixels from the bottom left to clip space.
    gl.uniformMatrix2fv(this.clipPass.uniform('u_view'), false, new Float32Array([2 / width, 0, 0, 2 / height]));
    gl.uniform2f(this.clipPass.uniform('u_origin'), -width / 2, -height / 2);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.clipBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, triangles.length);
    gl.colorMask(true, true, true, true);
    gl.stencilMask(0xff);
    gl.disable(gl.STENCIL_TEST);
  }

  /**
   * Clears the canvas to the background, for a frame drawn in passes (§5.23). All of it: a clear does not look at the
   * viewport, which stays the one of the view being drawn (`setSize`). A layout's frame gives `SHEET_SURROUND`.
   */
  clearFrame(background: readonly [number, number, number] = BACKGROUND[this.options.background ?? 'dark']): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (this.options.transparent) gl.clearColor(0, 0, 0, 0);
    else gl.clearColor(background[0], background[1], background[2], 1);
    gl.clearStencil(0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
  }

  /**
   * The size of the view `renderTiles` draws, in device pixels, from the canvas's bottom left (§5.56): several views share
   * one canvas, as large as the largest of them, and each is copied from there. Null: the whole canvas.
   */
  setSize(size: readonly [number, number] | null): void {
    this.size = size;
  }

  private drawnSize(): readonly [number, number] {
    return this.size ?? [this.gl.drawingBufferWidth, this.gl.drawingBufferHeight];
  }

  setView(view: View): void {
    this.view = { ...view };
  }

  getView(): View {
    return { ...this.view };
  }

  /**
   * Turns the view about its centre (styles PRD D9): the world direction at `angle` radians points to the screen's right,
   * so Plan view of a coordinate system at angle α is `setViewRotation(α)`. Zero is the unturned view.
   */
  setViewRotation(angle: number): void {
    const { rotation: _, ...view } = this.view;
    this.view = angle === 0 ? view : { ...view, rotation: angle };
  }

  getViewRotation(): number {
    return viewRotation(this.view);
  }

  /** Draws the current scene at the current view into the drawing buffer. */
  render(): FrameStats {
    const started = performance.now();
    const gl = this.gl;
    const { pixel } = this.view;
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    const stats: FrameStats = { tiles: 0, drawCalls: 0, instances: 0, cpuMs: 0, impostorsDrawn: 0, impostorsRendered: 0 };
    const background = BACKGROUND[this.options.background ?? 'dark'];
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    if (this.layerPass) {
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.BLEND);
    } else {
      if (this.options.transparent) gl.clearColor(0, 0, 0, 0);
      else gl.clearColor(background[0], background[1], background[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }

    const margin = (this.widestLine(pixel) + this.pointSize) * pixel;
    const visible = this.tiles.filter((t) => boxTouchesView(this.view, width, height, t.tile.bounds, margin));
    stats.tiles = visible.length;
    const overview = this.impostorsEnabled && pixel >= IMPOSTOR_PIXEL;
    const first = this.under && !overview && visible.length > 0 && this.scene !== undefined;
    if (first) this.drawTiles(visible, this.view, width, height, stats, 'under');
    // The pictures under the scene (D17, D26), for the whole canvas, then the vectors over them.
    if (this.images !== undefined) {
      this.images.draw(this.view, width, height, background);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
    if (visible.length && this.scene) {
      this.frame++;
      if (overview) {
        const vector = this.drawImpostors(visible, stats);
        if (vector.length) this.drawTiles(vector, this.view, width, height, stats);
      } else {
        this.drawTiles(visible, this.view, width, height, stats, first ? 'over' : 'all');
      }
    }
    if (!this.layerPass) this.drawSymbols(width, height, stats);
    gl.bindVertexArray(null);
    stats.cpuMs = performance.now() - started;
    return stats;
  }

  /**
   * The overview (S1): once a tile spans 512 pixels or fewer, it is drawn from a raster of itself, rendered once per
   * zoom level that doubles (its level of detail) and kept, so panning the whole drawing costs one quad per tile. Rasters
   * are rendered within a budget per frame, nearest the centre first. Until a tile has one at this level, its raster at
   * the nearest other level stands in (blurred or sharper for a few frames, like a map's tiles), and a tile with none at
   * all is drawn as vectors. A budget left over renders the ring around the view, which a pan or a zoom out shows next.
   * Returns the tiles to draw as vectors.
   */
  private drawImpostors(visible: GpuTile[], stats: FrameStats): GpuTile[] {
    const gl = this.gl;
    const { x, y, pixel } = this.view;
    const lod = Math.pow(2, Math.floor(Math.log2(pixel)));
    const started = stats.instances;
    const inBudget = (): boolean => stats.instances - started < IMPOSTOR_BUDGET_INSTANCES;
    const vector: GpuTile[] = [];
    const drawn: Impostor[] = [];
    const byDistance = (a: GpuTile, b: GpuTile): number => distanceToView(a, x, y) - distanceToView(b, x, y);
    for (const t of [...visible].sort(byDistance)) {
      let impostor = this.impostors.get(impostorKey(t, lod));
      if (!impostor && inBudget()) impostor = this.renderImpostor(t, lod, stats);
      impostor ??= this.nearestImpostor(t, lod);
      if (!impostor || impostor.vector) vector.push(t);
      else drawn.push(impostor);
      if (impostor) impostor.used = this.frame;
    }
    if (inBudget() && this.impostorBytes < IMPOSTOR_BUDGET_BYTES / 2) {
      // The ring around the view, twice its size, which a pan or a zoom out shows next.
      const ring = this.tiles.filter(
        (t) =>
          boxTouchesView({ ...this.view, pixel: pixel * 2 }, gl.drawingBufferWidth, gl.drawingBufferHeight, t.tile.bounds) &&
          !this.impostors.has(impostorKey(t, lod)),
      );
      for (const t of ring.sort(byDistance)) {
        if (!inBudget()) break;
        this.renderImpostor(t, lod, stats).used = this.frame;
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    const p = this.impostorPass;
    gl.useProgram(p.program);
    gl.uniformMatrix2fv(p.uniform('u_view'), false, viewMatrix(this.view, gl.drawingBufferWidth, gl.drawingBufferHeight));
    gl.uniform1i(p.uniform('u_image'), 1);
    gl.uniform4f(p.uniform('u_crop'), 0, 0, 1, 1);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindVertexArray(this.emptyVao);
    for (const impostor of drawn) {
      gl.bindTexture(gl.TEXTURE_2D, impostor.texture);
      gl.uniform2f(p.uniform('u_origin'), impostor.x0 - x, impostor.y0 - y);
      gl.uniform2f(p.uniform('u_size'), impostor.width * impostor.lod, impostor.height * impostor.lod);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      stats.drawCalls++;
      stats.impostorsDrawn++;
    }
    gl.activeTexture(gl.TEXTURE0);
    this.evictImpostors();
    return vector;
  }

  /**
   * Renders one tile into its raster at `lod` metres per pixel, and keeps it. A tile too large for one at this level (its
   * entities reach far) gets a marker instead, and is drawn as vectors at this zoom.
   */
  private renderImpostor(t: GpuTile, lod: number, stats: FrameStats): Impostor {
    const gl = this.gl;
    const [bx0, by0, bx1, by1] = t.tile.bounds;
    // Room for line widths and point symbols that reach past the entities' own box.
    const pad = (this.widestLine(lod) + this.pointSize) * lod;
    const width = Math.ceil((bx1 - bx0 + 2 * pad) / lod);
    const height = Math.ceil((by1 - by0 + 2 * pad) / lod);
    const key = impostorKey(t, lod);
    if (width > MAX_IMPOSTOR_SIZE || height > MAX_IMPOSTOR_SIZE) {
      const marker: Impostor = { vector: true, lod, used: this.frame, texture: null!, x0: 0, y0: 0, width: 0, height: 0 };
      this.impostors.set(key, marker);
      return marker;
    }
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const impostor: Impostor = { vector: false, lod, used: this.frame, texture, x0: bx0 - pad, y0: by0 - pad, width, height };
    this.impostors.set(key, impostor);
    this.impostorBytes += width * height * 4;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    // A raster is always drawn unturned and as from above: the quad that shows it is turned and mirrored with the view.
    this.drawTiles([t], { x: impostor.x0 + (width * lod) / 2, y: impostor.y0 + (height * lod) / 2, pixel: lod }, width, height, stats);
    stats.impostorsRendered++;
    return impostor;
  }

  /** The tile's raster at the level nearest `lod` (the sharper one first on a tie), to stand in until it has its own. */
  private nearestImpostor(t: GpuTile, lod: number): Impostor | undefined {
    for (let k = 1; k <= IMPOSTOR_FALLBACK_LEVELS; k++) {
      for (const level of [lod / 2 ** k, lod * 2 ** k]) {
        const impostor = this.impostors.get(impostorKey(t, level));
        if (impostor && !impostor.vector) return impostor;
      }
    }
    return undefined;
  }

  private releaseImpostor(key: string): void {
    const impostor = this.impostors.get(key);
    if (!impostor) return;
    if (!impostor.vector) {
      this.gl.deleteTexture(impostor.texture);
      this.impostorBytes -= impostor.width * impostor.height * 4;
    }
    this.impostors.delete(key);
  }

  /** Keeps the rasters within their memory budget, dropping the ones unused longest; this frame's stay. */
  private evictImpostors(): void {
    if (this.impostorBytes <= IMPOSTOR_BUDGET_BYTES) return;
    const old = [...this.impostors.entries()].filter(([, i]) => i.used < this.frame).sort((a, b) => a[1].used - b[1].used);
    for (const [key] of old) {
      if (this.impostorBytes <= IMPOSTOR_BUDGET_BYTES) break;
      this.releaseImpostor(key);
    }
  }

  /** The tiles of these sets that reach into the view, with a margin for the widest line and point. */
  private visibleTiles(sets: readonly string[], view: View, width: number, height: number): GpuTile[] {
    const margin = (this.widestLine(view.pixel) + this.pointSize) * view.pixel;
    const visible: GpuTile[] = [];
    for (const key of sets) {
      for (const t of this.sets.get(key)?.tiles ?? []) {
        if (boxTouchesView(view, width, height, t.tile.bounds, margin)) visible.push(t);
      }
    }
    return visible;
  }

  /**
   * The keys of the tiles, of the given sets (the scene's own for null), that are in view with a text taller than
   * {@link LARGE_TEXT_PIXELS} on screen: the caller builds their vector text (`buildScene` with `vectorText: true`, over the
   * texts of those tiles) and gives it to `setTileSet(TEXT_TWIN_SET, ...)`.
   */
  largeTextTiles(sets: readonly string[] | null = null): string[] {
    const [width, height] = this.drawnSize();
    const list = sets === null ? this.tiles : this.visibleTiles(sets, this.view, width, height);
    return list.filter((t) => t.tile.maxTextHeight / this.view.pixel > LARGE_TEXT_PIXELS).map((t) => t.tile.key);
  }

  /** A large tile that has a vector twin is drawn from the twin, without its atlas glyphs; the twin's tiles join the list. */
  private withTextTwins(visible: GpuTile[], pixel: number): GpuTile[] {
    const twin = this.sets.get(TEXT_TWIN_SET);
    if (twin === undefined || twin.tiles.length === 0) return visible;
    const twins = new Map(twin.tiles.map((t) => [t.tile.key, t]));
    const out: GpuTile[] = [];
    for (const t of visible) {
      const own = t.glyphs && t.tile.maxTextHeight / pixel > LARGE_TEXT_PIXELS ? twins.get(t.tile.key) : undefined;
      if (own === undefined) {
        out.push(t);
      } else {
        out.push({ ...t, glyphs: undefined }, own);
      }
    }
    return out;
  }

  /** Draws the stored rasters of a tiled view's frame; `clipped` holds them to the clip that the stencil has. */
  private drawRasters(frame: TiledFrame, view: View, width: number, height: number, stats: FrameStats, clipped: boolean, part: DrawnPart): void {
    if (frame.rasters.length === 0) return;
    const gl = this.gl;
    const { x, y } = view;
    // The stored rasters' own pass: the impostor's quad, and a fragment shader that applies the layer state (§5.21).
    const r = this.rasterPass;
    const layered = this.applyLayers && this.layerTexture !== null;
    if (clipped) {
      gl.enable(gl.STENCIL_TEST);
      gl.stencilMask(0);
      gl.stencilFunc(gl.EQUAL, CLIP_BIT, CLIP_BIT);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    }
    gl.useProgram(r.program);
    gl.uniformMatrix2fv(r.uniform('u_view'), false, viewMatrix(view, width, height));
    gl.uniform1i(r.uniform('u_image'), 1);
    gl.uniform1i(r.uniform('u_part'), PART_CODES[part]);
    gl.uniform1i(r.uniform('u_rasterLayer'), 2);
    gl.uniform1i(r.uniform('u_layers'), LAYER_STATE_UNIT);
    if (layered) {
      gl.activeTexture(gl.TEXTURE0 + LAYER_STATE_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, this.layerTexture);
    }
    gl.bindVertexArray(this.emptyVao);
    for (const raster of frame.rasters) {
      const texture = this.rasters.get(raster.key);
      if (texture === undefined) continue;
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, texture.texture);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, texture.layer);
      gl.uniform1i(r.uniform('u_layerState'), layered && texture.layer !== null ? 1 : 0);
      gl.uniform1i(r.uniform('u_light'), frame.background === 'light' ? 1 : 0);
      // The image's rows run from the top, so v runs down: y up becomes 1 - v.
      const c = raster.crop ?? [0, 0, 1, 1];
      gl.uniform2f(r.uniform('u_origin'), raster.square[0] - x, raster.square[1] - y);
      gl.uniform2f(r.uniform('u_size'), raster.square[2] - raster.square[0], raster.square[3] - raster.square[1]);
      gl.uniform4f(r.uniform('u_crop'), c[0], 1 - c[1], c[2], 1 - c[3]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      stats.drawCalls++;
      stats.impostorsDrawn++;
    }
    gl.activeTexture(gl.TEXTURE0);
    if (clipped) {
      gl.stencilMask(0xff);
      gl.disable(gl.STENCIL_TEST);
    }
  }

  /**
   * Draws tiles as vectors into the bound framebuffer, `width` × `height` pixels, as `seen` shows them (styles PRD D9). `part` is for a caller that
   * draws something between the points that lie under everything else and the rest.
   */
  private drawTiles(visible: GpuTile[], seen: View, width: number, height: number, stats: FrameStats, part: DrawnPart = 'all'): void {
    if (part === 'all' && this.under) {
      this.drawTiles(visible, seen, width, height, stats, 'under');
      part = 'over';
    }
    const passes = part === 'under' ? { hatch: false, segment: false, arc: false, point: this.passes.point, glyph: false } : this.passes;
    const { x, y, pixel } = seen;
    visible = this.withTextTwins(visible, pixel);
    const gl = this.gl;
    const lineWidth = this.options.lineWidth ?? 1;
    // The one matrix every pass transforms with, and a device pixel in clip space for what stays upright on screen.
    const matrix = viewMatrix(seen, width, height);
    // The layer state (§5.21), on its own texture unit: applied unless this is a raster's pass, or there is none.
    const layered = this.applyLayers && !this.layerPass && this.layerTexture !== null;
    if (layered || part !== 'all') {
      gl.activeTexture(gl.TEXTURE0 + LAYER_STATE_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, this.layerTexture);
      gl.activeTexture(gl.TEXTURE0);
    }
    const view = (p: Pass): void => {
      gl.useProgram(p.program);
      gl.uniformMatrix2fv(p.uniform('u_view'), false, matrix);
      gl.uniform2f(p.uniform('u_ndcPixel'), 2 / width, 2 / height);
      gl.uniform1f(p.uniform('u_pixel'), pixel);
      gl.uniform1f(p.uniform('u_width'), lineWidth);
      gl.uniform1f(p.uniform('u_hard'), this.layerPass ? 1 : 0);
      gl.uniform1i(p.uniform('u_layerState'), layered ? 1 : 0);
      gl.uniform1i(p.uniform('u_layers'), LAYER_STATE_UNIT);
    };
    // Print-size patterns (D31): the drawing's scale and the view's display mode, for the dashes and the hatch spacing.
    const sizing = (p: Pass): void => {
      gl.uniform1f(p.uniform('u_printUnit'), this.printScaleNow / 1000);
      gl.uniform1i(p.uniform('u_display'), OVERRIDE_CODES[this.displayMode ?? this.options.displayMode ?? 'item']);
    };
    const dashes = (p: Pass): void => {
      sizing(p);
      gl.uniform1i(p.uniform('u_dash'), DASH_UNIT);
      gl.uniform1f(p.uniform('u_ltscale'), this.options.linetypeScale ?? 1);
      // Each line's own width (styles PRD D55), as the user shows weights.
      gl.uniform1i(p.uniform('u_weights'), LINE_WEIGHT_CODES[this.lineWeightDisplay]);
      gl.uniform1f(p.uniform('u_weightUnit'), this.printScaleNow / 1000);
    };
    // The tile origin minus the view centre, in Float64: the one subtraction that must not happen on the GPU (D10).
    const origin = (p: Pass, t: GpuTile): void => gl.uniform2f(p.uniform('u_origin'), t.tile.ox - x, t.tile.oy - y);

    view(this.hatchPass);
    sizing(this.hatchPass);
    for (const t of passes.hatch ? visible : []) {
      if (!t.hatch) continue;
      origin(this.hatchPass, t);
      gl.bindVertexArray(t.hatch.vao);
      gl.drawElements(gl.TRIANGLES, t.hatch.count, gl.UNSIGNED_INT, 0);
      stats.drawCalls++;
      stats.instances += t.hatch.count / 3;
    }

    view(this.segmentPass);
    dashes(this.segmentPass);
    for (const t of passes.segment ? visible : []) {
      if (!t.segments) continue;
      origin(this.segmentPass, t);
      gl.bindVertexArray(t.segments.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, t.segments.count);
      stats.drawCalls++;
      stats.instances += t.segments.count;
    }

    view(this.arcPass);
    dashes(this.arcPass);
    for (const t of passes.arc ? visible : []) {
      if (!t.arcs.length) continue;
      origin(this.arcPass, t);
      for (const batch of t.arcs) {
        const steps = arcSteps(batch.maxRadius / pixel);
        gl.uniform1i(this.arcPass.uniform('u_steps'), steps);
        gl.bindVertexArray(batch.vao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * (steps + 1), batch.count);
        stats.drawCalls++;
        stats.instances += batch.count;
      }
    }

    view(this.pointPass);
    const symbol = this.pointSymbol;
    gl.uniform1f(this.pointPass.uniform('u_pointSize'), this.pointSize);
    gl.uniform1i(this.pointPass.uniform('u_pointFigure'), symbol.figure);
    gl.uniform1i(this.pointPass.uniform('u_part'), PART_CODES[part]);
    gl.uniform2f(this.pointPass.uniform('u_pointFrame'), symbol.circle ? 1 : 0, symbol.square ? 1 : 0);
    // `$PDMODE` 1 draws nothing.
    const drawsPoints = passes.point && (symbol.figure !== 1 || symbol.circle || symbol.square);
    for (const t of drawsPoints ? visible : []) {
      if (!t.points) continue;
      origin(this.pointPass, t);
      gl.bindVertexArray(t.points.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, t.points.count);
      stats.drawCalls++;
      stats.instances += t.points.count;
    }

    // Text below a pixel high is not drawn at all: a tile whose tallest text is that small skips the pass (S7).
    const texts = passes.glyph ? visible.filter((t) => t.glyphs && t.tile.maxTextHeight >= pixel) : [];
    if (texts.length) {
      view(this.glyphPass);
      this.bindAtlas();
      gl.uniform2f(this.glyphPass.uniform('u_cell'), CELL, CELL);
      gl.uniform2f(this.glyphPass.uniform('u_cellOrigin'), CELL_ORIGIN[0], CELL_ORIGIN[1]);
      gl.uniform1f(this.glyphPass.uniform('u_cap'), this.atlas.capPx);
      gl.uniform2f(this.glyphPass.uniform('u_atlasCells'), CELLS_PER_ROW, CELLS_PER_ROW);
      gl.uniform1i(this.glyphPass.uniform('u_atlas'), 0);
      for (const t of texts) {
        origin(this.glyphPass, t);
        gl.bindVertexArray(t.glyphs!.vao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, t.glyphs!.count);
        stats.drawCalls++;
        stats.instances += t.glyphs!.count;
      }
    }
  }

  /**
   * Sets a print-size symbol's geometry once (styles PRD D31): millimetres around its hotspot at 0, 0. It replaces the
   * symbol of the same id, instances and all; `setSymbolInstances` then places it.
   */
  setSymbol(id: string, geometry: SymbolGeometry, style: SymbolStyle): void {
    const gl = this.gl;
    this.removeSymbol(id);
    const packed = packSymbolGeometry(geometry);
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const geometryBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, geometryBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, packed.vertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, SYMBOL_VERTEX_FLOATS * 4, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, SYMBOL_VERTEX_FLOATS * 4, 16);
    const instanceBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, SYMBOL_INSTANCE_BYTES, 0);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, SYMBOL_INSTANCE_BYTES, 16);
    gl.vertexAttribDivisor(3, 1);
    // The layers (§5.21) and the flags, as integers.
    gl.enableVertexAttribArray(4);
    gl.vertexAttribIPointer(4, 4, gl.UNSIGNED_BYTE, SYMBOL_INSTANCE_BYTES, 20);
    gl.vertexAttribDivisor(4, 1);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribIPointer(5, 4, gl.UNSIGNED_BYTE, SYMBOL_INSTANCE_BYTES, 24);
    gl.vertexAttribDivisor(5, 1);
    gl.bindVertexArray(null);
    const bytes = packed.vertices.byteLength;
    this.symbols.set(id, {
      vao,
      geometryBuffer,
      instanceBuffer,
      fillVertices: packed.fillVertices,
      lineVertices: packed.lineVertices,
      extentMm: symbolExtent(geometry),
      style: { ...style },
      origin: [0, 0],
      count: 0,
      bytes,
    });
    this.symbolBytes += bytes;
  }

  /** Places a symbol (`setSymbol`): its instances, packed by `packSymbolInstances`. One upload, whatever the count. */
  setSymbolInstances(id: string, instances: PackedSymbolInstances): void {
    const symbol = this.symbols.get(id);
    if (symbol === undefined) throw new Error(`No symbol ${id}: set its geometry first.`);
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, symbol.instanceBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, instances.data, gl.DYNAMIC_DRAW);
    const bytes = symbol.bytes - this.instanceBytesOf(symbol) + instances.data.byteLength;
    this.symbolBytes += bytes - symbol.bytes;
    symbol.bytes = bytes;
    symbol.origin = instances.origin;
    symbol.count = instances.count;
  }

  /** Changes how a symbol is sized and turned (a layer's properties, §5.7 of the styles PRD), keeping its instances. */
  setSymbolStyle(id: string, style: SymbolStyle): void {
    const symbol = this.symbols.get(id);
    if (symbol !== undefined) symbol.style = { ...style };
  }

  removeSymbol(id: string): void {
    const symbol = this.symbols.get(id);
    if (symbol === undefined) return;
    this.gl.deleteVertexArray(symbol.vao);
    this.gl.deleteBuffer(symbol.geometryBuffer);
    this.gl.deleteBuffer(symbol.instanceBuffer);
    this.symbolBytes -= symbol.bytes;
    this.symbols.delete(id);
  }

  /**
   * The drawing's scale as the `n` of 1:n (D29): print-size symbols are n ÷ 1000 world units a millimetre. The same
   * scale as `setSizing`'s, which print-size dashes and patterns follow.
   */
  setDrawingScale(n: number): void {
    this.drawingScale = n;
    for (const key of [...this.impostors.keys()]) this.releaseImpostor(key);
  }

  /** How lines show their weights (styles PRD D55): the user's choice, from their settings. */
  setLineWeights(display: LineWeightDisplay): void {
    if (display === this.lineWeightDisplay) return;
    this.lineWeights = display;
    for (const key of [...this.impostors.keys()]) this.releaseImpostor(key);
  }

  private get lineWeightDisplay(): LineWeightDisplay {
    return this.lineWeights ?? this.options.lineWeights ?? 'off';
  }

  /** The print scale of the pass being drawn: a sheet's own, else the model's (print spaces round). */
  private get printScaleNow(): number {
    return this.passPrintScale ?? this.scaleN;
  }

  private get scaleN(): number {
    return this.drawingScale ?? this.options.drawingScale ?? DEFAULT_DRAWING_SCALE;
  }

  /** The widest line in pixels at `pixel` metres a pixel: the margin a tile's box needs for its lines (D55). */
  private widestLine(pixel: number): number {
    return lineWidthPx(this.lineWeightDisplay, MAX_LINE_WEIGHT_MM, this.scaleN, pixel, this.options.lineWidth ?? 1);
  }

  /** The Navigate toggle (D30): one mode for every symbol, or "item" for each symbol's own. */
  setSymbolDisplay(override: SymbolDisplayOverride): void {
    this.symbolOverride = override;
  }

  private instanceBytesOf(symbol: GpuSymbol): number {
    return symbol.count * SYMBOL_INSTANCE_BYTES;
  }

  /**
   * Draws the symbols' instances over the frame (D31): two draw calls a symbol, its filled triangles and its lines,
   * each instanced over all its instances.
   */
  private drawSymbols(width: number, height: number, stats: FrameStats): void {
    const live = [...this.symbols.values()].filter((symbol) => symbol.count > 0);
    if (!live.length || !this.passes.point) return;
    const gl = this.gl;
    const { x, y, pixel } = this.view;
    const rotation = viewRotation(this.view);
    const p = this.symbolPass;
    const layered = this.applyLayers && !this.layerPass && this.layerTexture !== null;
    if (layered) {
      gl.activeTexture(gl.TEXTURE0 + LAYER_STATE_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, this.layerTexture);
      gl.activeTexture(gl.TEXTURE0);
    }
    gl.useProgram(p.program);
    gl.uniformMatrix2fv(p.uniform('u_view'), false, viewMatrix(this.view, width, height));
    gl.uniform2f(p.uniform('u_ndcPixel'), 2 / width, 2 / height);
    gl.uniform1f(p.uniform('u_pixel'), pixel);
    gl.uniform1f(p.uniform('u_width'), this.options.lineWidth ?? 1);
    gl.uniform1f(p.uniform('u_hard'), 0);
    gl.uniform1i(p.uniform('u_layerState'), layered ? 1 : 0);
    gl.uniform1i(p.uniform('u_layers'), LAYER_STATE_UNIT);
    gl.uniform3f(p.uniform('u_selectColor'), SELECTION_COLOR[0], SELECTION_COLOR[1], SELECTION_COLOR[2]);
    const devicePixelRatio = this.options.devicePixelRatio ?? 1;
    for (const symbol of live) {
      const display = resolveSymbolDisplay(symbol.style.display, this.symbolOverride);
      const drawingScale = this.drawingScale ?? this.options.drawingScale ?? DEFAULT_DRAWING_SCALE;
      const worldPerMm = symbolWorldPerMm(display, symbol.extentMm, { drawingScale, pixel, devicePixelRatio });
      gl.uniform1f(p.uniform('u_mmWorld'), worldPerMm);
      gl.uniform1f(p.uniform('u_extentMm'), symbol.extentMm);
      // An own angle is the instance's; otherwise one angle for all of them: upright on screen, or north.
      const own = symbol.style.rotatable && !symbol.style.north;
      gl.uniform1f(p.uniform('u_ownAngle'), own ? 1 : 0);
      gl.uniform1f(p.uniform('u_angle'), symbolAngle(symbol.style, 0, rotation));
      gl.uniform2f(p.uniform('u_origin'), symbol.origin[0] - x, symbol.origin[1] - y);
      gl.bindVertexArray(symbol.vao);
      if (symbol.fillVertices > 0) {
        gl.drawArraysInstanced(gl.TRIANGLES, 0, symbol.fillVertices, symbol.count);
        stats.drawCalls++;
      }
      if (symbol.lineVertices > 0) {
        gl.drawArraysInstanced(gl.TRIANGLES, symbol.fillVertices, symbol.lineVertices, symbol.count);
        stats.drawCalls++;
      }
      stats.instances += symbol.count;
    }
  }

  /** Blocks until the GPU has finished the frame: a one-pixel read cannot return before it has. */
  sync(): void {
    this.gl.readPixels(0, 0, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, new Uint8Array(4));
  }

  /** Reads the whole drawing buffer, RGBA, its rows from the top down as an image holds them (a raster, D33). */
  readFrame(): Uint8Array {
    const gl = this.gl;
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    const bottomUp = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bottomUp);
    const out = new Uint8Array(bottomUp.length);
    const row = width * 4;
    for (let y = 0; y < height; y++) out.set(bottomUp.subarray((height - 1 - y) * row, (height - y) * row), y * row);
    return out;
  }

  /** Reads one row of the drawing buffer (row 0 is the bottom), to measure where lines land. */
  readRow(row: number): Uint8Array {
    const gl = this.gl;
    const out = new Uint8Array(gl.drawingBufferWidth * 4);
    gl.readPixels(0, row, gl.drawingBufferWidth, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return out;
  }

  /** Reads one column of the drawing buffer (row 0 at the bottom). */
  readColumn(column: number): Uint8Array {
    const gl = this.gl;
    const out = new Uint8Array(gl.drawingBufferHeight * 4);
    gl.readPixels(column, 0, 1, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return out;
  }

  info(): GpuInfo {
    const gl = this.gl;
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      vendor: String(debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR)),
      renderer: String(debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)),
      gpuBytes: this.sceneAccount.bytes + this.setBytes + this.rasterBytes + this.atlasBytes + this.impostorBytes + this.symbolBytes,
      maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
    };
  }

  dispose(): void {
    const gl = this.gl;
    this.releaseTiles();
    for (const key of [...this.sets.keys()]) this.deleteTileSet(key);
    for (const key of [...this.rasters.keys()]) this.deleteRaster(key);
    for (const id of [...this.symbols.keys()]) this.removeSymbol(id);
    gl.deleteTexture(this.atlasTexture);
    if (this.dashTexture) gl.deleteTexture(this.dashTexture);
    gl.deleteFramebuffer(this.framebuffer);
    gl.deleteVertexArray(this.emptyVao);
    for (const p of [this.segmentPass, this.arcPass, this.pointPass, this.glyphPass, this.hatchPass, this.impostorPass, this.symbolPass, this.sheetPass, this.clipPass]) gl.deleteProgram(p.program);
    if (this.clipBuffer) gl.deleteBuffer(this.clipBuffer);
    this.images?.dispose();
  }

  private bindAtlas(): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.atlasTexture);
    // The atlas may be shared (a raster's colour and layer renderers): each uploads the version it has not seen.
    if (this.atlas.version !== this.atlasVersion) {
      const pages = this.atlas.pages ?? [this.atlas.pixels];
      const versions = this.atlas.pageVersions ?? [this.atlas.version];
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      if (pages.length > this.atlasLayers) {
        // The texture is immutable storage: it grows by doubling the layers (1, 2, 4 ... 256) and takes every page again.
        let layers = Math.max(1, this.atlasLayers);
        while (layers < pages.length) layers *= 2;
        gl.deleteTexture(this.atlasTexture);
        this.atlasTexture = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.atlasTexture);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R8, ATLAS_SIZE, ATLAS_SIZE, layers);
        this.atlasLayers = layers;
        this.atlasPageVersions = [];
      }
      pages.forEach((page, i) => {
        if (this.atlasPageVersions[i] === versions[i]) return;
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, ATLAS_SIZE, ATLAS_SIZE, 1, gl.RED, gl.UNSIGNED_BYTE, page);
        this.atlasPageVersions[i] = versions[i];
      });
      this.atlasVersion = this.atlas.version;
      this.atlasBytes = this.atlasLayers * ATLAS_SIZE * ATLAS_SIZE;
    }
  }

  private releaseTiles(): void {
    this.release(this.tiles, this.sceneAccount);
    for (const key of [...this.impostors.keys()]) this.releaseImpostor(key);
    this.tiles = [];
  }

  /** Deletes tiles' VAOs and the account's buffers, and empties the account. */
  private release(tiles: readonly GpuTile[], account: GpuAccount): void {
    const gl = this.gl;
    for (const t of tiles) {
      for (const batch of [t.segments, ...t.arcs, t.points, t.glyphs, t.hatch]) if (batch) gl.deleteVertexArray(batch.vao);
    }
    for (const b of account.buffers) gl.deleteBuffer(b);
    account.buffers.length = 0;
    account.bytes = 0;
  }

  private buffer(target: number, data: ArrayBufferView): WebGLBuffer {
    const gl = this.gl;
    const buffer = gl.createBuffer()!;
    gl.bindBuffer(target, buffer);
    gl.bufferData(target, data, gl.STATIC_DRAW);
    this.account.buffers.push(buffer);
    this.account.bytes += data.byteLength;
    return buffer;
  }

  /**
   * VAOs of per-instance attributes over one pair of buffers, one VAO per range of instances (all of them by default).
   * `layout` is [location, components] in the order they sit in a row.
   */
  private instanced(
    floats: Float32Array,
    bytes: Uint8Array,
    stride: number,
    layout: readonly (readonly [number, number])[],
    colorLocation: number,
    ranges: readonly { start: number; count: number }[] = [{ start: 0, count: floats.length / stride }],
  ): Batch[] {
    if (!floats.length) return [];
    const gl = this.gl;
    const floatBuffer = this.buffer(gl.ARRAY_BUFFER, floats);
    const byteBuffer = this.buffer(gl.ARRAY_BUFFER, bytes);
    return ranges.map(({ start, count }) => {
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, floatBuffer);
      let offset = 0;
      for (const [location, size] of layout) {
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride * 4, (start * stride + offset) * 4);
        gl.vertexAttribDivisor(location, 1);
        offset += size;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, byteBuffer);
      gl.enableVertexAttribArray(colorLocation);
      gl.vertexAttribPointer(colorLocation, 4, gl.UNSIGNED_BYTE, true, PRIMITIVE_BYTES, start * PRIMITIVE_BYTES);
      gl.vertexAttribDivisor(colorLocation, 1);
      // The layers (§5.21), as integers, right after the colour.
      gl.enableVertexAttribArray(colorLocation + 1);
      gl.vertexAttribIPointer(colorLocation + 1, 4, gl.UNSIGNED_BYTE, PRIMITIVE_BYTES, start * PRIMITIVE_BYTES + 4);
      gl.vertexAttribDivisor(colorLocation + 1, 1);
      gl.bindVertexArray(null);
      return { vao, count };
    });
  }

  private upload(tile: Tile): GpuTile {
    const gl = this.gl;
    // A segment's and an arc's pen (styles PRD D55) after their geometry, at the location past their colour and layers.
    const arcs = this.instanced(tile.arcs, tile.arcBytes, ARC_FLOATS, [[0, 2], [1, 1], [2, 1], [3, 1], [4, 1], [7, 2]], 5, tile.arcClasses);
    const gpu: GpuTile = {
      // What drawing reads of the tile: not its arrays, which are on the GPU now and go with the caller's tile.
      tile: { key: tile.key, bounds: tile.bounds, ox: tile.ox, oy: tile.oy, maxTextHeight: tile.maxTextHeight },
      segments: this.instanced(tile.segments, tile.segmentBytes, SEGMENT_FLOATS, [[0, 2], [1, 2], [2, 1], [5, 2]], 3)[0],
      arcs: arcs.map((batch, i) => ({ ...batch, maxRadius: tile.arcClasses[i].maxRadius })),
      points: this.instanced(tile.points, tile.pointBytes, POINT_FLOATS, [[0, 2]], 1)[0],
      // A glyph: its place, the linear part of its matrix, its cell; then the colour and the layers at 3 and 4.
      glyphs: this.instanced(tile.glyphs, tile.glyphBytes, GLYPH_FLOATS, [[0, 2], [1, 4], [2, 1]], 3)[0],
    };
    if (tile.hatchIndices.length) {
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      this.buffer(gl.ARRAY_BUFFER, tile.hatchVertices);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, HATCH_FLOATS * 4, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 1, gl.FLOAT, false, HATCH_FLOATS * 4, 8);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 1, gl.FLOAT, false, HATCH_FLOATS * 4, 12);
      this.buffer(gl.ARRAY_BUFFER, tile.hatchSpacing);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 4, 0);
      this.buffer(gl.ARRAY_BUFFER, tile.hatchBytes);
      gl.enableVertexAttribArray(4);
      gl.vertexAttribPointer(4, 4, gl.UNSIGNED_BYTE, true, PRIMITIVE_BYTES, 0);
      gl.enableVertexAttribArray(5);
      gl.vertexAttribIPointer(5, 4, gl.UNSIGNED_BYTE, PRIMITIVE_BYTES, 4);
      this.buffer(gl.ELEMENT_ARRAY_BUFFER, tile.hatchIndices);
      gl.bindVertexArray(null);
      gpu.hatch = { vao, count: tile.hatchIndices.length };
    }
    return gpu;
  }
}

/**
 * Steps for an arc strip whose radius is `radiusPx` pixels: enough that a chord strays at most two pixels from the
 * circle, so the circumscribed strip stays thin. The fragment shader draws the exact circle whatever the count.
 */
export function arcSteps(radiusPx: number): number {
  if (radiusPx <= 2) return MIN_ARC_STEPS;
  const dTheta = 2 * Math.acos(1 - 2 / radiusPx);
  return Math.max(MIN_ARC_STEPS, Math.min(512, Math.ceil((2 * Math.PI) / dTheta)));
}

/** A hexagon: the fewest steps whose circumscribed strip still hugs a circle a few pixels across. */
const MIN_ARC_STEPS = 6;

