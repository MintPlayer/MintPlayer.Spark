// The canvas sink (annotation PRD D16): the drawing code on a 2D canvas, for the PNG. The canvas's transform maps page millimetres
// (y up) to its pixels, so everything here is in millimetres, as in the other sinks. A strip of a large sheet is the same sink on a
// canvas whose transform is moved up by the strip's top.

import type { Layer, RasterImage } from '@mintplayer/mercator-cad';
import type { Matrix, Rgb } from '@mintplayer/mercator-render';
import { glyphPath, PathBuf, PlotSink, type GlyphPlace, type HatchSpec, type PenSpec, type PlotSinkOptions } from './plot-sink';
import type { PlotSource } from './types';

/** The part of a 2D canvas context the sink uses (a browser's `CanvasRenderingContext2D` or `OffscreenCanvasRenderingContext2D`). */
export interface Ctx2D {
  save(): void;
  restore(): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(a: number, b: number, c: number, d: number, e: number, f: number): void;
  arc(x: number, y: number, r: number, start: number, end: number, anticlockwise?: boolean): void;
  closePath(): void;
  stroke(): void;
  fill(rule?: 'nonzero' | 'evenodd'): void;
  clip(rule?: 'nonzero' | 'evenodd'): void;
  transform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  drawImage(image: unknown, x: number, y: number, w: number, h: number): void;
  setLineDash(segments: number[]): void;
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineCap: 'butt' | 'round' | 'square';
  lineJoin: 'miter' | 'round' | 'bevel';
  lineDashOffset: number;
  globalAlpha: number;
}

const css = (c: Rgb): string => `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`;
const MAX_HATCH_LINES = 200_000;

export interface CanvasSinkOptions extends PlotSinkOptions {
  ctx: Ctx2D;
  /** Decodes an image file to something `drawImage` takes. Default: `createImageBitmap` over a Blob. */
  decode?(bytes: Uint8Array, type: string): Promise<unknown>;
}

export class CanvasSink extends PlotSink {
  private readonly ctx: Ctx2D;
  private readonly decode: (bytes: Uint8Array, type: string) => Promise<unknown>;
  private readonly images = new Map<RasterImage, unknown>();

  constructor(options: CanvasSinkOptions) {
    super(options);
    this.ctx = options.ctx;
    this.decode =
      options.decode ??
      ((bytes, type) => createImageBitmap(new Blob([bytes.slice().buffer as ArrayBuffer], { type })));
  }

  protected switchLayer(_layer: Layer | null): void {
    /* a picture has no layers */
  }

  private trace(path: PathBuf): void {
    const c = this.ctx;
    const o = path.ops;
    c.beginPath();
    for (let i = 0; i < o.length; ) {
      switch (o[i]) {
        case PathBuf.M:
          c.moveTo(o[i + 1], o[i + 2]);
          i += 3;
          break;
        case PathBuf.L:
          c.lineTo(o[i + 1], o[i + 2]);
          i += 3;
          break;
        case PathBuf.C:
          c.bezierCurveTo(o[i + 1], o[i + 2], o[i + 3], o[i + 4], o[i + 5], o[i + 6]);
          i += 7;
          break;
        case PathBuf.A:
          // The transform is y up, so a positive angle is the canvas's own forward direction.
          c.arc(o[i + 1], o[i + 2], o[i + 3], o[i + 4], o[i + 4] + o[i + 5], o[i + 5] < 0);
          i += 6;
          break;
        default:
          c.closePath();
          i += 1;
      }
    }
  }

  protected strokePath(path: PathBuf, pen: PenSpec, closed: boolean): void {
    const c = this.ctx;
    this.trace(path);
    if (closed) c.closePath();
    c.strokeStyle = css(pen.rgb);
    c.lineWidth = pen.widthMm;
    c.lineCap = pen.cap;
    c.lineJoin = pen.join;
    c.setLineDash(pen.dashMm.length > 0 ? [...pen.dashMm] : []);
    c.lineDashOffset = -this.phase;
    c.globalAlpha = this.entityOpacity;
    c.stroke();
    c.globalAlpha = 1;
  }

  protected fillPath(path: PathBuf, rgb: Rgb, alpha: number): void {
    const c = this.ctx;
    this.trace(path);
    c.fillStyle = css(rgb);
    c.globalAlpha = alpha * this.entityOpacity;
    c.fill('evenodd');
    c.globalAlpha = 1;
  }

