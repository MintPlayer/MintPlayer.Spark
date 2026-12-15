// Images for the PDF (annotation PRD D13, D25: images without loss). JPEG and CCITT go in byte for byte, a PNG's data goes in as it is
// whenever the PDF can read it (its own predictor), and only what the PDF cannot take (an alpha channel, an interlaced picture,
// a palette with partial transparency) is decoded and written again.

import { concat, deflateAll, type DeflateFactory, type InflateFunction } from './deflate';
import { hexString } from './format';

/** The image cannot be read, or is not of a kind a PDF can hold. */
export class PdfImageError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'PdfImageError';
  }
}

interface ImageOptions {
  /** Smooth the image when it is shown larger than its pixels. */
  readonly interpolate?: boolean;
}

/** A JPEG file, written as it is (DCTDecode). Grey, RGB and CMYK (with Adobe's marker) are recognised. */
export interface JpegImage extends ImageOptions {
  readonly kind: 'jpeg';
  readonly data: Uint8Array;
}

/** A PNG file. Palettes, 1 to 16 bits, transparency and interlacing are handled. */
export interface PngImage extends ImageOptions {
  readonly kind: 'png';
  readonly data: Uint8Array;
}

/** Pixels, 8 bits per channel, rows from the top. */
export interface RawImage extends ImageOptions {
  readonly kind: 'raw';
  readonly width: number;
  readonly height: number;
  /** `gray` 1 byte, `rgb` 3, `graya` 2 (alpha last), `rgba` 4 (alpha last). */
  readonly format: 'gray' | 'rgb' | 'graya' | 'rgba';
  readonly data: Uint8Array;
}

