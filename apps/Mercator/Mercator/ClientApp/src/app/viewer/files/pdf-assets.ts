import type { PdfAssets } from '@mintplayer/mercator-underlay/pdf';

// The files pdf.js loads by itself (annotation PRD D26, "How it is built": the app serves them). They are copied from
// `node_modules/pdfjs-dist` into the build under `/pdfjs/` by the assets of `project.json`, and the service worker keeps them lazily
// (`ngsw-config.json`, group `pdfjs`). Nothing of this is fetched until a drawing has a PDF.

/** Where the app serves pdf.js's files; every folder ends with a slash. */
export const PDFJS_BASE = '/pdfjs/';

export const PDF_ASSETS: PdfAssets = {
  workerUrl: `${PDFJS_BASE}pdf.worker.min.mjs`,
  wasmUrl: `${PDFJS_BASE}wasm/`,
  cMapUrl: `${PDFJS_BASE}cmaps/`,
  standardFontDataUrl: `${PDFJS_BASE}standard_fonts/`,
  iccUrl: `${PDFJS_BASE}iccs/`,
};
