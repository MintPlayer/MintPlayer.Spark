// The PDF writer (annotation PRD F4, D13, D14): objects and a cross-reference stream, pages whose content is cut into several streams,
// layers, forms, patterns, fonts, images and pages of other PDF files. It streams: a finished object goes to the output at once, and the
// output is a list of Blobs, so a drawing of a million paths takes a few tens of megabytes of memory over an empty page.
// It knows nothing of Mercator, CAD or Angular.

import { Canvas, type CanvasHost } from './canvas';
import { defaultDeflate, defaultInflate, deflateAll, type DeflateFactory, type InflateFunction } from './deflate';
import { type FontResource, InvisibleFont, PdfFont, type ObjectWriter, TrueTypeFont } from './font';
import { fnv64, hexString, makeNumberFormatter, utf8 } from './format';
import { IDENTITY, multiply, type Matrix } from './geometry';
import { type Color, PdfLayer, type PdfFormRef, type PdfImage, type PdfPatternRef } from './handles';
import { encodeImageData, imageKey, prepareImage, type ImageInput, type PreparedImage } from './image';
import { OutputSink, type PdfParts } from './output';
import {
  type DocumentInfo,
  type LayerGroup,
  type OutlineItem,
  type PageLabelRange,
  infoDictionary,
  layerDictionary,
  ocProperties,
  pageLabelsDictionary,
  writeOutline,
  xmpPacket,
} from './structure';
import type { PdfUnderlay, UnderlayHost, UnderlayOptions } from './underlay';

/** The longest side a page may have before viewers refuse it (PDF 1.7 annex C). Beyond it, `UserUnit` scales the page. */
export const MAX_PAGE_UNITS = 14400;

/** The default size of one content stream, in bytes before compression. See `PdfWriterOptions.contentChunkBytes`. */
export const DEFAULT_CONTENT_CHUNK_BYTES = 1 << 20;

export interface PdfWriterOptions extends DocumentInfo {
  /** Decimals in coordinates. Default 2 (1/100 of a point, a quarter of a micrometre on paper at 1:1). */
  readonly precision?: number;
  /**
   * How many bytes of content (before compression) go into one stream of a page. Default 1 MiB.
   * Why: one stream of 16 MB (1.1 million lines) took Chromium's viewer 10 to 40 s to show (annotation PRD S1), as it reads a stream whole
   * before it paints. At 1 MiB a stream compresses to roughly 100 to 200 KB, so the first picture needs about one sixteenth of that
   * read, and the cost of each extra stream is a 40-byte object and an array entry. Streams are cut between operators.
   */
  readonly contentChunkBytes?: number;
  /** Bytes kept in the heap before the output moves into a Blob. Default 8 MiB. */
  readonly spillBytes?: number;
  /** Compression, for an environment without `CompressionStream` or to use a faster one. */
  readonly deflate?: DeflateFactory;
  /** Decompression, for the PNG reader. */
  readonly inflate?: InflateFunction;
}

/** The options of a page. */
export interface PageOptions {
  /** Width in points (1/72 inch). Above 14,400 the page gets a `UserUnit` (see `PdfPage.userUnit`). */
  readonly width: number;
  readonly height: number;
  /** Force a UserUnit instead of choosing one. */
  readonly userUnit?: number;
  /** The page is shown turned by 0, 90, 180 or 270 degrees clockwise. */
  readonly rotate?: 0 | 90 | 180 | 270;
  /** The part of the page to show or print, in the page's units: x0 y0 x1 y1. */
  readonly cropBox?: readonly [number, number, number, number];
}

/** The options of a form. */
export interface FormOptions {
  /** The area of the form's own space that is drawn: x0 y0 x1 y1. */
  readonly bbox: readonly [number, number, number, number];
  /** Maps the form's space to the space it is placed in. */
  readonly matrix?: Matrix;
  /** A transparency group of its own: a blend mode inside it sees only what the form draws, and not the page under it. */
  readonly isolated?: boolean;
}

/** The options of a tiling pattern. */
export interface PatternOptions {
  /** One cell: x0 y0 x1 y1. */
  readonly bbox: readonly [number, number, number, number];
  readonly xStep: number;
  readonly yStep: number;
  /** Maps pattern space to the page's default space (not to the space of the form it is used in). */
  readonly matrix?: Matrix;
  /** A coloured pattern sets its own colours; an uncoloured one takes the colour it is selected with. */
  readonly coloured: boolean;
}

