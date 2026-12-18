import type { PackModel } from '@mintplayer/mercator-pcb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { awaitModel, fetchModel, modelBody, modelFileName } from './pcb-model-fetch';

// A library footprint's 3D model on its way into a copy (#876): the mirror's four answers, and the body the copy gets.

const model = { source: 'kicad', path: 'Test.3dshapes/T.step', sha256: 'b'.repeat(40), offsetX: 1, offsetY: 2, offsetZ: 3, rotateX: 4, rotateY: 5, rotateZ: 6, scale: 1 } as PackModel;
const answer = (status: number, body = ''): typeof fetch => vi.fn(async () => new Response(body, { status })) as unknown as typeof fetch;

describe('fetchModel', () => {
  it('has nothing to fetch for a footprint without a model or an id', async () => {
    expect(await fetchModel(null)).toEqual({ state: 'none' });
    expect(await fetchModel({ ...model, sha256: '' } as PackModel)).toEqual({ state: 'none' });
  });

  it('returns the file on 200, and asks for it by its id', async () => {
    const fetcher = answer(200, 'ISO-10303-21;');
    const got = await fetchModel(model, fetcher);

    expect(got.state).toBe('ready');
    expect(fetcher).toHaveBeenCalledWith(`/api/mercator/models/${'b'.repeat(40)}`);
  });

  it('tells "still downloading" (202) from "cannot" (503, 404, no body, a network error)', async () => {
    expect((await fetchModel(model, answer(202, '{"state":"downloading"}'))).state).toBe('downloading');
    expect((await fetchModel(model, answer(503))).state).toBe('unavailable');
    expect((await fetchModel(model, answer(404))).state).toBe('unavailable');
    expect((await fetchModel(model, answer(200, ''))).state).toBe('unavailable');
    expect((await fetchModel(model, vi.fn(async () => Promise.reject(new Error('offline'))) as unknown as typeof fetch)).state).toBe('unavailable');
  });
});

describe('awaitModel', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('asks again while the mirror downloads the model, which takes it a second or two', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 202 })).mockResolvedValueOnce(new Response('{}', { status: 202 })).mockResolvedValue(new Response(new Blob(['ISO']), { status: 200 }));
    vi.stubGlobal('fetch', fetcher);
    const got = awaitModel(model);
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await got).state).toBe('ready');
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('gives up after its patience, and asks once for a model that cannot be had', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 202 })));
    const waited = awaitModel(model, 3_000);
    await vi.advanceTimersByTimeAsync(3_000);
    expect((await waited).state).toBe('downloading');
    const refused = vi.fn(async () => new Response('', { status: 503 }));
    vi.stubGlobal('fetch', refused);
    expect((await awaitModel(model)).state).toBe('unavailable');
    expect(refused).toHaveBeenCalledTimes(1);
  });
});

describe('modelBody', () => {
  it("names the copy's own file and takes the library's placement", () => {
    expect(modelBody(model, 'drawing-key', 'file-id')).toEqual({
      height: 0,
      drawing: 'drawing-key',
      file: 'file-id',
      format: 'step',
      offset: [1, 2, 3],
      rotation: [4, 5, 6],
      scale: 1,
    });
  });

  it('names the file after the footprint, without characters a file name has no use for', () => {
    expect(modelFileName('R_0805_2012Metric')).toBe('R_0805_2012Metric.step');
    expect(modelFileName('SOT-23 (3)/A')).toBe('SOT-23_3_A.step');
  });
});
