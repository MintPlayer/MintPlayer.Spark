// A sheet of a drawing, drawn through a plot sink (annotation PRD D9, D10, D13, D22): the paper layout with its viewports, or model space
// on a page of its own. The same code serves the PDF, the SVG and the PNG.
//
// What the order costs (the question of a drawing with a million entities): the entities come as a stream in draw order, one at a time,
// from `PlotSource.entities`. Nothing here keeps them. A paper space is read twice when its viewports come first, once for the
// viewports and once for the rest; model space is read once per viewport, and once more for the extents of a model plot. So memory is
// flat in the number of entities; what the order itself needs is the source's business (`orderedEntities` sorts a block that is in
// memory, which holds a million references and a million sort keys, about 100 MB; a source that reads cells gives them in order from
// its own index). Time is the entities times the viewports: a million entities on a sheet of 6 viewports are drawn 6 times.

import {
  BlockRecord, Insert, PdfUnderlay, entityPlotStyleName, PlotFlags, PlotPaperUnits, RasterImage, Viewport, blockModelSpaceName,
  type CadDocument, type Entity, type Layer, type Layout,
} from '@mintplayer/mercator-cad';
import {
  DrawContext, drawEntity, entitiesInOrder, sheetOf, viewportCorrection, viewportViewOf, DEFAULT_DRAWING_SCALE, BoundsSink, entityBounds,
  type DrawOptions, type Matrix, type Sheet, type ViewportView,
} from '@mintplayer/mercator-render';
import { createTextEngine } from '@mintplayer/mercator-text';
import type { PlotSink } from './plot-sink';
import type { ModelArea, ModelScale, PlotNotes, PlotOptions, PlotSource } from './types';

/** A rectangle of the world: minX, minY, maxX, maxY. */
export type WorldBox = readonly [number, number, number, number];

/** The entities of a block in draw order, from memory: the default `PlotSource.entities`. */
export async function* orderedEntities(block: BlockRecord): AsyncGenerator<Entity> {
  for (const entity of entitiesInOrder(block)) yield entity;
}

/** A source over a document that is wholly in memory. */
export function documentSource(document: CadDocument, extra: Partial<PlotSource> = {}): PlotSource {
  return {
    document,
    entities: (block) => orderedEntities(block),
    ...extra,
  };
}

/** What a sheet's drawing shares: the source, the options, what is counted. */
export interface DrawEnv {
  source: PlotSource;
  options: PlotOptions;
  notes: PlotNotes;
  stats: { entities: number; paths: number; glyphs: number };
  /** Gives other work a turn and stops a plot that was cancelled. */
  tick(): Promise<void>;
  /** Progress within the sheet being drawn, 0 to 1. */
  progress(phase: 'viewports' | 'paper' | 'model', fraction: number): void;
}

const YIELD_EVERY = 2000;

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('The plot was cancelled.', 'AbortError');
}

export const defaultYield = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** The draw options of a plot: a light page, no frames of images, the fonts' text engine, the view's correction. */
export function drawOptionsOf(options: PlotOptions, correction = 1): DrawOptions {
  const base: DrawOptions = { ...options.draw };
  base.background = 'light';
  base.frames = base.frames ?? false;
  base.correction = correction;
  if (base.text === undefined && options.fonts !== undefined) base.text = createTextEngine(options.fonts);
  return base;
}

// ---------------------------------------------------------------------------------------------- geometry of a sheet

/** A sheet on its page, in millimetres. */
export interface SheetGeometry {
  /** The page as it comes out of the printer. */
  widthMm: number;
  heightMm: number;
  /** Paper space units to page millimetres. */
  toPage: Matrix;
  /** Millimetres in a paper space unit: 25.4 for inches. */
  mmPerUnit: number;
  sheet: Sheet;
}

