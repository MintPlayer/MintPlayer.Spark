// The part of a plot's `DrawSink` that does not depend on the file format (annotation PRD D13, D15, D22): where a primitive lands on
// the page, whether it plots, which pen it gets, how a path is chained and how its dashes run. The PDF, SVG and canvas sinks
// extend it and only write.
//
// Everything here is in millimetres on the page, y up, the origin at the page's lower left. A backend turns that into its own
// units (points, SVG's user units, pixels) when it writes.

import { Hatch, layerPlotStyleName, type Entity, type Layer, type PdfUnderlay, type RasterImage } from '@mintplayer/mercator-cad';
import { ROW_FLOATS, pointSymbolOf, type DrawContext, type DrawSink, type DrawStyle, type FillPattern, type GlyphRef, type Matrix, type Rgb, type TextMode, type Vec2 } from '@mintplayer/mercator-render';
import type { GlyphCommand } from '@mintplayer/mercator-text';
import type { PenStyle, PenTable } from './pen-table';
import { penStyleOf, resolvePen } from './pen';
import { emptyNotes, type PlotNotes, type PlotSource } from './types';

/** A path in page millimetres: the commands M x y, L x y, C x1 y1 x2 y2 x y, A cx cy r start sweep (continues the path), Z. */
export class PathBuf {
  static readonly M = 0;
  static readonly L = 1;
  static readonly C = 2;
  static readonly A = 3;
  static readonly Z = 4;
  readonly ops: number[] = [];
  /** The point the path is at. */
  x = 0;
  y = 0;

  moveTo(x: number, y: number): void {
    this.ops.push(PathBuf.M, x, y);
    this.x = x;
    this.y = y;
  }

  lineTo(x: number, y: number): void {
    this.ops.push(PathBuf.L, x, y);
    this.x = x;
    this.y = y;
  }

  curveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void {
    this.ops.push(PathBuf.C, x1, y1, x2, y2, x, y);
    this.x = x;
    this.y = y;
  }

  /** An arc that continues the path: it starts where the path is. Angles in radians, `sweep` positive counter-clockwise (y up). */
  arc(cx: number, cy: number, r: number, start: number, sweep: number): void {
    this.ops.push(PathBuf.A, cx, cy, r, start, sweep);
    this.x = cx + r * Math.cos(start + sweep);
    this.y = cy + r * Math.sin(start + sweep);
  }

  close(): void {
    this.ops.push(PathBuf.Z);
  }

  get empty(): boolean {
    return this.ops.length === 0;
  }

  clear(): void {
    this.ops.length = 0;
  }
}

/** What a stroke is drawn with, all in millimetres on the page. */
export interface PenSpec {
  /** Equal pens have equal ids: a path continues only through one pen. */
  id: number;
  rgb: Rgb;
  widthMm: number;
  cap: 'butt' | 'round' | 'square';
  join: 'miter' | 'round' | 'bevel';
  /** On, off, on, off ..., always an even count; empty for a solid line. */
  dashMm: readonly number[];
  periodMm: number;
  layer: Layer | null;
}

/** A glyph that is placed, for a backend to write as text or as an outline. */
export interface GlyphPlace {
  /** Glyph space (text heights, baseline at the pen, y up) to page millimetres. */
  matrix: Matrix;
  glyph: GlyphRef;
  rgb: Rgb;
  layer: Layer | null;
}

/** A family of parallel lines to fill an area with, in page millimetres. */
export interface HatchSpec {
  /** Page angle in radians. */
  angle: number;
  spacingMm: number;
  widthMm: number;
  /** A point a line passes through. */
  origin: readonly [number, number];
}

export interface PlotSinkOptions {
  context: DrawContext;
  pens: PenTable | null;
  /** Lineweights as the drawing has them, or every line as thin as can be. */
  lineweights: boolean;
  hairlineMm: number;
  hatchAsLines: boolean;
  notes: PlotNotes;
  /** The least width of a stroked line, a hatch line and a point symbol, in page millimetres (image sizes, D6). 0 or missing: no floor. */
  minLineMm?: number;
  /** Wrap each entity's output in its own group, for a sink that has groups (SVG, S8). */
  entityGroups?: boolean;
}

