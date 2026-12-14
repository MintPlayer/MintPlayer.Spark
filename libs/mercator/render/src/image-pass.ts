import { multiply, type Matrix, type Vec2 } from './draw';
import { pass, type Pass } from './gl-pass';
import { triangulateFill } from './hatch';
import {
  TILE_PX, TextureCache, TileRequests, imageAdjust, levelCount, levelFor, parentOf, tileKey, visibleTiles,
  type ImagePlacement, type ImageTile, type ImageTileSource,
} from './image-tiles';
import { CLIP_FS, CLIP_VS, IMAGE_FS, IMAGE_VS } from './shaders';
import type { View } from './renderer';
import { viewMatrix } from './view-math';

/** The stencil bit an image's clip is drawn on: the viewport clip uses 0x2, the tiled vectors 0x1. */
const IMAGE_CLIP_BIT = 0x4;

/** Page units to the unit square of a page `pageWidth` by `pageHeight` units: what an underlay's placement needs (D26). */
export function underlayUnitMatrix(pageToWorld: Matrix, pageWidth: number, pageHeight: number): Matrix {
  return multiply(pageToWorld, [pageWidth, 0, 0, pageHeight, 0, 0]);
}

export interface ImagePassOptions {
  /** The bytes of tile textures to keep: 128 MB by default, 48 MB is right for a phone. */
  budget?: number;
  /** Called when a tile has arrived, so the caller draws a frame. */
  onLoaded?: () => void;
  concurrency?: number;
}

/**
 * Images and underlay pages on the GPU (annotation PRD D17, D26, D27): a textured quad per tile of 512 pixels, at the level
 * whose pixel is about a screen pixel, with the picture's clip polygon (on the stencil), brightness, contrast and fade.
 * They draw under the lines, in the order of their placements. Bitmaps come from the injected source, a few at a time;
 * until a tile arrives, its coarser tile stands in. Textures are held within a memory budget, the least recently used out
 * first. A texture is 4 bytes a pixel: a full tile is 1 MB.
 */