/** The paper of a layout on its page: size, rotation, margins and plot origin (D10). `upright` ignores the plot rotation. */
export function sheetGeometry(layout: Layout, upright: boolean): SheetGeometry | null {
  const sheet = sheetOf(layout);
  if (sheet === null) return null;
  const mm = sheet.mmPerUnit;
  const [x0, y0, x1, y1] = sheet.paper;
  const ws = (x1 - x0) * mm;
  const hs = (y1 - y0) * mm;
  // The sheet as the layout shows it, upright, from its lower left corner.
  const u: Matrix = [mm, 0, 0, mm, -x0 * mm, -y0 * mm];
  const r = upright ? 0 : sheet.rotation;
  // The layout's sheet turned back onto the paper (the plot rotation turns the drawing on the paper, sheetOf).
  const turn: Matrix = r === 1 ? [0, 1, -1, 0, hs, 0] : r === 2 ? [-1, 0, 0, -1, ws, hs] : r === 3 ? [0, -1, 1, 0, 0, ws] : [1, 0, 0, 1, 0, 0];
  const page = r % 2 === 1 ? { w: hs, h: ws } : { w: ws, h: hs };
  const ox = 0;
  const oy = 0;
  const t: Matrix = [
    turn[0] * u[0] + turn[2] * u[1],
    turn[1] * u[0] + turn[3] * u[1],
    turn[0] * u[2] + turn[2] * u[3],
    turn[1] * u[2] + turn[3] * u[3],
    turn[0] * u[4] + turn[2] * u[5] + turn[4] + ox,
    turn[1] * u[4] + turn[3] * u[5] + turn[5] + oy,
  ];
  return { widthMm: page.w, heightMm: page.h, toPage: t, mmPerUnit: mm, sheet };
}

const compose = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

const mapPoints = (m: Matrix, points: readonly number[]): number[] => {
  const out: number[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) out.push(m[0] * points[i] + m[2] * points[i + 1] + m[4], m[1] * points[i] + m[3] * points[i + 1] + m[5]);
  return out;
};

/**
 * The matrix from a viewport's model space to its paper units (D9): the content turns counter-clockwise by the twist on the sheet,
 * about the point of the model that is at the viewport's centre (`view.centre`, which the render library works out from the target and
 * the turned view centre, proved on the corpus). That is translate(-target), scale, rotate(+twist), translate(paper centre - view
 * centre x scale), written as one matrix.
 */
export function viewportMatrix(view: ViewportView): Matrix {
  const c = Math.cos(view.twist);
  const s = Math.sin(view.twist);
  const a = c / view.scale;
  const b = s / view.scale;
  const cc = -s / view.scale;
  const d = c / view.scale;
  const cx = (view.box[0] + view.box[2]) / 2;
  const cy = (view.box[1] + view.box[3]) / 2;
  return [a, b, cc, d, cx - (a * view.centre[0] + cc * view.centre[1]), cy - (b * view.centre[0] + d * view.centre[1])];
}

// ---------------------------------------------------------------------------------------------- images in blocks

const imagesOfBlock = new WeakMap<BlockRecord, (RasterImage | PdfUnderlay)[]>();

/** The images and underlays an entity draws, one level into its block references (they are drawn through the sink, which is synchronous). */
function imagesOf(entity: Entity, depth = 0, seen = new Set<BlockRecord>()): (RasterImage | PdfUnderlay)[] {
  if (entity instanceof RasterImage || entity instanceof PdfUnderlay) return [entity];
  if (!(entity instanceof Insert) || entity.block === null || depth > 4 || seen.has(entity.block)) return [];
  const block = entity.block;
  const known = imagesOfBlock.get(block);
  if (known !== undefined) return known;
  seen.add(block);
  const found: (RasterImage | PdfUnderlay)[] = [];
  for (const inner of block.entities) found.push(...imagesOf(inner, depth + 1, seen));
  imagesOfBlock.set(block, found);
  return found;
}

// ---------------------------------------------------------------------------------------------- drawing a stream

/** Draws the entities of `block` through `sink` with `context`; stops on cancel. `pick` selects which ones (paper space is read twice). */
async function drawStream(
  env: DrawEnv,
  block: BlockRecord,
  sink: PlotSink,
  context: DrawContext,
  pick: (entity: Entity) => boolean,
  onEntity?: (n: number) => void,
  window?: WorldBox,
): Promise<void> {
  const signal = env.options.signal;
  let n = 0;
  for await (const entity of env.source.entities(block, signal, window)) {
    if (!pick(entity)) continue;
    if (entity.isInvisible) {
      env.notes.skipped.invisible++;
      continue;
    }
    if (env.options.skip?.(entity) === true) continue;
    for (const image of imagesOf(entity)) await sink.prepare(env.source, image);
    sink.objectStyle = entityPlotStyleName(env.source.document, entity);
    sink.currentEntity = entity;
    useOpacity(sink, env.source.opacityOf?.(entity));
    sink.beginEntity(entity.handle.toString(16).toUpperCase());
    drawEntity(entity, sink, context, 'all');
    sink.endEntity();
    env.stats.entities++;
    if (++n % YIELD_EVERY === 0) {
      sink.flush();
      onEntity?.(n);
      await env.tick();
    }
  }
  sink.flush();
}