const EPS_MM = 1e-4;

/** The view a primitive is drawn through. */
export interface SinkView {
  /** World to page millimetres. A similarity (a viewport's twist and scale, a page's turn), possibly mirrored. */
  matrix: Matrix;
  /** Millimetres of paper per world unit. */
  mmPerWorld: number;
  /** World units per millimetre of a print-size thing: `drawingScale / 1000` in model space, 1 / (mm per unit) in paper space. */
  worldPerMm: number;
  /** The layers that are frozen in this view (a viewport's VPFREEZE). */
  frozen: ReadonlySet<Layer>;
  /** Scaled line weights (D22, the layout flag): the factor a weight is multiplied by, 1 or missing for none. Paper space only. */
  weightScale?: number;
  /** The height of what is being drawn on the paper, in millimetres (a viewport, or the printable area), for a point size given as a percentage. */
  heightMm?: number;
}

export abstract class PlotSink implements DrawSink {
  readonly textMode: TextMode = 'strokes';
  readonly hatchLines: boolean;
  protected readonly context: DrawContext;
  protected readonly table: PenTable | null;
  protected readonly notes: PlotNotes;
  protected view: SinkView = { matrix: [1, 0, 0, 1, 0, 0], mmPerWorld: 1, worldPerMm: 1, frozen: new Set() };
  /** Counters for the run. */
  paths = 0;
  glyphs = 0;

  private readonly lineweights: boolean;
  private readonly hairline: number;
  /** The floor of a line's width in page millimetres, 0 for none (image sizes, D6). */
  protected readonly minLineMm: number;
  private readonly entityGroups: boolean;
  private readonly pens = new Map<string, PenSpec>();
  private lastStyle: DrawStyle | null = null;
  private lastPen: PenSpec | null = null;
  private lastVisible = false;
  private readonly visibility = new Map<number, boolean>();
  private currentLayer: Layer | null | undefined = undefined;

  // The open path.
  private readonly path = new PathBuf();
  private pathPen: PenSpec | null = null;
  private pathStart: [number, number] = [0, 0];
  private pathPieces = 0;
  private pathArcs = 0;
  private nextDist = 0;
  private startDist = 0;

  // Text.
  private inText = false;
  private textGlyphs: GlyphPlace[] = [];
  private textBox: [number, number, number, number] | null = null;
  private textContent = '';
  private textOrigin: [number, number] | null = null;
  private textLayer: Layer | null = null;
  private textRgb: Rgb = [0, 0, 0];

  protected constructor(options: PlotSinkOptions) {
    this.context = options.context;
    this.table = options.pens;
    this.lineweights = options.lineweights;
    this.hairline = options.hairlineMm;
    this.minLineMm = options.minLineMm ?? 0;
    this.entityGroups = options.entityGroups ?? false;
    this.hatchLines = options.hatchAsLines;
    this.notes = options.notes;
  }

  // ------------------------------------------------------------------------------------------ what a backend writes

  /** Strokes a path with a pen. The layer has been switched already. */
  protected abstract strokePath(path: PathBuf, pen: PenSpec, closed: boolean): void;
  /** Fills a path (even-odd), with an opacity from 0 to 1. */
  protected abstract fillPath(path: PathBuf, rgb: Rgb, alpha: number): void;
  /** Fills a path with parallel lines (a pattern hatch). */
  protected abstract fillHatch(path: PathBuf, rgb: Rgb, hatch: HatchSpec, alpha: number): void;
  /** Writes placed glyphs of one text, in order. */
  protected abstract writeGlyphs(glyphs: readonly GlyphPlace[]): void;
  /**
   * The text had no glyphs but strokes (a stroke font): `box` is the strokes' box in page millimetres, `content` the plain text, for a
   * file that keeps text to search in (PDF's invisible text, D14).
   */
  protected writeStrokeText(_content: string, _box: readonly [number, number, number, number], _layer: Layer | null, _origin: readonly [number, number] | null): void {
    /* a file with nothing to search in ignores it */
  }
  protected abstract writeImage(matrix: Matrix, entity: RasterImage, clip: readonly number[] | null, alpha: number, layer: Layer | null): void;
  protected writeUnderlay(_matrix: Matrix, _entity: PdfUnderlay, _clip: readonly number[] | null, _alpha: number, _layer: Layer | null): void {
    if (!this.notes.unsupported.includes('underlay')) this.notes.unsupported.push('underlay');
  }
  /** Clips what is drawn next to a polygon in page millimetres, until {@link endClip}. */
  abstract beginClip(polygon: readonly number[]): void;
  abstract endClip(): void;
  /** Reads what an image or underlay entity needs, before it is drawn: the drawing code is synchronous. */
  abstract prepare(source: PlotSource, entity: RasterImage | PdfUnderlay): Promise<void>;
  /** The layer the following primitives belong to; null for none. */
  protected abstract switchLayer(layer: Layer | null): void;

