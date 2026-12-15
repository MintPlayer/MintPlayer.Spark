import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, input, model, output, signal, untracked, viewChild } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { SparkProgress, SparkProgressComponent } from '@mintplayer/ng-spark/files';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { fillText } from '../../../fill-text';
import { DrawingFilesService } from '../drawing-files.service';
import type { PdfFileChoice } from '../file-dialogs';
import type { DrawingFileInfo, DrawingFileList } from '../file-types';
import { megabytesText, storageAfter } from '../image-prepare';
import { pageSummary, PdfPasswordError, PREVIEW_MAX_BYTES, previewPage, summarizePdf, type PdfPageSummary, type PdfSummary } from '../pdf-preview';
import { DrawingFileListComponent } from './drawing-file-list.component';

/** The PDF a user is looking at: a file chosen on the computer, or one the drawing has. */
interface Source {
  readonly blob: Blob;
  readonly name: string;
  readonly existing: DrawingFileInfo | null;
}

/**
 * The `pdfFile` dialog (annotation PRD D26, M9): a PDF from the computer or one the drawing has, the page (with a small picture of it),
 * the scale of a plan drawn at 1:n, and the layers to show. The PDF is kept as it is. A password is asked once, and again only when it was
 * wrong. A file of more than 15 MB is a scan as a rule, and pdf.js would decode it whole for the picture, so it has none.
 */
