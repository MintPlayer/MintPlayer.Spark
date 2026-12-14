// The PDF sink (annotation PRD D13, D14): the drawing code's output written to `@mintplayer/mercator-pdf`.
//
// Decisions, each with its reason:
// - Points are turned to PDF points here, not by a `cm`. A drawing in a national grid has coordinates of 150,000 and a PDF writes two
//   decimals: written as world units that is a centimetre; written as points on the page it is a quarter of a micrometre.
// - Paths are chained (the segments of a polyline become one path with its joins and one dash phase), see `PlotSink.join`.
// - Dashes are real PDF dashes, whatever the length of the path: they are exact, cost nothing, and a viewer draws them at any zoom.
//   A pattern whose period is under 0.2 mm is a solid line (a dash that small is a grey haze on paper).
// - A text in a TrueType font is real text from an embedded subset (searchable, one run per line). A stroke font's text is strokes with
//   invisible text over it. A font the licence forbids to embed is outlines (the pdf library throws, the sink notes it).
// - A pattern hatch is a tiling pattern: one small object for a hatch of any size, with the look of the lines; `hatchAsLines` asks for
//   the real lines instead.

import { adjustImage, adjustsAnything } from './image-adjust';
import { readKeyValues, underlayDefaultContrast, type Layer, type PdfUnderlay as UnderlayEntity, type RasterImage } from '@mintplayer/mercator-cad';
import { PdfFontError, PdfFontLicenceError, type Canvas, type GlyphRun, type PdfFont, type PdfFormRef, type PdfImage, type PdfLayer, type PdfWriter } from '@mintplayer/mercator-pdf';
import type { PdfUnderlay as UnderlayForm } from '@mintplayer/mercator-pdf';
import type { Matrix, Rgb } from '@mintplayer/mercator-render';
import { glyphPath, PathBuf, PlotSink, type GlyphPlace, type HatchSpec, type PenSpec, type PlotSinkOptions } from './plot-sink';
import type { PlotOptions, PlotSource } from './types';

/** Points in a millimetre. */
export const PT_PER_MM = 72 / 25.4;
const ARC_TOLERANCE_PT = 0.02;

/** The PDF layers of a file, by the drawing's layer name, so every page shares them (annotation PRD D14, D16). */
export class LayerRegistry {
  private readonly layers = new Map<string, PdfLayer>();

  constructor(private readonly writer: PdfWriter) {}

  of(layer: Layer): PdfLayer {
    let found = this.layers.get(layer.name);
    if (found === undefined) {
      found = this.writer.addLayer({ name: layer.name, visible: true, printable: true });
      this.layers.set(layer.name, found);
    }
    return found;
  }
}

/** What a file shares between its pages: fonts, images, layers, written once. */
export interface PdfShared {
  writer: PdfWriter;
  layers: LayerRegistry;
  fonts: Map<Uint8Array, PdfFont | null>;
  images: Map<RasterImage, PdfImage | null>;
  underlays: Map<UnderlayEntity, UnderlayForm | null>;
  /** The pages that are also drawn in greys (monochrome), by their own form. */
  greyPages: Map<PdfFormRef, PdfFormRef>;
  /** The image files already written, by what the source gave: one image placed twice is one object in the file. */
  imageByInput: Map<unknown, PdfImage | null>;
}

export function newShared(writer: PdfWriter): PdfShared {
  return { writer, layers: new LayerRegistry(writer), fonts: new Map(), images: new Map(), underlays: new Map(), greyPages: new Map(), imageByInput: new Map() };
}

export interface PdfSinkOptions extends PlotSinkOptions {
  /** Decodes what the plot cannot (see `PlotOptions.pixels`). */
  pixels?: PlotOptions['pixels'];
  /** The page's UserUnit (see the pdf library); 1 for an ordinary page. */
  userUnit?: number;
  shared: PdfShared;
  canvas: Canvas;
}

