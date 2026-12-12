import { afterNextRender, ChangeDetectionStrategy, Component, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { percentiles, type View } from '@mintplayer/mercator-render';
import { DrawingViewerComponent, type ViewerMetrics } from '../viewer/drawing-viewer.component';

/** Frames flown one view per animation frame. */
interface Flight {
  frames: number;
  /** From one animation frame to the next, as the user sees it. */
  intervalMs: ReturnType<typeof percentiles>;
  /** The frame's own planning, culling and submitting. */
  frameCpuMs: ReturnType<typeof percentiles>;
  /** The GPU's time on each frame (`GpuTimer`), where the browser times it. */
  frameGpuMs: ReturnType<typeof percentiles> | null;
  /** Frames that lacked nothing. */
  completeFrames: number;
  /** The longest interval, with the frame's own work and the page's uploads before it, and when it ended. */
  worst: { intervalMs: number; cpuMs: number; uploadMs: number; atMs: number };
}

/** What the bench measured; on `window.__viewResult` for automation. */
interface ViewBenchResult {
  cache: boolean;
  metrics: ViewerMetrics;
  path: Flight & {
    /** From the path's end until the view lacked nothing again. */
    settleMs: number;
  };
  /** `?gate=1` (D16, Q25): at each zoom from the whole drawing in, halving, a circle panned once loaded. */
  gate?: (Flight & { pixel: number })[];
  held: { vertexBytes: number; rasterBytes: number; gpuBytes: number; jsHeapBytes: number | null };
}

/**
 * S17's bench (PRD §5.17): opens a stored drawing (`?key=`) by tiles, with the viewer's cache (`?cache=1`, the default)
 * or cold (`?cache=0`), times the first frame that lacks nothing, then zooms from the whole drawing into its densest
 * cell and pans around it (`?frames=`, 300 by default), one view per animation frame, and reports what the page holds.
 * `?gate=1` then measures the frame gate (D16, Q25) at every zoom, halving from the whole drawing.
 */
@Component({
  selector: 'app-view-bench',
  imports: [DrawingViewerComponent],
  template: `
    <div class="lab">
      <app-drawing-viewer [key]="key" [cache]="cache" [editable]="false" />
      <aside class="lab-panel" data-bench-status>
        {{ status() }}
        @if (result(); as r) {
          <pre data-bench-result>{{ json(r) }}</pre>
        }
      </aside>
    </div>
  `,
  styleUrl: './view-bench.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class ViewBenchComponent {
  private readonly params = inject(ActivatedRoute).snapshot.queryParamMap;
  protected readonly key = this.params.get('key') ?? '';
  protected readonly cache = this.params.get('cache') !== '0';
  private readonly frames = Number(this.params.get('frames') ?? 300);
  protected readonly status = signal('Opening');
  protected readonly result = signal<ViewBenchResult | undefined>(undefined);
  private readonly viewer = viewChild.required(DrawingViewerComponent);

  constructor() {
    afterNextRender(() => void this.run());
  }

  protected json(value: unknown): string {
    return JSON.stringify(value, null, 2);
  }

  private async run(): Promise<void> {
    const viewer = this.viewer();
    // A wait that runs out says where the viewer stood, so a stall can be found (one 1080p run timed out, 2026-12-03).
    const complete = (what: string) =>
      Promise.race([
        viewer.whenComplete(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${what}: no complete frame in 120 s: ${JSON.stringify(viewer.diagnose())}`)), 120_000)),
      ]);
    try {
      await complete('Opening');
      this.status.set('Opened; flying the path');
      const index = viewer.index()!;
      const start = viewer.getView()!;
      // The densest cell's centre: where a zoom in has the most to draw.
      const densest = index.cells.reduce((best, cell) => (cell.box !== null && cell.primitives > (best?.primitives ?? -1) ? cell : best), index.cells[0]);
      const box = densest.box ?? index.extent!;
      const target = { x: (box[0] + box[2]) / 2, y: (box[1] + box[3]) / 2 };
      // Down to a centimetre or so per pixel, or 2^12 times closer, whichever is farther out.
      const deep = Math.max(start.pixel / 4096, 0.01);
      const half = Math.floor(this.frames / 2);
      const path = await this.fly(viewer, this.frames, (frame) => {
        if (frame < half) {
          // Zoom in: the pixel falls geometrically, the centre moves to the target as the zoom goes.
          const t = frame / (half - 1);
          const pixel = start.pixel * (deep / start.pixel) ** t;
          return { x: start.x + (target.x - start.x) * t, y: start.y + (target.y - start.y) * t, pixel };
        }
        // Pan a circle of a screen's width around the target.
        const angle = ((frame - half) / (this.frames - half)) * 2 * Math.PI;
        const radius = 1000 * deep;
        return { x: target.x + radius * Math.sin(angle), y: target.y + radius * (1 - Math.cos(angle)), pixel: deep };
      });
      const pathEnd = performance.now();
      await complete('After the path');
      const settleMs = Math.round(performance.now() - pathEnd);

      // The gate: every zoom from the whole drawing down to a millimetre per pixel, each loaded first, then a circle of
      // a hundred pixels' radius panned in 60 frames, which brings in what lies beside the view.
      let gate: ViewBenchResult['gate'];
      if (this.params.get('gate') === '1') {
        gate = [];
        for (let pixel = start.pixel; pixel >= 0.001; pixel /= 2) {
          this.status.set(`Gate: ${pixel.toPrecision(3)} m per pixel`);
          viewer.setView({ x: target.x, y: target.y, pixel });
          await complete(`Gate at ${pixel} m per pixel`);
          const radius = 100 * pixel;
          const flight = await this.fly(viewer, 60, (frame) => {
            const angle = (frame / 60) * 2 * Math.PI;
            return { x: target.x + radius * Math.sin(angle), y: target.y + radius * (1 - Math.cos(angle)), pixel };
          });
          gate.push({ pixel, ...flight });
        }
      }
      const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      const result: ViewBenchResult = {
        cache: this.cache,
        metrics: viewer.metrics,
        path: { ...path, settleMs },
        gate,
        held: { ...viewer.held(), gpuBytes: viewer.gpuBytes(), jsHeapBytes: memory?.usedJSHeapSize ?? null },
      };
      this.result.set(result);
      (window as unknown as { __viewResult?: unknown }).__viewResult = result;
      this.status.set('Done: pan and zoom to judge it by hand');
    } catch (error) {
      this.status.set(`Failed: ${error instanceof Error ? error.message : String(error)}`);
      (window as unknown as { __viewResult?: unknown }).__viewResult = { error: String(error), metrics: viewer.metrics };
    }
  }

  /** Draws `frames` views, one per animation frame, and times them as the user sees them. */
  private async fly(viewer: DrawingViewerComponent, frames: number, place: (frame: number) => View): Promise<Flight> {
    const intervals: number[] = [];
    const cpu: number[] = [];
    let completeFrames = 0;
    const worst = { intervalMs: 0, cpuMs: 0, uploadMs: 0, atMs: 0 };
    const timer = viewer.timeGpu();
    timer?.poll();
    const timedFrom = timer?.results.length ?? 0;
    viewer.takeBusyMs();
    await new Promise<void>((resolve) => {
      let frame = 0;
      let last = 0;
      let lastCpu = 0;
      const step = (now: number) => {
        timer?.poll();
        // What the page did between the last frame and this one: the uploads of what the worker sent.
        const uploadMs = viewer.takeBusyMs();
        if (last > 0) {
          const interval = now - last;
          intervals.push(interval);
          if (interval > worst.intervalMs) Object.assign(worst, { intervalMs: interval, cpuMs: lastCpu, uploadMs, atMs: now });
        }
        last = now;
        viewer.setView(place(frame));
        const stats = viewer.frameNow();
        lastCpu = stats?.cpuMs ?? 0;
        if (stats !== null) cpu.push(stats.cpuMs);
        if (viewer.complete) completeFrames++;
        if (++frame < frames) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
    // The GPU answers a few frames late.
    for (let wait = 0; timer !== null && timer.waiting > 0 && wait < 60; wait++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      timer.poll();
    }
    const gpu = timer?.results.slice(timedFrom) ?? [];
    return {
      frames,
      intervalMs: percentiles(intervals),
      frameCpuMs: percentiles(cpu),
      frameGpuMs: gpu.length > 0 ? percentiles(gpu) : null,
      completeFrames,
      worst: round(worst),
    };
  }
}

function round<T extends Record<string, number>>(values: T): T {
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Math.round(v * 10) / 10])) as T;
}
