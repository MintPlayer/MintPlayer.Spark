import { afterNextRender, ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { DwgBenchRequest, DwgBenchResponse } from './dwg-bench.protocol';

type DwgBenchResult = DwgBenchResponse & { file: string; bytes: number; userAgent: string };

/**
 * S13's bench (PRD §5): our TypeScript DWG reader (`@mintplayer/mercator-cad`) reads a DWG in a Web Worker, as the import
 * will. The drawing is a file picked here, or fetched from `?src=`; `?runs=` reads it that many times (default 1), and
 * `?auto=1` starts at once when `src` is given. The 1M-entity drawing comes from `Mercator.Tests/Acad/S13Drawing.cs`.
 * The result is on `window.__benchResult` for automation.
 */
@Component({
  selector: 'app-dwg-bench',
  imports: [BsButtonTypeDirective, TranslateKeyPipe],
  template: `
    <main class="p-3">
      <div class="d-flex flex-wrap gap-2 align-items-center">
        <input type="file" accept=".dwg" [title]="'app.labDwgBenchFileTitle' | t" (change)="picked($event)" data-bench-file />
        <button type="button" [color]="colors.primary" [title]="'app.labDwgBenchRunTitle' | t" [disabled]="running() || !source()" (click)="run()" data-bench-run>Read ({{ runs }}×)</button>
        <span data-bench-status>{{ status() }}</span>
      </div>
      @if (result(); as r) {
        <pre class="mt-2" data-bench-result>{{ json(r) }}</pre>
      }
    </main>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class DwgBenchComponent {
  protected readonly colors = Color;
  protected readonly status = signal('');
  protected readonly running = signal(false);
  protected readonly result = signal<DwgBenchResult | undefined>(undefined);
  private readonly params = inject(ActivatedRoute).snapshot.queryParamMap;
  protected readonly runs = Math.max(1, Number(this.params.get('runs') ?? 1));
  // The picked file, or the URL from ?src=.
  protected readonly source = signal<File | string | undefined>(this.params.get('src') ?? undefined);

  constructor() {
    afterNextRender(() => {
      if (this.params.get('auto') === '1' && this.source()) void this.run();
    });
  }

  protected picked(event: Event): void {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (file) this.source.set(file);
  }

  protected async run(): Promise<void> {
    const source = this.source();
    if (this.running() || !source) return;
    this.running.set(true);
    this.result.set(undefined);
    const worker = new Worker(new URL('./dwg-bench.worker', import.meta.url), { type: 'module' });
    try {
      this.status.set('Loading the file');
      const bytes = typeof source === 'string' ? await (await fetch(source)).arrayBuffer() : await source.arrayBuffer();
      const file = typeof source === 'string' ? source : source.name;
      // Before the transfer, which detaches the buffer.
      const length = bytes.byteLength;
      this.status.set(`Reading ${(length / 1e6).toFixed(1)} MB in the worker`);
      const response = await new Promise<DwgBenchResponse>((resolve) => {
        worker.onmessage = (event: MessageEvent<DwgBenchResponse>) => resolve(event.data);
        // The worker dies on running out of memory; that is a result too.
        worker.onerror = (event) => resolve({ ok: false, error: event.message || 'The worker failed (out of memory?)' });
        worker.postMessage({ bytes, runs: this.runs } satisfies DwgBenchRequest, [bytes]);
      });
      const result: DwgBenchResult = { ...response, file, bytes: length, userAgent: navigator.userAgent };
      this.result.set(result);
      (window as unknown as { __benchResult?: unknown }).__benchResult = result;
      this.status.set(response.ok ? 'Done' : 'Failed');
    } catch (error) {
      this.status.set(`Failed: ${error instanceof Error ? error.message : String(error)}`);
      (window as unknown as { __benchResult?: unknown }).__benchResult = { ok: false, error: String(error) };
    } finally {
      worker.terminate();
      this.running.set(false);
    }
  }

  protected json(value: unknown): string {
    return JSON.stringify(value, null, 2);
  }
}
