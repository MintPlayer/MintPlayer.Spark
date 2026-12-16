import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createWasmWebpEncoder, encodeAnimatedWebp, imageChunks, isWebp, muxAnimatedWebp, type Rgba, type WebpStillEncoder } from './index.js';
import { readRiffChunks } from './bytes.js';

const ascii = (b: Uint8Array, o: number, n = 4) => String.fromCharCode(...b.subarray(o, o + n));
const u24 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);

/** A minimal still: RIFF WEBP with one VP8L chunk (the muxer does not decode its contents). */
function fakeStill(payload = [1, 2, 3]): Uint8Array {
  const vp8l = new Uint8Array([0x56, 0x50, 0x38, 0x4c, payload.length, 0, 0, 0, ...payload, ...(payload.length & 1 ? [0] : [])]);
  const still = new Uint8Array(12 + vp8l.length);
  still.set(new TextEncoder().encode('RIFF'), 0);
  new DataView(still.buffer).setUint32(4, 4 + vp8l.length, true);
  still.set(new TextEncoder().encode('WEBP'), 8);
  still.set(vp8l, 12);
  return still;
}

/** A moving transparent disc, so every frame differs and most pixels are transparent. */
function disc(size: number, frame: number, frames: number): Rgba {
  const data = new Uint8ClampedArray(size * size * 4);
  const angle = (frame / frames) * 2 * Math.PI;
  const cx = size / 2 + (size / 3) * Math.cos(angle);
  const cy = size / 2 + (size / 3) * Math.sin(angle);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 < (size / 6) ** 2) data.set([255, (frame * 4) & 255, 80, 255], (y * size + x) * 4);
    }
  }
  return { width: size, height: size, data };
}

describe('animated WebP mux', () => {
  it('keeps the image chunks of a still, with headers and padding', () => {
    const still = fakeStill([1, 2, 3]);
    expect([...imageChunks(still)]).toEqual([...still.subarray(12)]);
    expect(isWebp(still)).toBe(true);
    expect(isWebp(new Uint8Array(20))).toBe(false);
    expect(() => imageChunks(new Uint8Array(20))).toThrow();
  });

  it('wraps each still frame in ANMF under VP8X with the animation and alpha flags', () => {
    const still = fakeStill();
    const anim = muxAnimatedWebp([still, still], { width: 10, height: 20, delayMs: [80, 120], loops: 4 });
    expect(ascii(anim, 0)).toBe('RIFF');
    expect(new DataView(anim.buffer).getUint32(4, true)).toBe(anim.length - 8);
    expect(ascii(anim, 8)).toBe('WEBP');
    expect(ascii(anim, 12)).toBe('VP8X');
    expect(anim[20] & 0x02).toBe(0x02); // animation
    expect(anim[20] & 0x10).toBe(0x10); // alpha
    expect(u24(anim, 24)).toBe(9); // width - 1
    expect(u24(anim, 27)).toBe(19); // height - 1

    const chunks = readRiffChunks(anim, 12);
    expect(chunks.map(c => c.id)).toEqual(['VP8X', 'ANIM', 'ANMF', 'ANMF']);
    const animChunk = chunks[1].data;
    expect(new DataView(animChunk.buffer, animChunk.byteOffset).getUint16(4, true)).toBe(4); // loops
    const frames = chunks.filter(c => c.id === 'ANMF');
    expect(frames.map(f => u24(f.data, 12))).toEqual([80, 120]); // durations
    expect(frames.every(f => u24(f.data, 6) === 9 && u24(f.data, 9) === 19)).toBe(true);
    // The frame payload is the still's own chunk.
    expect(ascii(frames[0].data, 16)).toBe('VP8L');
  });

  it('muxes the frames of whatever encoder it is given, in order, one at a time', async () => {
    const seen: number[] = [];
    const encoder: WebpStillEncoder = async image => {
      seen.push(image.data[0]);
      return fakeStill([image.data[0], 0]);
    };
    const frames = [1, 2, 3].map(v => ({ width: 2, height: 2, data: new Uint8Array(16).fill(v) }));
    const anim = await encodeAnimatedWebp(frames, encoder, { delayMs: 50, loops: 0 });
    expect(seen).toEqual([1, 2, 3]);
    expect(readRiffChunks(anim, 12).filter(c => c.id === 'ANMF').length).toBe(3);
  });

  it('refuses frames of different sizes', async () => {
    const encoder: WebpStillEncoder = async () => fakeStill();
    await expect(encodeAnimatedWebp([{ width: 2, height: 2, data: new Uint8Array(16) }, { width: 3, height: 2, data: new Uint8Array(24) }], encoder, { delayMs: 50, loops: 0 })).rejects.toThrow();
  });
});

describe('libwebp in WebAssembly (spike S6)', () => {
  // Node has no fetch for file URLs, so the test hands the encoder the module's bytes.
  const wasmPath = join(dirname(createRequire(import.meta.url).resolve('@jsquash/webp/package.json')), 'codec/enc/webp_enc.wasm');

  it('encodes an animated, transparent 64 x 64 x 60 WebP', async () => {
    const encoder = createWasmWebpEncoder({ wasmBinary: readFileSync(wasmPath) });
    const frames = Array.from({ length: 60 }, (_, i) => disc(64, i, 60));
    const started = performance.now();
    const anim = await encodeAnimatedWebp(frames, encoder, { delayMs: 40, loops: 0 });
    const elapsed = performance.now() - started;
    console.log(`S6: 60 frames of 64 x 64 in ${elapsed.toFixed(0)} ms, ${anim.length} bytes, wasm ${readFileSync(wasmPath).length} bytes`);

    expect(isWebp(anim)).toBe(true);
    const chunks = readRiffChunks(anim, 12);
    expect(chunks.slice(0, 2).map(c => c.id)).toEqual(['VP8X', 'ANIM']);
    expect(chunks.filter(c => c.id === 'ANMF').length).toBe(60);
    // Each frame holds a lossless chunk, which carries its alpha inside.
    expect(chunks.filter(c => c.id === 'ANMF').every(c => ascii(c.data, 16) === 'VP8L')).toBe(true);
    expect(anim[20] & 0x12).toBe(0x12);
  });

  it('encodes a still that is a WebP', async () => {
    const encoder = createWasmWebpEncoder({ wasmBinary: readFileSync(wasmPath) });
    const still = await encoder(disc(16, 3, 8));
    expect(ascii(still, 0)).toBe('RIFF');
    expect(ascii(still, 8)).toBe('WEBP');
  });
});
