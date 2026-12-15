// The drawing API shared by pages, forms and patterns (annotation PRD F4, D13). It writes the content stream: operators as text,
// compressed in pieces as it goes, and (for a page) cut into several streams, so a drawing of a million paths never sits in memory
// as one string and a viewer can start on the first stream before it has read the last.

import { type DeflateFactory, type DeflateStream } from './deflate';
import { hex4, makeNumberFormatter } from './format';
import type { GlyphRun, InvisibleFont, PdfFont } from './font';
import { arcToBeziers, type Matrix } from './geometry';
import type { Color, PdfFormRef, PdfImage, PdfLayer, PdfPatternRef } from './handles';

/** What a canvas needs from the writer that owns it. */
export interface CanvasHost {
  readonly precision: number;
  readonly deflate: DeflateFactory;
  readonly chunkBytes: number;
  alloc(): number;
  /** The ExtGState object for a stroke and fill opacity. */
  extGState(strokeOpacity: number, fillOpacity: number): number;
  /** The ExtGState object for a blend mode (a name of the PDF's list: Normal, Multiply, Color, Luminosity ...). */
  blendState(mode: string): number;
  /** The font of invisible text. */
  invisibleFont(): InvisibleFont;
}

export type LineCap = 'butt' | 'round' | 'square';
export type LineJoin = 'miter' | 'round' | 'bevel';
export type FillRule = 'nonzero' | 'evenodd';

/** Options of `Canvas.text`. */
export interface TextOptions {
  /** Places the text: origin of the baseline, direction and height. Default: the current matrix, at the origin. */
  readonly matrix?: Matrix;
  /** 0 fill, 1 stroke, 2 both, 3 invisible, 7 clip. Default 0. */
  readonly renderMode?: number;
  /** Horizontal scale in percent. Default 100. */
  readonly horizontalScale?: number;
  /** Extra space after every glyph, in text units (the font size's units). */
  readonly characterSpacing?: number;
}

/** A finished content stream, compressed. */
export interface FinishedStream {
  readonly num: number;
  readonly data: Promise<Blob>;
}

interface PenState {
  stroke: string | null;
  fill: string | null;
  width: string | null;
  dash: string | null;
  cap: number | null;
  join: number | null;
  miter: string | null;
  opacity: string | null;
}

interface SavedState {
  readonly pen: PenState;
  readonly layerDepth: number;
}

const FLUSH_CHARS = 1 << 16;
const encoder = new TextEncoder();
const CAPS: Record<LineCap, number> = { butt: 0, round: 1, square: 2 };
const JOINS: Record<LineJoin, number> = { miter: 0, round: 1, bevel: 2 };

/**
 * The shared drawing code. Not constructed directly: a `PdfPage`, `PdfForm` or `PdfPattern` is.
 * Drawing calls are synchronous; they hand compressed pieces to the platform as the text grows. Await `tick()` from time to time in a long
 * loop so the compressor can keep up and memory stays flat.
 */
export abstract class Canvas {
  private readonly fmt: (value: number) => string;
  private readonly fmtColor = makeNumberFormatter(3);
  private text_ = '';
  private deflater: DeflateStream | null = null;
  private rawBytes = 0;
  private lastWrite: Promise<void> | void = undefined;
  private readonly streams: FinishedStream[] = [];
  private pen: PenState;
  private readonly saved: SavedState[] = [];
  private readonly layers: { layer: PdfLayer; ambient: boolean }[] = [];
  private closed = false;
  private readonly flushAt: number;
  private readonly resourceMap = new Map<string, Map<string, number>>();

  protected constructor(
    protected readonly host: CanvasHost,
    /** The size in bytes of one content stream before it is cut (Infinity: never cut). */
    private readonly streamLimit: number,
    /** A page starts with the default graphics state; a form or pattern inherits an unknown one. */
    knowsDefaults: boolean,
  ) {
    this.fmt = makeNumberFormatter(host.precision);
    this.flushAt = Math.max(256, Math.min(FLUSH_CHARS, streamLimit));
    this.pen = {
      stroke: null,
      fill: null,
      width: knowsDefaults ? '1' : null,
      dash: knowsDefaults ? '[] 0' : null,
      cap: knowsDefaults ? 0 : null,
      join: knowsDefaults ? 0 : null,
      miter: knowsDefaults ? '10' : null,
      opacity: knowsDefaults ? '1/1' : null,
    };
  }

  /** The number of the first stream: forms and patterns write their only stream under their own number. */
  protected abstract streamNumber(): number;

  /** Formats a number as the canvas writes it (the writer's precision). */
  public format(value: number): string {
    return this.fmt(value);
  }