export class ImagePass {
  private readonly program: Pass;
  private readonly clipProgram: Pass;
  private readonly cache: TextureCache<WebGLTexture>;
  private readonly requests: TileRequests;
  private readonly clipBuffer: WebGLBuffer;
  private placements: ImagePlacement[] = [];

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly source: ImageTileSource,
    private readonly options: ImagePassOptions = {},
  ) {
    this.program = pass(gl, IMAGE_VS, IMAGE_FS);
    this.clipProgram = pass(gl, CLIP_VS, CLIP_FS);
    this.cache = new TextureCache(options.budget ?? 128 * 1024 * 1024, (texture) => gl.deleteTexture(texture));
    this.requests = new TileRequests(options.concurrency);
    this.clipBuffer = gl.createBuffer()!;
  }

  /** The pictures to draw; they are drawn in the order of `order`. A picture that goes loses its tiles at the next budget check. */
  setPlacements(placements: readonly ImagePlacement[]): void {
    this.placements = [...placements].sort((a, b) => a.order - b.order);
  }

  get textureBytes(): number {
    return this.cache.bytes;
  }

  get pending(): number {
    return this.requests.pending;
  }

  /**
   * Draws the pictures for a view of a canvas, in the pass the renderer is in (its blend state, scissor and stencil are the
   * caller's). `fadeTo` is the colour a faded picture goes towards: the background. `placements`: this frame's own, in
   * any order (the stored ones by default). `stencilBits`: bits of the stencil that must be set to draw, as a viewport's
   * clip makes them (0x2), so a picture stays inside it.
   */
  draw(view: View, width: number, height: number, fadeTo: readonly [number, number, number], placements?: readonly ImagePlacement[], stencilBits = 0): number {
    const gl = this.gl;
    const list = placements === undefined ? this.placements : [...placements].sort((a, b) => a.order - b.order);
    if (list.length === 0) return 0;
    this.cache.beginFrame();
    this.requests.beginFrame();
    const matrix = viewMatrix(view, width, height);
    // The world box of the canvas: the corners through the view, as a box (a turned view holds some more).
    const half = Math.hypot(width, height) * view.pixel * 0.5;
    const box: [number, number, number, number] = [view.x - half, view.y - half, view.x + half, view.y + half];
    let drawn = 0;
    gl.useProgram(this.program.program);
    gl.uniformMatrix2fv(this.program.uniform('u_view'), false, matrix);
    gl.uniform3f(this.program.uniform('u_fadeTo'), fadeTo[0], fadeTo[1], fadeTo[2]);
    gl.uniform1i(this.program.uniform('u_image'), 1);
    gl.bindVertexArray(null);
    for (const placement of list) {
      const levels = levelCount(placement.width, placement.height);
      // How many of the picture's pixels one device pixel spans: the world size of a pixel of it over the view's.
      const worldPerPixel = Math.hypot(placement.matrix[0], placement.matrix[1]) / placement.width;
      const level = levelFor(view.pixel / worldPerPixel, levels);
      const tiles = visibleTiles(placement, level, box);
      if (tiles.length === 0) continue;
      const clipped = placement.clip !== null && placement.clip.length >= 6;
      if (clipped) this.stencil(placement.clip!, view, matrix);
      gl.useProgram(this.program.program);
      const adjust = imageAdjust(placement.brightness, placement.contrast, placement.fade);
      gl.uniform3f(this.program.uniform('u_adjust'), adjust.shift, adjust.slope, adjust.fade);
      // The page turns its light and dark about only on a dark background (the fade target is the background).
      const dark = 0.2126 * fadeTo[0] + 0.7152 * fadeTo[1] + 0.0722 * fadeTo[2] < 0.5;
      gl.uniform3f(this.program.uniform('u_mode'), placement.seeThrough === true ? 1 : 0, placement.monochrome === true ? 1 : 0, placement.adaptToBackground === true && dark ? 1 : 0);
      const need = (clipped ? IMAGE_CLIP_BIT : 0) | stencilBits;
      if (need !== 0) {
        gl.enable(gl.STENCIL_TEST);
        gl.stencilMask(0);
        // An inverted clip shows the picture where the clip's bit is NOT set: that bit is compared to 0, the viewport's to 1.
        gl.stencilFunc(gl.EQUAL, clipped && placement.clipInverted === true ? stencilBits : need, need);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      }
      for (const tile of tiles) drawn += this.drawTile(placement, tile, levels, view);
      if (need !== 0) {
        gl.stencilMask(0xff);
        gl.disable(gl.STENCIL_TEST);
      }
    }
    gl.activeTexture(gl.TEXTURE0);
    return drawn;
  }

  /** Draws one tile, or the coarser tile that stands in for it; asks for the bitmap when it is not held. */
  private drawTile(placement: ImagePlacement, tile: ImageTile, levels: number, view: View): number {
    const gl = this.gl;
    const key = tileKey(placement.imageId, tile.level, tile.x, tile.y);
    let texture = this.cache.get(key);
    if (texture === undefined) {
      this.requests.request(key, () => this.source(placement.imageId, tile.level, tile.x, tile.y), (bitmap) => this.upload(key, bitmap));
    }
    let crop: [number, number, number, number] = [0, 0, 1, 1];
    if (texture === undefined) {
      // The nearest coarser tile that is held: the part of it this tile is. `region` is this tile's part of the ancestor
      // being looked at, composed upwards: the parent's crop of the child, then the grandparent's of the parent, and so on.
      let region: [number, number, number, number] = [0, 0, 1, 1];
      let coarsest: { level: number; x: number; y: number } | null = null;
      for (let up = parentOf(tile.level, tile.x, tile.y, levels); up !== null; up = parentOf(up.level, up.x, up.y, levels)) {
        const w = up.crop[2] - up.crop[0];
        const h = up.crop[3] - up.crop[1];
        coarsest = up;
        region = [up.crop[0] + region[0] * w, up.crop[1] + region[1] * h, up.crop[0] + region[2] * w, up.crop[1] + region[3] * h];
        const held = this.cache.get(tileKey(placement.imageId, up.level, up.x, up.y));
        if (held !== undefined) {
          texture = held;
          crop = region;
          break;
        }
      }
      if (texture === undefined) {
        // Nothing coarser is held either (the first view of a picture): ask for the coarsest tile too, which is one tile and
        // arrives first, so a blurred picture shows while the sharp tiles come (requests are served newest first).
        if (coarsest !== null) {
          const top = tileKey(placement.imageId, coarsest.level, coarsest.x, coarsest.y);
          if (this.cache.get(top) === undefined) this.requests.request(top, () => this.source(placement.imageId, coarsest!.level, coarsest!.x, coarsest!.y), (bitmap) => this.upload(top, bitmap));
        }
        return 0;
      }
    }
    // The tile's quad: its unit rectangle's corner and edges through the picture's matrix, from the view's centre.
    const m = placement.matrix;
    const [u0, v0, u1, v1] = tile.unit;
    const originX = m[0] * u0 + m[2] * v0 + m[4] - view.x;
    const originY = m[1] * u0 + m[3] * v0 + m[5] - view.y;
    gl.uniform2f(this.program.uniform('u_origin'), originX, originY);
    gl.uniform2f(this.program.uniform('u_axisX'), m[0] * (u1 - u0), m[1] * (u1 - u0));
    gl.uniform2f(this.program.uniform('u_axisY'), m[2] * (v1 - v0), m[3] * (v1 - v0));
    gl.uniform4f(this.program.uniform('u_crop'), crop[0], crop[1], crop[2], crop[3]);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return 1;
  }

  private upload(key: string, bitmap: ImageBitmap): void {
    const gl = this.gl;
    const texture = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const bytes = bitmap.width * bitmap.height * 4;
    bitmap.close();
    this.cache.set(key, texture, bytes);
    this.options.onLoaded?.();
  }

  /** Writes a picture's clip polygon to the stencil's image bit: set inside it, clear elsewhere. */
  private stencil(clip: readonly number[], view: View, matrix: Float32Array): void {
    const gl = this.gl;
    const { coords, triangles } = triangulateFill([clip], [view.x, view.y]);
    const vertices = new Float32Array(triangles.length * 2);
    triangles.forEach((t, i) => {
      vertices[i * 2] = coords[t * 2];
      vertices[i * 2 + 1] = coords[t * 2 + 1];
    });
    gl.enable(gl.STENCIL_TEST);
    gl.stencilMask(IMAGE_CLIP_BIT);
    gl.clearStencil(0);
    gl.clear(gl.STENCIL_BUFFER_BIT);
    gl.stencilFunc(gl.ALWAYS, IMAGE_CLIP_BIT, IMAGE_CLIP_BIT);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    gl.colorMask(false, false, false, false);
    gl.useProgram(this.clipProgram.program);
    gl.uniformMatrix2fv(this.clipProgram.uniform('u_view'), false, matrix);
    gl.uniform2f(this.clipProgram.uniform('u_origin'), 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.clipBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, triangles.length);
    gl.colorMask(true, true, true, true);
    gl.stencilMask(0xff);
    gl.disable(gl.STENCIL_TEST);
  }

  /** Forgets one picture: its tiles' textures go, and a failed tile is asked again next time. */
  forget(imageId: string): void {
    const prefix = `${imageId}@`;
    this.cache.deleteWhere((key) => key.startsWith(prefix));
    this.requests.forget((key) => key.startsWith(prefix));
  }

  dispose(): void {
    this.cache.clear();
    this.gl.deleteProgram(this.program.program);
    this.gl.deleteProgram(this.clipProgram.program);
    this.gl.deleteBuffer(this.clipBuffer);
  }
}

export type { Vec2 };
export { TILE_PX };
