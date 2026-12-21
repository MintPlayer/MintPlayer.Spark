// @mintplayer/mercator-plot/settings: what the page needs of the plot without plotting (annotation PRD D15, D16): pen tables, the
// limits of a PNG, and the notes a plot gives back. The plotting itself runs in the viewer's worker.
//
// This is an entry point of its own, outside the package's index (annotation PRD D31). Through the index the page reached the PDF
// writer, whose `addPdfPage` imports @cantoo/pdf-lib dynamically: the production build emitted pdf-lib (600 kB) for the page with
// nothing to load it, and Angular's chunk optimizer removed two scripts it imports (found by `production-build.test.mjs`, 2026-12-15).
export { readPenTable, writePenTable, newPenTable, ownPenStyle, allBlackPen, greyscalePen, colorsAsTheyArePen, PenTableError, PEN_OBJECT } from './pen-table';
export type { PenTable, PenStyle, PenEnd, PenJoin } from './pen-table';
export { pngLimits, PlotImageTooLargeError } from './png';
export type { PngLimits, PngSizeOptions } from './png';
export { emptyNotes } from './types';
export type { PlotNotes } from './types';