/** A hatch: parallel lines. */
export interface HatchOptions {
  /** Direction of the lines in degrees, counter-clockwise from the x axis. */
  readonly angle: number;
  /** Distance between two lines (in the units of the page). */
  readonly spacing: number;
  readonly lineWidth: number;
  /** Dashes along the lines. */
  readonly dash?: readonly number[];
  /** Without a colour the pattern is uncoloured, and takes the colour it is selected with. */
  readonly color?: Color;
  /** Where one of the lines passes. The hatch is anchored to the page's origin otherwise. */
  readonly origin?: readonly [number, number];
}

/** A page of the file. Draw on it, then `end()` it. */
export class PdfPage extends Canvas {
  /** The size of the page in its own units (points, or points divided by `userUnit`). */
  public readonly width: number;
  public readonly height: number;
  /** One unit of this page is `userUnit` points. 1 unless the page is larger than 14,400 points on a side. */
  public readonly userUnit: number;

  /** @internal */
  public constructor(
    private readonly owner: PdfWriter,
    host: CanvasHost,
    /** The index of the page in the file, from 0. */
    public readonly index: number,
    /** The page object's number. */
    public readonly num: number,
    private readonly options: PageOptions,
  ) {
    super(host, owner.chunkBytes, true);
    const longest = Math.max(options.width, options.height);
    if (!(options.width > 0) || !(options.height > 0) || !Number.isFinite(longest)) {
      throw new RangeError('PDF: a page needs a width and a height above 0');
    }
    this.userUnit = options.userUnit ?? (longest > MAX_PAGE_UNITS ? Math.ceil(longest / MAX_PAGE_UNITS) : 1);
    this.width = options.width / this.userUnit;
    this.height = options.height / this.userUnit;
  }

  protected override streamNumber(): number {
    return this.host.alloc();
  }

  /** Ends the page. Await it to see an error; the file's `finish()` waits for it too. */
  public end(): Promise<void> {
    const streams = this.closeContent();
    const resources = this.resourceDictionary();
    const f = makeNumberFormatter(6);
    return this.owner.enqueue(async () => {
      for (const stream of streams) {
        this.owner.writeBlobStream(stream.num, '/Filter /FlateDecode', await stream.data);
      }
      let body = `<< /Type /Page /Parent ${this.owner.pagesNum} 0 R /MediaBox [0 0 ${f(this.width)} ${f(this.height)}]`;
      if (this.options.cropBox) {
        body += ` /CropBox [${this.options.cropBox.map(f).join(' ')}]`;
      }
      if (this.userUnit !== 1) {
        body += ` /UserUnit ${f(this.userUnit)}`;
      }
      if (this.options.rotate) {
        body += ` /Rotate ${this.options.rotate}`;
      }
      body += ` /Contents [${streams.map((s) => `${s.num} 0 R`).join(' ')}] /Resources ${resources} >>`;
      this.owner.object(this.num, body);
      this.owner.markPageEnded(this.index);
    });
  }
}

/** A form XObject being drawn: a symbol, made once and placed many times. */
export class PdfForm extends Canvas implements PdfFormRef {
  public readonly width: number;
  public readonly height: number;

  /** @internal */
  public constructor(
    private readonly owner: PdfWriter,
    host: CanvasHost,
    public readonly num: number,
    private readonly options: FormOptions,
  ) {
    super(host, Number.POSITIVE_INFINITY, false);
    this.width = Math.abs(options.bbox[2] - options.bbox[0]);
    this.height = Math.abs(options.bbox[3] - options.bbox[1]);
  }

  protected override streamNumber(): number {
    return this.num;
  }

  public end(): Promise<void> {
    const streams = this.closeContent();
    const resources = this.resourceDictionary();
    const f = makeNumberFormatter(6);
    return this.owner.enqueue(async () => {
      let dictionary = `/Type /XObject /Subtype /Form /FormType 1 /BBox [${this.options.bbox.map(f).join(' ')}] /Resources ${resources} /Filter /FlateDecode`;
      if (this.options.matrix) {
        dictionary += ` /Matrix [${this.options.matrix.map(f).join(' ')}]`;
      }
      if (this.options.isolated) {
        dictionary += ' /Group << /S /Transparency /CS /DeviceRGB /I true >>';
      }
      this.owner.writeBlobStream(this.num, dictionary, await (streams[0] as { data: Promise<Blob> }).data);
    });
  }
}