/** The names of the PDF layers switched off, kept on the underlay's definition by the app (a copy of the snap library's reader, which this library does not depend on). */
function layersOffOf(underlay: UnderlayEntity): string[] {
  if (underlay.definition === null) return [];
  const text = readKeyValues(underlay.definition, 'MERCATOR_UNDERLAY').get('layersOff');
  return typeof text === 'string' && text !== '' ? text.split('\n') : [];
}

export class PdfSink extends PlotSink {
  private canvas: Canvas;
  private readonly shared: PdfShared;
  /** Units of the canvas in a millimetre: points, or points over the page's UserUnit. */
  private k: number;
  private readonly pixels: PlotOptions['pixels'];

  constructor(options: PdfSinkOptions) {
    super(options);
    this.k = PT_PER_MM / (options.userUnit ?? 1);
    this.pixels = options.pixels;
    this.canvas = options.canvas;
    this.shared = options.shared;
  }

  /** Writes to another canvas from now on (the next page, or a form). */
  setCanvas(canvas: Canvas, userUnit = 1): void {
    this.flush();
    this.canvas = canvas;
    this.k = PT_PER_MM / userUnit;
    this.forgetLayer();
  }

  get target(): Canvas {
    return this.canvas;
  }

  // ------------------------------------------------------------------------------------------ images and underlays

  /** Reads the files an entity needs, before it is drawn (the drawing code is synchronous). */
  async prepare(source: PlotSource, entity: RasterImage | UnderlayEntity): Promise<void> {
    const name = (entity as RasterImage).definition?.fileName ?? (entity as UnderlayEntity).definition?.file ?? '?';
    if ('fade' in entity && 'clipBoundaryVertices' in entity && (entity as RasterImage).definition !== undefined && 'brightness' in entity) {
      const image = entity as RasterImage;
      if (this.shared.images.has(image)) return;
      let input = null;
      try {
        input = source.image === undefined ? null : await source.image(image);
      } catch {
        input = null;
      }
      if (input === null) {
        this.shared.images.set(image, null);
        this.notes.missingImages.push(name);
        return;
      }
      try {
        const adjust = { brightness: image.brightness, contrast: image.contrast, transparentWhite: (image.flags & 8) !== 0 };
        let toWrite = input;
        if (adjustsAnything(adjust)) {
          const changed = await adjustImage(input, adjust, this.pixels);
          if (changed !== null) toWrite = changed;
          else if (!this.notes.unsupported.includes('image-adjust-skipped')) this.notes.unsupported.push('image-adjust-skipped');
        }
        this.shared.images.set(image, await this.shared.writer.addImage(toWrite));
      } catch {
        this.shared.images.set(image, null);
        this.notes.missingImages.push(name);
      }
      return;
    }
    const underlay = entity as UnderlayEntity;
    // The PDF library has no blend modes, so a page cannot be turned grey or have its contrast changed; the page goes in as it is and the
    // plot says so. Which layers of the file are switched off is not in the drawing the cad library reads either.
    const asked: [boolean, string][] = [[underlay.contrast !== underlayDefaultContrast, 'underlay-contrast']];
    for (const [wanted, note] of asked) if (wanted && !this.notes.unsupported.includes(note)) this.notes.unsupported.push(note);
    if (this.shared.underlays.has(underlay)) return;
    let file = null;
    try {
      file = source.underlayFile === undefined ? null : await source.underlayFile(underlay);
    } catch {
      file = null;
    }
    if (file === null) {
      this.shared.underlays.set(underlay, null);
      this.notes.missingUnderlays.push(name);
      return;
    }
    const page = Number.parseInt(String((underlay.definition as { page?: string } | null)?.page ?? '1'), 10);
    try {
      this.shared.underlays.set(underlay, await this.shared.writer.addPdfPage(file.bytes, { pageIndex: Number.isFinite(page) && page > 0 ? page - 1 : 0, password: file.password, layersOff: layersOffOf(underlay) }));
    } catch {
      this.shared.underlays.set(underlay, null);
      this.notes.missingUnderlays.push(name);
    }
  }

