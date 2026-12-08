import { afterNextRender, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { syntheticSurvey } from '@mintplayer/mercator-cad';
import { attachViewGestures, benchRender, GlyphAtlas, pointSizeInPixels, Renderer, withHatches, type RenderBenchResult } from '@mintplayer/mercator-render';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/**
 * S1 and S7's bench (PRD §5): generates a synthetic survey in the browser (`?n=`, default a million entities), flies
 * the renderer's scripted path and measures it, then leaves the drawing to pan and zoom by hand (wheel, drag, pinch),
 * which is how a phone is judged. `?auto=1` starts at once; the result is on `window.__benchResult` for automation.
 */
@Component({
  selector: 'app-render-bench',
  imports: [BsButtonTypeDirective, TranslateKeyPipe],
  template: `
    <div class="lab">
      <canvas #canvas data-bench-canvas></canvas>
      <aside class="lab-panel p-2 small">
        <div class="d-flex gap-2 align-items-center">
          <button type="button" [color]="colors.primary" [title]="'app.labRenderBenchRunTitle' | t" [disabled]="running()" (click)="run()" data-bench-run>Run ({{ count().toLocaleString() }})</button>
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
      // A point symbol is 0.25rem on screen (D16, Q24).
      const rootFontPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      this.renderer = new Renderer(canvas, atlas, { lineWidth: devicePixelRatio, pointSize: pointSizeInPixels(rootFontPx, devicePixelRatio) });
      // For automation: the bench's own measurements go further with the renderer at hand (passes, fixed views).
      (window as unknown as { __mercatorRenderer?: Renderer }).__mercatorRenderer = this.renderer;
      const observer = new ResizeObserver(() => {
        this.resize();
        this.draw();
      });
      observer.observe(canvas);
      const detach = attachViewGestures(canvas, this.renderer, () => this.draw());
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
      const drawing = withHatches(syntheticSurvey(this.count()));
      const generateMs = performance.now() - started;
      started = performance.now();
      const result = await benchRender(renderer, atlas, drawing, {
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
}
