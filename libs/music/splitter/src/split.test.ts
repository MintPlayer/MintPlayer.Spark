import type { NetworkShape, Run } from './networks';
import { FINE, SIMPLE } from './networks';
import { Pictures } from './pictures';
import type { SplitRequest, SplitResponse, SplitWith, SplitWorker } from './split';
import { PARTS, split, windowsIn } from './split';

const tone = (count: number, turn: number): Float32Array => Float32Array.from({ length: count }, (_, t) => 0.4 * Math.sin(t * turn));
const furthest = (a: Float32Array, b: Float32Array, times = 1): number => a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i] * times)), 0);

/** A worker without a network, for which each part is so much of the window. */
function shares(shape: NetworkShape, parts: Readonly<Record<string, number>>, ended: { count: number }): SplitWorker {
  const worker: SplitWorker = {
    onmessage: null,
    onerror: null,
    postMessage: (message: SplitRequest) => {
      if ('network' in message) return;
      const sounds = shape.parts.flatMap((part) => [message.left, message.right].map((side) => side.map((v) => v * (parts[part] ?? 0))));
      queueMicrotask(() => worker.onmessage?.({ data: { index: message.index, sounds } } as unknown as MessageEvent<SplitResponse>));
    },
    terminate: () => ended.count++,
  };
  return worker;
}

const using = (workers: number, createWorker: () => SplitWorker): SplitWith => ({ network: new Uint8Array(0), runtime: '', workers, createWorker });
const broken = (ended: { count: number }) => (): SplitWorker => {
  const worker: SplitWorker = { onmessage: null, onerror: null, postMessage: () => queueMicrotask(() => worker.onerror?.({ message: 'broken' } as ErrorEvent)), terminate: () => ended.count++ };
  return worker;
};

describe('a spectrum', () => {
  it('has a tone where it belongs, left and right apart', () => {
    const pictures = new Pictures(2048, 512, true);
    const turn = (bin: number): number => (2 * Math.PI * bin) / 2048;
    const [left, right] = [tone(8192, turn(40)), tone(8192, turn(90))];
    pictures.draw(left, right, (frame, f) => {
      if (f !== 8) return;
      const size = (real: Float64Array, imaginary: Float64Array, k: number): number => Math.hypot(real[k], imaginary[k]);
      // The fade keeps half of 1,024 times the amplitude.
      expect(size(frame.leftReal, frame.leftImaginary, 40)).toBeCloseTo(204.8, 1);
      expect(size(frame.leftReal, frame.leftImaginary, 90)).toBeLessThan(0.01);
      expect(size(frame.rightReal, frame.rightImaginary, 90)).toBeCloseTo(204.8, 1);
    });
  });

  it.each([[2048, 512, true, 1], [4096, 1024, false, 1 / 64]] as const)('of %i samples becomes the same sound again', (size, hop, fades, scale) => {
    const pictures = new Pictures(size, hop, fades, scale);
    const samples = hop * 20;
    const [left, right] = [tone(samples, 0.05), tone(samples, 0.031)];
    const frames: Float64Array[][] = [];
    pictures.draw(left, right, (f) => frames.push([f.leftReal, f.leftImaginary, f.rightReal, f.rightImaginary].map((x) => x.slice())));
    const [l, r] = pictures.sound(samples, (to, f) => [to.leftReal, to.leftImaginary, to.rightReal, to.rightImaginary].forEach((x, i) => x.set(frames[f][i])));
    expect(frames.length).toBe(21);
    expect(furthest(l, left)).toBeLessThan(1e-5);
    expect(furthest(r, right)).toBeLessThan(1e-5);
  });
});