  // ------------------------------------------------------------------------------------------ the view

  /** Sets the view. Ends the open path first. */
  setView(view: SinkView): void {
    this.flush();
    this.view = view;
    this.visibility.clear();
    this.lastStyle = null;
    this.pens.clear();
  }

  /** Ends whatever is open: the path and the text. Call it before changing the canvas around the sink. */
  flush(): void {
    this.flushPath();
    this.flushText();
  }

  /** Forgets the layer the sink last switched to: the canvas around it changed (a clip, a form). */
  forgetLayer(): void {
    this.currentLayer = undefined;
  }

  // ------------------------------------------------------------------------------------------ what plots

  private layerOf(index: number): Layer | null {
    return index >= 0 ? (this.context.layers[index] ?? null) : null;
  }

  private visible(style: DrawStyle): boolean {
    const key = style.layer * 65536 + style.top;
    let known = this.visibility.get(key);
    if (known === undefined) {
      const layer = this.layerOf(style.layer);
      const top = this.layerOf(style.top);
      known = true;
      if (layer !== null && (!layer.plotFlag || this.context.hidden(layer) || this.view.frozen.has(layer))) known = false;
      if (top !== null && (!top.plotFlag || this.context.hidden(top) || this.view.frozen.has(top))) known = false;
      this.visibility.set(key, known);
    }
    return known;
  }

  /** Whether the primitive plots, and makes its pen current (switching the layer). */
  private begin(style: DrawStyle): PenSpec | null {
    if (style !== this.lastStyle) {
      this.lastStyle = style;
      this.lastVisible = this.visible(style);
      this.lastPen = this.lastVisible ? this.penOf(style) : null;
    }
    if (!this.lastVisible) {
      this.notes.skipped.notPlotted++;
      return null;
    }
    return this.lastPen;
  }

  /** The named plot style of the top-level entity being drawn (empty: by layer), for a named table (D15). */
  objectStyle = '';

  private namedStyle(style: DrawStyle): PenStyle | null {
    if (this.table === null || this.table.kind !== 'stb') return null;
    let name = this.objectStyle;
    if (name === '') {
      const layer = this.layerOf(style.layer);
      name = layer === null ? '' : layerPlotStyleName(this.context.document, layer);
    }
    if (name === '') return null;
    const wanted = name.toLowerCase();
    return this.table.styles.find((s) => s.name.toLowerCase() === wanted) ?? null;
  }

  private penOf(style: DrawStyle): PenSpec {
    const named = this.namedStyle(style);
    const key = `${style.rgb[0]},${style.rgb[1]},${style.rgb[2]}|${style.weight}|${style.width ?? 0}|${style.linetype}|${style.pattern}|${style.layer}|${named?.name ?? ''}|${this.view.weightScale ?? 1}`;
    let pen = this.pens.get(key);
    if (pen !== undefined) return pen;
    const resolved = resolvePen(named ?? penStyleOf(this.table, style.rgb), { rgb: style.rgb, weightMm: style.weight });
    let widthMm: number;
    if (style.width !== undefined) widthMm = Math.max(this.hairline, style.width * this.view.mmPerWorld);
    else if (resolved.penWeight) widthMm = resolved.weightMm;
    else if (!this.lineweights || !(style.weight > 0)) widthMm = this.hairline;
    else widthMm = Math.max(this.hairline, style.weight * this.view.worldPerMm * this.view.mmPerWorld * (this.view.weightScale ?? 1));
    // A line is never thinner than the floor of an image size (D6); a plot on paper has none.
    widthMm = Math.max(widthMm, this.minLineMm);
    const dash = this.dashOf(style, widthMm);
    pen = {
      id: this.pens.size + 1,
      rgb: resolved.rgb,
      widthMm,
      cap: resolved.cap ?? (dash.array.length > 0 ? 'butt' : 'round'),
      join: resolved.join ?? 'round',
      dashMm: dash.array,
      periodMm: dash.period,
      layer: this.layerOf(style.layer),
    };
    this.pens.set(key, pen);
    return pen;
  }

