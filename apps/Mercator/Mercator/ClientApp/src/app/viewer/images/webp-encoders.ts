import { createWasmWebpEncoder, type Rgba, type WebpStillEncoder } from '@mintplayer/image-formats';
import { encodeOnCanvas } from './canvas-encoder';

// The WebP encoder an export uses (docs/mercator_image_icon_export_PRD.md D18, S6): the browser's own lossless encoder where it has one
// (Chromium), else libwebp built to WebAssembly (Firefox and Safari cannot encode WebP from a canvas). The WebAssembly module is a 281 KB
// asset of the build and is fetched only on the first WebP image.

/** Where the build serves libwebp's module (`project.json` copies it from `@jsquash/webp`). */
export const WEBP_WASM_URL = '/webp/webp_enc.wasm';

/** The browser's encoder: a canvas at quality 1 is lossless in Chromium. Null when there is no `OffscreenCanvas`. */
export function browserWebpEncoder(): WebpStillEncoder | null {
  if (typeof OffscreenCanvas === 'undefined' || typeof ImageData === 'undefined') return null;
  return (image: Rgba) => encodeOnCanvas(image, 'image/webp', 1);
}

/** The encoder to use: the browser's when it works (tested once on one pixel), else the WebAssembly one at `wasmUrl`. */
export async function chooseWebpEncoder(wasmUrl: string | null, browser: WebpStillEncoder | null = browserWebpEncoder()): Promise<WebpStillEncoder> {
  if (browser !== null) {
    try {
      await browser({ width: 1, height: 1, data: new Uint8ClampedArray([0, 0, 0, 0]) });
      return browser;
    } catch {
      // This browser has none: the WebAssembly one.
    }
  }
  if (wasmUrl === null) throw new Error('This browser cannot encode WebP and no WebAssembly encoder is served.');
  return createWasmWebpEncoder({ wasmUrl });
}