/** The boxes of the entities, worked out once per plot: a viewport skips what lies outside its window (annotation PRD D15, speed). */
const boxes = new WeakMap<PlotSource, WeakMap<Entity, [number, number, number, number] | null>>();

/**
 * A test that is true for the entities that can touch a viewport's window. The window is the clip's box taken back to model space
 * (an affine matrix, so a turned view gives the box of the turned window) and made 2 % wider, for the lines' width and the text's
 * box. An entity whose box is not known is always drawn. The first viewport works the boxes out (one `entityBounds` each, the cost of
 * a bounds pass); every later viewport only compares four numbers, so a drawing of a million entities in ten views costs
 * one bounds pass plus ten cheap passes, not ten full draws.
 */
/** The part of the world a clip on the page (paper coordinates) can show, a little larger; null when the matrix cannot be turned back. */
export function worldBoxOf(toPaper: Matrix, clipPaper: readonly number[]): WorldBox | null {
  const [a, b, c, d, e, f] = toPaper;
  const det = a * d - b * c;
  if (!(Math.abs(det) > 1e-18)) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i + 1 < clipPaper.length; i += 2) {
    const px = clipPaper[i] - e;
    const py = clipPaper[i + 1] - f;
    const x = (d * px - c * py) / det;
    const y = (-b * px + a * py) / det;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  if (!Number.isFinite(minX + minY + maxX + maxY)) return null;
  const pad = 0.02 * Math.max(maxX - minX, maxY - minY);
  return [minX - pad, minY - pad, maxX + pad, maxY + pad];
}

export function cullTo(env: DrawEnv, context: DrawContext, toPaper: Matrix, clipPaper: readonly number[]): (entity: Entity) => boolean {
  const world = worldBoxOf(toPaper, clipPaper);
  if (world === null) return () => true;
  const [minX, minY, maxX, maxY] = world;
  let cache = boxes.get(env.source);
  if (cache === undefined) boxes.set(env.source, (cache = new WeakMap()));
  const known = cache;
  return (entity) => {
    let box = known.get(entity);
    if (box === undefined) {
      box = entity instanceof Viewport ? null : entityBounds(entity, context);
      known.set(entity, box);
    }
    if (box === null) return true;
    return !(box[2] < minX || box[0] > maxX || box[3] < minY || box[1] > maxY);
  };
}

const countOf = (env: DrawEnv, block: BlockRecord): number => {
  const known = (env.source as { count?: (b: BlockRecord) => number }).count?.(block);
  return typeof known === 'number' && known > 0 ? known : block.entities.length;
};

const layerOf = (document: CadDocument, name: string): Layer | null => document.layer(name);

/**
 * Draws a paper layout on its page (D9). Paper space's own shapes and each viewport's model: clip, scale, twist, target, frozen layers
 * per viewport, the correction factor (D22). Viewports come first and paper space after them, as AutoCAD plots, unless the layout's
 * flag says the drawing order decides.
 */
