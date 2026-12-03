/// <reference lib="webworker" />
import {
  addEntitiesCommand,
  BlockRecord,
  currentLayer,
  draftEntity,
  EditHistory,
  HandleSeed,
  ownersOf,
  PartialDocument,
  Viewport,
  recordsFromContent,
  type CadDocument,
  type CadRecords,
  type Command,
  type Operation,
} from '@mintplayer/mercator-cad';
import {
  ByteCache,
  CellSceneBuilder,
  DrawContext,
  GlyphAtlas,
  cellKey,
  layerStatesOf,
  layoutTabsOf,
  namedViewsOf,
  opfsDirectory,
  pointSymbolOf,
  readCellRecords,
  viewportViewOf,
  type CellRecords,
  type LayoutTab,
  type Tile,
  type ViewportView,
} from '@mintplayer/mercator-render';
import { EntityGeometry, packSnaps, type PackedSnaps } from '@mintplayer/mercator-snap';
import type { DrawingIndex, OpenedLayout, ViewBatchStats, ViewRequest, ViewResponse } from './view.protocol';
import { VIEW_CACHE_DIRECTORY } from './view.protocol';

// The viewer's worker (D33, PRD §5.17, S17): see view.protocol.ts.

/** A batch draws up to R primitives (§5.16): the nearest tiles show before the rest has loaded. */
const BATCH_PRIMITIVES = 65_536;
/** Rasters fetched at once. */
const RASTERS_AT_ONCE = 8;
/** Block cells fetched at once while opening. */
const FETCHES_AT_ONCE = 6;
/** Cells whose snaps are drawn and sent together (§5.24): the nearest show before the rest. */
const SNAP_CELLS_AT_ONCE = 8;

const post = (message: ViewResponse, transfer: Transferable[] = []): void => postMessage(message, transfer);

const isLayout = (record: BlockRecord): boolean => /^\*(model|paper)_space/i.test(record.name);

/** A server name's node: `owner:level:ix:iy`. */
const nodeOf = (name: string) => {
  const [, level, ix, iy] = name.split(':').map(Number);
  return { level, ix, iy };
};

interface Opened {
  key: string;
  generation: string;
  /** The layouts' cells, each layout's from its `firstCell` (§5.23). */
  cells: { name: string; version: number; primitives: number; owner: string }[];
  /** The layouts' rasters, by `owner/cellKey`. */
  rasters: Map<string, { name: string; version: number; type: string }>;
  /** The head's records: a layout's viewports are read against them (§5.23). */
  head: CadRecords;
  builder: CellSceneBuilder;
  atlas: GlyphAtlas;
  cache: ByteCache | null;
  /** The session's commands (D12), and the handles new objects take, from the header's HANDSEED (§5.33). */
  history: EditHistory;
  seed: HandleSeed;
}

let current: Opened | null = null;
let wantCells: number[] = [];
let wantRasters: string[] = [];
const cellsInFlight = new Set<number>();
const rastersInFlight = new Set<string>();
let pumping = false;
let atlasPosted = 0;

/** A request the server refused, with its status: a 429 is waited out, not counted as a failure (§5.19). */
class HttpStatusError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Without the viewer's cache nothing is kept, the browser's HTTP cache included: the lab's cold open (§5.17). */
async function fetchBytes(cache: ByteCache | null, name: string, url: string, accept: string): Promise<{ bytes: ArrayBuffer; cached: boolean }> {
  const kept = cache === null ? null : await cache.get(name);
  if (kept !== null) return { bytes: kept, cached: true };
  const response = await fetch(url, { headers: { Accept: accept }, cache: cache === null ? 'no-store' : 'default' });
  if (!response.ok) throw new HttpStatusError(`${url} answered ${response.status}.`, response.status);
  const bytes = await response.arrayBuffer();
  // Kept on the side: a cache that fails to write only costs the next open a fetch.
  if (cache !== null) cache.put(name, bytes).catch(() => undefined);
  return { bytes, cached: false };
}

/** A cache name: the drawing, its generation, the item and its version. */
const cacheName = (key: string, generation: string, item: string, version: number): string =>
  `${key}~${generation}~${item.replace(/[:/]/g, '_')}~${version}`;

async function inBatches<T>(items: readonly T[], size: number, each: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(each));
}

