import { Spectrum, SplitWindows } from './generated/spectrum';
import { answerStartOf, LOOKS_AT, PARTS, REACH, startOf } from './net';
import type { SplitRequest, SplitResponse, SplitWorker } from './split';
import { split } from './split';

const list = (numbers: Float32Array): number[] => numbers as unknown as number[];
const spectrum = new Spectrum();

/** A worker without a network, for which each part is so much of the mix. */
function shares(parts: readonly number[], ended: { count: number }): SplitWorker {
  const worker: SplitWorker = {
    onmessage: null,
    onerror: null,
    postMessage: (message: SplitRequest) => {
      if ('network' in message) return;
      queueMicrotask(() => {
        const mix = spectrum.mix(list(message.left), list(message.right), 4);
        // The sound takes seconds on CI, so it is made once: the parts differ only in how loud they are.
        const [l, r] = [new Float32Array(REACH), new Float32Array(REACH)];
        spectrum.addSound(mix, 0, SplitWindows.Edge, SplitWindows.Edge + SplitWindows.Kept, 4 - SplitWindows.Edge, list(l), list(r));
        const sounds = parts.flatMap((part) => [l.map((v) => v * part), r.map((v) => v * part)]);
        worker.onmessage?.({ data: { index: message.index, sounds } } as unknown as MessageEvent<SplitResponse>);
      });
    },
    terminate: () => ended.count++,
  };
  return worker;
}

const network = { network: new Uint8Array(0) };
const tone = (count: number, turn: number): Float32Array => Float32Array.from({ length: count }, (_, t) => 0.4 * Math.sin(t * turn));
const furthest = (a: Float32Array, b: Float32Array, times: number): number => a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i] * times)), 0);

it('puts the windows together again at the place and the level that they had', async () => {
  const [left, right] = [tone(420_000, 0.05), tone(420_000, 0.031)];
  const ended = { count: 0 };
  const parts: number[] = [];
  const song = await split([left, right], { network, workers: 2, createWorker: () => shares([0.5, 0.25, 0.25, 0], ended), progress: (part) => parts.push(part) });
  expect(furthest(song.vocals[0], left, 0.5)).toBeLessThan(1e-3);
  expect(furthest(song.vocals[1], right, 0.5)).toBeLessThan(1e-3);
  expect(furthest(song.bass[0], left, 0.25)).toBeLessThan(1e-3);
  expect(furthest(song.other[0], left, 0)).toBe(0);
  expect(parts.at(-1)).toBe(1);
  expect(parts.length).toBe(SplitWindows.count(420_000));
  expect(ended.count).toBe(2);
});

it('takes one channel for both sides, and nothing for nothing', async () => {
  const one = await split([tone(30_000, 0.05)], { network, workers: 4, createWorker: () => shares([1, 0, 0, 0], { count: 0 }) });
  expect(furthest(one.vocals[0], one.vocals[1], 1)).toBeLessThan(1e-6);
  const none = await split([new Float32Array(0)], { network, workers: 4, createWorker: () => shares([1, 0, 0, 0], { count: 0 }) });
  expect(PARTS.map((part) => none[part][0].length)).toEqual([0, 0, 0, 0]);
});

it('begins the answer of a window where its neighbour stops', () => {
  expect(startOf(0) + (SplitWindows.Edge + 4) * Spectrum.Hop).toBe(0);
  expect(LOOKS_AT).toBe(255 * 1024 + 4096);
  // Three frames of a window are also reached by the next one.
  expect(answerStartOf(0) + REACH - answerStartOf(1)).toBe(3 * Spectrum.Hop);
});

it('ends its workers when it is told to stop, or when one breaks', async () => {
  const ended = { count: 0 };
  const quiet = (fail: boolean) => (): SplitWorker => {
    const worker: SplitWorker = { onmessage: null, onerror: null, postMessage: () => fail && queueMicrotask(() => worker.onerror?.({ message: 'broken' } as ErrorEvent)), terminate: () => ended.count++ };
    return worker;
  };
  const stop = new AbortController();
  const stopped = split([tone(30_000, 0.05)], { network, workers: 1, createWorker: quiet(false), signal: stop.signal });
  stop.abort();
  await expect(stopped).rejects.toMatchObject({ name: 'AbortError' });
  await expect(split([tone(30_000, 0.05)], { network, workers: 1, createWorker: quiet(true) })).rejects.toThrow('broken');
  expect(ended.count).toBe(2);
});