  /**
   * A linetype's pattern as a PDF-style dash array in millimetres on the page: dashes are on, gaps off, a dot is a dash as long as the
   * line is wide (taken from the gap after it, so the period is exact). A pattern whose period is under 0.2 mm is a solid line.
   */
  private dashOf(style: DrawStyle, widthMm: number): { array: number[]; period: number } {
    const none = { array: [] as number[], period: 0 };
    if (style.linetype <= 0) return none;
    const data = this.context.linetypes.data;
    const base = style.linetype * ROW_FLOATS;
    if (base + ROW_FLOATS > data.length) return none;
    const count = data[base + 1];
    const mode = data[base + 2];
    const unit = (mode > 0 ? this.view.worldPerMm : 1) * style.pattern * this.view.mmPerWorld;
    const pieces: { on: boolean; length: number; dot: boolean }[] = [];
    for (let i = 0; i < count; i++) {
      const e = data[base + 4 + i];
      const on = e >= 0;
      const length = Math.abs(e) * unit;
      const last = pieces[pieces.length - 1];
      if (last !== undefined && last.on === on && length > 0 && !last.dot) last.length += length;
      else pieces.push({ on, length, dot: on && e === 0 });
    }
    if (pieces.length === 0) return none;
    // A dot is as long as the line is wide, taken from the gap after it (or before it).
    pieces.forEach((piece, i) => {
      if (!piece.dot) return;
      const gap = pieces[(i + 1) % pieces.length];
      const take = gap.on ? 0 : Math.min(widthMm, gap.length / 2);
      piece.length = take > 0 ? take : widthMm;
      if (!gap.on) gap.length -= take;
    });
    const array: number[] = [];
    let expect = true;
    for (const piece of pieces) {
      if (piece.on !== expect) array.push(0);
      array.push(piece.length);
      expect = !piece.on;
    }
    if (array.length % 2 === 1) array.push(0);
    const period = array.reduce((a, b) => a + b, 0);
    if (!(period >= 0.2)) return none;
    return { array, period };
  }

  private switchTo(layer: Layer | null): void {
    if (layer !== this.currentLayer) {
      this.currentLayer = layer;
      this.switchLayer(layer);
    }
  }

  // ------------------------------------------------------------------------------------------ the DrawSink

  private at(p: Vec2): [number, number] {
    const m = this.view.matrix;
    return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
  }

  segment(a: Vec2, b: Vec2, dist: number, style: DrawStyle, chord?: boolean): void {
    void chord;
    const pen = this.begin(style);
    if (pen === null) return;
    const [ax, ay] = this.at(a);
    const [bx, by] = this.at(b);
    const d = dist * this.view.mmPerWorld;
    this.join(pen, ax, ay, d);
    this.path.lineTo(bx, by);
    this.pathPieces++;
    this.nextDist = d + Math.hypot(bx - ax, by - ay);
    if (this.inText) {
      this.extendTextBox(ax, ay, bx, by);
      this.textLayer ??= pen.layer;
    }
  }

  arc(center: Vec2, radius: number, start: number, sweep: number, dist: number, style: DrawStyle): void {
    const pen = this.begin(style);
    if (pen === null) return;
    const m = this.view.matrix;
    const [cx, cy] = this.at(center);
    const k = this.view.mmPerWorld;
    // The direction of the arc's start through the linear part, and whether the view mirrors.
    const mirrored = m[0] * m[3] - m[1] * m[2] < 0;
    const angle = (theta: number): number => Math.atan2(m[1] * Math.cos(theta) + m[3] * Math.sin(theta), m[0] * Math.cos(theta) + m[2] * Math.sin(theta));
    const s = angle(start);
    const sw = mirrored ? -sweep : sweep;
    const r = radius * k;
    const sx = cx + r * Math.cos(s);
    const sy = cy + r * Math.sin(s);
    const d = dist * k;
    this.join(pen, sx, sy, d);
    this.path.arc(cx, cy, r, s, sw);
    this.pathPieces++;
    this.pathArcs++;
    this.nextDist = d + Math.abs(r * sw);
    if (this.inText) this.extendTextBox(cx - r, cy - r, cx + r, cy + r);
  }

