import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TileManifest } from './file-types';
import {
  createBitmapPicture,
  levelCountOf,
  openPicture,
  openServerPicture,
  orientationMatrix,
  orientedSize,
  probeTileState,
  storedRectOf,
  type PictureNote,
  type ServerPictureTarget,
} from './tile-sources';

// A bitmap is a record of its size and whether it was closed; `createImageBitmap` makes one of the part it is asked for.
interface FakeBitmap {
  width: number;
  height: number;
  closed: boolean;
  close(): void;
}
const bitmap = (width: number, height: number): FakeBitmap => ({
  width,
  height,
  closed: false,
  close() {
    this.closed = true;
  },
});
const asBitmap = (b: FakeBitmap): ImageBitmap => b as unknown as ImageBitmap;

let made: { source: FakeBitmap; args: unknown[] }[] = [];

beforeEach(() => {
  made = [];
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async (source: FakeBitmap, ...args: unknown[]) => {
      made.push({ source, args });
      const [a, b, c, d] = args as number[];
      if (typeof a === 'object') {
        const o = a as { resizeWidth: number; resizeHeight: number };
        return bitmap(o.resizeWidth, o.resizeHeight);
      }
      return bitmap(c, d);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('levels', () => {
  it('halves until one tile holds the picture', () => {
    expect(levelCountOf(512, 400)).toBe(1);
    expect(levelCountOf(513, 100)).toBe(2);
    expect(levelCountOf(4096, 2000)).toBe(4);
  });
});

describe('EXIF orientation', () => {
  const width = 600;
  const height = 400;
  const point = (m: ReturnType<typeof orientationMatrix>, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

  it('keeps orientation 1 and swaps the size of 5 to 8', () => {
    expect(orientationMatrix(1, width, height)).toEqual([1, 0, 0, 1, 0, 0]);
    expect(orientedSize(6, width, height)).toEqual({ width: 400, height: 600 });
    expect(orientedSize(3, width, height)).toEqual({ width: 600, height: 400 });
  });

  it('puts the corners of the stored picture where EXIF says', () => {
    // 6: turned a quarter clockwise, the stored top left corner goes to the top right.
    expect(point(orientationMatrix(6, width, height), 0, 0)).toEqual([400, 0]);
    expect(point(orientationMatrix(6, width, height), 600, 400)).toEqual([0, 600]);
    // 8: a quarter counter-clockwise, the stored top right corner goes to the top left.
    expect(point(orientationMatrix(8, width, height), 600, 0)).toEqual([0, 0]);
    // 3: turned over.
    expect(point(orientationMatrix(3, width, height), 0, 0)).toEqual([600, 400]);
    // 2 and 4: flips.
    expect(point(orientationMatrix(2, width, height), 0, 0)).toEqual([600, 0]);
    expect(point(orientationMatrix(4, width, height), 0, 0)).toEqual([0, 400]);
  });

  it('keeps every corner inside the oriented picture', () => {
    for (let o = 1; o <= 8; o++) {
      const m = orientationMatrix(o, width, height);
      const size = orientedSize(o, width, height);
      for (const [x, y] of [[0, 0], [width, 0], [0, height], [width, height]] as const) {
        const [px, py] = point(m, x, y);
        expect(px).toBeGreaterThanOrEqual(0);
        expect(px).toBeLessThanOrEqual(size.width);
        expect(py).toBeGreaterThanOrEqual(0);
        expect(py).toBeLessThanOrEqual(size.height);
      }
    }
  });

  it('finds the stored part under a shown tile', () => {
    // Shown picture of orientation 6 is 400 wide and 600 tall; its upper left 100 x 100 is the stored picture's lower left corner area.
    const rect = storedRectOf(orientationMatrix(6, 600, 400), [0, 0, 100, 100]);
    expect(rect).toEqual([0, 300, 100, 400]);
    expect(storedRectOf(orientationMatrix(1, 600, 400), [10, 20, 30, 40])).toEqual([10, 20, 30, 40]);
  });
});

describe('a picture cut in the browser', () => {
  it('gives tiles of 512 pixels, smaller at the edge, and null outside', async () => {
    const picture = createBitmapPicture(asBitmap(bitmap(1300, 700)));
    expect(picture.width).toBe(1300);
    const edge = await picture.source(0, 2, 1);
    expect(edge).toMatchObject({ width: 276, height: 188 });
    expect(made.at(-1)?.args).toEqual([1024, 512, 276, 188]);
    expect(await picture.source(0, 3, 0)).toBeNull();
    expect(await picture.source(0, 0, 2)).toBeNull();
  });

  it('makes a level from the one before it, once, and gives all of them back', async () => {
    const picture = createBitmapPicture(asBitmap(bitmap(2048, 1024)));
    const first = await picture.source(2, 0, 0);
    expect(first).toMatchObject({ width: 512, height: 256 });
    await picture.source(2, 0, 0);
    // Level 1 and level 2: two resizes, however often a tile is asked for.
    expect(made.filter((m) => typeof m.args[0] === 'object')).toHaveLength(2);
    const held = made.filter((m) => typeof m.args[0] === 'object').map((m) => m.source);
    picture.dispose();
    expect(held[0].closed).toBe(true);
    expect(await picture.source(0, 0, 0)).toBeNull();
  });

  it('draws a reduced copy over the same place as the picture', async () => {
    // The picture has 8,000 x 4,000 pixels; the copy 2,000 x 1,000, a quarter: a tile of 512 pixels is 128 of the copy.
    const picture = createBitmapPicture(asBitmap(bitmap(2000, 1000)), 8000, 4000, true);
    expect(picture.reduced).toBe(true);
    expect(picture.width).toBe(8000);
    const tile = await picture.source(0, 1, 0);
    expect(tile).toMatchObject({ width: 128, height: 128 });
    expect(made.at(-1)?.args).toEqual([128, 0, 128, 128]);
  });
});

// ---- The server's tiles, with a fetch that answers from a table ----

const manifest = (over: Partial<TileManifest>): TileManifest => ({
  state: 'ready',
  reason: null,
  page: 1,
  width: 20000,
  height: 10000,
  tileSize: 512,
  format: 'image/webp',
  levels: [
    { level: 0, scale: 1, width: 20000, height: 10000, columns: 40, rows: 20 },
    { level: 1, scale: 2, width: 10000, height: 5000, columns: 20, rows: 10 },
  ],
  progress: 1,
  rowsRead: 0,
  rows: 0,
  tilesWritten: 0,
  tilesTotal: 0,
  orientation: 1,
  placement: null,
  pages: null,
  tileUrl: '',
  ...over,
});

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

const target: ServerPictureTarget = {
  drawingKey: 'd-1',
  file: { id: 'f'.repeat(32), width: 12000, height: 9000, bytes: 9_000_000, download: '/api/mercator/drawings/d-1/files/' + 'f'.repeat(32), kind: 'image' },
};
const base = `/api/mercator/drawings/d-1/files/${'f'.repeat(32)}/tiles/1`;

/** A fetch that answers each URL by calling its handler (the last answer repeats). */
function fetcher(table: Record<string, (() => Response)[]>): { fn: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const fn = (async (input: RequestInfo | URL): Promise<Response> => {
    const url = String(input);
    calls.push(url);
    const answers = table[url];
    if (answers === undefined) return new Response(null, { status: 404 });
    const next = answers.length > 1 ? answers.shift()! : answers[0];
    return next();
  }) as typeof fetch;
  return { fn, calls };
}

const decode = async (blob: Blob): Promise<ImageBitmap> => asBitmap(bitmap(blob.size, 1));
const noWait = async (): Promise<void> => undefined;

describe('the server\'s tiles', () => {
  it('asks for a tile and decodes it', async () => {
    const f = fetcher({
      [base]: [() => json(manifest({}))],
      [`${base}/0/3/2`]: [() => new Response(new Uint8Array(7), { status: 200 })],
    });
    const picture = await openServerPicture(target, new AbortController().signal, { fetcher: f.fn, decode, sleep: noWait });
    expect(picture).not.toBeNull();
    expect(picture?.width).toBe(20000);
    const tile = await picture!.source(0, 3, 2);
    expect(tile).toMatchObject({ width: 7 });
    // A tile the pyramid has no place for is never asked for, and neither is a level it lacks.
    expect(await picture!.source(0, 40, 0)).toBeNull();
    expect(await picture!.source(5, 0, 0)).toBeNull();
    expect(f.calls).toEqual([base, `${base}/0/3/2`]);
  });

  it('waits for a tile that is still being cut and says how far it is, never answering null meanwhile', async () => {
    const notes: PictureNote[] = [];
    const waiting = (): Response => json(manifest({ state: 'running', progress: 0.4 }), 202, { 'Retry-After': '2' });
    const f = fetcher({
      [base]: [() => json(manifest({ state: 'running', progress: 0.1 }))],
      [`${base}/1/0/0`]: [waiting, waiting, () => new Response(new Uint8Array(5), { status: 200 })],
    });
    const sleeps: number[] = [];
    const picture = await openServerPicture(target, new AbortController().signal, {
      fetcher: f.fn,
      decode,
      sleep: async (ms) => void sleeps.push(ms),
      onNote: (n) => notes.push(n),
    });
    const tile = await picture!.source(1, 0, 0);
    expect(tile).toMatchObject({ width: 5 });
    expect(sleeps).toEqual([2000, 2000]);
    expect(notes.filter((n) => n.kind === 'making').length).toBeGreaterThanOrEqual(3);
    expect(notes.find((n) => n.kind === 'making' && n.progress === 0.4)).toBeDefined();
  });

  it('shows the whole picture smaller, and says why, when the server\'s disk is low', async () => {
    const notes: PictureNote[] = [];
    const f = fetcher({
      [base]: [() => json(manifest({ state: 'none', levels: [], width: 0, height: 0 }))],
      [`${base}/0/0/0`]: [() => json({ code: 'tiles.disk' }, 503)],
      [target.file.download]: [() => new Response(new Uint8Array(100), { status: 200 })],
    });
    const picture = await openServerPicture(target, new AbortController().signal, {
      fetcher: f.fn,
      decode: async () => asBitmap(bitmap(4096, 2048)),
      sleep: noWait,
      onNote: (n) => notes.push(n),
    });
    expect(picture?.reduced).toBe(true);
    // The renderer still sees the picture at its own size.
    expect(picture?.width).toBe(12000);
    expect(picture?.height).toBe(9000);
    expect(notes).toContainEqual({ kind: 'reduced', reason: 'disk' });
  });

  it('switches to the reduced copy in the middle of a session and tells the renderer to forget what it asked', async () => {
    const f = fetcher({
      [base]: [() => json(manifest({}))],
      [`${base}/0/0/0`]: [() => json({ code: 'tiles.disk' }, 503)],
      [target.file.download]: [() => new Response(new Uint8Array(100), { status: 200 })],
    });
    const switched = vi.fn();
    const picture = await openServerPicture(target, new AbortController().signal, {
      fetcher: f.fn,
      decode: async () => asBitmap(bitmap(4096, 2048)),
      sleep: noWait,
      onSwitch: switched,
    });
    expect(picture?.reduced).toBe(false);
    expect(await picture!.source(0, 0, 0)).toBeNull();
    expect(switched).toHaveBeenCalledTimes(1);
    expect(picture?.reduced).toBe(true);
    expect(await picture!.source(0, 0, 0)).not.toBeNull();
  });

  it('shows nothing, and says so, when the picture is too large even for a reduced copy', async () => {
    const notes: PictureNote[] = [];
    const huge: ServerPictureTarget = { ...target, file: { ...target.file, width: 20000, height: 10000 } };
    const f = fetcher({ [base]: [() => json(manifest({ state: 'toolarge', levels: [] }))] });
    const picture = await openServerPicture(huge, new AbortController().signal, { fetcher: f.fn, decode, sleep: noWait, onNote: (n) => notes.push(n) });
    expect(picture).toBeNull();
    expect(notes).toContainEqual({ kind: 'unavailable', reason: 'toolarge' });
  });

  it('turns the tiles of a picture with an EXIF orientation by composing them', async () => {
    const drawn: unknown[][] = [];
    const context = { setTransform: (...a: unknown[]) => drawn.push(['t', ...a]), drawImage: (...a: unknown[]) => drawn.push(['d', ...a]) };
    class FakeCanvas {
      constructor(
        public width: number,
        public height: number,
      ) {}
      getContext(): typeof context {
        return context;
      }
      transferToImageBitmap(): ImageBitmap {
        return asBitmap(bitmap(this.width, this.height));
      }
    }
    vi.stubGlobal('OffscreenCanvas', FakeCanvas);
    const small = manifest({
      orientation: 6,
      width: 600,
      height: 400,
      levels: [{ level: 0, scale: 1, width: 600, height: 400, columns: 2, rows: 1 }],
    });
    const f = fetcher({
      [base]: [() => json(small)],
      [`${base}/0/0/0`]: [() => new Response(new Uint8Array(3), { status: 200 })],
      [`${base}/0/1/0`]: [() => new Response(new Uint8Array(4), { status: 200 })],
    });
    const picture = await openServerPicture(target, new AbortController().signal, { fetcher: f.fn, decode: async (b) => asBitmap(bitmap(b.size, 1)), sleep: noWait });
    // Shown: 400 wide, 600 tall, one column and two rows of tiles.
    expect(picture).toMatchObject({ width: 400, height: 600 });
    const tile = await picture!.source(0, 0, 0);
    expect(tile).toMatchObject({ width: 400, height: 512 });
    // Only the first stored column lies under it (the second is under the next shown tile), drawn through the matrix of the quarter turn.
    expect(drawn[0]).toEqual(['t', 0, 1, -1, 0, 400, 0]);
    expect(drawn.filter((d) => d[0] === 'd')).toHaveLength(1);
    const second = await picture!.source(0, 0, 1);
    expect(second).toMatchObject({ width: 400, height: 88 });
  });
});

describe('which way a picture goes', () => {
  it('cuts a small picture in the browser, from the stored file', async () => {
    const small = { ...target, file: { ...target.file, width: 3000, height: 2000 } };
    const f = fetcher({ [small.file.download]: [() => new Response(new Uint8Array(10), { status: 200 })] });
    const picture = await openPicture(small, new AbortController().signal, { fetcher: f.fn, decode: async () => asBitmap(bitmap(3000, 2000)) });
    expect(picture?.width).toBe(3000);
    expect(f.calls).toEqual([small.file.download]);
  });

  it('says so when the browser cannot decode it, and takes a bitmap the page made instead', async () => {
    const small = { ...target, file: { ...target.file, width: 300, height: 200 } };
    const notes: PictureNote[] = [];
    const f = fetcher({ [small.file.download]: [() => new Response(new Uint8Array(10), { status: 200 })] });
    const failed = await openPicture(small, new AbortController().signal, {
      fetcher: f.fn,
      decode: async () => {
        throw new Error('no decoder');
      },
      onNote: (n) => notes.push(n),
    });
    expect(failed).toBeNull();
    expect(notes).toContainEqual({ kind: 'unavailable', reason: 'undecodable' });
    const given = await openPicture({ ...small, bitmap: asBitmap(bitmap(300, 200)) }, new AbortController().signal);
    expect(given?.width).toBe(300);
  });

  it('starts the tiles once when nobody asked, and waits until the levels are known', async () => {
    const f = fetcher({
      [base]: [() => json(manifest({ state: 'none', levels: [], width: 0 })), () => json(manifest({ state: 'queued', levels: [], width: 0 })), () => json(manifest({}))],
      [`${base}/0/0/0`]: [() => json(manifest({ state: 'queued' }), 202)],
    });
    const state = await probeTileState(target, new AbortController().signal, { fetcher: f.fn, sleep: noWait });
    expect(state?.state).toBe('ready');
    expect(f.calls.filter((c) => c === `${base}/0/0/0`)).toHaveLength(1);
  });
});
