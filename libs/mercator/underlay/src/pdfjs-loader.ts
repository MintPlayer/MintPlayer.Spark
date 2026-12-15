// The one place that imports pdf.js, and only dynamically: nothing of pdf.js is in the app's first bundle (Stage 4 PRD D26).
// The index exports types and `load()`; the bundler makes a chunk of this import (about 474 KB of `pdf.min.mjs` before compression).

export type PdfjsModule = typeof import('pdfjs-dist');

/**
 * Where the files that pdf.js loads by itself are served. Every URL of a folder ends with a slash. The app serves these files from
 * `node_modules/pdfjs-dist` (see README of the library, and `PDFJS_ASSET_FILES`):
 *
 * - `workerUrl`: `build/pdf.worker.min.mjs`, 1.27 MB, a module worker that pdf.js starts itself;
 * - `wasmUrl`: `wasm/`, read when a page has JBIG2, JPEG 2000 or ICC-profiled colour: `jbig2.wasm` 104 KB, `openjpeg.wasm` 221 KB,
 *   `qcms_bg.wasm` 97 KB (and the `*_nowasm_fallback.js` files, for a browser without wasm). `quickjs-eval.*` (form scripting) is not needed;
 * - `cMapUrl`: `cmaps/`, 169 files of 1.5 MB in all, of which a PDF reads only those of its non-embedded CJK fonts, one by one;
 * - `standardFontDataUrl`: `standard_fonts/`, 16 files of 820 KB, read one by one for the 14 standard fonts that a PDF does not embed;
 * - `iccUrl`: `iccs/`, 1 file of 20 KB.
 */
export interface PdfAssets {
  readonly workerUrl: string;
  readonly wasmUrl: string;
  readonly cMapUrl: string;
  readonly standardFontDataUrl: string;
  readonly iccUrl: string;
}

/** The files, relative to `node_modules/pdfjs-dist`, that the app must serve, and what is the main module of pdf.js (bundled by the app). */
export const PDFJS_ASSET_FILES = {
  worker: 'build/pdf.worker.min.mjs',
  folders: ['wasm/', 'cmaps/', 'standard_fonts/', 'iccs/'],
} as const;

/** Loads pdf.js. Call it when a drawing has a PDF, never earlier. */
export function load(): Promise<PdfjsModule> {
  return import('pdfjs-dist');
}