  /** Continues the open path when the new piece belongs to it; else strokes it and starts one at (x, y). */
  private join(pen: PenSpec, x: number, y: number, dist: number): void {
    if (this.pathPen !== null && this.pathPen.id === pen.id && this.pathPen.layer === pen.layer) {
      const near = Math.abs(x - this.path.x) <= EPS_MM && Math.abs(y - this.path.y) <= EPS_MM;
      if (near && (pen.periodMm === 0 || Math.abs(dist - this.nextDist) <= Math.max(EPS_MM, Math.abs(dist) * 1e-9))) return;
    }
    this.flushPath();
    this.pathPen = pen;
    this.pathStart = [x, y];
    this.pathPieces = 0;
    this.pathArcs = 0;
    this.startDist = dist;
    this.path.moveTo(x, y);
  }

  private flushPath(): void {
    const pen = this.pathPen;
    if (pen === null) return;
    this.pathPen = null;
    const meets = Math.abs(this.pathStart[0] - this.path.x) <= EPS_MM && Math.abs(this.pathStart[1] - this.path.y) <= EPS_MM;
    const closed = meets && (this.pathArcs > 0 || this.pathPieces >= 3);
    this.switchTo(pen.layer);
    this.phase = this.startDist;
    this.strokePath(this.path, pen, closed);
    this.paths++;
    this.path.clear();
  }

  /** Where in the pattern the path that is being written starts, in mm along the entity. */
  protected phase = 0;

  /**
   * The size of a point symbol on paper, in millimetres (D16): `$PDSIZE` above zero is a size in drawing units, so it scales with the
   * view; below zero it is that percentage of the height of the view (the screen's height, on a plot the viewport's); zero is 5 % of it,
   * AutoCAD's own default. With no height known the fixed 1 mm of the screen symbol is used.
   */
  private pointSizeMm(): number {
    const size = this.context.document.header.pointDisplaySize;
    if (size > 0) return size * this.view.mmPerWorld;
    const height = this.view.heightMm;
    if (height === undefined || !(height > 0)) return 1;
    return (size === 0 ? 0.05 : Math.min(1, -size / 100)) * height;
  }

  point(at: Vec2, style: DrawStyle): void {
    const pen = this.begin(style);
    if (pen === null) return;
    this.flush();
    const symbol = pointSymbolOf(this.context.document.header.pointDisplayMode);
    if (symbol.figure === 1 && !symbol.circle && !symbol.square) return;
    if (symbol.figure !== 0 || symbol.circle || symbol.square) {
      const [cx, cy] = this.at(at);
      const h = this.pointSizeMm() / 2;
      const path = new PathBuf();
      this.switchTo(pen.layer);
      const line = (x0: number, y0: number, x1: number, y1: number): void => {
        path.moveTo(x0, y0);
        path.lineTo(x1, y1);
      };
      if (symbol.figure === 2) {
        line(cx - h, cy, cx + h, cy);
        line(cx, cy - h, cx, cy + h);
      } else if (symbol.figure === 3) {
        line(cx - h, cy - h, cx + h, cy + h);
        line(cx - h, cy + h, cx + h, cy - h);
      } else if (symbol.figure === 4) line(cx, cy, cx, cy + h);
      else if (symbol.figure === 0) {
        const dot = new PathBuf();
        const r = Math.max(pen.widthMm, 0.1, this.minLineMm) / 2;
        dot.moveTo(cx + r, cy);
        dot.arc(cx, cy, r, 0, Math.PI);
        dot.arc(cx, cy, r, Math.PI, Math.PI);
        dot.close();
        this.fillPath(dot, pen.rgb, 1);
      }
      this.strokePath(path, pen, false);
      if (symbol.circle) {
        const ring = new PathBuf();
        ring.moveTo(cx + h, cy);
        ring.arc(cx, cy, h, 0, Math.PI);
        ring.arc(cx, cy, h, Math.PI, Math.PI);
        ring.close();
        this.strokePath(ring, pen, true);
      }
      if (symbol.square) {
        const box = new PathBuf();
        box.moveTo(cx - h, cy - h);
        box.lineTo(cx + h, cy - h);
        box.lineTo(cx + h, cy + h);
        box.lineTo(cx - h, cy + h);
        box.close();
        this.strokePath(box, pen, true);
      }
      this.paths++;
      return;
    }
    const [x, y] = this.at(at);
    const r = Math.max(pen.widthMm, 0.1, this.minLineMm) / 2;
    const dot = new PathBuf();
    dot.moveTo(x + r, y);
    dot.arc(x, y, r, 0, Math.PI);
    dot.arc(x, y, r, Math.PI, Math.PI);
    dot.close();
    this.switchTo(pen.layer);
    this.fillPath(dot, pen.rgb, 1);
    this.paths++;
  }