export async function drawLayout(env: DrawEnv, layout: Layout, sink: PlotSink, geometry: SheetGeometry): Promise<void> {
  const block = layout.associatedBlock;
  if (block === null) return;
  const document = env.source.document;
  const model = document.blockRecords.get(blockModelSpaceName);
  const drawingScale = env.source.drawingScale ?? DEFAULT_DRAWING_SCALE;
  const mm = geometry.mmPerUnit;
  const paperContext = new DrawContext(document, drawOptionsOf(env.options));
  // Scaled line weights (D22): with the layout's flag set, a paper space line is as many times thicker as the plot is scaled up.
  const weightScale = (layout.flags & PlotFlags.ScaleLineweights) !== 0 && mm > 0 ? mm / (layout.paperUnits === PlotPaperUnits.Inches ? 25.4 : 1) : 1;
  const paperView = { matrix: geometry.toPage, mmPerWorld: mm, worldPerMm: 1 / mm, frozen: new Set<Layer>(), weightScale, heightMm: (geometry.sheet.printable[3] - geometry.sheet.printable[1]) * mm };
  const viewportsFirst = (layout.flags & PlotFlags.DrawViewportsFirst) !== 0;
  const total = Math.max(1, countOf(env, block));
  const isViewport = (e: Entity): e is Viewport => e instanceof Viewport;

  const content = async (viewport: Viewport, index: number): Promise<void> => {
    if (viewport.representsPaper()) return;
    const view = viewportViewOf(viewport);
    const layer = viewport.layer;
    // A viewport on a layer that does not plot keeps its content (the usual way to hide the frame); one on an off or frozen layer loses it.
    if (layer !== null && paperContext.hidden(layer)) {
      env.notes.skipped.viewportFrames++;
      return;
    }
    if (view === null) {
      if (viewport.activeStatus > 0 && !(viewport.viewHeight > 0) && viewport.width > 0 && viewport.height > 0) env.notes.viewsWithoutScale.push({ layout: layout.name, index });
      else env.notes.skipped.viewportsOff++;
      return;
    }
    if (model === null) return;
    const frozen = new Set<Layer>();
    for (const name of view.frozenLayers) {
      const found = layerOf(document, name);
      if (found !== null) frozen.add(found);
    }
    const toPaper = viewportMatrix(view);
    const matrix = compose(geometry.toPage, toPaper);
    const mmPerWorld = (mm / view.scale);
    const context = new DrawContext(document, drawOptionsOf(env.options, view.correction));
    sink.flush();
    sink.setView({ matrix, mmPerWorld, worldPerMm: drawingScale / 1000, frozen, heightMm: (view.box[3] - view.box[1]) * mm });
    const edge0 = view.clip ?? [view.box[0], view.box[1], view.box[2], view.box[1], view.box[2], view.box[3], view.box[0], view.box[3]];
    const edge = mapPoints(geometry.toPage, view.clip ?? [view.box[0], view.box[1], view.box[2], view.box[1], view.box[2], view.box[3], view.box[0], view.box[3]]);
    sink.beginClip(edge);
    try {
      await drawStream(
        env,
        model,
        sink,
        context,
        cullTo(env, context, toPaper, edge0),
        (n) => env.progress('viewports', Math.min(0.99, n / Math.max(n, countOf(env, model)))),
        worldBoxOf(toPaper, edge0) ?? undefined,
      );
    } finally {
      sink.endClip();
    }
    sink.setView(paperView);
  };

  if (viewportsFirst) {
    let index = 0;
    let done = 0;
    for await (const entity of env.source.entities(block, env.options.signal)) {
      if (!isViewport(entity)) continue;
      await content(entity, index++);
      env.progress('viewports', ++done / Math.max(1, done));
      await env.tick();
    }
    sink.setView(paperView);
    let n = 0;
    await drawStream(env, block, sink, paperContext, () => true, (count) => {
      n = count;
      env.progress('paper', Math.min(0.99, n / total));
    });
  } else {
    // One pass in the drawing's order: a viewport's model where its entity stands, then its frame.
    sink.setView(paperView);
    let index = 0;
    let n = 0;
    for await (const entity of env.source.entities(block, env.options.signal)) {
      if (isViewport(entity)) {
        await content(entity, index++);
        sink.setView(paperView);
      }
      if (entity.isInvisible) {
        env.notes.skipped.invisible++;
        continue;
      }
      if (env.options.skip?.(entity) === true) continue;
      for (const image of imagesOf(entity)) await sink.prepare(env.source, image);
      sink.objectStyle = entityPlotStyleName(env.source.document, entity);
      sink.currentEntity = entity;
      useOpacity(sink, env.source.opacityOf?.(entity));
      sink.beginEntity(entity.handle.toString(16).toUpperCase());
      drawEntity(entity, sink, paperContext, 'all');
      sink.endEntity();
      env.stats.entities++;
      if (++n % YIELD_EVERY === 0) {
        sink.flush();
        env.progress('paper', Math.min(0.99, n / total));
        await env.tick();
      }
    }
    sink.flush();
  }
  env.progress('paper', 1);
}

// ---------------------------------------------------------------------------------------------- model space

/** The box of model space as the drawing code draws it, or of `space` in its place: one pass over its stream. Null for an empty drawing. */
export async function modelExtents(env: DrawEnv, space?: BlockRecord): Promise<[number, number, number, number] | null> {
  const model = space ?? env.source.document.blockRecords.get(blockModelSpaceName);
  if (model === null) return null;
  const context = new DrawContext(env.source.document, drawOptionsOf(env.options));
  const box = new BoundsSink();
  let n = 0;
  for await (const entity of env.source.entities(model, env.options.signal)) {
    if (entity.isInvisible || (entity.layer !== null && !entity.layer.plotFlag)) continue;
    drawEntity(entity, box, context, 'shown');
    if (++n % YIELD_EVERY === 0) await env.tick();
  }
  return box.bounds();
}

