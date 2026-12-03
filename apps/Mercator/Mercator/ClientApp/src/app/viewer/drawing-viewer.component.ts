import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import {
  ATLAS_SIZE,
  GpuTimer,
  Renderer,
  TiledView,
  VIEW_BUDGETS,
  attachViewGestures,
  attachZoomWindow,
  fitView,
  planView,
  pointSizeInPixels,
  rasterMargin,
  tileBytes,
  UploadQueue,
  viewIndexOf,
  viewportPass,
  type FrameStats,
  type LayerState,
  type NamedView,
  type Tile,
  type ZoomWindowRectangle,
  type GlyphPixels,
  type View,
  type ViewIndex,
  type ViewportView,
} from '@mintplayer/mercator-render';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsToggleButtonComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsDropdownDirective, BsDropdownItemComponent, BsDropdownMenuComponent } from '@mintplayer/ng-bootstrap/dropdown';
import { BsTabControlComponent, BsTabPageComponent, BsTabPageHeaderDirective } from '@mintplayer/ng-bootstrap/tab-control';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { LayersPanelComponent, type LayerChange } from './layers-panel.component';
import type { OpenedLayout, ViewBatchStats, ViewOpenStats, ViewRequest, ViewResponse } from './view.protocol';

/** What a viewer did, for the lab's measurement (§5.17). */
export interface ViewerMetrics {
  /** From the open to the worker's index, and what opening took. */
  openedMs: number | null;
  open: ViewOpenStats | null;
  /** From the open to the first frame that lacked nothing. */
  firstCompleteMs: number | null;
  batches: ViewBatchStats[];
  /** `ms` from the worker's fetch to its decode; `uploadMs` on the page, into a texture. */
  rasters: { loaded: number; cached: number; ms: number[]; uploadMs: number[] };
  /** The batches that failed, and why; each was asked for again. */
  failures: string[];
  /** Each frame's uploads of the cells that arrived, in milliseconds on the page, for the frames that had any. */
  uploadMs: number[];
}

/** Failed batches in a row a view retries before it gives up: 0.5 to 16 s apart. */
const MAX_RETRIES = 6;

/** A layout's view: its tiles, by its offset in the worker's list of cells (§5.23). */
interface LayoutView {
  layout: OpenedLayout;
  tiled: TiledView;
}

/** The open paper layout: its view, and its viewports once the worker has read them. */
interface PaperView extends LayoutView {
  viewports: ViewportView[] | null;
  asked: boolean;
}

const noStats = (): FrameStats => ({ tiles: 0, drawCalls: 0, instances: 0, cpuMs: 0, impostorsDrawn: 0, impostorsRendered: 0 });

function addStats(sum: FrameStats, stats: FrameStats): void {
  for (const key of Object.keys(sum) as (keyof FrameStats)[]) sum[key] += stats[key];
}

/**
 * A drawing's layouts, drawn by tiles (D33, PRD §5.17, S17): each view draws the nodes of one level, from their rasters
 * or from the vectors of the cells that reach them, and the page holds what it shows within its budgets. Wheel, drag and
 * pinch move the view; a double click, or the button, shows the whole layout. A paper layout shows model space through
 * its viewports (§5.23).
 */