describe('what goes in and out of a network', () => {
  // Two seconds are as good as ten, and quicker.
  const short = (shape: NetworkShape, length: number): NetworkShape => Object.assign(Object.create(Object.getPrototypeOf(shape) as object) as object, shape, { length }) as NetworkShape;

  it('the fine one: each part is the song times its shares, which turn it too', async () => {
    const shape = short(FINE, 88_064);
    const [left, right] = [tone(shape.length, 0.05), tone(shape.length, 0.031)];
    const run: Run = async (input, dimensions) => {
      expect(dimensions).toEqual([1, 173, 4100]);
      const out = new Float32Array(4 * input.length);
      // The voice is half of it, and the guitar all of it, turned around: -1.
      for (let i = 0; i < input.length; i += 2) [out[i], out[input.length + i]] = [0.5, -1];
      return out;
    };
    const [l, r, guitar, , piano] = await shape.split(run, left, right);
    // At the ends the mirrored sound has a bit of tone 0, which is left out; there the neighbouring windows count.
    const middle = (sound: Float32Array): Float32Array => sound.subarray(4096, -4096);
    expect(furthest(middle(l), middle(left), 0.5)).toBeLessThan(1e-3);
    expect(furthest(middle(r), middle(right), 0.5)).toBeLessThan(1e-3);
    expect(furthest(middle(guitar), middle(left), -1)).toBeLessThan(1e-3);
    expect(furthest(piano, left, 0)).toBe(0);
  });

  it('the simple one: each part is what it answers', async () => {
    const shape = short(SIMPLE, 1024 * 60);
    const [left, right] = [tone(shape.length, 0.05), tone(shape.length, 0.031)];
    const run: Run = async (input, dimensions) => {
      expect(dimensions).toEqual([1, 4, 2049, 61]);
      const out = new Float32Array(4 * input.length);
      out.set(input, 3 * input.length);
      return out;
    };
    const sounds = await shape.split(run, left, right);
    expect(furthest(sounds[0], left, 0)).toBe(0);
    expect(furthest(sounds[6], left)).toBeLessThan(1e-4);
    expect(furthest(sounds[7], right)).toBeLessThan(1e-4);
  });
});

describe('a song', () => {
  const samples = 800_000;
  const [left, right] = [tone(samples, 0.05), tone(samples, 0.031)];

  it('is put together from both networks, and what is left is a part too', async () => {
    const ended = { count: 0 };
    const seen: number[] = [];
    const song = await split([left, right], {
      fine: using(1, () => shares(FINE, { vocals: 0.25, piano: 0.5 }, ended)),
      simple: using(2, () => shares(SIMPLE, { drums: 0.125, vocals: 9 }, ended)),
      progress: (part) => seen.push(part),
    });
    expect(Object.keys(song).sort()).toEqual([...PARTS].sort());
    expect(furthest(song.vocals![0], left, 0.25)).toBeLessThan(1e-5);
    expect(furthest(song.piano![1], right, 0.5)).toBeLessThan(1e-5);
    expect(furthest(song.drums![0], left, 0.125)).toBeLessThan(1e-5);
    expect(furthest(song.other![0], left, 0.125)).toBeLessThan(1e-5);
    expect(seen.at(-1)).toBe(1);
    expect(seen.length).toBe(windowsIn(FINE, samples) + windowsIn(SIMPLE, samples));
    expect(ended.count).toBe(3);
  });

  it('has four parts where the fine network can\'t run, also when that shows only later', async () => {
    const simple = using(1, () => shares(SIMPLE, { vocals: 0.5, other: 0.5 }, { count: 0 }));
    const ended = { count: 0 };
    const gaveUp = vi.fn();
    const [never, later] = [await split([left], { simple }), await split([left], { simple, fine: using(1, broken(ended)), gaveUp })];
    for (const song of [never, later]) {
      expect(Object.keys(song).sort()).toEqual(['bass', 'drums', 'other', 'vocals']);
      expect(furthest(song.vocals![1], left, 0.5)).toBeLessThan(1e-5);
      expect(furthest(song.other![0], left, 0.5)).toBeLessThan(1e-5);
    }
    expect(gaveUp).toHaveBeenCalledOnce();
    expect(ended.count).toBe(1);
  });

  it('may be short, or empty', async () => {
    const simple = using(4, () => shares(SIMPLE, { vocals: 1 }, { count: 0 }));
    expect(windowsIn(SIMPLE, 1000)).toBe(1);
    expect(furthest((await split([left.slice(0, 1000)], { simple })).vocals![0], left.slice(0, 1000))).toBeLessThan(1e-5);
    expect((await split([new Float32Array(0)], { simple })).vocals![0].length).toBe(0);
  });

  it('ends its workers when it is told to stop, or when the simple one breaks', async () => {
    const ended = { count: 0 };
    const quiet = (): SplitWorker => ({ onmessage: null, onerror: null, postMessage: () => undefined, terminate: () => ended.count++ });
    const stop = new AbortController();
    const gaveUp = vi.fn();
    const stopped = split([left], { simple: using(1, quiet), fine: using(1, quiet), signal: stop.signal, gaveUp });
    stop.abort();
    await expect(stopped).rejects.toMatchObject({ name: 'AbortError' });
    expect(gaveUp).not.toHaveBeenCalled();
    await expect(split([left], { simple: using(1, broken(ended)) })).rejects.toThrow('broken');
    expect(ended.count).toBe(3);
  });
});
