# Spike S6: WebP everywhere (docs/mercator_image_icon_export_PRD.md, D18)

Measured 2026-12-16, Node 24.15.0 on Windows, in `src/webp.test.ts` ("libwebp in WebAssembly").

- **Package:** `@jsquash/webp` 1.5.0, Apache-2.0 (the Squoosh codecs repackaged); libwebp inside it is BSD-3-Clause. Permissive, so it
  may sit in a core library. Its only dependency is `wasm-feature-detect` (MIT), used by its own `init` and not by ours.
- **Size:** the encoder is `codec/enc/webp_enc.wasm`, 281,261 bytes (about 275 KB), plus 38 KB of Emscripten glue. A SIMD build,
  `webp_enc_simd.wasm`, is 345,584 bytes and about 25 % faster (64 ms against 86 ms for 60 frames). We use the plain one: it runs
  everywhere, and the time is small either way. The decoder (138 KB) is not used.
- **Time:** 60 frames of 64 x 64, lossless with alpha, **150 ms** in the vitest run (about 2.5 ms a frame), 6.5 KB for the whole
  animated file. Loading the module (importing the glue and instantiating the wasm) was 130 to 200 ms once, cold.
- **How it loads:** the package's own `init()` does not work in Node: it `fetch`es the `.wasm` by a `file:` URL and Node's fetch
  answers "not implemented". `createWasmWebpEncoder` therefore goes around `init` and calls the Emscripten factory
  (`@jsquash/webp/codec/enc/webp_enc.js`) itself, with `{ noInitialRun: true, wasmBinary }`. Three ways to give it the module:
  - `wasmBinary`: the bytes. This is the way for Node and for a worker whose bundler does not copy the file; the caller reads or
    fetches them itself.
  - `wasmUrl`: the URL of an asset the app serves (`locateFile`).
  - neither: the glue fetches `webp_enc.wasm` next to its own script by `import.meta.url`. That works in a browser or worker where
    the bundler emits the file beside the chunk, and is the thing to check in the app's build.
  - The glue is imported dynamically on the first image, so a build that never chooses WebP never loads the 281 KB.
- **Output:** each still is `RIFF`/`WEBP` with one `VP8L` chunk; lossless keeps the alpha inside it. `muxAnimatedWebp` wraps these
  in `ANMF` frames under `VP8X` (animation + alpha flags) and `ANIM`.
- **Caveats:**
  - The `.d.ts` files of the package name a global `EmscriptenWasm` namespace, so the package's types are cast to a small local
    interface; `skipLibCheck` is on.
  - `encode` returns the result as a view that may sit on the module's heap, so each result is copied before the next call.
  - Frames are encoded one at a time: the module has one heap.
  - Not yet checked: that the muxed file plays in Chromium, Firefox and **WebKit/Safari** (the main thread does this later), and
    the load in a real worker with the app's bundler.
- **Verdict:** `@jsquash/webp` works. It stays behind the `WebpStillEncoder` interface (`(image: Rgba) => Promise<Uint8Array>`), so
  the app passes the browser's own encoder (`canvas.convertToBlob({ type: 'image/webp' })`, lossless) where there is one and
  `createWasmWebpEncoder` where there is not (Safari).