/** A tiling pattern being drawn. */
export class PdfPattern extends Canvas implements PdfPatternRef {
  /** @internal */
  public constructor(
    private readonly owner: PdfWriter,
    host: CanvasHost,
    public readonly num: number,
    private readonly options: PatternOptions,
  ) {
    super(host, Number.POSITIVE_INFINITY, false);
  }

  public get coloured(): boolean {
    return this.options.coloured;
  }

  protected override streamNumber(): number {
    return this.num;
  }

  public end(): Promise<void> {
    const streams = this.closeContent();
    const resources = this.resourceDictionary();
    const f = makeNumberFormatter(6);
    const o = this.options;
    return this.owner.enqueue(async () => {
      const dictionary =
        `/Type /Pattern /PatternType 1 /PaintType ${o.coloured ? 1 : 2} /TilingType 1 /BBox [${o.bbox.map(f).join(' ')}] ` +
        `/XStep ${f(o.xStep)} /YStep ${f(o.yStep)} /Matrix [${(o.matrix ?? IDENTITY).map(f).join(' ')}] /Resources ${resources} /Filter /FlateDecode`;
      this.owner.writeBlobStream(this.num, dictionary, await (streams[0] as { data: Promise<Blob> }).data);
    });
  }
}

interface ImageEntry {
  readonly data: Uint8Array;
  readonly promise: Promise<PdfImage>;
}

/** Writes a PDF file. */
export class PdfWriter implements CanvasHost, ObjectWriter, UnderlayHost {
  public readonly precision: number;
  public readonly deflate: DeflateFactory;
  public readonly inflate: InflateFunction;
  public readonly chunkBytes: number;
  /** The page tree's number. */
  public readonly pagesNum = 2;
  private readonly catalogNum = 1;
  private readonly infoNum = 3;
  private readonly metadataNum = 4;
  private readonly sink: OutputSink;
  private nextNum = 5;
  private readonly freeRanges: [number, number][] = [];
  private readonly offsets = new Map<number, number>();
  private readonly pages: (PdfPage | null)[] = [];
  private readonly pagesEnded: boolean[] = [];
  private readonly layers: PdfLayer[] = [];
  private readonly layerGroups: LayerGroup[] = [];
  private readonly fonts: FontResource[] = [];
  private invisible: InvisibleFont | null = null;
  private readonly gstates = new Map<string, number>();
  private readonly images = new Map<string, ImageEntry[]>();
  private readonly hatches = new Map<string, PdfPattern>();
  private outline: readonly OutlineItem[] | null = null;
  private pageLabels: readonly PageLabelRange[] | null = null;
  private queue: Promise<void> = Promise.resolve();
  private failure: unknown = undefined;
  private finished = false;

