// The SVG sink (annotation PRD D16): the same drawing code, in millimetres, with layers as groups.
//
// Text is real text where the font is one Mercator ships (Liberation, Carlito: the viewer needs them by name) and outlines everywhere
// else, so a file looks the same on a machine without the user's fonts. A stroke font's text is strokes. An image is embedded as a
// data URI (JPEG and PNG as they are). A PDF underlay cannot be written to SVG, and the notes say so.

import type { Layer, RasterImage } from '@mintplayer/mercator-cad';
import type { Matrix, Rgb } from '@mintplayer/mercator-render';
import { glyphPath, PathBuf, PlotSink, type GlyphPlace, type HatchSpec, type PenSpec, type PlotSinkOptions } from './plot-sink';
import type { PlotSource } from './types';

const num = (v: number): string => {
  const s = v.toFixed(3);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
};
const hex = (c: Rgb): string => '#' + [c[0], c[1], c[2]].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface SvgSinkOptions extends PlotSinkOptions {
  widthMm: number;
  heightMm: number;
  /** `transparent` leaves out the white page rectangle. Default white. */
  background?: 'white' | 'transparent';
}

export class SvgSink extends PlotSink {
  private readonly transparent: boolean;
  /** The handle of the entity being drawn when entity groups are on, and whether its `<g>` is written yet (it is written with the first output). */
  private entity: string | null = null;
  private entityOpen = false;
  private readonly parts: string[] = [];
  private buffer = '';
  private readonly defs: string[] = [];
  private nextId = 1;
  private layerOpen = false;
  private clips = 0;
  private readonly images = new Map<RasterImage, { href: string } | null>();
  private readonly patterns = new Map<string, string>();
  private readonly widthMm: number;
  private readonly heightMm: number;

  constructor(options: SvgSinkOptions) {
    super(options);
    this.widthMm = options.widthMm;
    this.heightMm = options.heightMm;
    this.transparent = options.background === 'transparent';
  }

  /** Writes inside the entity's group, which opens at the first thing the entity writes (an entity that draws nothing leaves no empty group). */
  private put(s: string): void {
    if (this.entity !== null && !this.entityOpen) {
      this.entityOpen = true;
      this.raw(`<g data-handle="${esc(this.entity)}">\n`);
    }
    this.raw(s);
  }

  protected override openEntityGroup(handle: string): void {
    this.entity = handle;
    this.entityOpen = false;
  }

  protected override closeEntityGroup(): void {
    if (this.entityOpen) this.raw('</g>\n');
    this.entity = null;
    this.entityOpen = false;
  }

  private raw(s: string): void {
    this.buffer += s;
    if (this.buffer.length > 1 << 16) {
      this.parts.push(this.buffer);
      this.buffer = '';
    }
  }

  /** The finished document as parts of text (join them, or make a Blob). */
  finish(): string[] {
    this.flush();
    if (this.layerOpen) this.put('</g>\n');
    this.layerOpen = false;
    const head =
      `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${num(this.widthMm)}mm" height="${num(this.heightMm)}mm" viewBox="0 0 ${num(this.widthMm)} ${num(this.heightMm)}">\n` +
      (this.transparent ? '' : `<rect width="${num(this.widthMm)}" height="${num(this.heightMm)}" fill="#ffffff"/>\n`) +
      (this.defs.length > 0 ? `<defs>\n${this.defs.join('\n')}\n</defs>\n` : '');
    const out = [head, ...this.parts, this.buffer, '</svg>\n'];
    this.parts.length = 0;
    this.buffer = '';
    return out;
  }

  // ------------------------------------------------------------------------------------------ backend

  protected switchLayer(layer: Layer | null): void {
    // The entity's group sits inside the layer's: a layer change in the middle of an entity closes it and the entity reopens in the new one.
    if (this.entityOpen) {
      this.raw('</g>\n');
      this.entityOpen = false;
    }
    if (this.layerOpen) this.raw('</g>\n');
    this.layerOpen = true;
    this.raw(layer === null ? '<g>\n' : `<g id="layer-${this.nextId++}" data-layer="${esc(layer.name)}">\n`);
  }

  private y(y: number): number {
    return this.heightMm - y;
  }

