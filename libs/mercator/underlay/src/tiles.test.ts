import { createTileService, pyramidLevels, TILE_SIZE, type TileJob, type TilePainter, type TileTask } from './tiles';

interface Pending {
  readonly job: TileJob;
  resolve(bitmap: ImageBitmap | null): void;
  cancelled: boolean;
}

/** A painter that waits for the test to finish each tile. */
function manualPainter(): { painter: TilePainter; started: Pending[]; finishAll(): Promise<void> } {
  const started: Pending[] = [];
  const painter: TilePainter = {
    paint(job): TileTask {
      let resolve!: (b: ImageBitmap | null) => void;
      const result = new Promise<ImageBitmap | null>((r) => (resolve = r));
      const pending: Pending = { job, resolve, cancelled: false };
      started.push(pending);
      return {
        result,
        cancel: () => {
          pending.cancelled = true;
          resolve(null);
        },
      };
    },
  };
  return {
    painter,
    started,
    async finishAll() {
      for (let i = 0; i < 100; i++) {
        const next = started.find((p) => !p.cancelled && !(p as Pending & { done?: boolean }).done);
        if (!next) return;
        (next as Pending & { done?: boolean }).done = true;
        next.resolve(fakeBitmap(next.job.width, next.job.height));
        await Promise.resolve();
        await Promise.resolve();
      }
    },
  };
}

const closed: ImageBitmap[] = [];
const fakeBitmap = (width: number, height: number): ImageBitmap => ({ width, height, close: () => void 0 }) as unknown as ImageBitmap;
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe('pyramidLevels', () => {
  it('halves each level until one tile holds the page', () => {
    const levels = pyramidLevels(1000, 500, 2);
    expect(levels[0]).toMatchObject({ level: 0, width: 2000, height: 1000, columns: 4, rows: 2, scale: 2 });
    expect(levels[1]).toMatchObject({ width: 1000, height: 500, columns: 2, rows: 1 });
    const last = levels[levels.length - 1];
    expect(last.width).toBeLessThanOrEqual(TILE_SIZE);
    expect(last.height).toBeLessThanOrEqual(TILE_SIZE);
    expect(levels.length).toBe(3);
  });

  it('lowers the resolution of a huge page to the pixel limit', () => {
    const levels = pyramidLevels(14400, 14400, 4, 32768);
    expect(levels[0].width).toBeLessThanOrEqual(32768);
    expect(levels[0].scale).toBeCloseTo(32768 / 14400, 6);
  });
});

