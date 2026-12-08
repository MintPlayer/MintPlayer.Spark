import { HttpClient } from '@angular/common/http';
import { afterNextRender, ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { SparkProgress, SparkProgressComponent } from '@mintplayer/ng-spark/files';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { firstValueFrom } from 'rxjs';
import { DrawingImportService, withImportDirectory } from '../import/drawing-import.service';
import type { RasterLimits, StreamImportProgress } from '../import/import.protocol';

/** `T,R,B` with an optional `,verify`, as `?rasters=` gives them, candidates apart by `;`; undefined when not given. */
function rasterLimitsOf(value: string | null): RasterLimits[] | undefined {
  if (value === null) return undefined;
  return value.split(';').map((candidate) => {
    const [t, r, b, verify] = candidate.split(',');
    return {
      t: Number(t),
      r: Number(r),
      b: Number(b),
      verify: verify === 'verify',
    };
  });
}

/**
 * The import's speed and memory gate (plan, Stage 1): a DWG or DXF, picked here or fetched from `?src=`, goes into a new
 * drawing through the streaming import (D33: a Web Worker reads it in slices into cells in OPFS) and an upload session
 * (D34: the parts in batches, then the commit), its phases shown as they go. The drawing is deleted afterwards unless
 * `?keep=1`; `?auto=1` starts at once when `src` is given; `?stream=1` runs the worker alone, and with
 * `?rasters=T,R,B` (`,verify` to decode some again; more candidates apart by `;`) it draws the rasters too (S16, §5.16). The
 * result, with each step's time, is on `window.__importResult` for automation.
 */
@Component({
  selector: 'app-import-bench',
  imports: [BsButtonTypeDirective, SparkProgressComponent, TranslateKeyPipe],
  template: `
    <main class="p-3">
      <div class="d-flex flex-wrap gap-2 align-items-center">
        <input type="file" accept=".dwg,.dxf" [title]="'app.labImportBenchFileTitle' | t" (change)="picked($event)" data-import-file />
        <button type="button" [color]="colors.primary" [title]="'app.labImportBenchRunTitle' | t" [disabled]="running() || !source()" (click)="run()" data-import-run>Import</button>
        <button type="button" [color]="colors.secondary" [title]="'app.labImportBenchStopTitle' | t" [disabled]="!running()" (click)="stop()" data-import-stop>Stop</button>
        <span data-import-status>{{ status() }}</span>
      </div>
      @if (progress(); as p) {
        <spark-progress class="mt-2" [progress]="p" />
      }
      @if (result(); as r) {
        <pre class="mt-2" data-import-result>{{ json(r) }}</pre>
      }
    </main>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class ImportBenchComponent {
  protected readonly colors = Color;
  protected readonly status = signal('');
  protected readonly running = signal(false);
  protected readonly result = signal<unknown>(undefined);
  protected readonly progress = signal<SparkProgress | null>(null);
  private readonly http = inject(HttpClient);
  private readonly imports = inject(DrawingImportService);
  private readonly params = inject(ActivatedRoute).snapshot.queryParamMap;
  private readonly keep = this.params.get('keep') === '1';
  private readonly rasters = rasterLimitsOf(this.params.get('rasters'));
  private abort: AbortController | null = null;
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

  protected stop(): void {
    this.abort?.abort();
  }

  protected async run(): Promise<void> {
    const source = this.source();
    if (this.running() || !source) return;
    this.running.set(true);
    this.result.set(undefined);
    this.progress.set(null);
    const abort = (this.abort = new AbortController());
    let key: string | undefined;
    try {
      this.status.set('Loading the file');
      const started = performance.now();
      // The file stays a Blob: neither the page nor the worker holds it whole.
      const file = typeof source === 'string' ? await (await fetch(source)).blob() : source;
      const loadMs = Math.round(performance.now() - started);
      let result: unknown;
      if (this.params.get('stream') === '1') {
        // S14 alone: the worker's cells in OPFS, removed afterwards.
        this.status.set(`Streaming ${(file.size / 1e6).toFixed(1)} MB into cells`);
        const at = performance.now();
        // "phase[candidate]: done of total", which the heap sampler reads to tell the phases apart.
        const onProgress = (report: StreamImportProgress) =>
          this.status.set(`${report.progress}${report.candidate !== undefined ? `[${report.candidate}]` : ''}: ${report.done} of ${report.total ?? '?'}`);
        const streamed = await withImportDirectory((directory) =>
          this.imports.stream(file, directory, false, onProgress, abort.signal, this.rasters),
        );
        result = {
          fileBytes: file.size,
          loadMs,
          ...streamed,
          workerMs: Math.round(performance.now() - at),
          userAgent: navigator.userAgent,
        };
      } else {
        // A fixed name: the file's own name stays out of the database and the result (real surveys are measured here).
        const created = await firstValueFrom(this.http.post<{ key: string; version: number }>('/api/mercator/drawings', { name: 'Lab import' }));
        key = created.key;
        this.status.set(`Importing ${(file.size / 1e6).toFixed(1)} MB`);
        const { streamed, ...steps } = await this.imports.import(key, created.version, file, {
          signal: abort.signal,
          progress: (progress) => this.progress.set(progress),
        });
        result = { fileBytes: file.size, loadMs, ...streamed, ...steps, kept: this.keep ? key : null, userAgent: navigator.userAgent };
      }
      this.result.set(result);
      (window as unknown as { __importResult?: unknown }).__importResult = result;
      this.status.set('Done');
    } catch (error) {
      const result = { ok: false, error: error instanceof Error ? error.message : String(error) };
      this.result.set(result);
      (window as unknown as { __importResult?: unknown }).__importResult = result;
      this.status.set(abort.signal.aborted ? 'Stopped' : 'Failed');
    } finally {
      if (key && !this.keep) await firstValueFrom(this.http.delete(`/api/mercator/drawings/${encodeURIComponent(key)}`)).catch(() => undefined);
      this.abort = null;
      this.running.set(false);
    }
  }

  protected json(value: unknown): string {
    return JSON.stringify(value, null, 2);
  }
}
