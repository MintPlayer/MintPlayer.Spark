import { HttpClient } from '@angular/common/http';
import { afterNextRender, ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { firstValueFrom } from 'rxjs';
import { DrawingImportService } from '../import/drawing-import.service';

/**
 * The import's speed and memory gate (plan, Stage 1, "the import worker"): a DWG or DXF, picked here or fetched from
 * `?src=`, goes into a new drawing through the import (a Web Worker reads it and makes the gzip'd body; the page sends
 * it). The drawing is deleted afterwards unless `?keep=1`; `?auto=1` starts at once when `src` is given. The result,
 * with each stage's time and the worker's heap, is on `window.__importResult` for automation.
 */
@Component({
  selector: 'app-import-bench',
  imports: [BsButtonTypeDirective],
  template: `
    <main class="p-3">
      <div class="d-flex flex-wrap gap-2 align-items-center">
        <input type="file" accept=".dwg,.dxf" (change)="picked($event)" data-import-file />
        <button type="button" [color]="colors.primary" [disabled]="running() || !source()" (click)="run()" data-import-run>Import</button>
        <span data-import-status>{{ status() }}</span>
      </div>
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
  private readonly http = inject(HttpClient);
  private readonly imports = inject(DrawingImportService);
  private readonly params = inject(ActivatedRoute).snapshot.queryParamMap;
  private readonly keep = this.params.get('keep') === '1';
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
    if (this.params.get('stream') === '1') return this.runStreaming();
    const source = this.source();
    if (this.running() || !source) return;
    this.running.set(true);
    this.result.set(undefined);
    let key: string | undefined;
    try {
      this.status.set('Loading the file');
      let started = performance.now();
      const bytes = typeof source === 'string' ? await (await fetch(source)).arrayBuffer() : await source.arrayBuffer();
      const loadMs = Math.round(performance.now() - started);
      const fileBytes = bytes.byteLength;

      // A fixed name: the file's own name stays out of the database and the result (real surveys are measured here).
      const created = await firstValueFrom(this.http.post<{ key: string; version: number }>('/api/mercator/drawings', { name: 'Lab import' }));
      key = created.key;

      this.status.set(`Reading and encoding ${(fileBytes / 1e6).toFixed(1)} MB in the worker`);
      const prepared = await this.imports.prepare(bytes, created.version);
      this.status.set(`Uploading ${(prepared.bodyBytes / 1e6).toFixed(1)} MB`);
      started = performance.now();
      // A refusal (a quota) still leaves the worker's measurements worth reporting.
      const upload = await this.imports.upload(key, prepared.body).then(
        (version) => ({ version, uploadError: null }),
        (error: unknown) => ({ version: null, uploadError: error instanceof Error ? error.message : String(error) }),
      );
      const uploadMs = Math.round(performance.now() - started);

      const { body: _body, ...measured } = prepared;
      const result = { fileBytes, loadMs, ...measured, uploadMs, ...upload, kept: this.keep ? key : null, userAgent: navigator.userAgent };
      this.result.set(result);
      (window as unknown as { __importResult?: unknown }).__importResult = result;
      this.status.set(upload.uploadError ? 'Refused' : 'Done');
    } catch (error) {
      const result = { ok: false, error: error instanceof Error ? error.message : String(error) };
      this.result.set(result);
      (window as unknown as { __importResult?: unknown }).__importResult = result;
      this.status.set('Failed');
    } finally {
      if (key && !this.keep) await firstValueFrom(this.http.delete(`/api/mercator/drawings/${encodeURIComponent(key)}`)).catch(() => undefined);
      this.running.set(false);
    }
  }

  // S14 (`?stream=1`): the streaming import into cells in OPFS. The file stays a Blob, so neither the page nor the
  // worker holds it; the cells are removed afterwards unless `?keep=1`.
  private async runStreaming(): Promise<void> {
    const source = this.source();
    if (this.running() || !source) return;
    this.running.set(true);
    this.result.set(undefined);
    try {
      this.status.set('Loading the file');
      let started = performance.now();
      const file = typeof source === 'string' ? await (await fetch(source)).blob() : source;
      const loadMs = Math.round(performance.now() - started);
      this.status.set(`Streaming ${(file.size / 1e6).toFixed(1)} MB into cells`);
      started = performance.now();
      const streamed = await this.imports.stream(file, this.keep);
      const result = { fileBytes: file.size, loadMs, ...streamed, workerMs: Math.round(performance.now() - started), userAgent: navigator.userAgent };
      this.result.set(result);
      (window as unknown as { __importResult?: unknown }).__importResult = result;
      this.status.set('Done');
    } catch (error) {
      const result = { ok: false, error: error instanceof Error ? error.message : String(error) };
      this.result.set(result);
      (window as unknown as { __importResult?: unknown }).__importResult = result;
      this.status.set('Failed');
    } finally {
      this.running.set(false);
    }
  }

  protected json(value: unknown): string {
    return JSON.stringify(value, null, 2);
  }
}
