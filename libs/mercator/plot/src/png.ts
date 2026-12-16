// A PNG written in strips (annotation PRD D16). A canvas has limits (a side of 16,384 pixels is the safe one, an area of 16.7 million
// pixels on a phone), and an A0 sheet at 300 dpi is 9,933 by 14,043 pixels, 139 million. So the sheet is drawn strip by strip on one
// canvas, and each strip's rows go through one deflate stream into one PNG. Memory holds a strip, never the picture.

import { partsToCrc } from './crc';

export interface PngLimits {
  widthPx: number;
  heightPx: number;
  /** How many strips of at most `maxStripPixels` the picture is cut into. */
  strips: number;
  stripRows: number;
}

/** The picture a sheet makes cannot be drawn: `reason` says which limit. */
export class PlotImageTooLargeError extends Error {
  constructor(
    readonly reason: 'width' | 'height' | 'empty',
    readonly widthPx: number,
    readonly heightPx: number,
    readonly limit: number,
  ) {
    super(
      reason === 'empty'
        ? 'The picture has no pixels.'
        : `A picture of ${widthPx} by ${heightPx} pixels is over the limit of ${limit} pixels on its ${reason}.`,
    );
    this.name = 'PlotImageTooLargeError';
  }
}

export interface PngSizeOptions {
  /** Pixels per inch. Ignored when the picture has an exact size in pixels (see {@link exactPngLimits}). */
  dpi: number;
  /** The longest side a canvas may have. 16,384 is what every browser does (Chrome and Firefox allow 32,767). */
  maxSide?: number;
  /** The most pixels a canvas holds at once: 16,777,216 is what iOS Safari allows. */
  maxStripPixels?: number;
}

/** What a sheet of `widthMm` by `heightMm` makes at `dpi`, or the limit it is over (PlotImageTooLargeError). */
export function pngLimits(widthMm: number, heightMm: number, options: PngSizeOptions): PngLimits {
  const px = options.dpi / 25.4;
  return exactPngLimits(Math.round(widthMm * px), Math.round(heightMm * px), options);
}

/** The strips of a picture whose size in pixels is given, not worked out from a DPI (icons and cursors, D5). */
export function exactPngLimits(widthPx: number, heightPx: number, options: Omit<PngSizeOptions, 'dpi'>): PngLimits {
  const maxSide = options.maxSide ?? 16384;
  const maxStrip = options.maxStripPixels ?? 16_777_216;
  if (widthPx < 1 || heightPx < 1) throw new PlotImageTooLargeError('empty', widthPx, heightPx, 1);
  if (widthPx > maxSide) throw new PlotImageTooLargeError('width', widthPx, heightPx, maxSide);
  // A PNG's own limit is 2^31 - 1 on a side; the strips make the canvas's height no concern.
  if (heightPx > 2_147_483_647) throw new PlotImageTooLargeError('height', widthPx, heightPx, 2_147_483_647);
  const stripRows = Math.max(1, Math.min(maxSide, Math.floor(maxStrip / widthPx), heightPx));
  return { widthPx, heightPx, stripRows, strips: Math.ceil(heightPx / stripRows) };
}

/** Writes an 8 bit RGB PNG from rows of RGBA, one strip after another; with `alpha` it keeps the alpha channel (colour type 6). */
export class PngEncoder {
  private readonly writer: WritableStreamDefaultWriter<BufferSource>;
  private readonly collected: Promise<Uint8Array[]>;
  private rows = 0;
  private pending: Promise<void> = Promise.resolve();

  constructor(readonly width: number, readonly height: number, readonly alpha = false) {
    const stream = new CompressionStream('deflate');
    this.writer = stream.writable.getWriter();
    this.collected = (async () => {
      const parts: Uint8Array[] = [];
      const reader = stream.readable.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return parts;
        parts.push(value);
      }
    })();
  }

  /** Adds the next rows (RGBA, `data.length / 4 / width` of them). Each row is stored with the Sub filter. */
  async addRows(data: Uint8ClampedArray | Uint8Array): Promise<void> {
    const rows = data.length / 4 / this.width;
    const channels = this.alpha ? 4 : 3;
    const out = new Uint8Array(rows * (1 + this.width * channels));
    let o = 0;
    for (let y = 0; y < rows; y++) {
      out[o++] = 1;
      let pr = 0;
      let pg = 0;
      let pb = 0;
      let pa = 0;
      for (let x = 0; x < this.width; x++) {
        const i = (y * this.width + x) * 4;
        const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
        out[o++] = (r - pr) & 255;
        out[o++] = (g - pg) & 255;
        out[o++] = (b - pb) & 255;
        if (this.alpha) out[o++] = (a - pa) & 255;
        pr = r;
        pg = g;
        pb = b;
        pa = a;
      }
    }
    this.rows += rows;
    this.pending = this.pending.then(() => this.writer.write(out as Uint8Array<ArrayBuffer>));
    await this.pending;
  }

  /** The file, as chunks in order. */
  async finish(): Promise<Uint8Array[]> {
    if (this.rows !== this.height) throw new Error(`PNG: ${this.rows} rows were added, ${this.height} are needed.`);
    await this.pending;
    await this.writer.close();
    const compressed = await this.collected;
    const header = new Uint8Array(13);
    const view = new DataView(header.buffer);
    view.setUint32(0, this.width);
    view.setUint32(4, this.height);
    header[8] = 8;
    header[9] = this.alpha ? 6 : 2;
    const out: Uint8Array[] = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', header)];
    for (const part of compressed) for (let at = 0; at < part.length; at += 1 << 20) out.push(chunk('IDAT', part.subarray(at, at + (1 << 20))));
    out.push(chunk('IEND', new Uint8Array(0)));
    return out;
  }
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, partsToCrc(out.subarray(4, 8 + data.length)));
  return out;
}