  // ------------------------------------------------------------------ the content stream

  private emit(text: string): void {
    if (this.closed) {
      throw new Error('PDF: the page, form or pattern was already ended; it cannot be drawn on any more');
    }
    this.text_ += text;
    if (this.text_.length >= this.flushAt) {
      this.handOff();
    }
  }

  private handOff(): void {
    if (this.text_.length === 0) {
      return;
    }
    const bytes = encoder.encode(this.text_);
    this.text_ = '';
    if (!this.deflater) {
      this.deflater = this.host.deflate();
    }
    this.lastWrite = this.deflater.write(bytes);
    this.rawBytes += bytes.length;
    if (this.rawBytes >= this.streamLimit) {
      this.rotate();
    }
  }

  private rotate(): void {
    const deflater = this.deflater;
    if (!deflater) {
      return;
    }
    this.deflater = null;
    this.rawBytes = 0;
    const done = deflater.finish().then((parts) => new Blob(parts as BlobPart[]));
    done.catch(() => undefined);
    this.streams.push({ num: this.streams.length === 0 ? this.streamNumber() : this.host.alloc(), data: done });
  }

  /** Lets the compressor catch up. Cheap when nothing is waiting. */
  public async tick(): Promise<void> {
    await this.lastWrite;
  }

  /** Ends the content: closes layers and states that are still open and returns the compressed streams, in order. */
  protected closeContent(): FinishedStream[] {
    while (this.layers.length > 0) {
      this.endLayer();
    }
    while (this.saved.length > 0) {
      this.restore();
    }
    this.handOff();
    this.rotate();
    if (this.streams.length === 0) {
      const empty = this.host.deflate();
      empty.write(new Uint8Array(0));
      const done = empty.finish().then((parts) => new Blob(parts as BlobPart[]));
      done.catch(() => undefined);
      this.streams.push({ num: this.streamNumber(), data: done });
    }
    this.closed = true;
    return this.streams;
  }

  /** The resources of this content, as the body of a `/Resources` dictionary. */
  protected resourceDictionary(): string {
    let out = '';
    for (const [category, entries] of this.resourceMap) {
      out += `/${category} << `;
      for (const [name, num] of entries) {
        out += `/${name} ${num} 0 R `;
      }
      out += '>> ';
    }
    if (this.resourceMap.has('Pattern') && this.usesUncolouredPattern) {
      out += '/ColorSpace << /PCS [/Pattern /DeviceRGB] >> ';
    }
    return `<< ${out}>>`;
  }

  private usesUncolouredPattern = false;

  private useResource(category: string, name: string, num: number): void {
    let entries = this.resourceMap.get(category);
    if (!entries) {
      entries = new Map();
      this.resourceMap.set(category, entries);
    }
    entries.set(name, num);
  }

  // ------------------------------------------------------------------ graphics state

  /** `q`: keeps the graphics state. Layers opened after it are closed again by `restore`. */
  public save(): void {
    this.saved.push({ pen: { ...this.pen }, layerDepth: this.layers.length });
    this.emit('q\n');
  }

  /** `Q`: returns to the state of the last `save`. */
  public restore(): void {
    const state = this.saved.pop();
    if (!state) {
      throw new Error('PDF: restore() without a matching save()');
    }
    while (this.layers.length > state.layerDepth) {
      this.endLayer();
    }
    this.pen = state.pen;
    this.emit('Q\n');
  }

