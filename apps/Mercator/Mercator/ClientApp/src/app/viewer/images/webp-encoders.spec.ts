import { describe, expect, it } from 'vitest';
import { browserWebpEncoder, chooseWebpEncoder, WEBP_WASM_URL } from './webp-encoders';

// Which WebP encoder an export uses (docs/mercator_image_icon_export_PRD.md D18, S6): the browser's when it works, else libwebp's WebAssembly.

const pixel = { width: 1, height: 1, data: new Uint8ClampedArray([0, 0, 0, 0]) };

describe('the WebP encoder', () => {
  it('is the browser\'s when it encodes a pixel', async () => {
    const browser = async () => new Uint8Array([1]);
    expect(await chooseWebpEncoder(null, browser)).toBe(browser);
  });

  it('is the WebAssembly one where the browser has none (Safari, Firefox)', async () => {
    const browser = async () => {
      throw new Error('The browser cannot encode WebP.');
    };
    const chosen = await chooseWebpEncoder(WEBP_WASM_URL, browser);
    expect(chosen).not.toBe(browser);
    expect(typeof chosen).toBe('function');
  });

  it('says so when there is no encoder at all', async () => {
    await expect(chooseWebpEncoder(null, null)).rejects.toThrow(/cannot encode WebP/);
  });

  it('has no browser encoder where there is no OffscreenCanvas', () => {
    if (typeof OffscreenCanvas === 'undefined') expect(browserWebpEncoder()).toBeNull();
    else expect(typeof browserWebpEncoder()).toBe('function');
  });

  it('refuses a browser that answers a PNG instead of a WebP', async () => {
    const original = globalThis.OffscreenCanvas;
    class Fake {
      getContext() {
        return { putImageData: () => undefined };
      }
      async convertToBlob() {
        return new Blob(['x'], { type: 'image/png' });
      }
    }
    (globalThis as { OffscreenCanvas: unknown }).OffscreenCanvas = Fake;
    (globalThis as { ImageData: unknown }).ImageData ??= class {
      constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
    };
    try {
      await expect(browserWebpEncoder()!(pixel)).rejects.toThrow(/cannot encode image\/webp/);
    } finally {
      (globalThis as { OffscreenCanvas: unknown }).OffscreenCanvas = original;
    }
  });
});
