import {
  CadDocument, Color, Hatch, HatchBoundaryPath, HatchPattern, HatchPolylineEdge, Line, LwPolyline, LwPolylineFlags, XYZ,
} from '@mintplayer/mercator-cad';
import type { GlyphAtlas } from './glyph-atlas';
import type { GpuInfo, Renderer, View } from './renderer';
import { buildScene, type SceneStats } from './scene';

export interface Percentiles {
  p50: number;
  p95: number;
  max: number;
}

/** Where two lines two millimetres apart land on screen, against where they should (S1's precision criterion). */
export interface PrecisionCheck {
  label: string;
  /** The measured distance between the two lines, in millimetres (2 is right). */
  separationMm: number;
  /** How far each line's measured centre lies from where it belongs, in millimetres. */
  errorMm: [number, number];
  /** The same two lines as absolute Float32 coordinates, the approach D10 rejects: their distance after rounding. */
  float32AbsoluteSeparationMm: number;
}

export interface RenderBenchResult {
  entities: number;
  buildMs: number;
  uploadMs: number;
  scene: SceneStats;
  gpu: GpuInfo;
  canvas: [number, number];
  frames: number;
  /**
   * Frame intervals as the user sees them, from one animation frame to the next (vsync caps them); null when the
   * browser throttles animation frames (a hidden or occluded window runs them at 1 Hz), which says nothing of the GPU.
   */
  frameMs: Percentiles | null;
  /** One frame's submit plus the GPU finishing it, forced with a one-pixel read: the cost behind the interval. */
  syncMs: Percentiles;
  /** The CPU's share: culling and issuing the draw calls. */
  cpuMs: Percentiles;
  drawCalls: Percentiles;
  byZoom: { band: string; frames: number; syncMs: Percentiles; instances: Percentiles }[];
  /** The first frame that draws the whole drawing, which pays for the driver compiling the shaders. */
  firstFrameMs: number;
  /** The whole drawing in view: from the tiles' cached rasters, and as vectors without them. */
  overview: { rasterMs: number; vectorMs: number };
  precision: PrecisionCheck[];
}

export interface RenderBenchOptions {
  frames?: number;
  background?: 'dark' | 'light';
  /** Called between phases, so a page can show progress. */
  progress?: (message: string) => void;
}

/**
 * S1 and S7's bench: builds the scene, uploads it, then flies a scripted path from the whole drawing down to a
 * millimetre per pixel and back while panning, and measures every frame. Finally it checks where lines two millimetres
 * apart land at Lambert magnitudes and across a tile edge.
 */