async function open(key: string, useCache: boolean): Promise<void> {
  let at = performance.now();
  const cacheStarted = at;
  const directory = useCache ? await opfsDirectory(VIEW_CACHE_DIRECTORY) : null;
  const cache = directory === null ? null : await ByteCache.open(directory);
  const cacheMs = performance.now() - cacheStarted;

  at = performance.now();
  const url = `/api/mercator/drawings/${encodeURIComponent(key)}`;
  let index: DrawingIndex | null = null;
  let indexBytes = 0;
  // A save between the head and the rest leaves the answer incomplete: it says so, and a second read is whole.
  for (let attempt = 0; attempt < 3 && (index === null || !index.complete); attempt++) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`The drawing answered ${response.status}.`);
    const text = await response.text();
    indexBytes = text.length;
    index = JSON.parse(text) as DrawingIndex;
  }
  if (index === null || !index.complete) throw new Error('The drawing kept changing while it was read.');
  const indexMs = performance.now() - at;

  at = performance.now();
  const head = recordsFromContent(index);
  const document = PartialDocument.open(head).document;
  const model = document.modelSpace();
  if (model === null) throw new Error('The drawing has no model space.');
  const modelOwner = model.handle.toString(16).toUpperCase();
  const layouts = new Set(document.blockRecords.entries().filter(isLayout).map((r) => r.handle.toString(16).toUpperCase()));
  // The tabs (§5.23): a drawing without a model layout (an R12 DXF) still has model space's.
  const tabs: LayoutTab[] = layoutTabsOf(document.layouts(), document.blockRecords.entries());
  if (!tabs.some((tab) => tab.model)) tabs.unshift({ name: 'Model', owner: modelOwner, model: true });
  const modelViews = namedViewsOf(document);
  const paperViews = namedViewsOf(document, 'paper');
  const context = new DrawContext(document);
  const linetypes = context.linetypes.data.slice();
  // In the head's order, as the cells' primitives and the rasters' layer images carry them (§5.21).
  const layers = layerStatesOf(context);
  const headMs = performance.now() - at;

  // Another generation's cells and rasters are no use any more.
  const generation = index.generation;
  if (cache !== null) await cache.removeWhere((name) => name.startsWith(`${key}~`) && !name.startsWith(`${key}~${generation}~`));

  const opened: OpenedLayout[] = tabs.map((tab) => ({ ...tab, firstCell: 0, cells: [], rasters: [], views: tab.model ? modelViews : paperViews }));
  const byOwner = new Map(opened.map((layout) => [layout.owner, layout]));
  const layoutCells = new Map<string, DrawingIndex['cells']>();
  const blocks: DrawingIndex['cells'] = [];
  for (const cell of index.cells) {
    const cellOwner = cell.cell.split(':')[0];
    if (byOwner.has(cellOwner)) {
      if (!layoutCells.has(cellOwner)) layoutCells.set(cellOwner, []);
      layoutCells.get(cellOwner)!.push(cell);
    } else if (cellOwner === 'pack' || !layouts.has(cellOwner)) blocks.push(cell);
  }
  // One list, each layout's cells from its first: the page names a cell by its number in it.
  const cells: Opened['cells'] = [];
  for (const layout of opened) {
    layout.firstCell = cells.length;
    for (const cell of layoutCells.get(layout.owner) ?? []) {
      cells.push({ name: cell.cell, version: cell.version, primitives: cell.primitives, owner: layout.owner });
      layout.cells.push({ node: nodeOf(cell.cell), primitives: cell.primitives, box: cell.box });
    }
  }
  const rasters: Opened['rasters'] = new Map();
  for (const raster of index.rasters) {
    const layout = byOwner.get(raster.raster.split(':')[0]);
    if (layout === undefined) continue;
    const key = cellKey(nodeOf(raster.raster));
    layout.rasters.push(key);
    rasters.set(`${layout.owner}/${key}`, { name: raster.raster, version: raster.version, type: raster.type });
  }

  // The blocks' records, parsed once: every batch loads them.
  at = performance.now();
  const blockRecords: CellRecords = [];
  let done = 0;
  await inBatches(blocks, FETCHES_AT_ONCE, async (cell) => {
    const { bytes } = await fetchBytes(
      cache,
      cacheName(key, generation, cell.cell, cell.version),
      `${url}/cells/${generation}/${encodeURIComponent(cell.cell)}`,
      'application/gzip',
    );
    // One at a time: a large block's records would pass the arguments' limit as a spread.
    for (const record of await readCellRecords(bytes)) blockRecords.push(record);
    post({ type: 'progress', label: 'blocks', done: ++done, total: blocks.length });
  });
  const blockMs = performance.now() - at;

  const atlas = new GlyphAtlas();
  current = {
    key,
    generation,
    cells,
    rasters,
    head,
    // Every layer, the hidden ones too: the page's layer state hides them on the GPU, and shows them again (§5.21).
    builder: new CellSceneBuilder(head, blockRecords, { glyphs: atlas, layers: 'all' }),
    atlas,
    cache,
    history: new EditHistory(),
    seed: new HandleSeed(document.header.handleSeed),
  };
  atlasPosted = 0;
  post(
    {
      type: 'opened',
      name: index.name,
      // A drawing without a CRS reads as Lambert 72, every new drawing's default (D6).
      crs: index.crs || 'EPSG:31370',
      generation,
      layouts: opened,
      linetypes,
      layers,
      pointSymbol: pointSymbolOf(document.header.pointDisplayMode),
      capPx: atlas.capPx,
      stats: {
        indexMs: Math.round(indexMs),
        indexBytes,
        headMs: Math.round(headMs),
        blockCells: blocks.length,
        blockMs: Math.round(blockMs),
        cacheMs: Math.round(cacheMs),
        cacheBytes: cache?.bytes ?? 0,
      },
    },
    [linetypes.buffer],
  );
}

