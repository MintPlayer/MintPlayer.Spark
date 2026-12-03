import { afterNextRender, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import {
  ATLAS_SIZE,
  Renderer,
  TiledView,
  attachViewGestures,
  cellSetKey,
  planView,
  pointSizeInPixels,
  rasterMargin,
  viewIndexOf,
  type FrameStats,
  type GlyphPixels,
  type View,
  type ViewIndex,
} from '@mintplayer/mercator-render';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { ViewBatchStats, ViewOpenStats, ViewRequest, ViewResponse } from './view.protocol';

/** What a viewer did, for the lab's measurement (§5.17). */
export interface ViewerMetrics {
  /** From the open to the worker's index, and what opening took. */
  openedMs: number | null;
  open: ViewOpenStats | null;
  /** From the open to the first frame that lacked nothing. */
  firstCompleteMs: number | null;
  batches: ViewBatchStats[];
  rasters: { loaded: number; cached: number; ms: number[] };
  /** The batches that failed, and why; each was asked for again. */
  failures: string[];
}

/** Failed batches a view retries before it gives up: 0.5 to 16 s apart. */
const MAX_RETRIES = 6;

/**
 * A drawing's model space, drawn by tiles (D33, PRD §5.17, S17): each view draws the nodes of one level, from their
 * rasters or from the vectors of the cells that reach them, and the page holds what it shows within its budgets. Wheel,
 * drag and pinch move the view; a double click, or the button, shows the whole drawing.
 */
@Component({
  selector: 'app-drawing-viewer',
  imports: [BsButtonTypeDirective, TranslateKeyPipe],
  templateUrl: './drawing-viewer.component.html',
  styleUrl: './drawing-viewer.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrawingViewerComponent {
  readonly key = input.required<string>();
  /** Whether the worker keeps what it fetches (§5.17); the lab turns it off for a cold open. */
  readonly cache = input(true);

  protected readonly colors = Color;
  protected readonly state = signal<'opening' | 'ready' | 'failed'>('opening');
  protected readonly progress = signal<{ done: number; total: number } | null>(null);
  protected readonly error = signal('');
  readonly name = signal('');
  readonly metrics: ViewerMetrics = { openedMs: null, open: null, firstCompleteMs: null, batches: [], rasters: { loaded: 0, cached: 0, ms: [] }, failures: [] };
  /** Whether the last frame drew everything its view needs. */
  complete = false;

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private worker?: Worker;
  private renderer?: Renderer;
  private tiled?: TiledView;
  private atlas?: GlyphPixels & { version: number };
  private frameHandle = 0;
  private wanted = '';
  private started = 0;
  private readonly completeWaiters: (() => void)[] = [];
  /** A point symbol is 0.25rem on screen (D16, Q24): in device pixels, at this page's root font size. */
  private readonly pointSize = pointSizeInPixels(parseFloat(getComputedStyle(document.documentElement).fontSize) || 16, devicePixelRatio);
  /** How far past its box a cell draws here: one-pixel lines and the point symbols. */
  private readonly margin = rasterMargin({ pointSize: this.pointSize });

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const canvas = this.canvas().nativeElement;
      this.resize();
      const observer = new ResizeObserver(() => {
        this.resize();
        this.schedule();
      });
      observer.observe(canvas);
      this.started = performance.now();
      const worker = new Worker(new URL('./view.worker', import.meta.url), { type: 'module' });
      this.worker = worker;
      worker.addEventListener('message', ({ data }: MessageEvent<ViewResponse>) => this.receive(data));
      this.send({ type: 'open', key: this.key(), cache: this.cache() });
      destroyRef.onDestroy(() => {
        observer.disconnect();
        cancelAnimationFrame(this.frameHandle);
        worker.terminate();
        this.renderer?.dispose();
      });
    });
  }

  getView(): View | null {
    return this.renderer?.getView() ?? null;
  }

  setView(view: View): void {
    this.renderer?.setView(view);
    this.schedule();
  }

  /** Shows the whole drawing. */
  zoomExtents(): void {
    const extent = this.tiled?.index.extent;
    const canvas = this.canvas().nativeElement;
    if (!this.renderer || !extent) return;
    const pixel = Math.max((extent[2] - extent[0]) / canvas.width, (extent[3] - extent[1]) / canvas.height, 1e-6) * 1.05;
    this.setView({ x: (extent[0] + extent[2]) / 2, y: (extent[1] + extent[3]) / 2, pixel });
  }

  /** Draws the current view now, not at the next animation frame: the lab times it. */
  frameNow(): FrameStats | null {
    cancelAnimationFrame(this.frameHandle);
    this.frameHandle = 0;
    return this.drawFrame();
  }

  /** Resolves at the first frame that lacks nothing. */
  whenComplete(): Promise<void> {
    if (this.complete) return Promise.resolve();
    return new Promise((resolve) => this.completeWaiters.push(resolve));
  }

  /** Where the viewer stands: for a bench whose wait ran out. */
  diagnose(): Record<string, unknown> {
    return {
      state: this.state(),
      error: this.error(),
      complete: this.complete,
      wanted: this.wanted.slice(0, 300),
      batches: this.metrics.batches.length,
      rasters: this.metrics.rasters.loaded,
      failures: this.metrics.failures,
      frameScheduled: this.frameHandle !== 0,
    };
  }

  /** The layout's index, once the worker has opened the drawing. */
  index(): ViewIndex | null {
    return this.tiled?.index ?? null;
  }

  /** What the renderer holds on the GPU, in bytes. */
  gpuBytes(): number {
    return this.renderer?.info().gpuBytes ?? 0;
  }

  /** What the page holds: the cells' vertex data and the rasters, in bytes. */
  held(): { vertexBytes: number; rasterBytes: number } {
    return { vertexBytes: this.tiled?.vertexBytes ?? 0, rasterBytes: this.tiled?.rasterBytes ?? 0 };
  }

  private receive(message: ViewResponse): void {
    switch (message.type) {
      case 'progress':
        this.progress.set({ done: message.done, total: message.total });
        return;
      case 'opened': {
        this.metrics.openedMs = Math.round(performance.now() - this.started);
        this.metrics.open = message.stats;
        this.name.set(message.name);
        const index: ViewIndex = viewIndexOf(message.cells, message.rasters);
        this.atlas = { pixels: new Uint8Array(ATLAS_SIZE * ATLAS_SIZE), version: 0, capPx: message.capPx };
        const renderer = new Renderer(this.canvas().nativeElement, this.atlas, { pointSize: this.pointSize });
        renderer.setLinetypes({ data: message.linetypes });
        renderer.setPointSymbol(message.pointSymbol);
        this.renderer = renderer;
        this.tiled = new TiledView(index, renderer);
        attachViewGestures(this.canvas().nativeElement, renderer, () => this.schedule(), { minPixel: 2 ** -20, maxPixel: 2 ** 32 });
        this.canvas().nativeElement.addEventListener('dblclick', () => this.zoomExtents());
        this.progress.set(null);
        this.state.set('ready');
        this.zoomExtents();
        return;
      }
      case 'atlas':
        if (this.atlas) {
          this.atlas.pixels.set(message.pixels);
          this.atlas.version = message.version;
        }
        return;
      case 'cells':
        this.metrics.batches.push(message.stats);
        for (const { cell, tiles } of message.cells) {
          const key = cellSetKey(cell);
          this.renderer!.setTileSet(key, tiles);
          this.tiled!.cellLoaded(cell, this.renderer!.tileSetBytes(key));
        }
        this.schedule();
        return;
      case 'raster':
        this.renderer!.setRaster(message.key, message.image);
        message.image.close();
        this.tiled!.rasterLoaded(message.key, this.renderer!.rasterBytesOf(message.key));
        this.metrics.rasters.loaded++;
        if (message.cached) this.metrics.rasters.cached++;
        this.metrics.rasters.ms.push(message.ms);
        this.schedule();
        return;
      case 'failed':
        this.metrics.failures.push(message.message);
        if (message.fatal || this.metrics.failures.length > MAX_RETRIES) {
          this.error.set(message.message);
          this.state.set('failed');
          return;
        }
        // A batch failed: ask for the whole list again after a pause, longer at each failure.
        this.wanted = '';
        setTimeout(() => this.schedule(), 500 * 2 ** (this.metrics.failures.length - 1));
        return;
    }
  }

  private send(request: ViewRequest): void {
    this.worker?.postMessage(request);
  }

  private resize(): void {
    const canvas = this.canvas().nativeElement;
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * devicePixelRatio));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * devicePixelRatio));
  }

  private schedule(): void {
    if (this.frameHandle !== 0) return;
    this.frameHandle = requestAnimationFrame(() => {
      this.frameHandle = 0;
      this.drawFrame();
    });
  }

  private drawFrame(): FrameStats | null {
    const renderer = this.renderer;
    const tiled = this.tiled;
    if (!renderer || !tiled) return null;
    const canvas = this.canvas().nativeElement;
    const view = renderer.getView();
    const plan = planView(tiled.index, { ...view, width: canvas.width, height: canvas.height }, this.margin);
    const { frame, missingCells, missingRasters } = tiled.frame(plan);
    const stats = renderer.renderTiles(frame);
    // The worker's list is replaced only when it changes: a pan within the same tiles asks for nothing new.
    const wanted = `${missingCells.join(',')}|${missingRasters.join(',')}`;
    if (wanted !== this.wanted) {
      this.wanted = wanted;
      this.send({ type: 'want', cells: missingCells, rasters: missingRasters });
    }
    this.complete = missingCells.length === 0 && missingRasters.length === 0;
    if (this.complete) {
      this.metrics.firstCompleteMs ??= Math.round(performance.now() - this.started);
      for (const resolve of this.completeWaiters.splice(0)) resolve();
    }
    return stats;
  }
}