/** A model-space plot: where on the page, and at what scale. */
export interface ModelSheet {
  /** The page in millimetres. */
  widthMm: number;
  heightMm: number;
  /** The unprintable margin in millimetres on every side. */
  marginMm?: number;
  area: ModelArea;
  scale: ModelScale;
  /** What is drawn in place of model space: the layout a board of a PCB design stands in (docs/mercator_multi_board_PRD.md D2). */
  space?: BlockRecord;
}

export interface ModelGeometry {
  matrix: Matrix;
  mmPerWorld: number;
  window: [number, number, number, number];
}

/** Where model space lands on the page: extents or a window, at a ratio or fitted, centred in the printable area. */
export async function modelGeometry(env: DrawEnv, sheet: ModelSheet): Promise<ModelGeometry | null> {
  const window = sheet.area.kind === 'window' ? ([...sheet.area.box] as [number, number, number, number]) : await modelExtents(env, sheet.space);
  if (window === null) return null;
  const margin = sheet.marginMm ?? 0;
  const availW = sheet.widthMm - 2 * margin;
  const availH = sheet.heightMm - 2 * margin;
  const w = Math.max(window[2] - window[0], 1e-9);
  const h = Math.max(window[3] - window[1], 1e-9);
  const s = sheet.scale.kind === 'ratio' ? sheet.scale.mmPerUnit : Math.min(availW / w, availH / h);
  const ox = margin + (availW - w * s) / 2;
  const oy = margin + (availH - h * s) / 2;
  return { matrix: [s, 0, 0, s, ox - s * window[0], oy - s * window[1]], mmPerWorld: s, window };
}

/** Draws model space on a page (D13: extents, a window, a scale, or fitted). */
export async function drawModel(env: DrawEnv, sink: PlotSink, geometry: ModelGeometry, page: { widthMm: number; heightMm: number; marginMm?: number; space?: BlockRecord }): Promise<void> {
  const document = env.source.document;
  const model = page.space ?? document.blockRecords.get(blockModelSpaceName);
  if (model === null) return;
  const context = new DrawContext(document, drawOptionsOf(env.options));
  const drawingScale = env.source.drawingScale ?? DEFAULT_DRAWING_SCALE;
  sink.setView({ matrix: geometry.matrix, mmPerWorld: geometry.mmPerWorld, worldPerMm: drawingScale / 1000, frozen: new Set() });
  const m = page.marginMm ?? 0;
  sink.beginClip([m, m, page.widthMm - m, m, page.widthMm - m, page.heightMm - m, m, page.heightMm - m]);
  const total = Math.max(1, countOf(env, model));
  try {
    // The source may leave out what lies outside the page (annotation PRD D13): the page's corners, turned back into the world.
    const [, , , , tx, ty] = geometry.matrix;
    const k = geometry.mmPerWorld;
    const pad = 0.02 * Math.max(page.widthMm, page.heightMm);
    const area: WorldBox | undefined = k > 0 ? [(m - pad - tx) / k, (m - pad - ty) / k, (page.widthMm - m + pad - tx) / k, (page.heightMm - m + pad - ty) / k] : undefined;
    await drawStream(env, model, sink, context, () => true, (n) => env.progress('model', Math.min(0.99, n / total)), area);
  } finally {
    sink.endClip();
  }
  env.progress('model', 1);
}

// ---------------------------------------------------------------------------------------------- a zone of model space

/**
 * An image zone (D4, D10): a frame placed on model space, in model units and radians. The image is the frame as it lies, turned
 * upright, so a zone at `angle` shows the drawing turned back by `angle`. Its page is the frame itself, one model unit to one
 * millimetre: a PNG's exact pixel size fixes the real scale, and the pens' print sizes follow the drawing's scale as in model plots.
 */
export interface ZoneSheet {
  centre: { x: number; y: number };
  width: number;
  height: number;
  angle: number;
  /** The page's width over its height, for a picture of another shape than the zone (an icon is square: 1): the zone lies in its middle, as large as it can, and what lies beyond the frame stays empty. */
  aspect?: number;
}

export interface ZoneGeometry {
  /** Model units to page millimetres. A rotation and a translation. */
  matrix: Matrix;
  widthMm: number;
  heightMm: number;
  /** The frame's corners on the page. */
  frame: number[];
}