/** One bit per pixel, rows padded to whole bytes, the top row first. A 1 bit is white (grey 1). */
export interface BilevelImage extends ImageOptions {
  readonly kind: 'bilevel';
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** A one-bit stencil: painted in the current fill colour where the bit is 1 (or 0 with `paintOnes: false`), transparent elsewhere. */
export interface StencilImage extends ImageOptions {
  readonly kind: 'stencil';
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
  readonly paintOnes?: boolean;
}

/** CCITT fax data (a TIFF's group 4 strip), written as it is. */
export interface CcittImage extends ImageOptions {
  readonly kind: 'ccitt';
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
  /** -1 group 4 (the default), 0 group 3 one-dimensional, positive group 3 two-dimensional. */
  readonly k?: number;
  /** Whether 1 bits are black (default false: 0 bits are black, as in TIFF's WhiteIsZero files). */
  readonly blackIs1?: boolean;
  /** Treat it as a stencil: black is painted in the fill colour, white is transparent. */
  readonly stencil?: boolean;
  readonly encodedByteAlign?: boolean;
}

export type ImageInput = JpegImage | PngImage | RawImage | BilevelImage | StencilImage | CcittImage;

/** An image ready to be written: the dictionary entries, the bytes, and a soft mask when it has transparency. */
export interface PreparedImage {
  readonly width: number;
  readonly height: number;
  readonly stencil: boolean;
  /** Dictionary entries after `/Subtype /Image` (no /Length, no /Filter when `compress` is set). */
  readonly entries: string;
  readonly data: Uint8Array;
  /** The data is not encoded yet: deflate it. Otherwise `entries` already has the filter. */
  readonly compress: boolean;
  readonly mask: PreparedImage | null;
}

export interface ImageDeps {
  readonly deflate: DeflateFactory;
  readonly inflate: InflateFunction;
}

/** A key that is the same for the same image, to write it once. */
export function imageKey(input: ImageInput): { readonly data: Uint8Array; readonly key: string } {
  const common = `${input.kind}:${input.interpolate ? 'i' : ''}`;
  switch (input.kind) {
    case 'jpeg':
    case 'png':
      return { data: input.data, key: common };
    case 'raw':
      return { data: input.data, key: `${common}:${input.width}x${input.height}:${input.format}` };
    case 'bilevel':
      return { data: input.data, key: `${common}:${input.width}x${input.height}` };
    case 'stencil':
      return { data: input.data, key: `${common}:${input.width}x${input.height}:${input.paintOnes === false ? 0 : 1}` };
    case 'ccitt':
      return { data: input.data, key: `${common}:${input.width}x${input.height}:${input.k ?? -1}:${input.blackIs1 ? 1 : 0}:${input.stencil ? 1 : 0}:${input.encodedByteAlign ? 1 : 0}` };
  }
}

export async function prepareImage(input: ImageInput, deps: ImageDeps): Promise<PreparedImage> {
  const interpolate = input.interpolate ? ' /Interpolate true' : '';
  switch (input.kind) {
    case 'jpeg':
      return prepareJpeg(input.data, interpolate);
    case 'png':
      return preparePng(input.data, interpolate, deps);
    case 'raw':
      return prepareRaw(input, interpolate, deps);
    case 'bilevel':
      checkSize(input.width, input.height, Math.ceil(input.width / 8) * input.height, input.data, 'bilevel');
      return { width: input.width, height: input.height, stencil: false, entries: `/Width ${input.width} /Height ${input.height} /ColorSpace /DeviceGray /BitsPerComponent 1${interpolate}`, data: input.data, compress: true, mask: null };
    case 'stencil':
      checkSize(input.width, input.height, Math.ceil(input.width / 8) * input.height, input.data, 'stencil');
      return {
        width: input.width,
        height: input.height,
        stencil: true,
        // A stencil paints where the sample is 0 by default; Decode [1 0] paints where it is 1.
        entries: `/Width ${input.width} /Height ${input.height} /ImageMask true /BitsPerComponent 1${input.paintOnes === false ? '' : ' /Decode [1 0]'}${interpolate}`,
        data: input.data,
        compress: true,
        mask: null,
      };
    case 'ccitt': {
      const k = input.k ?? -1;
      const parms = `/K ${k} /Columns ${input.width} /Rows ${input.height} /BlackIs1 ${input.blackIs1 ? 'true' : 'false'}${input.encodedByteAlign ? ' /EncodedByteAlign true' : ''}`;
      const colour = input.stencil ? '/ImageMask true' : '/ColorSpace /DeviceGray';
      return {
        width: input.width,
        height: input.height,
        stencil: input.stencil === true,
        entries: `/Width ${input.width} /Height ${input.height} ${colour} /BitsPerComponent 1 /Filter /CCITTFaxDecode /DecodeParms << ${parms} >>${interpolate}`,
        data: input.data,
        compress: false,
        mask: null,
      };
    }
  }
}

function checkSize(width: number, height: number, expected: number, data: Uint8Array, what: string): void {
  if (!(width > 0) || !(height > 0) || !Number.isInteger(width) || !Number.isInteger(height)) {
    throw new PdfImageError(`The ${what} image needs a whole width and height above 0.`);
  }
  if (data.length < expected) {
    throw new PdfImageError(`The ${what} image has ${data.length} bytes, but ${width} x ${height} pixels need ${expected}.`);
  }
}

// ------------------------------------------------------------------ JPEG

function prepareJpeg(data: Uint8Array, interpolate: string): PreparedImage {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) {
    throw new PdfImageError('The data is not a JPEG file (it does not start with the SOI marker).');
  }
  let at = 2;
  let adobe: number | null = null;
  let frame: { width: number; height: number; components: number; precision: number } | null = null;
  while (at + 4 <= data.length && frame === null) {
    if (data[at] !== 0xff) {
      at++;
      continue;
    }
    const marker = data[at + 1] as number;
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) {
      break;
    }
    const length = ((data[at + 2] as number) << 8) | (data[at + 3] as number);
    if (marker === 0xee && length >= 14 && String.fromCharCode(...data.subarray(at + 4, at + 9)) === 'Adobe') {
      adobe = data[at + 15] as number;
    }
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      if (marker !== 0xc0 && marker !== 0xc1 && marker !== 0xc2) {
        throw new PdfImageError('This JPEG uses lossless, hierarchical or arithmetic coding, which PDF viewers do not read.');
      }
      frame = {
        precision: data[at + 4] as number,
        height: ((data[at + 5] as number) << 8) | (data[at + 6] as number),
        width: ((data[at + 7] as number) << 8) | (data[at + 8] as number),
        components: data[at + 9] as number,
      };
    }
    at += 2 + length;
  }
  if (!frame) {
    throw new PdfImageError('The JPEG has no frame header (SOF), so it is cut off or damaged.');
  }
  if (frame.precision !== 8) {
    throw new PdfImageError(`The JPEG has ${frame.precision} bits per sample; PDF viewers read 8.`);
  }
  if (frame.width === 0 || frame.height === 0) {
    throw new PdfImageError('The JPEG has no size in its frame header.');
  }
  let colour: string;
  let extra = '';
  if (frame.components === 1) {
    colour = '/DeviceGray';
  } else if (frame.components === 3) {
    colour = '/DeviceRGB';
    // Adobe's transform 0 means the three channels are stored as RGB, not as YCbCr.
    if (adobe === 0) {
      extra = ' /DecodeParms << /ColorTransform 0 >>';
    }
  } else if (frame.components === 4) {
    colour = '/DeviceCMYK';
    // A CMYK JPEG with Adobe's marker stores the inks inverted.
    if (adobe !== null) {
      extra = ' /Decode [1 0 1 0 1 0 1 0]';
    }
  } else {
    throw new PdfImageError(`The JPEG has ${frame.components} components; PDF takes 1, 3 or 4.`);
  }
  return {
    width: frame.width,
    height: frame.height,
    stencil: false,
    entries: `/Width ${frame.width} /Height ${frame.height} /ColorSpace ${colour} /BitsPerComponent 8 /Filter /DCTDecode${extra}${interpolate}`,
    data,
    compress: false,
    mask: null,
  };
}