  protected fillHatch(path: PathBuf, rgb: Rgb, hatch: HatchSpec, alpha: number): void {
    const c = this.ctx;
    // The lines of the family, cut by the area: clip to it and draw the lines across its box.
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < path.ops.length; ) {
      if (path.ops[i] === PathBuf.M || path.ops[i] === PathBuf.L) {
        x0 = Math.min(x0, path.ops[i + 1]);
        x1 = Math.max(x1, path.ops[i + 1]);
        y0 = Math.min(y0, path.ops[i + 2]);
        y1 = Math.max(y1, path.ops[i + 2]);
        i += 3;
      } else if (path.ops[i] === PathBuf.C) i += 7;
      else if (path.ops[i] === PathBuf.A) i += 6;
      else i += 1;
    }
    if (!(x1 > x0)) return;
    const [dx, dy] = [Math.cos(hatch.angle), Math.sin(hatch.angle)];
    const [nx, ny] = [-dy, dx];
    const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const offsets = corners.map(([x, y]) => (x - hatch.origin[0]) * nx + (y - hatch.origin[1]) * ny);
    const along = corners.map(([x, y]) => (x - hatch.origin[0]) * dx + (y - hatch.origin[1]) * dy);
    const first = Math.ceil(Math.min(...offsets) / hatch.spacingMm);
    const last = Math.floor(Math.max(...offsets) / hatch.spacingMm);
    if (last - first > MAX_HATCH_LINES) return;
    c.save();
    this.trace(path);
    c.clip('evenodd');
    c.strokeStyle = css(rgb);
    c.lineWidth = Math.max(hatch.widthMm, 0.02, this.minLineMm);
    c.lineCap = 'butt';
    c.setLineDash([]);
    c.globalAlpha = alpha * this.entityOpacity;
    c.beginPath();
    const [a0, a1] = [Math.min(...along), Math.max(...along)];
    for (let k = first; k <= last; k++) {
      const [px, py] = [hatch.origin[0] + nx * k * hatch.spacingMm, hatch.origin[1] + ny * k * hatch.spacingMm];
      c.moveTo(px + dx * a0, py + dy * a0);
      c.lineTo(px + dx * a1, py + dy * a1);
    }
    c.stroke();
    c.restore();
  }

  protected writeGlyphs(glyphs: readonly GlyphPlace[]): void {
    for (const g of glyphs) {
      const shape = g.glyph.font.shape(g.glyph.char);
      if (shape !== null) this.fillPath(glyphPath(shape.commands, g.matrix), g.rgb, 1);
    }
  }

  async prepare(source: PlotSource, entity: RasterImage | { definition: unknown }): Promise<void> {
    if (!('brightness' in entity)) {
      if (!this.notes.unsupported.includes('underlay-in-png')) this.notes.unsupported.push('underlay-in-png');
      return;
    }
    const image = entity as RasterImage;
    if (this.images.has(image)) return;
    const name = image.definition?.fileName ?? '?';
    let input = null;
    try {
      input = source.image === undefined ? null : await source.image(image);
    } catch {
      input = null;
    }
    if (input === null || (input.kind !== 'jpeg' && input.kind !== 'png')) {
      this.images.set(image, null);
      if (input === null) this.notes.missingImages.push(name);
      else if (!this.notes.unsupported.includes('image-format-in-png')) this.notes.unsupported.push('image-format-in-png');
      return;
    }
    try {
      this.images.set(image, await this.decode(input.data, input.kind === 'jpeg' ? 'image/jpeg' : 'image/png'));
    } catch {
      this.images.set(image, null);
      this.notes.missingImages.push(name);
    }
  }

  protected writeImage(matrix: Matrix, entity: RasterImage, clip: readonly number[] | null, alpha: number): void {
    const bitmap = this.images.get(entity);
    if (bitmap === undefined || bitmap === null) return;
    const c = this.ctx;
    c.save();
    if (clip !== null && clip.length >= 6) {
      c.beginPath();
      c.moveTo(clip[0], clip[1]);
      for (let i = 2; i + 1 < clip.length; i += 2) c.lineTo(clip[i], clip[i + 1]);
      c.closePath();
      c.clip();
    }
    c.globalAlpha = alpha * this.entityOpacity;
    c.transform(matrix[0], matrix[1], matrix[2], matrix[3], matrix[4], matrix[5]);
    // The picture's rows run down, the unit square's y runs up.
    c.transform(1, 0, 0, -1, 0, 1);
    c.drawImage(bitmap, 0, 0, 1, 1);
    c.restore();
  }

  beginClip(polygon: readonly number[]): void {
    this.flush();
    const c = this.ctx;
    c.save();
    c.beginPath();
    c.moveTo(polygon[0], polygon[1]);
    for (let i = 2; i + 1 < polygon.length; i += 2) c.lineTo(polygon[i], polygon[i + 1]);
    c.closePath();
    c.clip();
  }

  endClip(): void {
    this.flush();
    this.ctx.restore();
  }
}
