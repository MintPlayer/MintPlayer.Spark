import { afterNextRender, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { syntheticSurvey } from '@mintplayer/mercator-core';
import { benchRender, GlyphAtlas, Renderer, withHatches, type RenderBenchResult, type View } from '@mintplayer/mercator-render';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';

/**
 * S1 and S7's bench (PRD §5): generates a synthetic survey in the browser (`?n=`, default a million entities), flies
 * the renderer's scripted path and measures it, then leaves the drawing to pan and zoom by hand (wheel, drag, pinch),
 * which is how a phone is judged. `?auto=1` starts at once; the result is on `window.__benchResult` for automation.
 */
@Component({
  selector: 'app-render-bench',
  imports: [BsButtonTypeDirective],
  template: `
    <div class="lab">
      <canvas #canvas data-bench-canvas></canvas>
      <aside class="lab-panel p-2 small">
        <div class="d-flex gap-2 align-items-center">
          <button type="button" [color]="colors.primary" [disabled]="running()" (click)="run()" data-bench-run>Run ({{ count().toLocaleString() }})</button>
          <span data-bench-status>{{ status() }}</span>
        </div>
        @if (result(); as r) {
          <pre class="mb-0 mt-2" data-bench-result>{{ json(r) }}</pre>
        }
      </aside>
    </div>
  `,
  styles: [`
    .lab { position: fixed; inset: 0; background: #1e1e1e; }
    canvas { width: 100%; height: 100%; display: block; touch-action: none; }
    .lab-panel { position: absolute; top: 0; left: 0; max-width: min(28rem, 100%); max-height: 100%; overflow: auto; color: #eee; background: rgb(0 0 0 / 0.6); }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class RenderBenchComponent {
  protected readonly colors = Color;
  protected readonly status = signal('');
  protected readonly running = signal(false);
  protected readonly result = signal<RenderBenchResult | undefined>(undefined);
  private readonly params = inject(ActivatedRoute).snapshot.queryParamMap;
  protected readonly count = signal(Number(this.params.get('n') ?? 1_000_000));
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly atlas = signal<GlyphAtlas | undefined>(undefined);
  private renderer?: Renderer;
  private frame = 0;

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const canvas = this.canvas().nativeElement;
      this.resize();
      const atlas = new GlyphAtlas();
      this.atlas.set(atlas);
      this.renderer = new Renderer(canvas, atlas, { lineWidth: devicePixelRatio, pointSize: 9 * devicePixelRatio });
      // For automation: the bench's own measurements go further with the renderer at hand (passes, fixed views).
      (window as unknown as { __mercatorRenderer?: Renderer }).__mercatorRenderer = this.renderer;
      const observer = new ResizeObserver(() => {
        this.resize();
        this.draw();
      });
      observer.observe(canvas);
      const detach = this.attachGestures(canvas);
      destroyRef.onDestroy(() => {
        observer.disconnect();
        detach();
        cancelAnimationFrame(this.frame);
        this.renderer?.dispose();
      });
      if (this.params.get('auto') === '1') void this.run();
    });
  }

  protected async run(): Promise<void> {
    const renderer = this.renderer;
    const atlas = this.atlas();
    if (!renderer || !atlas || this.running()) return;
    this.running.set(true);
    try {
      this.status.set('Generating the survey');
      await new Promise((r) => setTimeout(r));
      let started = performance.now();
      const entities = withHatches([...syntheticSurvey(this.count()).values()]);
      const generateMs = performance.now() - started;
      started = performance.now();
      const result = await benchRender(renderer, atlas, entities, {
        frames: Number(this.params.get('frames') ?? 300),
        progress: (message) => this.status.set(message),
      });
      const withGenerate = { ...result, generateMs: Math.round(generateMs), totalMs: Math.round(performance.now() - started) };
      this.result.set(withGenerate);
      (window as unknown as { __benchResult?: unknown }).__benchResult = withGenerate;
      this.status.set('Done: pan and zoom to judge it by hand');
    } catch (error) {
      this.status.set(`Failed: ${error instanceof Error ? error.message : String(error)}`);
      (window as unknown as { __benchResult?: unknown }).__benchResult = { error: String(error) };
    } finally {
      this.running.set(false);
    }
  }

  protected json(value: unknown): string {
    return JSON.stringify(value, null, 2);
  }

  private resize(): void {
    const canvas = this.canvas().nativeElement;
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * devicePixelRatio));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * devicePixelRatio));
  }

  private draw(): void {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      if (!this.running()) this.renderer?.render();
    });
  }

  /** Wheel zooms about the cursor, one pointer pans, two pointers pinch: the world point under them stays put. */
  private attachGestures(canvas: HTMLCanvasElement): () => void {
    const pointers = new Map<number, { x: number; y: number }>();
    const world = (view: View, px: number, py: number): [number, number] => [
      view.x + (px * devicePixelRatio - canvas.width / 2) * view.pixel,
      view.y - (py * devicePixelRatio - canvas.height / 2) * view.pixel,
    ];
    const zoomAbout = (px: number, py: number, factor: number): void => {
      const renderer = this.renderer;
      if (!renderer) return;
      const view = renderer.getView();
      const [wx, wy] = world(view, px, py);
      const pixel = Math.min(1000, Math.max(1e-5, view.pixel * factor));
      renderer.setView({ x: wx - (px * devicePixelRatio - canvas.width / 2) * pixel, y: wy + (py * devicePixelRatio - canvas.height / 2) * pixel, pixel });
    };
    const local = (e: PointerEvent | WheelEvent): { x: number; y: number } => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    const wheel = (e: WheelEvent): void => {
      e.preventDefault();
      const p = local(e);
      zoomAbout(p.x, p.y, Math.exp(e.deltaY * 0.0015));
      this.draw();
    };
    const down = (e: PointerEvent): void => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, local(e));
    };
    const move = (e: PointerEvent): void => {
      const previous = pointers.get(e.pointerId);
      const renderer = this.renderer;
      if (!previous || !renderer) return;
      const next = local(e);
      if (pointers.size === 1) {
        const view = renderer.getView();
        renderer.setView({ ...view, x: view.x - (next.x - previous.x) * devicePixelRatio * view.pixel, y: view.y + (next.y - previous.y) * devicePixelRatio * view.pixel });
      } else if (pointers.size === 2) {
        const other = [...pointers.entries()].find(([id]) => id !== e.pointerId)![1];
        const before = Math.hypot(previous.x - other.x, previous.y - other.y);
        const after = Math.hypot(next.x - other.x, next.y - other.y);
        if (before > 0 && after > 0) zoomAbout((next.x + other.x) / 2, (next.y + other.y) / 2, before / after);
      }
      pointers.set(e.pointerId, next);
      this.draw();
    };
    const up = (e: PointerEvent): void => {
      pointers.delete(e.pointerId);
    };
    canvas.addEventListener('wheel', wheel, { passive: false });
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    return () => {
      canvas.removeEventListener('wheel', wheel);
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
    };
  }
}