export async function benchRender(renderer: Renderer, atlas: GlyphAtlas, document: CadDocument, options: RenderBenchOptions = {}): Promise<RenderBenchResult> {
  const frames = options.frames ?? 300;
  const progress = options.progress ?? (() => undefined);
  const canvas = renderer.canvas;
  progress('Building the scene');
  let started = performance.now();
  const scene = buildScene(document, { background: options.background, glyphs: atlas });
  const buildMs = performance.now() - started;
  started = performance.now();
  renderer.setScene(scene);
  renderer.render();
  renderer.sync();
  const uploadMs = performance.now() - started;

  const [minX, minY, maxX, maxY] = scene.bounds;
  const width = canvas.width;
  const height = canvas.height;
  const full = Math.max((maxX - minX) / width, (maxY - minY) / height);
  const deep = 0.001;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const radius = Math.min(maxX - minX, maxY - minY) * 0.3;
  // Out, in to a millimetre per pixel and out again (log scale), while the centre circles the middle of the drawing.
  const viewAt = (i: number): View => {
    const t = i / Math.max(1, frames - 1);
    const zoom = Math.sin(Math.PI * t);
    const angle = 2 * Math.PI * t;
    return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle), pixel: full * Math.pow(deep / full, zoom) };
  };
  renderer.setView({ x: cx, y: cy, pixel: full });
  started = performance.now();
  renderer.render();
  renderer.sync();
  const firstFrameMs = performance.now() - started;

  progress('Measuring frame intervals');
  const intervals: number[] = [];
  let throttled = false;
  await new Promise<void>((resolve) => {
    let i = 0;
    let last = 0;
    const frame = (now: number): void => {
      if (last) intervals.push(now - last);
      last = now;
      throttled = intervals.length >= 5 && percentiles(intervals).p50 > 100;
      if (i >= frames || throttled) return resolve();
      renderer.setView(viewAt(i++));
      renderer.render();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });

  progress('Measuring frame cost');
  const sync: number[] = [];
  const cpu: number[] = [];
  const calls: number[] = [];
  const bands = ZOOM_BANDS.map((b) => ({ ...b, sync: [] as number[], instances: [] as number[] }));
  for (let i = 0; i < frames; i++) {
    const view = viewAt(i);
    renderer.setView(view);
    const t0 = performance.now();
    const stats = renderer.render();
    renderer.sync();
    const ms = performance.now() - t0;
    sync.push(ms);
    cpu.push(stats.cpuMs);
    calls.push(stats.drawCalls);
    const band = bands.find((b) => view.pixel >= b.minPixel)!;
    band.sync.push(ms);
    band.instances.push(stats.instances);
    // Yield now and then, so the page stays responsive and the browser can composite.
    if (i % 30 === 29) await new Promise((r) => setTimeout(r));
  }

  // The whole drawing, from the tiles' rasters (warm) and as vectors: what the raster cache buys.
  renderer.setView({ x: cx, y: cy, pixel: full });
  const overviewMs = (): number => {
    const times: number[] = [];
    for (let k = 0; k < 9; k++) {
      const t0 = performance.now();
      renderer.render();
      renderer.sync();
      times.push(performance.now() - t0);
    }
    return percentiles(times).p50;
  };
  // Until every visible tile has its raster (the budget spreads them over frames).
  for (let k = 0; k < 100 && renderer.render().impostorsRendered; k++) renderer.sync();
  const overview = { rasterMs: overviewMs(), vectorMs: 0 };
  renderer.impostorsEnabled = false;
  overview.vectorMs = overviewMs();
  renderer.impostorsEnabled = true;

  progress('Checking precision');
  const precision = precisionChecks(renderer, atlas);
  // Leave the renderer showing the whole drawing, so the page can hand it to the user to pan and zoom.
  renderer.setScene(scene);
  renderer.setView({ x: cx, y: cy, pixel: full });
  renderer.render();
  return {
    entities: scene.stats.entities,
    buildMs,
    uploadMs,
    scene: scene.stats,
    gpu: renderer.info(),
    canvas: [width, height],
    frames,
    frameMs: throttled ? null : percentiles(intervals),
    syncMs: percentiles(sync),
    cpuMs: percentiles(cpu),
    drawCalls: percentiles(calls),
    firstFrameMs,
    overview,
    byZoom: bands.map((b) => ({ band: b.band, frames: b.sync.length, syncMs: percentiles(b.sync), instances: percentiles(b.instances) })),
    precision,
  };
}

/** The scripted path's frames grouped by metres per pixel, so a slow overview does not hide behind fast detail. */
const ZOOM_BANDS = [
  { band: 'overview (≥ 1 m/px)', minPixel: 1 },
  { band: 'district (5 cm–1 m/px)', minPixel: 0.05 },
  { band: 'parcel (5 mm–5 cm/px)', minPixel: 0.005 },
  { band: 'detail (< 5 mm/px)', minPixel: 0 },
] as const;

/**
 * Renders pairs of lines two millimetres apart at half a millimetre per pixel, at Lambert 72 and Lambert 2008 magnitudes
 * and straddling a tile edge, then finds each line's centre in the read-back pixels.
 */