// ------------------------------------------------------------------ raw pixels

async function prepareRaw(input: RawImage, interpolate: string, deps: ImageDeps): Promise<PreparedImage> {
  const channels = { gray: 1, rgb: 3, graya: 2, rgba: 4 }[input.format];
  checkSize(input.width, input.height, input.width * input.height * channels, input.data, 'raw');
  const colour = channels <= 2 ? '/DeviceGray' : '/DeviceRGB';
  const entries = `/Width ${input.width} /Height ${input.height} /ColorSpace ${colour} /BitsPerComponent 8${interpolate}`;
  if (input.format === 'gray' || input.format === 'rgb') {
    return { width: input.width, height: input.height, stencil: false, entries, data: input.data.subarray(0, input.width * input.height * channels), compress: true, mask: null };
  }
  const pixels = input.width * input.height;
  const colourChannels = channels - 1;
  const colourData = new Uint8Array(pixels * colourChannels);
  const alpha = new Uint8Array(pixels);
  let opaque = true;
  for (let i = 0; i < pixels; i++) {
    for (let c = 0; c < colourChannels; c++) {
      colourData[i * colourChannels + c] = input.data[i * channels + c] as number;
    }
    const a = input.data[i * channels + colourChannels] as number;
    alpha[i] = a;
    if (a !== 255) {
      opaque = false;
    }
  }
  return { width: input.width, height: input.height, stencil: false, entries, data: colourData, compress: true, mask: opaque ? null : alphaMask(input.width, input.height, alpha) };
}

function alphaMask(width: number, height: number, alpha: Uint8Array): PreparedImage {
  return { width, height, stencil: false, entries: `/Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8`, data: alpha, compress: true, mask: null };
}

// ------------------------------------------------------------------ PNG

