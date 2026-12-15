import { describe, expect, it } from 'vitest';
import { isBitonalFile } from './file-bitonal';

// A stored picture is read by byte ranges for its header only (annotation PRD D17); the file is invented.

const png = (depth: number): Uint8Array => {
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, 4);
  dv.setUint32(4, 4);
  ihdr[8] = depth;
  ihdr[9] = depth === 1 ? 0 : 2;
  const chunk = new Uint8Array(8 + 13 + 4);
  new DataView(chunk.buffer).setUint32(0, 13);
  chunk.set([73, 72, 68, 82], 4);
  chunk.set(ihdr, 8);
  return new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, ...chunk]);
};

const served = (bytes: Uint8Array, ranges = true): typeof fetch =>
  (async (_url: unknown, init?: RequestInit) => {
    const range = /bytes=(\d+)-(\d+)/.exec(String((init?.headers as Record<string, string>)['Range']));
    const slice = bytes.slice(Number(range![1]), Number(range![2]) + 1);
    return new Response(slice, { status: ranges ? 206 : 200 });
  }) as typeof fetch;

describe('whether a stored picture is a black and white scan', () => {
  const signal = new AbortController().signal;
  it('reads the header by ranges: one bit is bitonal, eight is not, and a server without ranges gives no answer', async () => {
    const one = png(1);
    expect(await isBitonalFile({ download: 'u', bytes: one.length }, signal, served(one))).toBe(true);
    const colour = png(8);
    expect(await isBitonalFile({ download: 'u', bytes: colour.length }, signal, served(colour))).toBe(false);
    expect(await isBitonalFile({ download: 'u', bytes: one.length }, signal, served(one, false))).toBeNull();
  });
});
