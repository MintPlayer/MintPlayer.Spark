import { createWasmWebpEncoder, type Rgba, type WebpStillEncoder } from '@mintplayer/image-formats';

// The WebP encoder an export uses (docs/mercator_image_icon_export_PRD.md D18, S6): the browser's own lossless encoder where it has one
// (Chromium), else libwebp built to WebAssembly (Firefox and Safari cannot encode WebP from a canvas). The WebAssembly module is a 281 KB
// asset of the build and is fetched only on the first WebP image.

/** Where the build serves libwebp's module (`project.json` copies it from `@jsquash/webp`). */
export const WEBP_WASM_URL = '/webp/webp_enc.wasm';

/** The browser's encoder: a canvas at quality 1 is lossless in Chromium. Null when there is no `OffscreenCanvas`. */
export function browserWebpEncoder(): WebpStillEncoder | null {
  if (typeof OffscreenCanvas === 'undefined' || typeof ImageData === 'undefined') return null;
  return async (image: Rgba) => {
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('No canvas to encode WebP with.');
    context.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 1 });
    // A browser that cannot encode WebP gives a PNG instead: that is no WebP.
    if (blob.type !== 'image/webp') throw new Error('The browser cannot encode WebP.');
    return new Uint8Array(await blob.arrayBuffer());
  };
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
