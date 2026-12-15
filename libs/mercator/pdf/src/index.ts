// @mintplayer/mercator-pdf: a PDF writer that streams. It knows nothing of Mercator, CAD or Angular (annotation PRD D13).
// `underlay.ts` (which needs @cantoo/pdf-lib) is deliberately not exported from here as a value: `PdfWriter.addPdfPage` loads it by a dynamic import.

export { PdfWriter, PdfPage, PdfForm, PdfPattern, MAX_PAGE_UNITS, DEFAULT_CONTENT_CHUNK_BYTES } from './writer';
export type { PdfWriterOptions, PageOptions, FormOptions, PatternOptions, HatchOptions } from './writer';
export { Canvas } from './canvas';
export type { LineCap, LineJoin, FillRule, TextOptions } from './canvas';
export { PathChainer } from './chain';
export type { PathChainOptions } from './chain';
export { PdfLayer } from './handles';
export type { Color, PdfImage, PdfFormRef, PdfPatternRef } from './handles';
export { PdfFont, PdfFontError, PdfFontLicenceError, TrueTypeFont } from './font';
export type { GlyphRun } from './font';
export { PdfImageError } from './image';
export type { ImageInput, JpegImage, PngImage, RawImage, BilevelImage, StencilImage, CcittImage } from './image';
export type { UnderlayOptions, PdfUnderlay } from './underlay';
export type { DocumentInfo, OutlineItem, PageLabelRange, PageLabelStyle } from './structure';
export type { Matrix } from './geometry';
export { IDENTITY, multiply, arcToBeziers } from './geometry';
export type { DeflateFactory, DeflateStream, InflateFunction } from './deflate';
export type { PdfParts } from './output';
export { partsToBlob, partsToBytes, partsSize } from './output';
// A value is needed to test for this error, so it is exported from a module that does not import @cantoo/pdf-lib.
export { PdfImportError } from './errors';
