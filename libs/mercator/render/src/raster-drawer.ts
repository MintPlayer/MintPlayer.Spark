import type { CadDocument, Entity } from '@mintplayer/mercator-cad';
import type { TextEngine } from '@mintplayer/mercator-text';
import { cellBounds, type CellNode } from './cells';
import { GlyphAtlas } from './glyph-atlas';
import { DEFAULT_POINT_SIZE } from './points';
import { RASTER_SIZE, unpremultiply, type RasterImages } from './rasters';
import { Renderer, type RendererOptions } from './renderer';
import { buildScene, type SceneStats } from './scene';

/**
 * How far past an entity's box a renderer with these options draws, in pixels (§5.16): half a point symbol and half a
 * line, and a pixel of anti-aliasing. The raster plan draws a cell into every square it comes this close to.
 */
export function rasterMargin(options: RendererOptions = {}): number {
  return Math.max(options.pointSize ?? DEFAULT_POINT_SIZE, options.lineWidth ?? 1) / 2 + 1;
}

/** A raster as drawn, with what its colour pass drew: primitives, an INSERT's block's included. */
export interface DrawnRaster extends RasterImages {
  primitives: number;
}

/**
 * Draws rasters (D33, PRD §5.16): one renderer for the colour image, transparent so the coverage is kept, and one for
 * the layer image, with hard edges and no blending. Each on its own 256-pixel offscreen canvas, both from one glyph
 * atlas. Nothing touches the DOM, so it runs in a worker: the import's, or the viewer's after a save.
 */
export class RasterDrawer {
  private readonly atlas = new GlyphAtlas();
  private readonly colour: Renderer;
  private readonly layer: Renderer;

  /** `text`: lays texts out in their real fonts (annotation PRD D2). Wait for its fonts before `setEntities`: a raster is kept. */
  constructor(
    private readonly options: RendererOptions = {},
    private readonly text?: TextEngine,
  ) {
    this.colour = new Renderer(new OffscreenCanvas(RASTER_SIZE, RASTER_SIZE), this.atlas, { ...options, transparent: true });
    this.layer = new Renderer(new OffscreenCanvas(RASTER_SIZE, RASTER_SIZE), this.atlas, { ...options, transparent: false });
    this.layer.layerPass = true;
    // A raster holds the hidden layers too, under the shown ones, so a viewer can show them (§5.21).
    this.colour.applyLayers = false;
    // A raster is drawn from the vectors, never from a tile's impostor.
    this.colour.impostorsEnabled = false;
    this.layer.impostorsEnabled = false;
  }

  /** Builds both scenes from these entities, which the next rasters draw. Returns the colour scene's counts. */
  setEntities(document: CadDocument, entities: Iterable<Entity>): SceneStats {
    const list = [...entities];
    const background = this.options.background;
    // Every layer, the hidden ones first in each pass: where they overlap, a shown layer wins the pixel (§5.21).
    const colour = buildScene(document, { glyphs: this.atlas, text: this.text, background, layers: 'hidden-first' }, list);
    this.colour.setScene(colour);
    this.layer.setScene(buildScene(document, { glyphs: this.atlas, text: this.text, background, colours: 'layer', layers: 'hidden-first' }, list));
    return colour.stats;
  }

  /** The node's square at RASTER_SIZE pixels: both images, rows from the top down. */
  draw(node: CellNode): DrawnRaster {
    const [minX, minY, maxX, maxY] = cellBounds(node);
    const view = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, pixel: (maxX - minX) / RASTER_SIZE };
    this.colour.setView(view);
    const primitives = this.colour.render().instances;
    const colour = this.colour.readFrame();
    this.layer.setView(view);
    this.layer.render();
    return { colour, layer: this.layer.readFrame(), primitives };
  }

  dispose(): void {
    this.colour.dispose();
    this.layer.dispose();
  }
}

/** A raster's two images as files: lossless WebP where the browser writes it, else PNG (both say so in `type`). */
export interface EncodedRaster {
  colour: Blob;
  layer: Blob;
}

/**
 * Encodes rasters through a 2D canvas (§5.16): lossless WebP at quality 1, measured 39 % under PNG and exact. The colour
 * image goes in unpremultiplied, as a canvas and an image file hold it, which premultiplies back to every byte; the
 * layer image is opaque, so it is stored as it is. Decoding is the check, and what a viewer does.
 */
export class RasterEncoder {
  private readonly canvas = new OffscreenCanvas(RASTER_SIZE, RASTER_SIZE);
  private readonly context = this.canvas.getContext('2d', { willReadFrequently: true })!;

  async encode(images: RasterImages): Promise<EncodedRaster> {
    return {
      colour: await this.encodeImage(unpremultiply(images.colour)),
      layer: await this.encodeImage(new Uint8ClampedArray(images.layer)),
    };
  }

  /** An encoded image's pixels, unpremultiplied as an image's are, rows from the top down. */
  async decode(blob: Blob): Promise<Uint8ClampedArray> {
    const bitmap = await createImageBitmap(blob);
    this.context.clearRect(0, 0, RASTER_SIZE, RASTER_SIZE);
    this.context.drawImage(bitmap, 0, 0);
    bitmap.close();
    return this.context.getImageData(0, 0, RASTER_SIZE, RASTER_SIZE).data;
  }

  private async encodeImage(rgba: Uint8ClampedArray<ArrayBuffer>): Promise<Blob> {
    this.context.putImageData(new ImageData(rgba, RASTER_SIZE, RASTER_SIZE), 0, 0);
    return await this.canvas.convertToBlob({ type: 'image/webp', quality: 1 });
  }
}
