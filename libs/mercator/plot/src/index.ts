// @mintplayer/mercator-plot: a sheet of a drawing as PDF, SVG or PNG, and plot style tables (annotation PRD D13 to D16).

export { plotPdf, fontRequestsOf } from './plot-pdf';
export { plotSvg, plotPng } from './plot-image';
export type { PlotPngOptions, PngOutput } from './plot-image';
export { pngLimits, PlotImageTooLargeError, PngEncoder } from './png';
export type { PngLimits, PngSizeOptions } from './png';
export { documentSource, orderedEntities, sheetGeometry, viewportMatrix } from './sheet';
export type { SheetRequest, ModelSheet, SheetGeometry } from './sheet';
export { readPenTable, writePenTable, newPenTable, ownPenStyle, allBlackPen, greyscalePen, colorsAsTheyArePen, PenTableError, PEN_OBJECT } from './pen-table';
export type { PenTable, PenStyle, PenEnd, PenJoin } from './pen-table';
export { resolvePen, penStyleOf, colorIndexOf } from './pen';
export type { ObjectLook, ResolvedPen } from './pen';
export { emptyNotes } from './types';
export type { DecodedPixels, ModelArea, ModelScale, PlotNotes, PlotOptions, PlotProgress, PlotResult, PlotSource } from './types';
export { PlotSink, PathBuf } from './plot-sink';
export { PdfSink } from './pdf-sink';
export { SvgSink } from './svg-sink';
export { CanvasSink } from './canvas-sink';
export { paperSizeOf, sizeInPaperName } from './paper-size';
export type { PaperSize, PaperSizeSource } from './paper-size';