  fill(loops: number[][], style: DrawStyle, pattern: FillPattern | null, alpha?: number): void {
    const pen = this.begin(style);
    if (pen === null) return;
    this.flushPath();
    if (this.inText) this.flushTextGlyphsOnly();
    const path = new PathBuf();
    const m = this.view.matrix;
    for (const loop of loops) {
      if (loop.length < 6) continue;
      for (let i = 0; i + 1 < loop.length; i += 2) {
        const x = m[0] * loop[i] + m[2] * loop[i + 1] + m[4];
        const y = m[1] * loop[i] + m[3] * loop[i + 1] + m[5];
        if (i === 0) path.moveTo(x, y);
        else path.lineTo(x, y);
        if (this.inText) this.extendTextBox(x, y, x, y);
      }
      path.close();
    }
    if (path.empty) return;
    this.switchTo(pen.layer);
    const opacity = alpha === undefined ? 1 : Math.max(0, Math.min(1, alpha));
    if (pattern === null) this.fillPath(path, this.gradientRgb() ?? pen.rgb, opacity);
    else this.fillHatch(path, pen.rgb, this.hatchOf(pattern, pen), opacity);
    this.paths++;
  }

  /**
   * An entity starts, with its handle in hex: a sink made with `entityGroups` ends the open path (so the merged path stops at the
   * entity's edge) and opens its group. Any other sink ignores the call.
   */
  beginEntity(handle: string): void {
    if (!this.entityGroups) return;
    this.flush();
    this.openEntityGroup(handle);
  }

  /** The entity ended: what it left open is written inside its group, then the group closes. */
  endEntity(): void {
    if (!this.entityGroups) return;
    this.flush();
    this.closeEntityGroup();
  }

  protected openEntityGroup(_handle: string): void {
    /* a file without groups has nothing to open */
  }

  protected closeEntityGroup(): void {
    /* a file without groups has nothing to close */
  }

  /** The top-level entity being drawn, set by the sheet before each entity (named styles, gradients). */
  currentEntity: Entity | null = null;

  /**
   * The opacity (0 to 1) the entity being drawn is shown at: an animation frame fades a shape without changing its own transparency
   * (D14). The sheet sets it from the source's `opacityOf` before each entity; only a picture (CanvasSink) applies it.
   */
  entityOpacity = 1;