  // ------------------------------------------------------------------------------------------ the backend

  protected switchLayer(layer: Layer | null): void {
    this.canvas.useLayer(layer === null ? null : this.shared.layers.of(layer));
  }

  private replay(path: PathBuf): void {
    const c = this.canvas;
    const o = path.ops;
    const k = this.k;
    for (let i = 0; i < o.length; ) {
      switch (o[i]) {
        case PathBuf.M:
          c.moveTo(o[i + 1] * k, o[i + 2] * k);
          i += 3;
          break;
        case PathBuf.L:
          c.lineTo(o[i + 1] * k, o[i + 2] * k);
          i += 3;
          break;
        case PathBuf.C:
          c.curveTo(o[i + 1] * k, o[i + 2] * k, o[i + 3] * k, o[i + 4] * k, o[i + 5] * k, o[i + 6] * k);
          i += 7;
          break;
        case PathBuf.A:
          c.arc(o[i + 1] * k, o[i + 2] * k, o[i + 3] * k, o[i + 4], o[i + 5], ARC_TOLERANCE_PT, true);
          i += 6;
          break;
        default:
          c.closePath();
          i += 1;
      }
    }
  }

  protected strokePath(path: PathBuf, pen: PenSpec, closed: boolean): void {
    const c = this.canvas;
    c.setStrokeColor(pen.rgb);
    c.setLineWidth(pen.widthMm * this.k);
    c.setLineCap(pen.cap);
    c.setLineJoin(pen.join);
    if (pen.dashMm.length > 0) c.setDash(pen.dashMm.map((d) => d * this.k), this.phase * this.k);
    else c.setDash([], 0);
    this.replay(path);
    if (closed) c.closeAndStroke();
    else c.stroke();
  }

  protected fillPath(path: PathBuf, rgb: Rgb, alpha: number): void {
    const c = this.canvas;
    c.setFillColor(rgb);
    if (alpha < 1) c.setOpacity(alpha, 1);
    this.replay(path);
    c.fill('evenodd');
    if (alpha < 1) c.setOpacity(1, 1);
  }

  protected fillHatch(path: PathBuf, rgb: Rgb, hatch: HatchSpec, alpha: number): void {
    const c = this.canvas;
    const k = this.k;
    const pattern = this.shared.writer.hatchPattern({
      angle: (hatch.angle * 180) / Math.PI,
      spacing: hatch.spacingMm * k,
      lineWidth: Math.max(hatch.widthMm * k, 0.05),
      origin: [hatch.origin[0] * k, hatch.origin[1] * k],
    });
    c.setFillPattern(pattern, rgb);
    if (alpha < 1) c.setOpacity(alpha, 1);
    this.replay(path);
    c.fill('evenodd');
    if (alpha < 1) c.setOpacity(1, 1);
  }

  private fontFor(glyph: GlyphPlace): { font: PdfFont; em: number } | null {
    const file = glyph.glyph.font.file;
    if (file === undefined || glyph.glyph.font.kind !== 'outline') return null;
    let font = this.shared.fonts.get(file.bytes);
    if (font === undefined) {
      try {
        font = this.shared.writer.embedFont(file.bytes);
      } catch (error) {
        if (error instanceof PdfFontLicenceError || error instanceof PdfFontError) {
          font = null;
          this.notes.fontsNotEmbedded.push(glyph.glyph.font.name);
        } else throw error;
      }
      this.shared.fonts.set(file.bytes, font);
    }
    return font === null ? null : { font, em: font.font.unitsPerEm / file.unitsPerHeight };
  }