export function precisionChecks(renderer: Renderer, atlas: GlyphAtlas): PrecisionCheck[] {
  const pixel = 0.0005;
  const cases: { label: string; vertical: boolean; a: number; b: number; across: number }[] = [
    { label: 'x = 250,000 m (Lambert 72)', vertical: true, a: 250000, b: 250000.002, across: 160000 },
    { label: 'y = 700,000 m (Lambert 2008)', vertical: false, a: 700000, b: 700000.002, across: 650000 },
    { label: 'tile edge at x = 249,856 m', vertical: true, a: 249855.999, b: 249856.001, across: 160000 },
  ];
  const checks: PrecisionCheck[] = [];
  for (const c of cases) {
    const line = (at: number): Line => {
      const line = new Line();
      line.color = Color.fromIndex(7);
      line.startPoint = c.vertical ? new XYZ(at, c.across - 1, 0) : new XYZ(c.across - 1, at, 0);
      line.endPoint = c.vertical ? new XYZ(at, c.across + 1, 0) : new XYZ(c.across + 1, at, 0);
      return line;
    };
    renderer.setScene(buildScene(new CadDocument(), { glyphs: atlas }, [line(c.a), line(c.b)]));
    const middle = (c.a + c.b) / 2;
    renderer.setView(c.vertical ? { x: middle, y: c.across, pixel } : { x: c.across, y: middle, pixel });
    renderer.render();
    const size = c.vertical ? renderer.gl.drawingBufferWidth : renderer.gl.drawingBufferHeight;
    const pixels = c.vertical ? renderer.readRow(renderer.gl.drawingBufferHeight >> 1) : renderer.readColumn(renderer.gl.drawingBufferWidth >> 1);
    const background = pixels[0];
    const centroid = (from: number, to: number): number => {
      let sum = 0;
      let weight = 0;
      for (let i = from; i < to; i++) {
        const w = Math.max(0, pixels[i * 4] - background);
        sum += w * (i + 0.5);
        weight += w;
      }
      return weight ? sum / weight : NaN;
    };
    // The view centre sits at size / 2 in pixel coordinates (between two pixels when the size is even, mid-pixel when
    // odd); the scan splits on a whole pixel between the two lines.
    const half = size / 2;
    const first = centroid(0, Math.floor(half));
    const second = centroid(Math.floor(half), size);
    const expectedFirst = half + (c.a - middle) / pixel;
    const expectedSecond = half + (c.b - middle) / pixel;
    checks.push({
      label: c.label,
      separationMm: round((second - first) * pixel * 1000),
      errorMm: [round((first - expectedFirst) * pixel * 1000), round((second - expectedSecond) * pixel * 1000)],
      float32AbsoluteSeparationMm: round((Math.fround(c.b) - Math.fround(c.a)) * 1000),
    });
  }
  return checks;
}

/**
 * Adds a hatch over every `every`th closed polyline of the model space, so the bench draws hatches too (the synthetic
 * survey has none): a third solid, the rest a pattern without lines of its own, drawn at the default spacing at 45°.
 */
export function withHatches(document: CadDocument, every = 10): CadDocument {
  const model = document.modelSpace();
  if (model === null) return document;
  let closed = 0;
  let handle = model.entities.reduce((max, e) => Math.max(max, e.handle), 0) + 1;
  for (const e of [...model.entities]) {
    if (!(e instanceof LwPolyline) || (e.flags & LwPolylineFlags.Closed) === 0) continue;
    if (closed++ % every) continue;
    const hatch = new Hatch();
    hatch.layer = e.layer;
    hatch.handle = handle++;
    hatch.owner = model;
    const path = new HatchBoundaryPath();
    const edge = new HatchPolylineEdge();
    edge.isClosed = true;
    edge.vertices = e.vertices.map((v) => new XYZ(v.location.x, v.location.y, v.bulge));
    path.edges.push(edge);
    hatch.paths.push(path);
    hatch.isSolid = closed % 3 === 0;
    if (!hatch.isSolid) hatch.pattern = new HatchPattern('ANSI31');
    model.entities.push(hatch);
  }
  return document;
}

export function percentiles(values: readonly number[]): Percentiles {
  if (!values.length) return { p50: NaN, p95: NaN, max: NaN };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return { p50: round(at(0.5)), p95: round(at(0.95)), max: round(sorted[sorted.length - 1]) };
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
