// @mintplayer/mercator-underlay/pdf: reading a PDF through pdf.js (Stage 4 PRD D26). PAGE ONLY, never a worker.
//
// This is an entry point of its own, outside the package's index (annotation PRD D31, as `@mintplayer/mercator-core/bd72-grid`). A
// bundler emits the chunk of a dynamic import for every bundle that reaches the import, even when the call is tree-shaken away. Through
// the index, mercator-snap brought `import('pdfjs-dist')` into the viewer's worker and the import's, and the production build emitted
// pdf.js (447 kB) twice with nothing to load it (found by `production-build.test.mjs`, 2026-12-15).
export * from './pdf-file';
export * from './pdfjs-loader';
