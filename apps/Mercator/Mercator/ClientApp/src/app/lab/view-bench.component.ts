import { afterNextRender, ChangeDetectionStrategy, Component, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { percentiles } from '@mintplayer/mercator-render';
import { DrawingViewerComponent, type ViewerMetrics } from '../viewer/drawing-viewer.component';

/** What the bench measured; on `window.__viewResult` for automation. */
interface ViewBenchResult {
  cache: boolean;
  metrics: ViewerMetrics;
  path: {
    frames: number;
    /** From one animation frame to the next, as the user sees it. */
    intervalMs: ReturnType<typeof percentiles>;
    /** The frame's own planning, culling and submitting. */
    frameCpuMs: ReturnType<typeof percentiles>;
    /** Frames that lacked nothing. */
    completeFrames: number;
    /** From the path's end until the view lacked nothing again. */
    settleMs: number;
  };
  held: { vertexBytes: number; rasterBytes: number; gpuBytes: number; jsHeapBytes: number | null };
}

/**
 * S17's bench (PRD §5.17): opens a stored drawing (`?key=`) by tiles, with the viewer's cache (`?cache=1`, the default)
 * or cold (`?cache=0`), times the first frame that lacks nothing, then zooms from the whole drawing into its densest
 * cell and pans around it (`?frames=`, 300 by default), one view per animation frame, and reports what the page holds.
 */
@Component({
  selector: 'app-view-bench',
  imports: [DrawingViewerComponent],
  template: `
    <div class="lab">
      <app-drawing-viewer [key]="key" [cache]="cache" />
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
      const intervals: number[] = [];
      const cpu: number[] = [];
      let completeFrames = 0;
      const half = Math.floor(this.frames / 2);
      await new Promise<void>((resolve) => {
        let frame = 0;
        let last = 0;
        const step = (now: number) => {
          if (last > 0) intervals.push(now - last);
          last = now;
          if (frame < half) {
            // Zoom in: the pixel falls geometrically, the centre moves to the target as the zoom goes.
            const t = frame / (half - 1);
            const pixel = start.pixel * (deep / start.pixel) ** t;
            viewer.setView({ x: start.x + (target.x - start.x) * t, y: start.y + (target.y - start.y) * t, pixel });
          } else {
            // Pan a circle of a screen's width around the target.
            const angle = ((frame - half) / (this.frames - half)) * 2 * Math.PI;
            const radius = 1000 * deep;
            viewer.setView({ x: target.x + radius * Math.sin(angle), y: target.y + radius * (1 - Math.cos(angle)), pixel: deep });
          }
          const stats = viewer.frameNow();
          if (stats !== null) cpu.push(stats.cpuMs);
          if (viewer.complete) completeFrames++;
          if (++frame < this.frames) requestAnimationFrame(step);
          else resolve();
        };
        requestAnimationFrame(step);
      });
      const pathEnd = performance.now();
      await complete('After the path');
      const settleMs = Math.round(performance.now() - pathEnd);
      const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      const result: ViewBenchResult = {
        cache: this.cache,
        metrics: viewer.metrics,
        path: { frames: this.frames, intervalMs: percentiles(intervals), frameCpuMs: percentiles(cpu), completeFrames, settleMs },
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
}