@Component({
  selector: 'app-pdf-file-dialog',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsCheckboxComponent,
    BsFormComponent,
    BsFormControlDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    DrawingFileListComponent,
    SparkProgressComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './pdf-file-dialog.component.html',
  styleUrl: './pdf-file-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PdfFileDialogComponent {
  private readonly service = inject(DrawingFilesService);
  private readonly lang = inject(SparkLanguageService);

  readonly open = model(false);
  readonly drawingKey = input.required<string>();
  /** The handle of the underlay whose PDF is replaced. */
  readonly replacing = input<string | null>(null);
  /** The scale the field starts with (the n of 1:n). */
  readonly defaultScale = input(500);
  readonly answered = output<PdfFileChoice | null>();

  protected readonly colors = Color;
  protected readonly list = signal<DrawingFileList | null>(null);
  protected readonly pdfs = computed<readonly DrawingFileInfo[]>(() => (this.list()?.files ?? []).filter((f) => f.kind === 'pdf'));
  protected readonly source = signal<Source | null>(null);
  protected readonly summary = signal<PdfSummary | null>(null);
  protected readonly page = signal(1);
  protected readonly pageInfo = signal<PdfPageSummary | null>(null);
  protected readonly scale = signal('500');
  protected readonly off = signal<ReadonlySet<string>>(new Set());
  protected readonly password = signal('');
  protected readonly needsPassword = signal<'needed' | 'wrong' | null>(null);
  protected readonly preview = signal<ImageBitmap | null>(null);
  protected readonly previewSkipped = signal(false);
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  protected readonly progress = signal<SparkProgress | null>(null);
  protected readonly error = signal<string | null>(null);
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('previewCanvas');

  protected readonly scaleNumber = computed(() => {
    const n = Number(this.scale().replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? n : null;
  });

  protected readonly pageText = computed(() => {
    const info = this.pageInfo();
    if (info === null) return null;
    const mm = (units: number): number => Math.round(((units * info.userUnit) / 72) * 25.4);
    const size = fillText(this.lang.t('app.pdfFileSize'), mm(info.width), mm(info.height));
    return info.paper === null ? size : `${size}, ${info.paper.name}${info.paper.landscape ? ` ${this.lang.t('app.pdfFileLandscape')}` : ''}`;
  });

  protected readonly storage = computed(() => {
    const list = this.list();
    const source = this.source();
    if (list === null || source === null || source.existing !== null) return null;
    const after = storageAfter(list.storageBytes, list.maxStorageBytes, source.blob.size);
    return { ...after, text: fillText(this.lang.t('app.pdfFileStorage'), megabytesText(source.blob.size), megabytesText(after.after), megabytesText(after.max)) };
  });

  private abort: AbortController | null = null;

  constructor() {
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.reset();
        void this.refresh();
      });
    });
    // The small picture is drawn when both the bitmap and the canvas are there.
    effect(() => {
      const bitmap = this.preview();
      const canvas = this.canvas()?.nativeElement;
      if (bitmap === null || canvas === undefined) return;
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
    });
  }

  private reset(): void {
    this.closeSummary();
    this.source.set(null);
    this.error.set(null);
    this.progress.set(null);
    this.needsPassword.set(null);
    this.password.set('');
    this.scale.set(String(this.defaultScale()));
  }

  private closeSummary(): void {
    const old = this.summary();
    this.summary.set(null);
    this.pageInfo.set(null);
    this.preview.set(null);
    this.off.set(new Set());
    this.page.set(1);
    if (old !== null) void old.file.destroy();
  }

  private async refresh(): Promise<void> {
    try {
      this.list.set(await this.service.list(this.drawingKey()));
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  protected async pick(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (file === undefined) return;
    await this.look({ blob: file, name: file.name, existing: null });
  }

  protected async useExisting(file: DrawingFileInfo): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      await this.look({ blob: await this.service.download(this.drawingKey(), file.id), name: file.name, existing: file });
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.loading.set(false);
    }
  }

  /** Opens the PDF for its pages and layers; a password it needs is asked for. */
  private async look(source: Source): Promise<void> {
    this.closeSummary();
    this.source.set(source);
    this.error.set(null);
    this.needsPassword.set(null);
    await this.openSource(source, undefined);
  }

  protected async tryPassword(): Promise<void> {
    const source = this.source();
    if (source !== null) await this.openSource(source, this.password());
  }

  private async openSource(source: Source, password: string | undefined): Promise<void> {
    this.loading.set(true);
    try {
      const summary = await summarizePdf(source.blob, password);
      this.summary.set(summary);
      this.needsPassword.set(null);
      this.pageInfo.set(summary.first);
      await this.showPreview(summary, 1);
    } catch (error) {
      if (error instanceof PdfPasswordError) this.needsPassword.set(error.reason);
      else this.error.set(this.lang.t('app.pdfFileUnreadable'));
    } finally {
      this.loading.set(false);
    }
  }

  private async showPreview(summary: PdfSummary, page: number): Promise<void> {
    const source = this.source();
    if (source !== null && source.blob.size > PREVIEW_MAX_BYTES) {
      this.previewSkipped.set(true);
      this.preview.set(null);
      return;
    }
    this.previewSkipped.set(false);
    this.preview.set(await previewPage(summary.file, page));
  }

  protected async goToPage(value: string): Promise<void> {
    const summary = this.summary();
    if (summary === null) return;
    const n = Math.min(summary.pageCount, Math.max(1, Math.round(Number(value)) || 1));
    this.page.set(n);
    this.pageInfo.set(await pageSummary(summary.file, n));
    await this.showPreview(summary, n);
  }

  protected toggleLayer(name: string, shown: boolean): void {
    const next = new Set(this.off());
    if (shown) next.delete(name);
    else next.add(name);
    this.off.set(next);
  }

  protected async add(): Promise<void> {
    const source = this.source();
    const summary = this.summary();
    const info = this.pageInfo();
    if (source === null || summary === null || info === null || this.busy()) return;
    const abort = new AbortController();
    this.abort = abort;
    this.busy.set(true);
    this.error.set(null);
    try {
      let stored = source.existing;
      if (stored === null) {
        const progress = new SparkProgress([{ key: 'upload', label: this.lang.t('app.pdfFileUploading'), unit: 'bytes' }]);
        this.progress.set(progress);
        progress.start('upload', source.blob.size);
        stored = await this.service.upload(this.drawingKey(), source.blob, source.name, {
          signal: abort.signal,
          onProgress: (done, total) => progress.report('upload', done, total),
        });
        progress.finish('upload');
        // The file is stored now: a retry after a later failure uses it instead of sending it again.
        this.source.set({ ...source, existing: stored });
      }
      this.finish({
        id: stored.id,
        name: stored.name,
        page: info.page,
        pageWidth: info.width,
        pageHeight: info.height,
        userUnit: info.userUnit,
        scale: this.scaleNumber(),
        layersOff: [...this.off()],
      });
    } catch (error) {
      this.progress.set(null);
      if (!(error instanceof DOMException && error.name === 'AbortError')) this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.busy.set(false);
      this.abort = null;
    }
  }

  protected cancel(): void {
    if (this.busy()) this.abort?.abort();
    else this.finish(null);
  }

  protected closeRequested(open: boolean): void {
    if (!open) this.cancel();
  }

  private finish(answer: PdfFileChoice | null): void {
    if (!this.open()) return;
    this.open.set(false);
    this.closeSummary();
    this.answered.emit(answer);
  }
}