interface PngHeader {
  width: number;
  height: number;
  depth: number;
  colourType: number;
  interlace: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

async function preparePng(data: Uint8Array, interpolate: string, deps: ImageDeps): Promise<PreparedImage> {
  if (data.length < 33 || PNG_SIGNATURE.some((byte, i) => data[i] !== byte)) {
    throw new PdfImageError('The data is not a PNG file (the signature is wrong).');
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let header: PngHeader | null = null;
  let palette: Uint8Array | null = null;
  let transparency: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  let at = 8;
  let ended = false;
  while (at + 12 <= data.length && !ended) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(data[at + 4] as number, data[at + 5] as number, data[at + 6] as number, data[at + 7] as number);
    const body = data.subarray(at + 8, at + 8 + length);
    if (at + 12 + length > data.length) {
      throw new PdfImageError(`The PNG is cut off inside its '${type}' chunk.`);
    }
    if (type === 'IHDR') {
      const v = new DataView(body.buffer, body.byteOffset, body.byteLength);
      header = { width: v.getUint32(0), height: v.getUint32(4), depth: body[8] as number, colourType: body[9] as number, interlace: body[12] as number };
    } else if (type === 'PLTE') {
      palette = body;
    } else if (type === 'tRNS') {
      transparency = body;
    } else if (type === 'IDAT') {
      idat.push(body);
    } else if (type === 'IEND') {
      ended = true;
    }
    at += 12 + length;
  }
  if (!header) {
    throw new PdfImageError('The PNG has no IHDR chunk.');
  }
  if (idat.length === 0) {
    throw new PdfImageError('The PNG has no image data (IDAT).');
  }
  const { width, height, depth, colourType, interlace } = header;
  const channelsOf: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const channels = channelsOf[colourType];
  const allowed: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
  if (channels === undefined || !(allowed[colourType] as number[]).includes(depth) || width === 0 || height === 0) {
    throw new PdfImageError(`The PNG has a colour type (${colourType}) or bit depth (${depth}) that does not exist.`);
  }
  if (colourType === 3 && !palette) {
    throw new PdfImageError('The PNG is a palette image without a PLTE chunk.');
  }
  const packed = concat(idat);
  const hasAlphaChannel = colourType === 4 || colourType === 6;
  const base = `/Width ${width} /Height ${height}`;
  let colourSpace: string;
  if (colourType === 0 || colourType === 4) {
    colourSpace = '/DeviceGray';
  } else if (colourType === 3) {
    const entries = (palette as Uint8Array).length / 3;
    colourSpace = `[/Indexed /DeviceRGB ${Math.min(entries, 1 << depth) - 1} ${hexString((palette as Uint8Array).subarray(0, Math.min(entries, 1 << depth) * 3))}]`;
  } else {
    colourSpace = '/DeviceRGB';
  }

  // A transparent colour (or one transparent palette entry) is a colour key mask; anything with partial alpha needs a soft mask.
  let keyMask = '';
  let paletteAlpha: Uint8Array | null = null;
  if (transparency && !hasAlphaChannel) {
    if (colourType === 0 && transparency.length >= 2) {
      const v = (((transparency[0] as number) << 8) | (transparency[1] as number)) >>> 0;
      keyMask = ` /Mask [${v} ${v}]`;
    } else if (colourType === 2 && transparency.length >= 6) {
      const parts: number[] = [];
      for (let i = 0; i < 3; i++) {
        const v = (((transparency[i * 2] as number) << 8) | (transparency[i * 2 + 1] as number)) >>> 0;
        parts.push(v, v);
      }
      keyMask = ` /Mask [${parts.join(' ')}]`;
    } else if (colourType === 3) {
      const transparent: number[] = [];
      let partial = false;
      for (let i = 0; i < transparency.length; i++) {
        const a = transparency[i] as number;
        if (a === 0) {
          transparent.push(i);
        } else if (a !== 255) {
          partial = true;
        }
      }
      if (!partial && transparent.length === 1) {
        keyMask = ` /Mask [${transparent[0]} ${transparent[0]}]`;
      } else if (partial || transparent.length > 1) {
        paletteAlpha = transparency;
      }
    }
  }

  if (interlace === 0 && !hasAlphaChannel && paletteAlpha === null) {
    // The PNG's filtered rows are what PDF's PNG predictors expect: pass them through untouched.
    const parms = `/Predictor 15 /Colors ${colourType === 2 ? 3 : 1} /BitsPerComponent ${depth} /Columns ${width}`;
    return {
      width,
      height,
      stencil: false,
      entries: `${base} /ColorSpace ${colourSpace} /BitsPerComponent ${depth} /Filter /FlateDecode /DecodeParms << ${parms} >>${keyMask}${interpolate}`,
      data: packed,
      compress: false,
      mask: null,
    };
  }

  // Everything else is decoded, and written again.
  let inflated: Uint8Array;
  try {
    inflated = await deps.inflate(packed);
  } catch (error) {
    throw new PdfImageError(`The PNG data cannot be decompressed (${error instanceof Error ? error.message : String(error)}); the file is cut off or damaged.`);
  }
  const pixels = unfilterPng(inflated, width, height, depth, channels, interlace === 1);
  const bytesPerSample = depth === 16 ? 2 : 1;
  if (!hasAlphaChannel) {
    let mask: PreparedImage | null = null;
    if (paletteAlpha) {
      const alpha = new Uint8Array(width * height);
      const rowBytes = Math.ceil((width * depth) / 8);
      const levels = (1 << depth) - 1;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const index = depth === 8 ? (pixels[y * rowBytes + x] as number) : ((pixels[y * rowBytes + ((x * depth) >> 3)] as number) >> (8 - depth - ((x * depth) & 7))) & levels;
          alpha[y * width + x] = index < paletteAlpha.length ? (paletteAlpha[index] as number) : 255;
        }
      }
      mask = alphaMask(width, height, alpha);
    }
    return { width, height, stencil: false, entries: `${base} /ColorSpace ${colourSpace} /BitsPerComponent ${depth}${keyMask}${interpolate}`, data: pixels, compress: true, mask };
  }
  // Gray + alpha or RGB + alpha: split the channels.
  const colourChannels = channels - 1;
  const count = width * height;
  const colourData = new Uint8Array(count * colourChannels * bytesPerSample);
  const alpha = new Uint8Array(count);
  let opaque = true;
  const stride = channels * bytesPerSample;
  for (let i = 0; i < count; i++) {
    const from = i * stride;
    const to = i * colourChannels * bytesPerSample;
    for (let k = 0; k < colourChannels * bytesPerSample; k++) {
      colourData[to + k] = pixels[from + k] as number;
    }
    const a = pixels[from + colourChannels * bytesPerSample] as number;
    alpha[i] = a;
    if (a !== 255) {
      opaque = false;
    }
  }
  return {
    width,
    height,
    stencil: false,
    entries: `${base} /ColorSpace ${colourSpace} /BitsPerComponent ${depth}${interpolate}`,
    data: colourData,
    compress: true,
    mask: opaque ? null : alphaMask(width, height, alpha),
  };
}