async function loadRaster(view: Opened, key: string): Promise<void> {
  const raster = view.rasters.get(key);
  if (raster === undefined) return;
  rastersInFlight.add(key);
  try {
    const started = performance.now();
    const fetchImage = (image: 'colour' | 'layer', prefix: string) =>
      fetchBytes(
        view.cache,
        cacheName(view.key, view.generation, `${prefix}${raster.name}`, raster.version),
        `/api/mercator/drawings/${encodeURIComponent(view.key)}/rasters/${view.generation}/${encodeURIComponent(raster.name)}/${image}`,
        raster.type,
      );
    const [colour, layer] = await Promise.all([fetchImage('colour', 'r_'), fetchImage('layer', 'l_')]);
    // The colours premultiplied, as the renderer blends, and as drawn; the layer ids byte for byte (§5.21).
    const [image, layerImage] = await Promise.all([
      createImageBitmap(new Blob([colour.bytes], { type: raster.type }), { premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none' }),
      createImageBitmap(new Blob([layer.bytes], { type: raster.type }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }),
    ]);
    post(
      { type: 'raster', key, image, layer: layerImage, cached: colour.cached && layer.cached, ms: Math.round(performance.now() - started) },
      [image, layerImage],
    );
  } finally {
    rastersInFlight.delete(key);
  }
}

/** The glyphs a scene drew first, before its tiles: they name their cells in the atlas. */
function postAtlas(view: Opened): void {
  if (view.atlas.version === atlasPosted) return;
  atlasPosted = view.atlas.version;
  const pixels = view.atlas.pixels.slice();
  post({ type: 'atlas', pixels, version: atlasPosted }, [pixels.buffer]);
}

async function loadCells(view: Opened, batch: number[]): Promise<void> {
  for (const cell of batch) cellsInFlight.add(cell);
  try {
    const stats: ViewBatchStats = { cells: batch.length, primitives: 0, cached: 0, fetchMs: 0, parseMs: 0, sceneMs: 0, openMs: 0, blocksMs: 0, cellsMs: 0, drawMs: 0 };
    let at = performance.now();
    const bodies = await Promise.all(
      batch.map((index) => {
        const cell = view.cells[index];
        stats.primitives += cell.primitives;
        return fetchBytes(
          view.cache,
          cacheName(view.key, view.generation, cell.name, cell.version),
          `/api/mercator/drawings/${encodeURIComponent(view.key)}/cells/${view.generation}/${encodeURIComponent(cell.name)}`,
          'application/gzip',
        );
      }),
    );
    stats.cached = bodies.filter((b) => b.cached).length;
    stats.fetchMs = performance.now() - at;
    at = performance.now();
    const records = await Promise.all(bodies.map((b) => readCellRecords(b.bytes)));
    stats.parseMs = performance.now() - at;
    at = performance.now();
    const scenes = view.builder.build(records.map((cellRecords, i) => ({ key: view.cells[batch[i]].name, records: cellRecords })));
    stats.sceneMs = performance.now() - at;
    postAtlas(view);
    const transfer = new Set<ArrayBuffer>();
    for (const scene of scenes) for (const tile of scene.tiles) for (const buffer of buffersOf(tile)) transfer.add(buffer);
    Object.assign(stats, view.builder.timings);
    for (const key of ['fetchMs', 'parseMs', 'sceneMs', 'openMs', 'blocksMs', 'cellsMs', 'drawMs'] as const) stats[key] = Math.round(stats[key]);
    post({ type: 'cells', cells: batch.map((cell, i) => ({ cell, tiles: scenes[i].tiles })), stats }, [...transfer]);
  } finally {
    for (const cell of batch) cellsInFlight.delete(cell);
  }
}

/**
 * A layout's viewports that show model space (§5.23): all of its cells are read into a document of their own, so each
 * viewport stands at its place in its paper space and knows its ID. A layout is a few cells (1 to 4 on the kept DWG).
 */
async function viewportsOf(view: Opened, owner: string): Promise<ViewportView[]> {
  const cells = view.cells.filter((cell) => cell.owner === owner);
  const bodies = await Promise.all(
    cells.map((cell) =>
      fetchBytes(
        view.cache,
        cacheName(view.key, view.generation, cell.name, cell.version),
        `/api/mercator/drawings/${encodeURIComponent(view.key)}/cells/${view.generation}/${encodeURIComponent(cell.name)}`,
        'application/gzip',
      ),
    ),
  );
  const partial = PartialDocument.open(view.head);
  const records = await Promise.all(bodies.map((body) => readCellRecords(body.bytes)));
  for (const cellRecords of records) partial.load(cellRecords);
  const viewports: ViewportView[] = [];
  for (const cellRecords of records) {
    for (const [handle] of cellRecords) {
      const entity = partial.object(handle);
      const shown = entity instanceof Viewport ? viewportViewOf(entity) : null;
      if (shown !== null) viewports.push(shown);
    }
  }
  return viewports;
}

/** The snaps' geometry, every layer drawn (§5.24): one per document the builder opens. */
let snapGeometry: { document: unknown; geometry: EntityGeometry } | null = null;

function geometryOf(document: CadDocument): EntityGeometry {
  if (snapGeometry === null || snapGeometry.document !== document) snapGeometry = { document, geometry: new EntityGeometry(new DrawContext(document), 'all') };
  return snapGeometry.geometry;
}

/**
 * A drawing tool's command, an undo or a redo (D12, §5.33): its operations go into the builder's edit layer, and each
 * layout it changed gets its edit layer's tiles and snaps again.
 */
function edit(view: Opened, request: Extract<ViewRequest, { type: 'draw' | 'undo' | 'redo' }>): void {
  const started = performance.now();
  let command: Command | null;
  let operations: readonly Operation[] = [];
  if (request.type === 'draw') {
    const { document } = view.builder.entities([]);
    const owner = document.blockRecords.entries().find((record) => record.handle.toString(16).toUpperCase() === request.owner);
    if (owner === undefined) throw new Error(`The drawing has no block record ${request.owner}.`);
    command = addEntitiesCommand(request.name, request.drafts.map(draftEntity), owner, currentLayer(document), view.seed);
    view.history.record(command);
    operations = command.operations;
  } else if (request.type === 'undo') {
    command = view.history.undo();
    operations = command?.inverses ?? [];
  } else {
    command = view.history.redo();
    operations = command?.operations ?? [];
  }
  view.builder.apply(operations);
  const layers = (command === null ? [] : ownersOf(command)).map((owner) => {
    const { tiles } = view.builder.buildEdits(owner);
    const { document, entities } = view.builder.editEntities(owner);
    return { owner, tiles, snaps: packSnaps(geometryOf(document), entities) };
  });
  postAtlas(view);
  const transfer = new Set<ArrayBuffer>();
  for (const layer of layers) {
    for (const tile of layer.tiles) for (const buffer of buffersOf(tile)) transfer.add(buffer);
    for (const buffer of buffersOfSnaps(layer.snaps)) transfer.add(buffer);
  }
  post({ type: 'edited', layers, history: view.history.names, ms: Math.round(performance.now() - started) }, [...transfer]);
}

/**
 * The object snaps of cells (§5.24), a few at a time: their records from the cache, loaded into the builder's document
 * as a batch's are, and drawn through `EntityGeometry` into packs of doubles.
 */
async function loadSnaps(view: Opened, cells: number[]): Promise<void> {
  for (let i = 0; i < cells.length; i += SNAP_CELLS_AT_ONCE) {
    const batch = cells.slice(i, i + SNAP_CELLS_AT_ONCE);
    const started = performance.now();
    const bodies = await Promise.all(
      batch.map((index) => {
        const cell = view.cells[index];
        return fetchBytes(
          view.cache,
          cacheName(view.key, view.generation, cell.name, cell.version),
          `/api/mercator/drawings/${encodeURIComponent(view.key)}/cells/${view.generation}/${encodeURIComponent(cell.name)}`,
          'application/gzip',
        );
      }),
    );
    const records = await Promise.all(bodies.map((body) => readCellRecords(body.bytes)));
    const { document, entities } = view.builder.entities(records.map((cellRecords, j) => ({ key: view.cells[batch[j]].name, records: cellRecords })));
    const geometry = geometryOf(document);
    const packed = entities.map((list, j) => ({ cell: batch[j], snaps: packSnaps(geometry, list) }));
    const transfer = packed.flatMap(({ snaps }) => buffersOfSnaps(snaps));
    post({ type: 'snaps', cells: packed, ms: Math.round(performance.now() - started) }, transfer);
  }
}

function buffersOfSnaps(snaps: PackedSnaps): ArrayBuffer[] {
  return [snaps.itemEntity, snaps.boxes, snaps.starts, snaps.data].map((array) => array.buffer as ArrayBuffer);
}

function buffersOf(tile: Tile): ArrayBuffer[] {
  const buffers: ArrayBuffer[] = [];
  for (const value of Object.values(tile)) if (ArrayBuffer.isView(value)) buffers.push(value.buffer as ArrayBuffer);
  return buffers;
}

// Fetches what the page wants, rasters first (a few at once), then cells in batches, until the page wants no more.
async function pump(): Promise<void> {
  if (pumping) return;
  pumping = true;
  try {
    while (current !== null && (wantRasters.length > 0 || wantCells.length > 0)) {
      const view = current;
      if (wantRasters.length > 0) {
        const batch = wantRasters.splice(0, RASTERS_AT_ONCE);
        await Promise.all(batch.map((key) => loadRaster(view, key)));
        continue;
      }
      const batch: number[] = [];
      let primitives = 0;
      while (wantCells.length > 0) {
        const next = view.cells[wantCells[0]].primitives;
        if (batch.length > 0 && primitives + next > BATCH_PRIMITIVES) break;
        batch.push(wantCells.shift()!);
        primitives += next;
      }
      await loadCells(view, batch);
    }
  } catch (error) {
    // What was still wanted goes too: the page's retry sends its whole list again.
    wantCells = [];
    wantRasters = [];
    post({
      type: 'failed',
      message: error instanceof Error ? error.message : String(error),
      fatal: false,
      throttled: error instanceof HttpStatusError && error.status === 429,
    });
  } finally {
    pumping = false;
  }
}

addEventListener('message', async ({ data }: MessageEvent<ViewRequest>) => {
  if (data.type === 'open') {
    try {
      await open(data.key, data.cache);
    } catch (error) {
      post({ type: 'failed', message: error instanceof Error ? error.message : String(error), fatal: true, throttled: false });
    }
    return;
  }
  if (data.type === 'snaps') {
    if (current === null) return;
    const view = current;
    try {
      await loadSnaps(view, data.cells.filter((cell) => cell >= 0 && cell < view.cells.length));
    } catch (error) {
      // The page asks again for what did not come.
      post({ type: 'failed', message: error instanceof Error ? error.message : String(error), fatal: false, throttled: error instanceof HttpStatusError && error.status === 429 });
    }
    return;
  }
  if (data.type === 'draw' || data.type === 'undo' || data.type === 'redo') {
    if (current === null) return;
    try {
      edit(current, data);
    } catch (error) {
      post({ type: 'failed', message: error instanceof Error ? error.message : String(error), fatal: false, throttled: false });
    }
    return;
  }
  if (data.type === 'viewports') {
    if (current === null) return;
    try {
      post({ type: 'viewports', owner: data.owner, viewports: await viewportsOf(current, data.owner) });
    } catch (error) {
      // The page asks again, with its next list.
      post({ type: 'failed', message: error instanceof Error ? error.message : String(error), fatal: false, throttled: error instanceof HttpStatusError && error.status === 429 });
    }
    return;
  }
  // The page's list replaces the last one: what it no longer wants is not fetched.
  wantCells = data.cells.filter((cell) => !cellsInFlight.has(cell) && current !== null && cell < current.cells.length);
  wantRasters = data.rasters.filter((key) => !rastersInFlight.has(key));
  void pump();
});