  public constructor(private readonly info: PdfWriterOptions = {}) {
    this.precision = info.precision ?? 2;
    this.deflate = info.deflate ?? defaultDeflate;
    this.inflate = info.inflate ?? defaultInflate;
    this.chunkBytes = info.contentChunkBytes ?? DEFAULT_CONTENT_CHUNK_BYTES;
    this.sink = new OutputSink(info.spillBytes ?? 8 << 20);
    // The header: version, and four bytes above 127 so transfer programs treat the file as binary.
    this.sink.push(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  }

  // ------------------------------------------------------------------ object numbers and output

  public alloc(): number {
    const range = this.freeRanges[0];
    if (range) {
      const num = range[0];
      if (range[0] === range[1]) {
        this.freeRanges.shift();
      } else {
        range[0]++;
      }
      return num;
    }
    return this.nextNum++;
  }

  /** Reserves `count` consecutive object numbers and returns the first (used by the underlay import). */
  public reserve(count: number): number {
    const first = this.nextNum;
    this.nextNum += count;
    return first;
  }

  /** Gives back object numbers that were reserved but not used. */
  public release(from: number, to: number): void {
    if (to < from) {
      return;
    }
    if (to === this.nextNum - 1) {
      this.nextNum = from;
    } else {
      this.freeRanges.push([from, to]);
    }
  }

  public object(num: number, body: string): void {
    this.offsets.set(num, this.sink.offset);
    this.sink.text(`${num} 0 obj\n${body}\nendobj\n`);
  }

  /** Writes an object that is already serialised (an imported one). */
  public rawObject(num: number, bytes: Uint8Array): void {
    this.offsets.set(num, this.sink.offset);
    this.sink.text(`${num} 0 obj\n`);
    this.sink.push(bytes);
    this.sink.text('\nendobj\n');
  }

  /** @internal Writes a stream whose data is already encoded as the dictionary says. */
  public writeBlobStream(num: number, dictionary: string, data: Blob | Uint8Array): void {
    const length = data instanceof Blob ? data.size : data.byteLength;
    this.offsets.set(num, this.sink.offset);
    this.sink.text(`${num} 0 obj\n<< ${dictionary} /Length ${length} >>\nstream\n`);
    this.sink.push(data);
    this.sink.text('\nendstream\nendobj\n');
  }

  public async stream(num: number, dictionary: string, data: Uint8Array, compress: boolean): Promise<void> {
    if (compress) {
      this.writeBlobStream(num, `${dictionary} /Filter /FlateDecode`, await deflateAll(this.deflate, data));
    } else {
      this.writeBlobStream(num, dictionary, data);
    }
  }

  /** Runs work that writes objects, one after another in the order it was queued, so the file is the same each time. */
  public enqueue<T>(task: () => Promise<T>, fatal = true): Promise<T> {
    const run = this.queue.then(task);
    this.queue = run.then(
      () => undefined,
      (error: unknown) => {
        // A failed image or underlay is the caller's to handle; a failed page or form would leave the file incomplete.
        if (fatal) {
          this.failure ??= error;
        }
      },
    );
    return run;
  }

  /** @internal */
  public markPageEnded(index: number): void {
    this.pagesEnded[index] = true;
  }

  /** @internal */
  public pageNumber(index: number): number {
    const page = this.pages[index];
    if (!page) {
      throw new RangeError(`PDF: there is no page ${index}`);
    }
    return page.num;
  }

  /** The numbers as they are written in the content, at the writer's precision. */
  public format(value: number): string {
    return makeNumberFormatter(this.precision)(value);
  }

  // ------------------------------------------------------------------ pages, forms, patterns

  /** Begins the next page. Pages appear in the file in the order they were begun, however they are ended. */
  public beginPage(options: PageOptions): PdfPage {
    this.assertOpen();
    const index = this.pages.length;
    const page = new PdfPage(this, this, index, this.alloc(), options);
    this.pages.push(page);
    this.pagesEnded.push(false);
    return page;
  }

  /** Begins a form XObject. */
  public beginForm(options: FormOptions): PdfForm {
    this.assertOpen();
    return new PdfForm(this, this, this.alloc(), options);
  }

  /** Begins a tiling pattern. */
  public beginPattern(options: PatternOptions): PdfPattern {
    this.assertOpen();
    return new PdfPattern(this, this, this.alloc(), options);
  }

  /**
   * A hatch of parallel lines as a tiling pattern (a pattern is exact at any zoom and costs one small object, where lines clipped by
   * the outline cost a stroke per line). The same hatch is written once.
   */
  public hatchPattern(options: HatchOptions): PdfPatternRef {
    const key = JSON.stringify([options.angle, options.spacing, options.lineWidth, options.dash ?? null, options.color ?? null, options.origin ?? null]);
    const known = this.hatches.get(key);
    if (known) {
      return known;
    }
    if (!(options.spacing > 0) || !(options.lineWidth >= 0)) {
      throw new RangeError('PDF: a hatch needs a spacing above 0');
    }
    const radians = (options.angle * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const [ox, oy] = options.origin ?? [0, 0];
    const period = options.dash && options.dash.some((d) => d > 0) ? options.dash.reduce((a, b) => a + b, 0) * (options.dash.length % 2 === 1 ? 2 : 1) : options.spacing;
    const matrix: Matrix = multiply([1, 0, 0, 1, 0, -options.spacing / 2], [cos, sin, -sin, cos, ox, oy]);
    const pattern = this.beginPattern({
      bbox: [0, 0, period, options.spacing],
      xStep: period,
      yStep: options.spacing,
      matrix,
      coloured: options.color !== undefined,
    });
    if (options.color !== undefined) {
      pattern.setStrokeColor(options.color);
    }
    pattern.setLineWidth(options.lineWidth);
    if (options.dash) {
      pattern.setDash(options.dash, 0);
    }
    pattern.moveTo(0, options.spacing / 2);
    pattern.lineTo(period, options.spacing / 2);
    pattern.stroke();
    void pattern.end();
    this.hatches.set(key, pattern);
    return pattern;
  }

  // ------------------------------------------------------------------ layers

  /** Adds a layer (an optional content group). Layers appear in the panel in the order they were added; `parent` nests one under another. */
  public addLayer(options: { name: string; visible?: boolean; printable?: boolean; locked?: boolean; parent?: PdfLayer }): PdfLayer {
    this.assertOpen();
    const layer = new PdfLayer(this.alloc(), options.name, options.visible ?? true, options.printable ?? true, options.locked ?? false, options.parent ?? null, false);
    this.layers.push(layer);
    return layer;
  }

  /** @internal Layers of an imported file, listed together under a label. */
  public addImportedLayers(label: string, layers: readonly PdfLayer[]): void {
    this.layers.push(...layers);
    this.layerGroups.push({ label, layers });
  }

  // ------------------------------------------------------------------ fonts

  /**
   * Embeds a TrueType font. `bytes` is the font file. Throws `PdfFontLicenceError` when its licence forbids embedding, and `PdfFontError`
   * when it is not TrueType or is damaged. Only the glyphs used are written, with their own glyph ids.
   */
  public embedFont(bytes: Uint8Array): PdfFont {
    this.assertOpen();
    const font = new TrueTypeFont(bytes);
    font.assertEmbeddable();
    const resource = new PdfFont(this.alloc(), font);
    this.fonts.push(resource);
    return resource;
  }

  public invisibleFont(): InvisibleFont {
    if (!this.invisible) {
      this.invisible = new InvisibleFont(this.alloc());
      this.fonts.push(this.invisible);
    }
    return this.invisible;
  }

  // ------------------------------------------------------------------ opacity

  public extGState(strokeOpacity: number, fillOpacity: number): number {
    const round = (v: number): number => Math.round(v * 1000) / 1000;
    const key = `${round(strokeOpacity)}/${round(fillOpacity)}`;
    let num = this.gstates.get(key);
    if (num === undefined) {
      num = this.alloc();
      this.gstates.set(key, num);
      this.object(num, `<< /Type /ExtGState /CA ${round(strokeOpacity)} /ca ${round(fillOpacity)} >>`);
    }
    return num;
  }

  private readonly blends = new Map<string, number>();

  public blendState(mode: string): number {
    let num = this.blends.get(mode);
    if (num === undefined) {
      num = this.alloc();
      this.blends.set(mode, num);
      this.object(num, `<< /Type /ExtGState /BM /${mode} >>`);
    }
    return num;
  }

  // ------------------------------------------------------------------ images

  /**
   * Adds an image. The same image (the same bytes and settings) is written once, however often it is added.
   * Resolves when its objects are written; draw it with `Canvas.drawImage`.
   */
  public addImage(input: ImageInput): Promise<PdfImage> {
    this.assertOpen();
    const { data, key } = imageKey(input);
    const hash = `${key}:${data.length}:${fnv64(data)}`;
    const candidates = this.images.get(hash) ?? [];
    for (const candidate of candidates) {
      if (candidate.data === data || sameBytes(candidate.data, data)) {
        return candidate.promise;
      }
    }
    const promise = this.enqueue(async () => {
      const prepared = await prepareImage(input, this);
      const num = this.alloc();
      await this.writeImage(num, prepared);
      return { num, width: prepared.width, height: prepared.height, stencil: prepared.stencil };
    }, false);
    candidates.push({ data, promise });
    this.images.set(hash, candidates);
    return promise;
  }

  private async writeImage(num: number, image: PreparedImage): Promise<void> {
    let mask = '';
    if (image.mask) {
      const maskNum = this.alloc();
      await this.writeImage(maskNum, image.mask);
      mask = ` /SMask ${maskNum} 0 R`;
    }
    const data = await encodeImageData(image, this.deflate);
    const filter = image.compress ? ' /Filter /FlateDecode' : '';
    this.writeBlobStream(num, `/Type /XObject /Subtype /Image ${image.entries}${filter}${mask}`, data);
  }

  // ------------------------------------------------------------------ pages of other PDF files

  /**
   * Takes a page of another PDF file as a form, vectors and text kept (a PDF underlay, annotation PRD D26). `@cantoo/pdf-lib` reads the
   * file; it is loaded by a dynamic import, only now. Place the result with `Canvas.drawForm`; its size is the page's displayed size.
   */
  public addPdfPage(bytes: Uint8Array, options: UnderlayOptions = {}): Promise<PdfUnderlay> {
    this.assertOpen();
    return this.enqueue(async () => {
      const module = await import('./underlay');
      return module.importPdfPage(this, bytes, options);
    }, false);
  }

  // ------------------------------------------------------------------ outline, labels

  /** Sets the outline (bookmarks). Pages are named by index. */
  public setOutline(items: readonly OutlineItem[]): void {
    this.outline = items;
  }

  /** Sets the page labels, such as `i, ii, iii` for the front matter and `1, 2, 3` after it. */
  public setPageLabels(ranges: readonly PageLabelRange[]): void {
    this.pageLabels = ranges;
  }

  // ------------------------------------------------------------------ finishing

  private assertOpen(): void {
    if (this.finished) {
      throw new Error('PDF: the file was finished; nothing can be added any more');
    }
  }

  /** Writes what is left and returns the file as a list of pieces: `new Blob(parts)`. Every page must have been ended. */
  public async finish(): Promise<PdfParts> {
    this.assertOpen();
    await this.queue;
    if (this.failure !== undefined) {
      throw this.failure;
    }
    const open = this.pagesEnded.findIndex((ended) => !ended);
    if (open >= 0) {
      throw new Error(`PDF: page ${open} was not ended`);
    }
    for (const font of this.fonts) {
      await font.write(this);
    }
    this.finished = true;
    for (const layer of this.layers) {
      if (!layer.imported) {
        this.object(layer.num, layerDictionary(layer));
      }
    }
    const kids = this.pages.map((p) => `${(p as PdfPage).num} 0 R`).join(' ');
    this.object(this.pagesNum, `<< /Type /Pages /Kids [${kids}] /Count ${this.pages.length} >>`);
    this.object(this.infoNum, infoDictionary(this.info));
    const xmp = xmpPacket(this.info);
    this.writeBlobStream(this.metadataNum, '/Type /Metadata /Subtype /XML', xmp);

    let catalog = `<< /Type /Catalog /Pages ${this.pagesNum} 0 R /Metadata ${this.metadataNum} 0 R`;
    if (this.info.language) {
      catalog += ` /Lang (${this.info.language.replace(/[^A-Za-z0-9-]/g, '')})`;
    }
    if (this.layers.length > 0) {
      catalog += ` /OCProperties ${ocProperties(this.layers, this.layerGroups)}`;
    }
    if (this.outline && this.outline.length > 0) {
      const root = writeOutline(this, this.outline);
      catalog += ` /Outlines ${root} 0 R /PageMode /UseOutlines`;
    }
    if (this.pageLabels) {
      catalog += ` /PageLabels ${pageLabelsDictionary(this.pageLabels)}`;
    }
    this.object(this.catalogNum, catalog + ' >>');

    // The cross-reference stream: one entry per object number, 1 byte type, 4 or 5 bytes offset, 2 bytes generation.
    const xrefNum = this.alloc();
    const xrefAt = this.sink.offset;
    const size = this.nextNum;
    const offsetBytes = xrefAt > 0xffffffff ? 5 : 4;
    const width = 1 + offsetBytes + 2;
    const table = new Uint8Array(size * width);
    for (let num = 0; num < size; num++) {
      const at = num * width;
      const offset = num === xrefNum ? xrefAt : this.offsets.get(num);
      if (offset === undefined) {
        // A free entry: type 0, no next free object, generation 65535 for object 0 and 0 for the others.
        if (num === 0) {
          table[at + width - 2] = 0xff;
          table[at + width - 1] = 0xff;
        }
        continue;
      }
      table[at] = 1;
      let rest = offset;
      for (let k = offsetBytes; k >= 1; k--) {
        table[at + k] = rest % 256;
        rest = Math.floor(rest / 256);
      }
    }
    const idSeed = utf8([this.info.title, this.info.author, this.info.creator, this.info.creationDate?.toISOString(), this.info.modificationDate?.toISOString(), size, xrefAt].join('|'));
    const id = hexString(Array.from(utf8(fnv64(idSeed, 1) + fnv64(idSeed, 2))).slice(0, 16));
    const compressed = await deflateAll(this.deflate, table);
    this.writeBlobStream(
      xrefNum,
      `/Type /XRef /Size ${size} /W [1 ${offsetBytes} 2] /Root ${this.catalogNum} 0 R /Info ${this.infoNum} 0 R /ID [${id} ${id}] /Filter /FlateDecode`,
      compressed,
    );
    this.sink.text(`startxref\n${xrefAt}\n%%EOF\n`);
    return this.sink.result();
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}