  /**
   * A gradient hatch is filled with the mean of its colours, and the plot says so (note `gradient-as-mean-colour`; D15): a PDF shading
   * would need the hatch's own box and angle, which the draw sink does not carry. A one-colour gradient mixes its colour with white by
   * its tint, so its mean sits halfway between the two.
   */
  private gradientRgb(): Rgb | null {
    const hatch = this.currentEntity;
    if (!(hatch instanceof Hatch) || !hatch.gradientColor.enabled || hatch.gradientColor.colors.length === 0) return null;
    const colors = hatch.gradientColor.colors;
    let r = 0;
    let g = 0;
    let b = 0;
    for (const entry of colors) {
      r += entry.color.r;
      g += entry.color.g;
      b += entry.color.b;
    }
    r /= colors.length;
    g /= colors.length;
    b /= colors.length;
    if (hatch.gradientColor.isSingleColorGradient) {
      const t = Math.min(1, Math.max(0, hatch.gradientColor.colorTint));
      r = (r + (r * t + 255 * (1 - t))) / 2;
      g = (g + (g * t + 255 * (1 - t))) / 2;
      b = (b + (b * t + 255 * (1 - t))) / 2;
    }
    if (!this.notes.unsupported.includes('gradient-as-mean-colour')) this.notes.unsupported.push('gradient-as-mean-colour');
    return [Math.round(r), Math.round(g), Math.round(b)];
  }

  private hatchOf(pattern: FillPattern, pen: PenSpec): HatchSpec {
    const m = this.view.matrix;
    const k = this.view.mmPerWorld;
    const mirrored = m[0] * m[3] - m[1] * m[2] < 0;
    // The family's direction through the linear part.
    const angle = Math.atan2(m[1] * Math.cos(pattern.angle) + m[3] * Math.sin(pattern.angle), m[0] * Math.cos(pattern.angle) + m[2] * Math.sin(pattern.angle));
    void mirrored;
    const spacingWorld = pattern.mm !== undefined ? pattern.mm * this.view.worldPerMm : pattern.spacing;
    const [ox, oy] = this.at([0, 0]);
    return { angle, spacingMm: spacingWorld * k, widthMm: Math.min(pen.widthMm, spacingWorld * k * 0.5), origin: [ox, oy] };
  }

  glyph(matrix: Matrix, glyph: GlyphRef, style: DrawStyle): void {
    const pen = this.begin(style);
    if (pen === null) return;
    this.flushPath();
    const m = this.view.matrix;
    const place: Matrix = [
      m[0] * matrix[0] + m[2] * matrix[1],
      m[1] * matrix[0] + m[3] * matrix[1],
      m[0] * matrix[2] + m[2] * matrix[3],
      m[1] * matrix[2] + m[3] * matrix[3],
      m[0] * matrix[4] + m[2] * matrix[5] + m[4],
      m[1] * matrix[4] + m[3] * matrix[5] + m[5],
    ];
    const entry: GlyphPlace = { matrix: place, glyph, rgb: pen.rgb, layer: pen.layer };
    if (this.inText) {
      this.textGlyphs.push(entry);
      this.textLayer = pen.layer;
    } else {
      this.writeGlyphs([entry]);
      this.glyphs++;
    }
  }

  text(begin: boolean, content?: string): void {
    if (begin) {
      this.flushPath();
      this.inText = true;
      this.textGlyphs = [];
      this.textBox = null;
      this.textOrigin = null;
      this.textContent = content ?? '';
      this.textLayer = null;
    } else {
      this.flushText();
    }
  }

  /** The pen position of the glyph whose strokes follow (a stroke font's text): the first one is where the text is, on its baseline. */
  pen(x: number, y: number): void {
    if (this.inText && this.textOrigin === null) this.textOrigin = this.at([x, y]);
  }

  private extendTextBox(x0: number, y0: number, x1: number, y1: number): void {
    const b = this.textBox;
    const [lx, hx] = x0 < x1 ? [x0, x1] : [x1, x0];
    const [ly, hy] = y0 < y1 ? [y0, y1] : [y1, y0];
    if (b === null) this.textBox = [lx, ly, hx, hy];
    else {
      b[0] = Math.min(b[0], lx);
      b[1] = Math.min(b[1], ly);
      b[2] = Math.max(b[2], hx);
      b[3] = Math.max(b[3], hy);
    }
  }

  private flushTextGlyphsOnly(): void {
    if (this.textGlyphs.length === 0) return;
    this.switchTo(this.textGlyphs[0].layer);
    this.writeGlyphs(this.textGlyphs);
    this.glyphs += this.textGlyphs.length;
    this.textGlyphs = [];
  }