@Component({
  selector: 'app-drawing-viewer',
  imports: [
    BsButtonTypeDirective,
    BsDropdownDirective,
    BsDropdownItemComponent,
    BsDropdownMenuComponent,
    BsTabControlComponent,
    BsTabPageComponent,
    BsTabPageHeaderDirective,
    BsToggleButtonComponent,
    LayersPanelComponent,
    SparkIconComponent,
    TranslateKeyPipe,
  ],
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
  /** The drawing's layers as the session has them (§5.21): the panel changes them, the GPU applies them. */
  readonly layers = signal<readonly LayerState[]>([]);
  protected readonly layersOpen = signal(false);
  /** The layouts' tabs, model space first (§5.23). */
  readonly layouts = signal<readonly OpenedLayout[]>([]);
  /** The open tab, by its index in `layouts`. */
  readonly activeLayout = signal(0);
  /** The open layout's named views (§5.22, §5.23), for the Views menu. */
  readonly namedViews = computed<readonly NamedView[]>(() => this.layouts()[this.activeLayout()]?.views ?? []);
  protected readonly windowArmed = signal(false);
  /** The zoom window while it is dragged, in CSS pixels: drawn over the canvas. */
  protected readonly windowRectangle = signal<ZoomWindowRectangle | null>(null);
  readonly metrics: ViewerMetrics = {
    openedMs: null,
    open: null,
    firstCompleteMs: null,
    batches: [],
    rasters: { loaded: 0, cached: 0, ms: [], uploadMs: [] },
    failures: [],
    uploadMs: [],
  };
  /** The page's time on what the worker sent, since `takeBusyMs` last read it: between frames, it lengthens one. */
  private busyMs = 0;
  /** Failed batches since the last that arrived, apart from the refusals for too many requests. */
  private failuresInARow = 0;
  private throttledInARow = 0;
  private gpuTimer: GpuTimer | null = null;
  /** The cells that arrived and wait for their frame's upload budget (§5.19). */
  private readonly uploads = new UploadQueue<{ cell: number; tiles: Tile[] }>();
  private readonly queuedCells = new Set<number>();
  /** Whether the last frame drew everything its view needs. */
  complete = false;

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private worker?: Worker;
  private renderer?: Renderer;
  /** Model space's view: kept while a paper layout is open, as its viewports show it. */
  private model?: LayoutView;
  /** The open paper layout's view; released when another tab opens. */
  private paper?: PaperView;
  /** Each tab's view when it was left, by its index in `layouts`. */
  private readonly tabViews = new Map<number, View>();
  private atlas?: GlyphPixels & { version: number };
  private frameHandle = 0;
  private detachGestures?: () => void;
  private cancelWindow?: () => void;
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
        // The window's Escape listener is on the document; then the gestures it gave back.
        this.cancelWindow?.();
        this.detachGestures?.();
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

  /** Shows the whole of the open layout. */
  zoomExtents(): void {
    const extent = (this.paper ?? this.model)?.tiled.index.extent;
    if (extent) this.fit(extent);
  }

  /**
   * Opens a layout's tab (§5.23), by its owner (the tab control's `tabId`). The tab left keeps its view; a paper layout
   * left lets go of what it held, and one opened for the first time shows its extents.
   */
  openLayout(owner: unknown): void {
    const renderer = this.renderer;
    const index = this.layouts().findIndex((layout) => layout.owner === owner);
    if (!renderer || index < 0 || index === this.activeLayout()) return;
    this.cancelWindow?.();
    this.tabViews.set(this.activeLayout(), renderer.getView());
    this.paper?.tiled.release();
    this.paper = undefined;
    const layout = this.layouts()[index];
    if (!layout.model) {
      const tiled = new TiledView(viewIndexOf(layout.cells, layout.rasters), renderer, VIEW_BUDGETS, `${layout.owner}/`);
      this.paper = { layout, tiled, viewports: null, asked: false };
    }
    this.activeLayout.set(index);
    // The worker's list is the new layout's, and nothing of it is drawn yet: `whenComplete` waits for it.
    this.wanted = '';
    this.complete = false;
    const view = this.tabViews.get(index);
    if (view) this.setView(view);
    else this.zoomExtents();
    this.schedule();
  }

  /** Shows one of the drawing's named views (§5.22), by its index in `namedViews`. */
  showNamedView(index: unknown): void {
    const view = typeof index === 'number' ? this.namedViews()[index] : undefined;
    if (view) this.fit(view.box);
  }

  /**
   * Arms the zoom window (§5.22), or cancels it: the next drag draws a window and the view fits it. The view gestures
   * are off meanwhile.
   */
  zoomWindow(armed: boolean): void {
    if (!armed) {
      this.cancelWindow?.();
      return;
    }
    const canvas = this.canvas().nativeElement;
    if (!this.renderer || this.cancelWindow) return;
    this.detachGestures?.();
    this.detachGestures = undefined;
    this.windowArmed.set(true);
    const escape = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') this.cancelWindow?.();
    };
    document.addEventListener('keydown', escape);
    this.cancelWindow = attachZoomWindow(canvas, this.renderer, {
      rectangle: (rectangle) => this.windowRectangle.set(rectangle),
      done: () => {
        document.removeEventListener('keydown', escape);
        this.cancelWindow = undefined;
        this.windowArmed.set(false);
        this.attachGestures();
        this.schedule();
      },
    });
  }

  private fit(box: readonly number[]): void {
    const canvas = this.canvas().nativeElement;
    if (this.renderer) this.setView(fitView(box, canvas.width, canvas.height));
  }

  private attachGestures(): void {
    if (this.renderer) this.detachGestures = attachViewGestures(this.canvas().nativeElement, this.renderer, () => this.schedule(), { minPixel: 2 ** -20, maxPixel: 2 ** 32 });
  }

  /**
   * Changes a layer's state for this session (§5.21): one upload of the layer-state texture, and the next frame shows
   * it, at any drawing size.
   */
  setLayer(index: number, change: LayerChange): void {
    const layers = this.layers().map((layer, i) => (i === index ? { ...layer, ...change } : layer));
    this.layers.set(layers);
    this.renderer?.setLayers(layers);
    this.schedule();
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

  /** Times every frame on the GPU from now on, for the lab (§5.19); null where the browser times nothing. */
  timeGpu(): GpuTimer | null {
    if (!this.renderer) return null;
    this.gpuTimer ??= new GpuTimer(this.renderer.gl);
    return this.gpuTimer.available ? this.gpuTimer : null;
  }

  /** The page's time on uploads since the last call, in milliseconds: the lab sets it beside each frame. */
  takeBusyMs(): number {
    const ms = this.busyMs;
    this.busyMs = 0;
    return ms;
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

  /** The open layout's index, once the worker has opened the drawing. */
  index(): ViewIndex | null {
    return (this.paper ?? this.model)?.tiled.index ?? null;
  }

  /** The open paper layout's viewports that show model space, once the worker has read them (§5.23). */
  viewports(): readonly ViewportView[] | null {
    return this.paper?.viewports ?? null;
  }

  /** What the renderer holds on the GPU, in bytes. */
  gpuBytes(): number {
    return this.renderer?.info().gpuBytes ?? 0;
  }

  /** What the page holds: the cells' vertex data and the rasters, in bytes. */
  held(): { vertexBytes: number; rasterBytes: number } {
    const views = [this.model, this.paper].filter((view) => view !== undefined);
    return {
      vertexBytes: views.reduce((sum, view) => sum + view.tiled.vertexBytes, 0),
      rasterBytes: views.reduce((sum, view) => sum + view.tiled.rasterBytes, 0),
    };
  }

  /** The layout's view a cell of the worker's list belongs to, while it is open, and the cell's number in it. */
  private viewOfCell(cell: number): { view: LayoutView; local: number } | null {
    for (const view of [this.model, this.paper]) {
      if (view === undefined) continue;
      const local = cell - view.layout.firstCell;
      if (local >= 0 && local < view.layout.cells.length) return { view, local };
    }
    return null;
  }

  /** The layout's view a raster (`owner/cellKey`) belongs to, while it is open, and the raster's `cellKey`. */
  private viewOfRaster(key: string): { view: LayoutView; local: string } | null {
    const slash = key.indexOf('/');
    const owner = key.slice(0, slash);
    const view = [this.model, this.paper].find((v) => v?.layout.owner === owner);
    return view === undefined ? null : { view, local: key.slice(slash + 1) };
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
        this.atlas = { pixels: new Uint8Array(ATLAS_SIZE * ATLAS_SIZE), version: 0, capPx: message.capPx };
        const renderer = new Renderer(this.canvas().nativeElement, this.atlas, { pointSize: this.pointSize });
        renderer.setLinetypes({ data: message.linetypes });
        renderer.setPointSymbol(message.pointSymbol);
        renderer.setLayers(message.layers);
        this.layers.set(message.layers);
        this.layouts.set(message.layouts);
        // The worker always gives model space's tab, first.
        const model = message.layouts[0];
        this.activeLayout.set(0);
        this.renderer = renderer;
        this.model = { layout: model, tiled: new TiledView(viewIndexOf(model.cells, model.rasters), renderer, VIEW_BUDGETS, `${model.owner}/`) };
        this.attachGestures();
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
      case 'cells': {
        this.failuresInARow = 0;
        this.throttledInARow = 0;
        this.metrics.batches.push(message.stats);
        // Uploaded a frame's worth at a time (§5.19), not all at once.
        for (const { cell, tiles } of message.cells) {
          this.uploads.push({ cell, tiles }, tiles.reduce((bytes, tile) => bytes + tileBytes(tile), 0));
          this.queuedCells.add(cell);
        }
        this.schedule();
        return;
      }
      case 'raster': {
        this.failuresInARow = 0;
        this.throttledInARow = 0;
        const at = performance.now();
        // A raster of a layout closed meanwhile is not kept.
        const target = this.viewOfRaster(message.key);
        if (target !== null) {
          const key = target.view.tiled.rasterKey(target.local);
          this.renderer!.setRaster(key, message.image, message.layer);
          target.view.tiled.rasterLoaded(target.local, this.renderer!.rasterBytesOf(key));
        }
        message.image.close();
        message.layer.close();
        const uploadMs = performance.now() - at;
        this.busyMs += uploadMs;
        this.metrics.rasters.loaded++;
        if (message.cached) this.metrics.rasters.cached++;
        this.metrics.rasters.ms.push(message.ms);
        this.metrics.rasters.uploadMs.push(Math.round(uploadMs * 10) / 10);
        this.schedule();
        return;
      }
      case 'viewports':
        if (this.paper?.layout.owner === message.owner) {
          this.paper.viewports = message.viewports;
          this.schedule();
        }
        return;
      case 'failed': {
        this.metrics.failures.push(message.message);
        // A refusal for too many requests is waited out, never given up on; another failure counts while in a row.
        const inARow = message.throttled ? ++this.throttledInARow : ++this.failuresInARow;
        if (message.fatal || (!message.throttled && inARow > MAX_RETRIES)) {
          this.error.set(message.message);
          this.state.set('failed');
          return;
        }
        // Ask for the whole list again after a pause, longer at each failure in a row, at most 16 s.
        this.wanted = '';
        setTimeout(() => {
          // The open layout's viewports are asked for again too, if they had not come.
          if (this.paper !== undefined && this.paper.viewports === null) this.paper.asked = false;
          this.schedule();
        }, Math.min(16_000, 500 * 2 ** (inARow - 1)));
        return;
      }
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
    const model = this.model;
    if (!renderer || !model) return null;
    // This frame's share of the cells that arrived: the GPU process copies it before the next frame (§5.19).
    if (this.uploads.length > 0) {
      const at = performance.now();
      for (const { cell, tiles } of this.uploads.take()) {
        this.queuedCells.delete(cell);
        // A cell of a layout closed meanwhile is not kept.
        const target = this.viewOfCell(cell);
        if (target === null) continue;
        const key = target.view.tiled.setKey(target.local);
        renderer.setTileSet(key, tiles);
        target.view.tiled.cellLoaded(target.local, renderer.tileSetBytes(key));
      }
      const uploadMs = performance.now() - at;
      this.busyMs += uploadMs;
      this.metrics.uploadMs.push(Math.round(uploadMs * 10) / 10);
    }
    const { width, height } = this.canvas().nativeElement;
    const view = renderer.getView();
    // What the frame lacks, in the worker's names: the cells by their number in its list, the rasters by owner.
    const lacking = { cells: [] as number[], rasters: [] as string[] };
    const lack = (of: LayoutView, frame: { missingCells: number[]; missingRasters: string[] }) => {
      for (const cell of frame.missingCells) lacking.cells.push(of.layout.firstCell + cell);
      for (const key of frame.missingRasters) lacking.rasters.push(`${of.layout.owner}/${key}`);
    };
    let stats: FrameStats;
    this.gpuTimer?.begin();
    const paper = this.paper;
    if (paper === undefined) {
      const frameOf = model.tiled.frame(planView(model.tiled.index, { ...view, width, height }, this.margin));
      stats = renderer.renderTiles(frameOf.frame);
      lack(model, frameOf);
    } else {
      stats = this.drawPaper(renderer, model, paper, view, width, height, lack);
    }
    this.gpuTimer?.end();
    // A cell waiting to be uploaded has arrived: it is not asked for again.
    const missingCells = lacking.cells.filter((cell) => !this.queuedCells.has(cell));
    const missingRasters = lacking.rasters;
    // The worker's list is replaced only when it changes: a pan within the same tiles asks for nothing new.
    const wanted = `${missingCells.join(',')}|${missingRasters.join(',')}`;
    if (wanted !== this.wanted) {
      this.wanted = wanted;
      this.send({ type: 'want', cells: missingCells, rasters: missingRasters });
    }
    this.complete = lacking.cells.length === 0 && missingRasters.length === 0 && (paper === undefined || paper.viewports !== null);
    // What is still queued goes up in the frames that follow.
    if (this.uploads.length > 0) this.schedule();
    if (this.complete) {
      this.metrics.firstCompleteMs ??= Math.round(performance.now() - this.started);
      for (const resolve of this.completeWaiters.splice(0)) resolve();
    }
    return stats;
  }

  /**
   * A paper layout's frame (§5.23): model space through each viewport, in its rectangle and with its own frozen layers,
   * planned together so none lets go of what another draws; then paper space over them, as AutoCAD draws it.
   */
  private drawPaper(
    renderer: Renderer,
    model: LayoutView,
    paper: PaperView,
    view: View,
    width: number,
    height: number,
    lack: (of: LayoutView, frame: { missingCells: number[]; missingRasters: string[] }) => void,
  ): FrameStats {
    if (paper.viewports === null && !paper.asked) {
      paper.asked = true;
      this.send({ type: 'viewports', owner: paper.layout.owner });
    }
    const stats = noStats();
    renderer.clearFrame();
    // Paper space's own lacks first: it is few cells, and it shows where the viewports are. It is drawn last.
    const own = paper.tiled.frame(planView(paper.tiled.index, { ...view, width, height }, this.margin));
    lack(paper, own);
    const passes = (paper.viewports ?? []).flatMap((viewport) => {
      const pass = viewportPass(viewport, view, width, height);
      return pass === null ? [] : [{ viewport, ...pass }];
    });
    const frames = model.tiled.frames(passes.map(({ plan }) => planView(model.tiled.index, plan, this.margin)));
    // A viewport that freezes layers (VPFREEZE) draws under its own layer state, one upload; the next goes back.
    let layersChanged = false;
    passes.forEach(({ viewport, pass }, i) => {
      const frozen = viewport.frozenLayers;
      if (frozen.length > 0 || layersChanged) {
        renderer.setLayers(frozen.length === 0 ? this.layers() : this.layers().map((layer) => (frozen.includes(layer.name) ? { ...layer, frozen: true } : layer)));
        layersChanged = frozen.length > 0;
      }
      addStats(stats, renderer.renderTiles(frames[i].frame, pass));
      lack(model, frames[i]);
    });
    if (layersChanged) renderer.setLayers(this.layers());
    addStats(stats, renderer.renderTiles(own.frame, { view, scissor: [0, 0, width, height] }));
    return stats;
  }
}
