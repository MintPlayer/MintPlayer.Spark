import type { Rgba } from './png.js';
import type { WebpStillEncoder } from './webp.js';

export interface WasmWebpOptions {
  /**
   * The bytes of `webp_enc.wasm` (from `@jsquash/webp/codec/enc/webp_enc.wasm`). Node has no `fetch` for file URLs and a
   * worker may not resolve the file next to the script, so a caller that knows where the bytes are passes them.
   */
  wasmBinary?: ArrayBuffer | Uint8Array;
  /** Where to fetch `webp_enc.wasm` from, when the caller serves it itself (an asset URL). Ignored with `wasmBinary`. */
  wasmUrl?: string;
}

interface WebpModule {
  encode(data: ArrayBufferView, width: number, height: number, options: Record<string, number>): Uint8Array | null;
}

/** libwebp's settings for a lossless still: the alpha channel is kept exactly, and the pixels are not touched. */
const LOSSLESS: Record<string, number> = {
  quality: 75,
  target_size: 0,
  target_PSNR: 0,
  method: 4,
  sns_strength: 50,
  filter_strength: 60,
  filter_sharpness: 0,
  filter_type: 1,
  partitions: 0,
  segments: 4,
  pass: 1,
  show_compressed: 0,
  preprocessing: 0,
  autofilter: 0,
  partition_limit: 0,
  alpha_compression: 1,
  alpha_filtering: 1,
  alpha_quality: 100,
  lossless: 1,
  exact: 0,
  image_hint: 0,
  emulate_jpeg_size: 0,
  thread_level: 0,
  low_memory: 0,
  near_lossless: 100,
  use_delta_palette: 0,
  use_sharp_yuv: 0,
};

/**
 * libwebp built to WebAssembly (`@jsquash/webp`, Apache-2.0, libwebp itself BSD), as a still encoder. It loads the
 * codec on the first image, and only then: the package is imported dynamically, so a build that never exports WebP
 * never fetches the 281 KB module. It goes around the package's own `init`, which picks a SIMD build by a feature
 * test and always `fetch`es the module, which Node cannot do for a file URL.
 */
export function createWasmWebpEncoder(options: WasmWebpOptions = {}): WebpStillEncoder {
  let loaded: Promise<WebpModule> | undefined;
  const load = (): Promise<WebpModule> => {
    loaded ??= (async () => {
      const factory = (await import('@jsquash/webp/codec/enc/webp_enc.js')).default as unknown as (overrides: Record<string, unknown>) => Promise<WebpModule>;
      const overrides: Record<string, unknown> = { noInitialRun: true };
      if (options.wasmBinary) overrides['wasmBinary'] = options.wasmBinary;
      else if (options.wasmUrl) overrides['locateFile'] = (file: string) => (file.endsWith('.wasm') ? options.wasmUrl : file);
      return factory(overrides);
    })();
    return loaded;
  };
  return async (image: Rgba) => {
    const module = await load();
    const result = module.encode(image.data, image.width, image.height, LOSSLESS);
    if (!result) throw new Error('libwebp could not encode the image.');
    // A copy: the result may be a view on the module's heap, which the next call reuses.
    return result.slice();
  };
}
