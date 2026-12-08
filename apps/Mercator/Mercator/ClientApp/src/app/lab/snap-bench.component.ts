import { afterNextRender, ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { syntheticSurvey } from '@mintplayer/mercator-cad';
import { benchSnap, type SnapBenchResult } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/**
 * S2's bench in the browser (PRD §5): builds the snap index over a synthetic survey (`?n=`, default a million
 * entities) and times 10,000 snap queries on the main thread, the budget being 4 ms each. `?auto=1` starts at once;
 * the result is on `window.__benchResult` for automation.
 */
@Component({
  selector: 'app-snap-bench',
  imports: [BsButtonTypeDirective, TranslateKeyPipe],
  template: `
    <main class="p-3">
      <div class="d-flex gap-2 align-items-center">
        <button type="button" [color]="colors.primary" [title]="'app.labSnapBenchRunTitle' | t" [disabled]="running()" (click)="run()" data-bench-run>Run ({{ count().toLocaleString() }})</button>
        <span data-bench-status>{{ status() }}</span>
      </div>
      @if (result(); as r) {
        <pre class="mt-2" data-bench-result>{{ json(r) }}</pre>
      }
    </main>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class SnapBenchComponent {
  protected readonly colors = Color;
  protected readonly status = signal('');
  protected readonly running = signal(false);
  protected readonly result = signal<(SnapBenchResult & { generateMs: number }) | undefined>(undefined);
  private readonly params = inject(ActivatedRoute).snapshot.queryParamMap;
  protected readonly count = signal(Number(this.params.get('n') ?? 1_000_000));

  constructor() {
    afterNextRender(() => {
      if (this.params.get('auto') === '1') void this.run();
    });
  }

  protected async run(): Promise<void> {
    if (this.running()) return;
    this.running.set(true);
    try {
      this.status.set('Generating the survey');
      await new Promise((r) => setTimeout(r, 20));
      const started = performance.now();
      const drawing = syntheticSurvey(this.count());
      const generateMs = Math.round(performance.now() - started);
      this.status.set('Building the index and snapping');
      await new Promise((r) => setTimeout(r, 20));
      const result = { ...benchSnap(drawing), generateMs };
      this.result.set(result);
      (window as unknown as { __benchResult?: unknown }).__benchResult = result;
      this.status.set('Done');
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
}
