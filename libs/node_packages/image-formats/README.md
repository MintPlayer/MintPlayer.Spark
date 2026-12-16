# @mintplayer/image-formats

Writes (and, where it helps, reads) image formats from plain RGBA pixels, with no canvas and no Angular, so it runs in a page, a
worker, Node and tests. Not published yet.

An image is `{ width, height, data }`: RGBA, row-major, top-down, not premultiplied.

| Format | Functions |
| - | - |
| PNG | `encodePng`, `decodePng` |
| ICO, CUR | `encodeIcon`, `decodeIcon`: each image is `'png'` or `'bmp'` (32-bit with an AND mask), sizes 1 to 256, smallest first; a CUR image has a hotspot |
| ANI | `encodeAni`, `decodeAni`: one complete `.cur` per frame, per-step rates in jiffies, an optional play order |
| APNG | `encodeApng`: full alpha, a delay per frame, a loop count |
| GIF | `encodeGif`: one palette over all frames, a transparent index, a matte for soft edges, a loop count |
| WebP | `encodeAnimatedWebp` with a `WebpStillEncoder`; `createWasmWebpEncoder` is libwebp in WebAssembly (`@jsquash/webp`) |
| zip | `zipFiles` |

```ts
import { encodeIcon, createWasmWebpEncoder, encodeAnimatedWebp } from '@mintplayer/image-formats';

const ico = encodeIcon([
  { image: small, encoding: 'bmp' },
  { image: large, encoding: 'png' },
]);
const webp = await encodeAnimatedWebp(frames, createWasmWebpEncoder({ wasmBinary }), { delayMs: 40, loops: 0 });
```

`S6-verdict.md` records the WebAssembly encoder's size, loading and speed.

Licence: Apache-2.0. Dependencies: `gifenc` (MIT), `fflate` (MIT), `@jsquash/webp` (Apache-2.0, libwebp BSD).
