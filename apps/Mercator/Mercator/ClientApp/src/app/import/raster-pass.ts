/// <reference lib="webworker" />
import { BlockRecord, PartialDocument, type CadRecords, type RecordObject } from '@mintplayer/mercator-cad';
import {
  RasterDrawer,
  RasterEncoder,
  cellKey,
  cellNodeOf,
  planRasters,
  premultiply,
  rasterMargin,
  runRasterPlan,
  storedRasters,
  type EncodedRaster,
  type RasterCell,
  type RasterImages,
  type RasterPlan,
} from '@mintplayer/mercator-render';
import { workerFonts } from '../viewer/fonts/drawing-fonts';
import { setEntitiesWithFonts } from '../viewer/fonts/raster-fonts';
import type { ImportManifestCell, ImportManifestRaster, RasterLimits, RasterStats } from './import.protocol';

// The raster pass of the import (docs/mercator_PRD.md D33, §5.16, S16). After the cells, each layout's tree is planned
// from the manifest's cells, and drawn in batches of at most B primitives: each batch opens the head again as a partial
// document, loads every block's cells (an INSERT draws its block) and the batch's own, and draws its nodes on two
// offscreen renderers. Composed rasters are put together from their children. Each kept raster's two images go into the
// `rasters` file as lossless WebP (PNG where the browser writes no WebP).

/** What the pass reads and writes: the import's files, open. */
export interface RasterFiles {
  /** The cells file, gzip'd records one cell after another. */
  readCells(at: number, length: number): Uint8Array<ArrayBuffer>;
  /** Appends to the rasters file and returns where the bytes start. */
  appendRaster(bytes: Uint8Array): number;
}

/** A layout: its block record's handle and its cells. */
export interface RasterLayout {
  handle: string;
  cells: ImportManifestCell[];
}

async function gunzip(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).text();
}

/**
 * The first few rasters decoded again, when asked (`verify`): a layer id that moves by one is another layer, so the
 * layer image must come back byte for byte; the colour image, stored unpremultiplied, once premultiplied again.
 */
class RasterCheck {
  checked = 0;
  layerExact = true;
  colourMismatches = 0;
  colourMaxDiff = 0;

  constructor(private readonly encoder: RasterEncoder) {}

  async add(images: RasterImages, encoded: EncodedRaster): Promise<void> {
    if (this.checked >= 16) return;
    this.checked++;
    const layer = await this.encoder.decode(encoded.layer);
    for (let i = 0; i < layer.length && this.layerExact; i++) if (layer[i] !== images.layer[i]) this.layerExact = false;
    const colour = premultiply(await this.encoder.decode(encoded.colour));
    for (let i = 0; i < colour.length; i++) {
      const diff = Math.abs(colour[i] - images.colour[i]);
      if (diff > 0) this.colourMismatches++;
      this.colourMaxDiff = Math.max(this.colourMaxDiff, diff);
    }
  }
}

export class RasterPass {
  readonly rasters: ImportManifestRaster[] = [];
  private readonly stats: RasterStats = {
    layouts: 0,
    stored: 0,
    fromVectors: 0,
    composed: 0,
    forComposition: 0,
    batches: 0,
    largestBatchPrimitives: 0,
    loadedEntities: 0,
    countedPrimitives: 0,
    blockCells: 0,
    blockEntities: 0,
    colourBytes: 0,
    layerBytes: 0,
    primitives: 0,
    primitivesPerEntity: null,
    type: null,
    verify: null,
    planMs: 0,
    loadMs: 0,
    sceneMs: 0,
    drawMs: 0,
    composeMs: 0,
    encodeMs: 0,
    totalMs: 0,
  };
  private readonly ratios: number[] = [];
  private readonly encoder = new RasterEncoder();
  private readonly check: RasterCheck | null;

  constructor(
    private readonly files: RasterFiles,
    private readonly head: CadRecords,
    private readonly limits: RasterLimits,
    private readonly onRaster: (done: number, total: number) => void,
  ) {
    if (limits.r > limits.b) throw new Error(`R (${limits.r}) is above B (${limits.b}): a raster drawn from the vectors must fit a batch.`);
    this.check = limits.verify ? new RasterCheck(this.encoder) : null;
  }