describe('createTileService', () => {
  const options = { pageWidth: 1000, pageHeight: 500, resolution: 2 };

  it('draws a tile once and answers the same tile from the cache, also at other times', async () => {
    const { painter, started, finishAll } = manualPainter();
    const service = createTileService(painter, options);
    const first = service.getTile(0, 1, 0);
    await finishAll();
    const bitmap = await first;
    expect(bitmap).not.toBeNull();
    expect(await service.getTile(0, 1, 0)).toBe(bitmap);
    expect(await service.source(0, 1, 0)).toBe(bitmap);
    expect(started).toHaveLength(1);
    expect(service.stats).toMatchObject({ painted: 1, hits: 2, cachedTiles: 1 });
  });

  it('gives the edge tiles their smaller size and null outside the page', async () => {
    const { painter, started, finishAll } = manualPainter();
    const service = createTileService(painter, options);
    const edge = service.getTile(0, 3, 1);
    await finishAll();
    await edge;
    expect(started[0].job).toMatchObject({ width: 2000 - 3 * TILE_SIZE, height: 1000 - TILE_SIZE, pixelX: 3 * TILE_SIZE, pixelY: TILE_SIZE, scale: 2 });
    expect(await service.getTile(0, 4, 0)).toBeNull();
    expect(await service.getTile(9, 0, 0)).toBeNull();
    expect(await service.getTile(0, -1, 0)).toBeNull();
  });

  it('draws one tile at a time, the latest request first, and shares a tile that is asked twice', async () => {
    const { painter, started, finishAll } = manualPainter();
    const service = createTileService(painter, options);
    const a = service.getTile(0, 0, 0);
    const b = service.getTile(0, 1, 0);
    const c = service.getTile(0, 2, 0);
    const b2 = service.getTile(0, 1, 0);
    // The first request started at once; nothing else runs beside it.
    expect(started).toHaveLength(1);
    await finishAll();
    const [ra, rb, rc, rb2] = await Promise.all([a, b, c, b2]);
    expect(rb).toBe(rb2);
    expect([ra, rb, rc].every((r) => r !== null)).toBe(true);
    // Order: a (running), then the latest asked: b (asked again last), then c.
    expect(started.map((p) => p.job.pixelX / TILE_SIZE)).toEqual([0, 1, 2]);
    expect(started).toHaveLength(3);
  });

  it('cancels what left the screen: queued tiles and the one being drawn', async () => {
    const { painter, started, finishAll } = manualPainter();
    const service = createTileService(painter, options);
    const a = service.getTile(0, 0, 0);
    const b = service.getTile(0, 1, 0);
    const c = service.getTile(0, 2, 0);
    service.retain([[0, 2, 0]]);
    expect(await a).toBeNull();
    expect(await b).toBeNull();
    expect(started[0].cancelled).toBe(true);
    await settle();
    await finishAll();
    expect(await c).not.toBeNull();
    // b never started; a was cancelled; c was drawn.
    expect(started.map((p) => p.job.pixelX / TILE_SIZE)).toEqual([0, 2]);
    expect(service.stats.cancelled).toBe(2);
  });

  it('cancels through an abort signal, but not while another asker waits', async () => {
    const { painter, started, finishAll } = manualPainter();
    const service = createTileService(painter, options);
    const one = new AbortController();
    const two = new AbortController();
    const a = service.getTile(0, 0, 0, one.signal);
    const a2 = service.getTile(0, 0, 0, two.signal);
    one.abort();
    expect(await a).toBeNull();
    expect(started[0].cancelled).toBe(false);
    await finishAll();
    expect(await a2).not.toBeNull();
    const three = new AbortController();
    const b = service.getTile(0, 1, 0, three.signal);
    three.abort();
    expect(await b).toBeNull();
    expect(started[1].cancelled).toBe(true);
    expect(await service.getTile(0, 1, 0, three.signal)).toBeNull();
  });

  it('keeps the cache under its budget and closes what leaves it', async () => {
    const { painter, finishAll } = manualPainter();
    const evicted: ImageBitmap[] = [];
    // A full tile is 1 MB; the budget holds two.
    const service = createTileService(painter, { ...options, budgetBytes: 2 * TILE_SIZE * TILE_SIZE * 4 + 10, onEvict: (b) => evicted.push(b) });
    const tiles: (ImageBitmap | null)[] = [];
    for (const x of [0, 1, 2]) {
      const p = service.getTile(0, x, 0);
      await finishAll();
      tiles.push(await p);
    }
    expect(service.stats.cachedTiles).toBe(2);
    expect(evicted).toEqual([tiles[0]]);
    expect(service.stats.cachedBytes).toBeLessThanOrEqual(2 * TILE_SIZE * TILE_SIZE * 4 + 10);
    closed.length = 0;
  });

  it('keeps the tiles of every layer state apart', async () => {
    const { painter, started, finishAll } = manualPainter();
    const service = createTileService(painter, options);
    service.setLayerKey('');
    const plain = service.getTile(0, 0, 0);
    await finishAll();
    await plain;
    service.setLayerKey('7R:0');
    const other = service.getTile(0, 0, 0);
    await finishAll();
    expect(await other).not.toBe(await plain);
    expect(started.map((p) => p.job.layerKey)).toEqual(['', '7R:0']);
    // Back to the first state: its tile is still there.
    service.setLayerKey('');
    expect(await service.getTile(0, 0, 0)).toBe(await plain);
    expect(started).toHaveLength(2);
  });

  it('asks for a transparent background when told to, and draws nothing after dispose', async () => {
    const { painter, started, finishAll } = manualPainter();
    const service = createTileService(painter, { ...options, background: 'transparent' });
    const p = service.getTile(0, 0, 0);
    await finishAll();
    await p;
    expect(started[0].job.background).toBe('transparent');
    service.dispose();
    expect(await service.getTile(0, 1, 0)).toBeNull();
    expect(started).toHaveLength(1);
  });
});