  protected writeGlyphs(glyphs: readonly GlyphPlace[]): void {
    const c = this.canvas;
    let i = 0;
    while (i < glyphs.length) {
      const first = glyphs[i];
      const embedded = this.fontFor(first);
      if (embedded === null) {
        // A font that cannot be embedded, or has no file: its outline, filled.
        const shape = first.glyph.font.shape(first.glyph.char);
        if (shape !== null) this.fillPath(glyphPath(shape.commands, first.matrix), first.rgb, 1);
        i++;
        continue;
      }
      // A run: the glyphs of one font and one look that sit on one baseline, each where the font's advances put it, give or take
      // an adjustment (a width factor, a space the layout left out).
      const { font, em } = embedded;
      const m = first.matrix;
      const A = m[0] * this.k * em;
      const B = m[1] * this.k * em;
      const C = m[2] * this.k * em;
      const D = m[3] * this.k * em;
      const det = A * D - B * C;
      const runs: GlyphRun[] = [];
      let previous: GlyphPlace | null = null;
      let previousGid = 0;
      const spaceGid = font.glyphForCodePoint(32);
      const spaceAdvance = Math.max(font.advance(spaceGid), 1);
      let j = i;
      for (; j < glyphs.length; j++) {
        const g = glyphs[j];
        const ge = j === i ? embedded : this.fontFor(g);
        if (ge === null || ge.font !== font || g.rgb !== first.rgb && (g.rgb[0] !== first.rgb[0] || g.rgb[1] !== first.rgb[1] || g.rgb[2] !== first.rgb[2]) || g.layer !== first.layer) break;
        const gm = g.matrix;
        if (Math.abs(gm[0] - m[0]) > 1e-9 || Math.abs(gm[1] - m[1]) > 1e-9 || Math.abs(gm[2] - m[2]) > 1e-9 || Math.abs(gm[3] - m[3]) > 1e-9) break;
        const gid = g.glyph.font.file!.glyphId(g.glyph.char);
        if (previous !== null) {
          // Where this pen is, in the text space of the first glyph.
          const dx = (gm[4] - previous.matrix[4]) * this.k;
          const dy = (gm[5] - previous.matrix[5]) * this.k;
          const tx = (D * dx - C * dy) / det;
          const ty = (-B * dx + A * dy) / det;
          if (Math.abs(ty) > 1e-3 || det === 0) break;
          let gap = tx * 1000 - font.advance(previousGid);
          // A gap as wide as a space is a space: it stays in the text, for a search.
          while (gap > spaceAdvance * 0.45) {
            gap -= spaceAdvance;
            runs.push({ gid: spaceGid, text: ' ' });
            previousGid = spaceGid;
          }
          if (Math.abs(gap) > 0.5) {
            const owner = runs[runs.length - 1];
            runs[runs.length - 1] = { gid: owner.gid, text: owner.text, adjust: gap };
          }
        }
        runs.push({ gid, text: g.glyph.char });
        previous = g;
        previousGid = gid;
      }
      if (runs.length === 0) {
        i++;
        continue;
      }
      c.setFillColor(first.rgb);
      c.text(font, 1, runs, { matrix: [A, B, C, D, m[4] * this.k, m[5] * this.k] });
      i = j;
    }
  }

  protected override writeStrokeText(content: string, box: readonly [number, number, number, number], _layer: Layer | null, origin: readonly [number, number] | null): void {
    const lines = content.split('\n').filter((line) => line.trim() !== '');
    if (lines.length === 0) return;
    const [x0, y0, x1, y1] = box;
    const width = (x1 - x0) * this.k;
    if (!(width > 0)) return;
    const lineHeight = (y1 - y0) / lines.length;
    if (!(lineHeight > 0)) return;
    lines.forEach((line, n) => {
      // One line: it stands on the first pen position, where the text is. Several: spread over the strokes' box.
      const base = lines.length === 1 && origin !== null ? origin[1] : y1 - (n + 1) * lineHeight + lineHeight * 0.2;
      this.canvas.invisibleText(line, [1, 0, 0, lineHeight * 0.8 * this.k, x0 * this.k, base * this.k], width);
    });
  }

