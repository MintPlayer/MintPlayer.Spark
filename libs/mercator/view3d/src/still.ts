import type { PicturePart } from './look';
import { type Picture, Renderer3D, type Target } from './renderer';

// A picture of an exact size, apart from any window (docs/mercator_3d_views_PRD.md D3, D8, S1). It waits until everything it shows
// has been read, and a large one is drawn in tiles, because a graphics card takes only so many pixels at once.

export type Still = Omit<Picture, 'part'>;

export interface StillPicture {
  readonly width: number;
  readonly height: number;
  /** Red, green, blue and alpha a pixel, from the top left; the colours aren't multiplied by the alpha, as in a PNG. */
  readonly data: Uint8ClampedArray<ArrayBuffer>;
  /** The budget of points left something out. */
  readonly trimmed: boolean;
}

/** The most pixels a tile has on a side, its border with it. */
const TILE = 2048;
/** Drawn round a tile and thrown away: a point or a line just outside it reaches into it. */
const BORDER = 16;
/** A small picture is drawn larger and averaged, or an icon of 16 pixels would be all steps. */
const FINER = 4;

export async function renderStill(still: Still, signal?: AbortSignal): Promise<StillPicture> {
  const { width, height } = still;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new Error(`A picture can't be ${width} × ${height}.`);
  const gl = stillContext();
  try {
    const finer = Math.max(1, Math.min(FINER, Math.floor((TILE - 2 * BORDER) / Math.max(width, height))));
    const surface = new Surface(gl, Math.min(TILE, Math.max(width, height) * finer + 2 * BORDER));
    const renderer = new Renderer3D(gl);
    const data = new Uint8ClampedArray(width * height * 4);
    const inner = Math.floor((surface.size - 2 * BORDER) / finer);
    let trimmed = false;
    for (let y = 0; y < height; y += inner) {
      for (let x = 0; x < width; x += inner) {
        signal?.throwIfAborted();
        const part = partOf(x, y, surface.size / finer, BORDER / finer, width, height);
        trimmed = (await drawnWhole(renderer, { ...still, pointSize: still.pointSize * finer, part }, surface.target, signal)) || trimmed;
        copyTile(surface.pixels(), surface.size, finer, data, width, { x, y, width: Math.min(inner, width - x), height: Math.min(inner, height - y) });
        // The page stays alive during a large picture.
        if (inner < width || inner < height) await new Promise((resolve) => setTimeout(resolve));
      }
    }
    return { width, height, data, trimmed };
  } finally {
    // A page may have only some sixteen contexts, and one that is merely forgotten lives until the garbage collector comes.
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

/** Draws once all of it is there; says whether the budget left something out. */
async function drawnWhole(renderer: Renderer3D, picture: Picture, target: Target, signal?: AbortSignal): Promise<boolean> {
  for (let tries = 0; tries < 4; tries++) {
    const drawn = renderer.draw(picture, target);
    if (drawn.complete) return drawn.trimmed;
    await Promise.all(picture.sources.map((source) => source.load(picture, signal)));
  }
  throw new Error('What the picture shows was read, and was gone again before it could be drawn.');
}

/** The part a tile covers; x and y are its first pixel from the top left, and its border may reach outside the picture. */
function partOf(x: number, y: number, size: number, border: number, width: number, height: number): PicturePart {
  const top = height - y + border;
  return { left: (x - border) / width, right: (x - border + size) / width, bottom: (top - size) / height, top: top / height };
}

/** Averages `finer` × `finer` pixels into one, turns the rows round, and takes the alpha out of the colours again. */
function copyTile(
  from: Uint8Array,
  size: number,
  finer: number,
  to: Uint8ClampedArray,
  toWidth: number,
  tile: { x: number; y: number; width: number; height: number },
): void {
  const each = finer * finer;
  for (let row = 0; row < tile.height; row++) {
    for (let col = 0; col < tile.width; col++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < finer; sy++) {
        let i = ((size - 1 - BORDER - row * finer - sy) * size + BORDER + col * finer) * 4;
        for (let sx = 0; sx < finer; sx++, i += 4) {
          r += from[i];
          g += from[i + 1];
          b += from[i + 2];
          a += from[i + 3];
        }
      }
      if (a === 0) continue;
      const o = ((tile.y + row) * toWidth + tile.x + col) * 4;
      to[o] = (r * 255) / a;
      to[o + 1] = (g * 255) / a;
      to[o + 2] = (b * 255) / a;
      to[o + 3] = a / each;
    }
  }
}

function stillContext(): WebGL2RenderingContext {
  const canvas = typeof OffscreenCanvas === 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(1, 1);
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false, stencil: false }) as WebGL2RenderingContext | null;
  if (!gl) throw new Error('WebGL2 is not available.');
  return gl;
}

/** Where a tile is drawn, with several samples a pixel, and read back from. */
class Surface {
  readonly size: number;
  readonly target: Target;
  private readonly resolved: WebGLFramebuffer | null;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    wanted: number,
  ) {
    this.size = Math.min(wanted, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number);
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number);
    const drawn = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, drawn);
    this.attach(gl.COLOR_ATTACHMENT0, gl.RGBA8, samples);
    this.attach(gl.DEPTH_STENCIL_ATTACHMENT, gl.DEPTH24_STENCIL8, samples);
    this.resolved = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.resolved);
    this.attach(gl.COLOR_ATTACHMENT0, gl.RGBA8, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('The graphics card has no room for the picture.');
    this.target = { framebuffer: drawn, width: this.size, height: this.size };
  }

  /** From the bottom left, multiplied by the alpha, as the graphics card has them. */
  pixels(): Uint8Array {
    const { gl, size } = this;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.target.framebuffer);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.resolved);
    gl.blitFramebuffer(0, 0, size, size, 0, 0, size, size, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.resolved);
    const out = new Uint8Array(size * size * 4);
    gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, out);
    const error = gl.getError();
    if (gl.isContextLost() || error !== gl.NO_ERROR) throw new Error(`The graphics card gave no picture (${error}).`);
    return out;
  }

  private attach(where: GLenum, format: GLenum, samples: number): void {
    const { gl, size } = this;
    const buffer = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, size, size);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, where, gl.RENDERBUFFER, buffer);
  }
}