  private flushText(): void {
    this.flushPath();
    if (!this.inText) return;
    this.inText = false;
    this.flushTextGlyphsOnly();
    if (this.textBox !== null && this.textContent.trim() !== '') {
      this.switchTo(this.textLayer);
      this.writeStrokeText(this.textContent, this.textBox, this.textLayer, this.textOrigin);
    }
    this.textBox = null;
    void this.textRgb;
  }

  image(matrix: Matrix, entity: RasterImage, clip: number[] | null, style: DrawStyle): void {
    const pen = this.begin(style);
    if (pen === null) return;
    this.flush();
    const m = this.view.matrix;
    const place: Matrix = [
      m[0] * matrix[0] + m[2] * matrix[1],
      m[1] * matrix[0] + m[3] * matrix[1],
      m[0] * matrix[2] + m[2] * matrix[3],
      m[1] * matrix[2] + m[3] * matrix[3],
      m[0] * matrix[4] + m[2] * matrix[5] + m[4],
      m[1] * matrix[4] + m[3] * matrix[5] + m[5],
    ];
    const page = clip === null ? null : this.mapPoints(clip);
    this.switchTo(pen.layer);
    this.writeImage(place, entity, page, Math.max(0, Math.min(1, 1 - entity.fade / 100)), pen.layer);
  }

  underlay(matrix: Matrix, entity: PdfUnderlay, clip: number[] | null, style: DrawStyle): void {
    const pen = this.begin(style);
    if (pen === null) return;
    this.flush();
    const m = this.view.matrix;
    const place: Matrix = [
      m[0] * matrix[0] + m[2] * matrix[1],
      m[1] * matrix[0] + m[3] * matrix[1],
      m[0] * matrix[2] + m[2] * matrix[3],
      m[1] * matrix[2] + m[3] * matrix[3],
      m[0] * matrix[4] + m[2] * matrix[5] + m[4],
      m[1] * matrix[4] + m[3] * matrix[5] + m[5],
    ];
    const page = clip === null ? null : this.mapPoints(clip);
    this.switchTo(pen.layer);
    this.writeUnderlay(place, entity, page, Math.max(0, Math.min(1, 1 - entity.fade / 100)), pen.layer);
  }

  private mapPoints(points: readonly number[]): number[] {
    const out: number[] = [];
    for (let i = 0; i + 1 < points.length; i += 2) out.push(...this.at([points[i], points[i + 1]]));
    return out;
  }

  /** The page-space frame of an entity that was refused: nothing to add here, a backend may draw it. */
  protected static notesOf(): PlotNotes {
    return emptyNotes();
  }
}

/** A glyph's outline as a path through `matrix` (a font that cannot be embedded, a file without fonts). Curves stay curves. */
export function glyphPath(commands: readonly GlyphCommand[], matrix: Matrix, into = new PathBuf()): PathBuf {
  let px = 0;
  let py = 0;
  const x = (u: number, v: number): number => matrix[0] * u + matrix[2] * v + matrix[4];
  const y = (u: number, v: number): number => matrix[1] * u + matrix[3] * v + matrix[5];
  for (const c of commands) {
    switch (c[0]) {
      case 'M':
        into.moveTo(x(c[1], c[2]), y(c[1], c[2]));
        px = c[1];
        py = c[2];
        break;
      case 'L':
        into.lineTo(x(c[1], c[2]), y(c[1], c[2]));
        px = c[1];
        py = c[2];
        break;
      case 'Q': {
        // A quadratic curve as the cubic that has the same shape.
        const c1x = px + (2 / 3) * (c[1] - px);
        const c1y = py + (2 / 3) * (c[2] - py);
        const c2x = c[3] + (2 / 3) * (c[1] - c[3]);
        const c2y = c[4] + (2 / 3) * (c[2] - c[4]);
        into.curveTo(x(c1x, c1y), y(c1x, c1y), x(c2x, c2y), y(c2x, c2y), x(c[3], c[4]), y(c[3], c[4]));
        px = c[3];
        py = c[4];
        break;
      }
      case 'C':
        into.curveTo(x(c[1], c[2]), y(c[1], c[2]), x(c[3], c[4]), y(c[3], c[4]), x(c[5], c[6]), y(c[5], c[6]));
        px = c[5];
        py = c[6];
        break;
      case 'Z':
        into.close();
        break;
    }
  }
  return into;
}

export type { Entity };