export function zoneGeometry(zone: ZoneSheet): ZoneGeometry | null {
  if (!(zone.width > 0) || !(zone.height > 0)) return null;
  const { width, height, aspect = width / height } = zone;
  const widthMm = Math.max(width, height * aspect);
  const heightMm = Math.max(height, width / aspect);
  const c = Math.cos(zone.angle);
  const s = Math.sin(zone.angle);
  // The page point of a world point is the offset from the centre turned by -angle, then put in the page's middle.
  const a = c;
  const b = -s;
  const cc = s;
  const d = c;
  const matrix: Matrix = [a, b, cc, d, widthMm / 2 - (a * zone.centre.x + cc * zone.centre.y), heightMm / 2 - (b * zone.centre.x + d * zone.centre.y)];
  const [x0, y0, x1, y1] = [(widthMm - zone.width) / 2, (heightMm - zone.height) / 2, (widthMm + zone.width) / 2, (heightMm + zone.height) / 2];
  return { matrix, widthMm, heightMm, frame: [x0, y0, x1, y0, x1, y1, x0, y1] };
}

/** Draws a zone of model space: the rotated model matrix, the frame as the clip, and only the shapes that can touch the turned frame. */
export async function drawZone(env: DrawEnv, sink: PlotSink, geometry: ZoneGeometry): Promise<void> {
  const document = env.source.document;
  const model = document.blockRecords.get(blockModelSpaceName);
  if (model === null) return;
  const context = new DrawContext(document, drawOptionsOf(env.options));
  const drawingScale = env.source.drawingScale ?? DEFAULT_DRAWING_SCALE;
  sink.setView({ matrix: geometry.matrix, mmPerWorld: 1, worldPerMm: drawingScale / 1000, frozen: new Set() });
  sink.beginClip(geometry.frame);
  const total = Math.max(1, countOf(env, model));
  try {
    // worldBoxOf takes the frame's corners back through the turn, so the box is the turned frame's, not the page's.
    await drawStream(
      env,
      model,
      sink,
      context,
      cullTo(env, context, geometry.matrix, geometry.frame),
      (n) => env.progress('model', Math.min(0.99, n / total)),
      worldBoxOf(geometry.matrix, geometry.frame) ?? undefined,
    );
  } finally {
    sink.endClip();
  }
  env.progress('model', 1);
}

export { viewportCorrection };

/** An entity's opacity is set on the sink; the path being merged is written first when it changes, so it keeps its own. */
function useOpacity(sink: PlotSink, opacity: number | undefined): void {
  const next = opacity === undefined ? 1 : Math.min(1, Math.max(0, opacity));
  if (next === sink.entityOpacity) return;
  sink.flush();
  sink.entityOpacity = next;
}

/** What goes on a page: a paper layout, model space on a page of its own, or a zone of model space (an image). */
export type SheetRequest =
  | { kind: 'layout'; layout: Layout; name?: string }
  | { kind: 'model'; sheet: ModelSheet; name?: string }
  | { kind: 'zone'; zone: ZoneSheet; name?: string };

/** A sheet whose page is known and that can be drawn through any sink, any number of times (a PNG draws it once per strip). */
export interface PreparedSheet {
  widthMm: number;
  heightMm: number;
  name: string;
  draw(sink: PlotSink): Promise<void>;
}

export async function prepareSheet(env: DrawEnv, request: SheetRequest, upright: boolean): Promise<PreparedSheet | null> {
  if (request.kind === 'layout') {
    const geometry = sheetGeometry(request.layout, upright);
    if (geometry === null) return null;
    return {
      widthMm: geometry.widthMm,
      heightMm: geometry.heightMm,
      name: request.name ?? request.layout.name,
      draw: (sink) => drawLayout(env, request.layout, sink, geometry),
    };
  }
  if (request.kind === 'zone') {
    const zone = zoneGeometry(request.zone);
    if (zone === null) return null;
    return { widthMm: zone.widthMm, heightMm: zone.heightMm, name: request.name ?? 'Zone', draw: (sink) => drawZone(env, sink, zone) };
  }
  const geometry = await modelGeometry(env, request.sheet);
  if (geometry === null) return null;
  return {
    widthMm: request.sheet.widthMm,
    heightMm: request.sheet.heightMm,
    name: request.name ?? 'Model',
    draw: (sink) => drawModel(env, sink, geometry, request.sheet),
  };
}