const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

/** Undoes PNG's row filters (and Adam7 interlacing): the rows of packed samples, without filter bytes. */
function unfilterPng(inflated: Uint8Array, width: number, height: number, depth: number, channels: number, interlaced: boolean): Uint8Array {
  const bitsPerPixel = depth * channels;
  const bpp = Math.max(1, bitsPerPixel >> 3);
  const finalRow = Math.ceil((width * bitsPerPixel) / 8);
  const out = new Uint8Array(finalRow * height);
  let at = 0;
  const passes = interlaced ? ADAM7 : ([[0, 0, 1, 1]] as const);
  for (const [xStart, yStart, xStep, yStep] of passes) {
    const passWidth = Math.ceil((width - xStart) / xStep);
    const passHeight = Math.ceil((height - yStart) / yStep);
    if (passWidth <= 0 || passHeight <= 0) {
      continue;
    }
    const rowBytes = Math.ceil((passWidth * bitsPerPixel) / 8);
    let previous = new Uint8Array(rowBytes);
    for (let row = 0; row < passHeight; row++) {
      if (at + 1 + rowBytes > inflated.length) {
        throw new PdfImageError('The PNG data ends before the last row: the file is damaged.');
      }
      const filter = inflated[at] as number;
      const current = inflated.slice(at + 1, at + 1 + rowBytes);
      at += 1 + rowBytes;
      for (let i = 0; i < rowBytes; i++) {
        const left = i >= bpp ? (current[i - bpp] as number) : 0;
        const up = previous[i] as number;
        const upLeft = i >= bpp ? (previous[i - bpp] as number) : 0;
        let predicted = 0;
        if (filter === 1) {
          predicted = left;
        } else if (filter === 2) {
          predicted = up;
        } else if (filter === 3) {
          predicted = (left + up) >> 1;
        } else if (filter === 4) {
          const p = left + up - upLeft;
          const pa = Math.abs(p - left);
          const pb = Math.abs(p - up);
          const pc = Math.abs(p - upLeft);
          predicted = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        } else if (filter !== 0) {
          throw new PdfImageError(`The PNG has a row with filter type ${filter}, which does not exist.`);
        }
        current[i] = ((current[i] as number) + predicted) & 0xff;
      }
      const y = yStart + row * yStep;
      if (!interlaced) {
        out.set(current, y * finalRow);
      } else {
        for (let px = 0; px < passWidth; px++) {
          const x = xStart + px * xStep;
          if (bitsPerPixel >= 8) {
            const size = bitsPerPixel >> 3;
            for (let k = 0; k < size; k++) {
              out[y * finalRow + x * size + k] = current[px * size + k] as number;
            }
          } else {
            const mask = (1 << bitsPerPixel) - 1;
            const value = ((current[(px * bitsPerPixel) >> 3] as number) >> (8 - bitsPerPixel - ((px * bitsPerPixel) & 7))) & mask;
            const index = y * finalRow + ((x * bitsPerPixel) >> 3);
            out[index] = (out[index] as number) | (value << (8 - bitsPerPixel - ((x * bitsPerPixel) & 7)));
          }
        }
      }
      previous = current;
    }
  }
  return out;
}

/** Deflates the data of a prepared image when it needs it. */
export async function encodeImageData(image: PreparedImage, deflate: DeflateFactory): Promise<Uint8Array> {
  return image.compress ? deflateAll(deflate, image.data) : image.data;
}