  private d(path: PathBuf, closeFill = false): string {
    const o = path.ops;
    let d = '';
    let x = 0;
    let y = 0;
    for (let i = 0; i < o.length; ) {
      switch (o[i]) {
        case PathBuf.M:
          x = o[i + 1];
          y = o[i + 2];
          d += `M${num(x)} ${num(this.y(y))}`;
          i += 3;
          break;
        case PathBuf.L:
          x = o[i + 1];
          y = o[i + 2];
          d += `L${num(x)} ${num(this.y(y))}`;
          i += 3;
          break;
        case PathBuf.C:
          d += `C${num(o[i + 1])} ${num(this.y(o[i + 2]))} ${num(o[i + 3])} ${num(this.y(o[i + 4]))} ${num(o[i + 5])} ${num(this.y(o[i + 6]))}`;
          x = o[i + 5];
          y = o[i + 6];
          i += 7;
          break;
        case PathBuf.A: {
          const [cx, cy, r, start, sweep] = [o[i + 1], o[i + 2], o[i + 3], o[i + 4], o[i + 5]];
          // An SVG arc is under a half turn, or ambiguous: cut it in pieces of at most a quarter.
          const pieces = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9));
          for (let k = 1; k <= pieces; k++) {
            const a = start + (sweep * k) / pieces;
            x = cx + r * Math.cos(a);
            y = cy + r * Math.sin(a);
            d += `A${num(r)} ${num(r)} 0 0 ${sweep > 0 ? 0 : 1} ${num(x)} ${num(this.y(y))}`;
          }
          i += 6;
          break;
        }
        default:
          d += 'Z';
          i += 1;
      }
    }
    void closeFill;
    return d;
  }

  protected strokePath(path: PathBuf, pen: PenSpec, closed: boolean): void {
    let d = this.d(path);
    if (closed) d += 'Z';
    const dash = pen.dashMm.length > 0 ? ` stroke-dasharray="${pen.dashMm.map(num).join(' ')}" stroke-dashoffset="${num(this.phase % (pen.periodMm || 1))}"` : '';
    this.put(
      `<path d="${d}" fill="none" stroke="${hex(pen.rgb)}" stroke-width="${num(pen.widthMm)}" stroke-linecap="${pen.cap}" stroke-linejoin="${pen.join}"${dash}/>\n`,
    );
  }

  protected fillPath(path: PathBuf, rgb: Rgb, alpha: number): void {
    this.put(`<path d="${this.d(path)}" fill="${hex(rgb)}" fill-rule="evenodd"${alpha < 1 ? ` fill-opacity="${num(alpha)}"` : ''}/>\n`);
  }

  protected fillHatch(path: PathBuf, rgb: Rgb, hatch: HatchSpec, alpha: number): void {
    const key = [num(hatch.angle), num(hatch.spacingMm), num(hatch.widthMm), num(hatch.origin[0]), num(hatch.origin[1]), hex(rgb)].join('|');
    let id = this.patterns.get(key);
    if (id === undefined) {
      id = `h${this.nextId++}`;
      this.patterns.set(key, id);
      const deg = (-hatch.angle * 180) / Math.PI;
      this.defs.push(
        `<pattern id="${id}" patternUnits="userSpaceOnUse" width="1" height="${num(hatch.spacingMm)}" patternTransform="translate(${num(hatch.origin[0])} ${num(this.y(hatch.origin[1]))}) rotate(${num(deg)})">` +
          `<rect x="0" y="0" width="1" height="${num(Math.max(hatch.widthMm, 0.02))}" fill="${hex(rgb)}"/></pattern>`,
      );
    }
    this.put(`<path d="${this.d(path)}" fill="url(#${id})" fill-rule="evenodd"${alpha < 1 ? ` fill-opacity="${num(alpha)}"` : ''}/>\n`);
  }

  private svgMatrix(m: Matrix): string {
    return `matrix(${num(m[0])} ${num(-m[1])} ${num(-m[2])} ${num(m[3])} ${num(m[4])} ${num(this.y(m[5]))})`;
  }

  protected writeGlyphs(glyphs: readonly GlyphPlace[]): void {
    for (const g of glyphs) {
      const font = g.glyph.font;
      const shipped = font.file !== undefined && font.kind === 'outline' && !font.id.startsWith('user:');
      if (shipped && g.glyph.char.trim() !== '') {
        const em = (font.file as NonNullable<typeof font.file>).unitsPerHeight;
        void em;
        // The font size is one em in glyph space: the font's units per em over its units per text height.
        const size = font.file !== undefined ? this.emOf(font) : 1;
        this.put(
          `<text transform="${this.svgMatrix(g.matrix)}" font-family="${esc(font.name)}" font-size="${num(size)}" fill="${hex(g.rgb)}">${esc(g.glyph.char)}</text>\n`,
        );
      } else {
        const shape = font.shape(g.glyph.char);
        if (shape !== null) this.fillPath(glyphPath(shape.commands, g.matrix), g.rgb, 1);
      }
    }
  }

  private readonly ems = new WeakMap<object, number>();
  private emOf(font: { file?: { bytes: Uint8Array; unitsPerHeight: number } }): number {
    const file = font.file as { bytes: Uint8Array; unitsPerHeight: number };
    let em = this.ems.get(file.bytes);
    if (em === undefined) {
      // head.unitsPerEm: find the 'head' table in the font directory.
      const view = new DataView(file.bytes.buffer, file.bytes.byteOffset, file.bytes.byteLength);
      const tables = view.getUint16(4);
      let units = 2048;
      for (let t = 0; t < tables; t++) {
        const at = 12 + t * 16;
        const tag = String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
        if (tag === 'head') units = view.getUint16(view.getUint32(at + 8) + 18) || 2048;
      }
      em = units / file.unitsPerHeight;
      this.ems.set(file.bytes, em);
    }
    return em;
  }

  protected override writeStrokeText(content: string, box: readonly [number, number, number, number]): void {
    // Text to search in, not drawn: transparent, one line to a line of the box.
    const lines = content.split('\n').filter((l) => l.trim() !== '');
    if (lines.length === 0) return;
    const lineHeight = (box[3] - box[1]) / lines.length;
    lines.forEach((line, n) => {
      const base = box[3] - (n + 1) * lineHeight + lineHeight * 0.2;
      this.put(`<text x="${num(box[0])}" y="${num(this.y(base))}" font-size="${num(lineHeight * 0.8)}" fill-opacity="0" textLength="${num(box[2] - box[0])}">${esc(line)}</text>\n`);
    });
  }

  async prepare(source: PlotSource, entity: RasterImage | { definition: unknown }): Promise<void> {
    if (!('brightness' in entity)) {
      if (!this.notes.unsupported.includes('underlay-in-svg')) this.notes.unsupported.push('underlay-in-svg');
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
      else if (!this.notes.unsupported.includes('image-format-in-svg')) this.notes.unsupported.push('image-format-in-svg');
      return;
    }
    let binary = '';
    for (let i = 0; i < input.data.length; i += 0x8000) binary += String.fromCharCode(...input.data.subarray(i, i + 0x8000));
    this.images.set(image, { href: `data:image/${input.kind === 'jpeg' ? 'jpeg' : 'png'};base64,${btoa(binary)}` });
  }

  protected writeImage(matrix: Matrix, entity: RasterImage, clip: readonly number[] | null, alpha: number): void {
    const image = this.images.get(entity);
    if (image === undefined || image === null) return;
    const flipped: Matrix = [matrix[0], matrix[1], -matrix[2], -matrix[3], matrix[4] + matrix[2], matrix[5] + matrix[3]];
    const clipped = this.openClip(clip);
    this.put(`<image href="${image.href}" width="1" height="1" preserveAspectRatio="none" transform="matrix(${num(flipped[0])} ${num(-flipped[1])} ${num(flipped[2])} ${num(-flipped[3])} ${num(flipped[4])} ${num(this.y(flipped[5]))})"${alpha < 1 ? ` opacity="${num(alpha)}"` : ''}/>\n`);
    if (clipped) this.put('</g>\n');
  }

  private openClip(polygon: readonly number[] | null): boolean {
    if (polygon === null || polygon.length < 6) return false;
    const id = `c${this.nextId++}`;
    let d = '';
    for (let i = 0; i + 1 < polygon.length; i += 2) d += `${i === 0 ? 'M' : 'L'}${num(polygon[i])} ${num(this.y(polygon[i + 1]))}`;
    this.defs.push(`<clipPath id="${id}"><path d="${d}Z"/></clipPath>`);
    this.put(`<g clip-path="url(#${id})">\n`);
    return true;
  }

  beginClip(polygon: readonly number[]): void {
    this.flush();
    if (this.layerOpen) this.put('</g>\n');
    this.layerOpen = false;
    this.forgetLayer();
    this.openClip(polygon);
    this.clips++;
  }

  endClip(): void {
    this.flush();
    if (this.layerOpen) this.put('</g>\n');
    this.layerOpen = false;
    this.put('</g>\n');
    this.clips--;
    this.forgetLayer();
  }
}
