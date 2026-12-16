// @mintplayer/mercator-plot: a sheet of a drawing as PDF, SVG or PNG, and plot style tables (annotation PRD D13 to D16).

export { plotPdf, fontRequestsOf } from './plot-pdf';
export { plotSvg, plotPng, plotPixels, plotZonePixels } from './plot-image';
export type { PlotPngOptions, PngOutput, RgbaPixels } from './plot-image';
export { iconSampleSizes, iconSampleZone, iconSampleSource, renderIconSample } from './icon-sample';
export { pngLimits, exactPngLimits, PlotImageTooLargeError, PngEncoder } from './png';
export type { PngLimits, PngSizeOptions } from './png';
export { documentSource, orderedEntities, sheetGeometry, viewportMatrix, zoneGeometry } from './sheet';
export type { SheetRequest, ModelSheet, SheetGeometry, ZoneSheet, ZoneGeometry } from './sheet';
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
