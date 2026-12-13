import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { crsName } from '@mintplayer/mercator-core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { SparkProgressComponent, type SparkProgress } from '@mintplayer/ng-spark/files';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import { DrawingImportService } from '../../import/drawing-import.service';
import type { ConversionReport } from '../../import/import.protocol';
import { shapeName } from '../shape-names';
import { fill, otherSystem } from './crs-texts';

/** Writes the saved drawing into a directory for the conversion to read, and answers its version. */
export type StoreDrawing = (directory: string, progress: (done: number, total: number) => void) => Promise<number>;

/** Where the window stands: it asks, it converts, it shows what that did, or it puts the result in the old drawing's place. */
type Step = 'ask' | 'converting' | 'review' | 'replacing';

/**
 * "Convert coordinates" (surveying PRD D25, D26): moves the whole drawing to the other Belgian system, point by point through
 * NGI's grid. It first converts everything beside the drawing and shows the largest difference and what can't go along. Only then,
 * when the user says so, it takes a snapshot of the drawing as it was and puts the converted one in its place, in one step.
 */
@Component({
  selector: 'app-convert-crs-dialog',
  imports: [BsAlertComponent, BsButtonTypeDirective, BsFormComponent, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, SparkProgressComponent, TranslateKeyPipe],
  templateUrl: './convert-crs-dialog.component.html',
  styleUrl: './crs-dialogs.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConvertCrsDialogComponent {
  private readonly http = inject(HttpClient);
  private readonly lang = inject(SparkLanguageService);
  private readonly imports = inject(DrawingImportService);

  readonly open = model(false);
  /** The drawing's key. */
  readonly key = input.required<string>();
  /** This tab's name: the server refuses a snapshot while another tab holds the editing lease (D4). */
  readonly origin = input.required<string>();
  readonly crs = input.required<string>();
  readonly metresPerUnit = input(1);
  readonly liesIn = input<string | null | undefined>(undefined);
  /** Saves what waits: the stored drawing is what is converted. False when that doesn't get through. */
  readonly saved = input.required<() => Promise<boolean>>();
  readonly store = input.required<StoreDrawing>();
  /** The converted drawing is in its place. */
  readonly converted = output<void>();

  protected readonly colors = Color;
  protected readonly step = signal<Step>('ask');
  protected readonly progress = signal<SparkProgress | null>(null);
  protected readonly report = signal<ConversionReport | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly to = computed(() => otherSystem(this.crs()));
  protected readonly lead = computed(() => {
    const to = this.to();
    return to === null ? fill(this.lang, 'app.convertUnknown', this.crs()) : fill(this.lang, 'app.convertLead', crsName(this.crs()), crsName(to));
  });
  /** The shapes don't lie where the drawing says: converting them would move them from a wrong place to another. */
  protected readonly doubt = computed(() => {
    const lies = this.liesIn();
    if (lies === undefined || this.to() === null || lies === this.crs()) return null;
    return lies === null ? fill(this.lang, 'app.crsLiesNowhere', crsName(this.crs())) : fill(this.lang, 'app.crsLiesElsewhere', crsName(lies), crsName(this.crs()));
  });
  /** What the conversion did, a line each. */
  protected readonly lines = computed(() => {
    const report = this.report();
    if (report === null) return [];
    const lines = [fill(this.lang, 'app.convertDone', report.converted)];
    if (report.largest !== null) {
      const millimetres = report.largest.deviation * this.metresPerUnit() * 1000;
      lines.push(millimetres < 0.05 ? this.lang.t('app.convertExact') : fill(this.lang, 'app.convertLargest', millimetres.toFixed(1), shapeName(this.lang, report.largest.typeName)));
    }
    return lines;
  });
  protected readonly outside = computed(() => {
    const count = this.report()?.outside ?? 0;
    return count === 0 ? null : fill(this.lang, count === 1 ? 'app.convertOutsideOne' : 'app.convertOutside', count);
  });
  protected readonly refused = computed(() => {
    const refused = this.report()?.refused ?? [];
    return refused.length === 0 ? null : fill(this.lang, 'app.convertRefused', refused.map(({ typeName, count }) => `${count} × ${shapeName(this.lang, typeName)}`).join(', '));
  });

  private running: AbortController | null = null;
  private answer: { accept(): void; stop(): void } | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.stop());
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.step.set('ask');
        this.progress.set(null);
        this.report.set(null);
        this.error.set(null);
      });
    });
  }

  protected async start(): Promise<void> {
    const to = this.to();
    if (to === null || this.running !== null) return;
    const running = (this.running = new AbortController());
    this.step.set('converting');
    this.error.set(null);
    this.report.set(null);
    try {
      if (!(await this.saved()())) throw new Error(this.lang.t('app.convertUnsaved'));
      await this.imports.convert(this.key(), {
        job: { from: this.crs(), to, metresPerUnit: this.metresPerUnit() },
        signal: running.signal,
        progress: (progress) => this.progress.set(progress),
        store: this.store(),
        review: (report) => this.review(report, to, running.signal),
      });
      this.open.set(false);
      this.converted.emit();
    } catch (error) {
      // A window that was closed has nothing to say.
      if (!running.signal.aborted) this.error.set(error instanceof Error ? error.message : String(error));
      this.step.set('ask');
      this.progress.set(null);
    } finally {
      this.running = null;
      this.answer = null;
    }
  }

  /** Shows what the conversion did, and waits for the user; then the way back is kept, before anything is replaced. */
  private async review(report: ConversionReport, to: string, signal: AbortSignal): Promise<void> {
    if (report.model > 0 && report.outside === report.model) throw new Error(fill(this.lang, 'app.convertNowhere', crsName(this.crs())));
    this.report.set(report);
    this.step.set('review');
    await new Promise<void>((resolve, reject) => {
      this.answer = { accept: resolve, stop: () => reject(new DOMException('The conversion was stopped.', 'AbortError')) };
      signal.addEventListener('abort', () => this.answer?.stop(), { once: true });
    });
    this.step.set('replacing');
    const name = fill(this.lang, 'app.convertSnapshot', crsName(to));
    try {
      await firstValueFrom(this.http.post(`/api/mercator/drawings/${encodeURIComponent(this.key())}/snapshots`, { name, origin: this.origin() }));
    } catch (error) {
      const code = error instanceof HttpErrorResponse ? (error.error as { code?: string } | null)?.code : undefined;
      throw new Error(this.lang.t(code === 'quota.snapshots' ? 'app.snapshotsErrorCap' : code === 'quota.storage' ? 'app.snapshotsErrorStorage' : code === 'lease' ? 'app.snapshotsErrorLease' : 'app.convertNoSnapshot'));
    }
  }

  protected accept(): void {
    this.answer?.accept();
  }

  /** Closing the window stops what runs; the drawing stays as it is until the last step. */
  protected close(): void {
    this.stop();
    this.open.set(false);
  }

  private stop(): void {
    this.running?.abort();
  }
}