  /** Draws every layout's rasters; `blocks` are the cells of the block records that are no layout. */
  async run(layouts: RasterLayout[], blocks: ImportManifestCell[]): Promise<RasterStats> {
    const started = performance.now();
    const stats = this.stats;
    let at = performance.now();
    const plans = layouts
      .map((layout) => {
        const cells: RasterCell[] = layout.cells.map((cell) => ({ node: cellNodeOf(cell.key), primitives: cell.primitives, box: cell.box }));
        return { layout, plan: planRasters(cells, { t: this.limits.t, r: this.limits.r, margin: rasterMargin(), b: this.limits.b }) };
      })
      .filter((p): p is { layout: RasterLayout; plan: RasterPlan } => p.plan !== null);
    stats.planMs = performance.now() - at;
    stats.layouts = plans.length;
    if (plans.length === 0) {
      stats.totalMs = Math.round(performance.now() - started);
      return stats;
    }
    const total = plans.reduce((sum, p) => sum + [...storedRasters(p.plan)].length, 0);

    // The blocks' records, parsed once: every batch loads them.
    at = performance.now();
    const blockRecords: [string, RecordObject][] = [];
    for (const cell of blocks) {
      blockRecords.push(...(await this.readCell(cell)));
      stats.blockEntities += cell.entities;
    }
    stats.blockCells = blocks.length;
    stats.loadMs += performance.now() - at;

    const drawer = new RasterDrawer({}, workerFonts().engine);
    try {
      for (const { layout, plan } of plans) {
        const owner = parseInt(layout.handle, 16);
        const counts = await runRasterPlan(plan, this.limits.b, {
          open: async (batch) => {
            at = performance.now();
            const partial = PartialDocument.open(this.head);
            partial.load(blockRecords);
            let primitives = 0;
            for (const index of batch.cells) {
              const cell = layout.cells[index];
              partial.load(await this.readCell(cell));
              primitives += cell.primitives;
              stats.loadedEntities += cell.entities;
            }
            stats.largestBatchPrimitives = Math.max(stats.largestBatchPrimitives, primitives);
            const record = partial.document.blockRecords.entries().find((r) => r.handle === owner);
            if (!(record instanceof BlockRecord)) throw new Error(`The layout ${layout.handle} is not in the head.`);
            stats.loadMs += performance.now() - at;
            at = performance.now();
            const scene = await setEntitiesWithFonts(drawer, workerFonts(), partial.document, record.entities);
            stats.sceneMs += performance.now() - at;
            // The scene's own counts: a frame draws whole 512 m tiles, so its count for a small square is not its own.
            const drawn = scene.segments + scene.arcs + scene.points + scene.glyphs + scene.hatchTriangles;
            stats.primitives += drawn;
            stats.countedPrimitives += primitives;
            if (scene.entities > 0) this.ratios.push(drawn / scene.entities);
            return (node) => {
              const drawStarted = performance.now();
              const drawn = drawer.draw(node.node);
              stats.drawMs += performance.now() - drawStarted;
              return drawn;
            };
          },
          store: async (node, images) => {
            await this.store(layout.handle, node, images);
            this.onRaster(this.rasters.length, total);
          },
        });
        stats.batches += counts.batches;
        stats.stored += counts.stored;
        stats.fromVectors += counts.fromVectors;
        stats.composed += counts.composed;
        stats.forComposition += counts.forComposition;
        stats.composeMs += counts.composeMs;
      }
    } finally {
      drawer.dispose();
    }
    if (this.ratios.length > 0) {
      const sorted = [...this.ratios].sort((a, b) => a - b);
      const at = (q: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] * 100) / 100;
      stats.primitivesPerEntity = { p50: at(0.5), p90: at(0.9), max: at(1) };
    }
    if (this.check !== null) {
      stats.verify = {
        checked: this.check.checked,
        layerExact: this.check.layerExact,
        colourMismatches: this.check.colourMismatches,
        colourMaxDiff: this.check.colourMaxDiff,
      };
    }
    for (const key of ['planMs', 'loadMs', 'sceneMs', 'drawMs', 'composeMs', 'encodeMs'] as const) stats[key] = Math.round(stats[key]);
    stats.totalMs = Math.round(performance.now() - started);
    return stats;
  }

  private async readCell(cell: ImportManifestCell): Promise<[string, RecordObject][]> {
    const text = await gunzip(this.files.readCells(cell.at, cell.gzipBytes));
    const records: [string, RecordObject][] = [];
    for (const line of text.split('\n')) if (line.length > 0) records.push(JSON.parse(line) as [string, RecordObject]);
    return records;
  }

  private async store(owner: string, node: RasterPlan, images: RasterImages): Promise<void> {
    const started = performance.now();
    const encoded = await this.encoder.encode(images);
    const colour = new Uint8Array(await encoded.colour.arrayBuffer());
    const layer = new Uint8Array(await encoded.layer.arrayBuffer());
    const colourAt = this.files.appendRaster(colour);
    const layerAt = this.files.appendRaster(layer);
    this.stats.colourBytes += colour.length;
    this.stats.layerBytes += layer.length;
    this.stats.type ??= encoded.colour.type;
    this.stats.encodeMs += performance.now() - started;
    this.rasters.push({
      owner,
      key: cellKey(node.node),
      count: node.count,
      fromVectors: node.fromVectors,
      type: encoded.colour.type,
      colourAt,
      colourBytes: colour.length,
      layerAt,
      layerBytes: layer.length,
    });
    if (this.check !== null) await this.check.add(images, encoded);
  }
}