  private clipTo(clip: readonly number[] | null, inverted = false): boolean {
    if (clip === null || clip.length < 6) return false;
    const c = this.canvas;
    c.save();
    if (inverted) {
      // An inverted clip: a rectangle round the whole page and the boundary, cut with the even-odd rule, leaves what is outside the boundary.
      const big = 1e6 * this.k;
      c.moveTo(-big, -big);
      c.lineTo(big, -big);
      c.lineTo(big, big);
      c.lineTo(-big, big);
      c.closePath();
    }
    c.moveTo(clip[0] * this.k, clip[1] * this.k);
    for (let i = 2; i + 1 < clip.length; i += 2) c.lineTo(clip[i] * this.k, clip[i + 1] * this.k);
    c.closePath();
    c.clip(inverted ? 'evenodd' : 'nonzero');
    return true;
  }

  protected writeImage(matrix: Matrix, entity: RasterImage, clip: readonly number[] | null, alpha: number): void {
    const image = this.shared.images.get(entity);
    if (image === undefined || image === null) return;
    const c = this.canvas;
    const clipped = this.clipTo(clip, entity.clipMode === 1);
    if (!clipped) c.save();
    if (alpha < 1) c.setOpacity(alpha, alpha);
    c.drawImage(image, [matrix[0] * this.k, matrix[1] * this.k, matrix[2] * this.k, matrix[3] * this.k, matrix[4] * this.k, matrix[5] * this.k]);
    c.restore();
    this.forgetLayer();
  }

  protected override writeUnderlay(matrix: Matrix, entity: UnderlayEntity, clip: readonly number[] | null, alpha: number): void {
    const form = this.shared.underlays.get(entity);
    if (form === undefined || form === null) return;
    const c = this.canvas;
    const clipped = this.clipTo(clip);
    if (!clipped) c.save();
    if (alpha < 1) c.setOpacity(alpha, alpha);
    const place: Matrix = [matrix[0] * this.k, matrix[1] * this.k, matrix[2] * this.k, matrix[3] * this.k, matrix[4] * this.k, matrix[5] * this.k];
    if ((entity.flags & 4) === 0) c.drawForm(form, place);
    else {
      // The white of the grey page lets through what was drawn before it: Multiply with white changes nothing.
      c.setBlendMode('Multiply');
      c.drawForm(this.greyPage(form), place);
      c.setBlendMode('Normal');
    }
    c.restore();
    this.forgetLayer();
  }

  /**
   * A page in greys (monochrome): drawn on white in a group of its own, under a grey in the Color blend mode, which keeps the luminosity and
   * drops the colour. In a group, so that only the page turns grey, and not what the sheet already had there.
   */
  private greyPage(form: PdfFormRef): PdfFormRef {
    const known = this.shared.greyPages.get(form);
    if (known !== undefined) return known;
    const group = this.shared.writer.beginForm({ bbox: [0, 0, form.width, form.height], isolated: true });
    const page = (grey: number): void => {
      group.setFillColor([grey, grey, grey]);
      group.moveTo(0, 0);
      group.lineTo(form.width, 0);
      group.lineTo(form.width, form.height);
      group.lineTo(0, form.height);
      group.closePath();
      group.fill();
    };
    page(255);
    group.drawForm(form);
    group.setBlendMode('Color');
    page(128);
    void group.end();
    this.shared.greyPages.set(form, group);
    return group;
  }

  /** Clips what is drawn next to a polygon in page millimetres, until {@link endClip}. */
  beginClip(polygon: readonly number[]): void {
    this.flush();
    this.canvas.useLayer(null);
    this.forgetLayer();
    this.clipTo(polygon);
  }

  endClip(): void {
    this.flush();
    this.canvas.restore();
    this.forgetLayer();
  }
}
