// @mintplayer/mercator-underlay (Stage 4 PRD D17, D25, D26, F6). Nothing here reaches pdf.js: reading a PDF is the entry point
// `@mintplayer/mercator-underlay/pdf` (`pdf.ts`), for the page only (annotation PRD D31). Its `load()` imports pdf.js when a drawing has a PDF.
export * from './classify';
export * from './image-header';
export * from './line-index';
export * from './lines';
export * from './page-geometry';
export * from './placing';
export * from './png-encode';
export * from './tiles';