  /** `cm`: multiplies the current matrix. */
  public transform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.emit(`${this.fmt(a)} ${this.fmt(b)} ${this.fmt(c)} ${this.fmt(d)} ${this.fmt(e)} ${this.fmt(f)} cm\n`);
  }

  public setLineWidth(width: number): void {
    const key = this.fmt(width);
    if (key !== this.pen.width) {
      this.pen.width = key;
      this.emit(`${key} w\n`);
    }
  }

  public setLineCap(cap: LineCap): void {
    if (CAPS[cap] !== this.pen.cap) {
      this.pen.cap = CAPS[cap];
      this.emit(`${CAPS[cap]} J\n`);
    }
  }

  public setLineJoin(join: LineJoin): void {
    if (JOINS[join] !== this.pen.join) {
      this.pen.join = JOINS[join];
      this.emit(`${JOINS[join]} j\n`);
    }
  }

  public setMiterLimit(limit: number): void {
    const key = this.fmt(limit);
    if (key !== this.pen.miter) {
      this.pen.miter = key;
      this.emit(`${key} M\n`);
    }
  }

  /**
   * A dash pattern: lengths of dashes and gaps, and where in the pattern the line starts. An empty array, or lengths that add up to
   * nothing, is a solid line. The phase is brought into the pattern's length so it stays small.
   */
  public setDash(pattern: readonly number[], phase = 0): void {
    let key = '[] 0';
    let period = 0;
    for (const length of pattern) {
      period += length;
    }
    if (pattern.length > 0 && period > 0) {
      const odd = pattern.length % 2 === 1 ? period * 2 : period;
      const wrapped = ((phase % odd) + odd) % odd;
      key = `[${pattern.map((v) => this.fmt(v)).join(' ')}] ${this.fmt(wrapped)}`;
    }
    if (key !== this.pen.dash) {
      this.pen.dash = key;
      this.emit(`${key} d\n`);
    }
  }

  private colorOps(color: Color, stroke: boolean): string {
    if (typeof color === 'number') {
      return `${this.fmtColor(color / 255)} ${stroke ? 'G' : 'g'}`;
    }
    return `${this.fmtColor(color[0] / 255)} ${this.fmtColor(color[1] / 255)} ${this.fmtColor(color[2] / 255)} ${stroke ? 'RG' : 'rg'}`;
  }

  public setStrokeColor(color: Color): void {
    const ops = this.colorOps(color, true);
    if (ops !== this.pen.stroke) {
      this.pen.stroke = ops;
      this.emit(ops + '\n');
    }
  }

  public setFillColor(color: Color): void {
    const ops = this.colorOps(color, false);
    if (ops !== this.pen.fill) {
      this.pen.fill = ops;
      this.emit(ops + '\n');
    }
  }

  /** Fills with a tiling pattern. An uncoloured pattern is painted in `color`. */
  public setFillPattern(pattern: PdfPatternRef, color?: Color): void {
    const name = 'P' + pattern.num;
    this.useResource('Pattern', name, pattern.num);
    let ops: string;
    if (pattern.coloured) {
      ops = `/Pattern cs /${name} scn`;
    } else {
      if (color === undefined) {
        throw new Error('PDF: an uncoloured pattern needs a colour');
      }
      this.usesUncolouredPattern = true;
      const rgb: readonly number[] = typeof color === 'number' ? [color, color, color] : color;
      ops = `/PCS cs ${rgb.map((v) => this.fmtColor(v / 255)).join(' ')} /${name} scn`;
    }
    if (ops !== this.pen.fill) {
      this.pen.fill = ops;
      this.emit(ops + '\n');
    }
  }

  /** The opacity of what is drawn next, from 0 to 1 (strokes and fills; `strokeOpacity` defaults to the same). */
  public setOpacity(fillOpacity: number, strokeOpacity = fillOpacity): void {
    const f = Math.min(1, Math.max(0, fillOpacity));
    const s = Math.min(1, Math.max(0, strokeOpacity));
    const key = `${f}/${s}`;
    if (key !== this.pen.opacity) {
      this.pen.opacity = key;
      const num = this.host.extGState(s, f);
      this.useResource('ExtGState', 'GS' + num, num);
      this.emit(`/GS${num} gs\n`);
    }
  }

  /**
   * The blend mode of what is drawn next (`Normal` ends it). `Color` painted with a grey turns what is under it to its greys (the
   * plot's monochrome underlay); `Multiply` darkens it.
   */
  public setBlendMode(mode: 'Normal' | 'Multiply' | 'Screen' | 'Color' | 'Luminosity' | 'Darken' | 'Lighten'): void {
    const num = this.host.blendState(mode);
    this.useResource('ExtGState', 'GS' + num, num);
    this.emit(`/GS${num} gs\n`);
    // A later `setOpacity` must write its own state again, as it replaces this one.
    this.pen.opacity = '';
  }

  // ------------------------------------------------------------------ paths

  public moveTo(x: number, y: number): void {
    this.emit(`${this.fmt(x)} ${this.fmt(y)} m\n`);
  }

  public lineTo(x: number, y: number): void {
    this.emit(`${this.fmt(x)} ${this.fmt(y)} l\n`);
  }

  public curveTo(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): void {
    this.emit(`${this.fmt(x1)} ${this.fmt(y1)} ${this.fmt(x2)} ${this.fmt(y2)} ${this.fmt(x3)} ${this.fmt(y3)} c\n`);
  }

  public rect(x: number, y: number, width: number, height: number): void {
    this.emit(`${this.fmt(x)} ${this.fmt(y)} ${this.fmt(width)} ${this.fmt(height)} re\n`);
  }

  public closePath(): void {
    this.emit('h\n');
  }

  /**
   * A circular arc as B\u00e9zier curves. `start` and `sweep` are in radians, counter-clockwise when positive. `tolerance` is the largest
   * distance in drawing units between the curves and the true arc. With `connect` the path continues from its current point with a
   * line to the arc's start; otherwise the arc begins a new subpath. Returns the end point.
   */
  public arc(cx: number, cy: number, radius: number, start: number, sweep: number, tolerance = 0.01, connect = false): readonly [number, number] {
    return this.ellipseArc(cx, cy, radius, radius, 0, start, sweep, tolerance, connect);
  }

  /** The same for an ellipse with its major axis turned by `rotation` radians. */
  public ellipseArc(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    rotation: number,
    start: number,
    sweep: number,
    tolerance = 0.01,
    connect = false,
  ): readonly [number, number] {
    const arc = arcToBeziers(cx, cy, rx, ry, rotation, start, sweep, tolerance);
    if (connect) {
      this.lineTo(arc.startX, arc.startY);
    } else {
      this.moveTo(arc.startX, arc.startY);
    }
    for (let i = 0; i < arc.curves.length; i += 6) {
      const c = arc.curves;
      this.curveTo(c[i] as number, c[i + 1] as number, c[i + 2] as number, c[i + 3] as number, c[i + 4] as number, c[i + 5] as number);
    }
    return [arc.endX, arc.endY];
  }

  /** A whole circle as a closed subpath. */
  public circle(cx: number, cy: number, radius: number, tolerance = 0.01): void {
    this.arc(cx, cy, radius, 0, Math.PI * 2, tolerance);
    this.closePath();
  }

  /**
   * An open polyline from flat x, y pairs (the part `from` to `to` of the array, in array indices). Starts a new subpath.
   * With `close` the polyline is closed.
   */
  public polyline(points: ArrayLike<number>, from = 0, to = points.length, close = false): void {
    if (to - from < 2) {
      return;
    }
    let text = `${this.fmt(points[from] as number)} ${this.fmt(points[from + 1] as number)} m`;
    for (let i = from + 2; i + 1 < to; i += 2) {
      text += ` ${this.fmt(points[i] as number)} ${this.fmt(points[i + 1] as number)} l`;
    }
    this.emit(text + (close ? ' h\n' : '\n'));
  }

  public stroke(): void {
    this.emit('S\n');
  }

  /** Closes the path and strokes it. */
  public closeAndStroke(): void {
    this.emit('s\n');
  }

  public fill(rule: FillRule = 'nonzero'): void {
    this.emit(rule === 'evenodd' ? 'f*\n' : 'f\n');
  }

  public fillAndStroke(rule: FillRule = 'nonzero'): void {
    this.emit(rule === 'evenodd' ? 'B*\n' : 'B\n');
  }

  /** Ends the path without painting it. */
  public endPath(): void {
    this.emit('n\n');
  }

  /** Uses the path as the clip from now on (until `restore`). The path itself is not painted. */
  public clip(rule: FillRule = 'nonzero'): void {
    this.emit(rule === 'evenodd' ? 'W* n\n' : 'W n\n');
  }

  // ------------------------------------------------------------------ layers

  /** `BDC`: what is drawn until `endLayer` belongs to the layer. Layers nest: it is visible only when every layer around it is. */
  public beginLayer(layer: PdfLayer): void {
    this.openLayer(layer, false);
  }

  /** Closes the innermost layer. */
  public endLayer(): void {
    if (this.layers.length === 0) {
      throw new Error('PDF: endLayer() without a layer that is open');
    }
    this.layers.pop();
    this.emit('EMC\n');
  }

  /**
   * Switches the layer that the following drawing belongs to, for a drawing that is a long run of entities each on its own layer:
   * nothing is written when the layer is the same as before. `null` leaves the layer without entering another.
   */
  public useLayer(layer: PdfLayer | null): void {
    const top = this.layers[this.layers.length - 1];
    if (top && top.ambient) {
      if (layer !== null && top.layer === layer) {
        return;
      }
      this.endLayer();
    }
    if (layer !== null) {
      this.openLayer(layer, true);
    }
  }

  private openLayer(layer: PdfLayer, ambient: boolean): void {
    this.useResource('Properties', 'OC' + layer.num, layer.num);
    this.layers.push({ layer, ambient });
    this.emit(`/OC /OC${layer.num} BDC\n`);
  }

  // ------------------------------------------------------------------ forms, images

  /** Places a form (a symbol, or a page of another PDF file). Its own space is moved by `matrix`, if given. */
  public drawForm(form: PdfFormRef, matrix?: Matrix): void {
    const name = 'Fm' + form.num;
    this.useResource('XObject', name, form.num);
    if (matrix) {
      this.emit(`q ${matrix.map((v) => this.fmt(v)).join(' ')} cm /${name} Do Q\n`);
    } else {
      this.emit(`/${name} Do\n`);
    }
  }

  /** Draws an image. The image fills the unit square of the matrix: `[w 0 0 h x y]` puts it at x, y with size w by h; its top row is at the top. */
  public drawImage(image: PdfImage, matrix: Matrix): void {
    const name = 'Im' + image.num;
    this.useResource('XObject', name, image.num);
    this.emit(`q ${matrix.map((v) => this.fmt(v)).join(' ')} cm /${name} Do Q\n`);
  }

  /** An image in the rectangle x, y, width, height. */
  public drawImageRect(image: PdfImage, x: number, y: number, width: number, height: number): void {
    this.drawImage(image, [width, 0, 0, height, x, y]);
  }

  // ------------------------------------------------------------------ text

  /**
   * Text from an embedded font. `content` is a string (the glyphs come from the font's own character map) or glyphs chosen by the caller.
   * The text is selectable and searchable. The matrix in `options` places it (see `TextOptions`).
   */
  public text(font: PdfFont, size: number, content: string | readonly GlyphRun[], options: TextOptions = {}): void {
    const glyphs = typeof content === 'string' ? font.glyphsFor(content) : content;
    if (glyphs.length === 0) {
      return;
    }
    this.useResource('Font', font.resourceName, font.num);
    let array = '';
    let run = '';
    for (const glyph of glyphs) {
      font.use(glyph.gid, glyph.text);
      run += hex4(glyph.gid);
      if (glyph.adjust) {
        array += `<${run}> ${this.fmt(-glyph.adjust)} `;
        run = '';
      }
    }
    if (run) {
      array += `<${run}>`;
    }
    this.beginTextObject(options);
    this.emit(`/${font.resourceName} ${this.fmt(size)} Tf ${this.matrixOps(options.matrix)}[${array}] TJ\n`);
    this.endTextObject(options);
  }

  /**
   * Text that is not drawn, for search and copy over a drawing in strokes (annotation PRD D14). `matrix` gives the origin of the baseline,
   * its direction and the character height: the baseline runs along the first two numbers, up along the last pair. `width` is the length
   * the whole text is stretched or squeezed to, in drawing units, so the selection matches the strokes. Any character works.
   */
  public invisibleText(text: string, matrix: Matrix, width: number): void {
    const font = this.host.invisibleFont();
    const gids = font.glyphsFor(text);
    if (gids.length === 0) {
      return;
    }
    const length = Math.hypot(matrix[0], matrix[1]);
    if (!(length > 0) || !(width >= 0)) {
      throw new Error('PDF: invisibleText needs a matrix with a baseline direction and a width that is not negative');
    }
    // The glyphs are one em wide, so the text is gids.length ems long; stretch the baseline vector to the wanted width.
    const k = width / (gids.length * length);
    const stretched: Matrix = [matrix[0] * k, matrix[1] * k, matrix[2], matrix[3], matrix[4], matrix[5]];
    this.useResource('Font', font.resourceName, font.num);
    this.beginTextObject({ renderMode: 3 });
    this.emit(`/${font.resourceName} 1 Tf ${this.matrixOps(stretched)}<${gids.map(hex4).join('')}> Tj\n`);
    this.endTextObject({ renderMode: 3 });
  }

  private matrixOps(matrix: Matrix | undefined): string {
    return matrix ? `${matrix.map((v) => this.fmt(v)).join(' ')} Tm ` : '';
  }

  private beginTextObject(options: TextOptions): void {
    let prefix = 'BT ';
    if (options.renderMode) {
      prefix += `${options.renderMode} Tr `;
    }
    if (options.horizontalScale !== undefined && options.horizontalScale !== 100) {
      prefix += `${this.fmt(options.horizontalScale)} Tz `;
    }
    if (options.characterSpacing) {
      prefix += `${this.fmt(options.characterSpacing)} Tc `;
    }
    this.emit(prefix);
  }

  private endTextObject(options: TextOptions): void {
    let suffix = '';
    // Text state outlives ET, so put it back.
    if (options.renderMode) {
      suffix += '0 Tr ';
    }
    if (options.horizontalScale !== undefined && options.horizontalScale !== 100) {
      suffix += '100 Tz ';
    }
    if (options.characterSpacing) {
      suffix += '0 Tc ';
    }
    this.emit(suffix + 'ET\n');
  }
}
