import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { fillText } from '../../../fill-text';
import { DrawingFilesService } from '../drawing-files.service';
import type { ImageManagerAnswer, ImageUse } from '../file-dialogs';
import type { DrawingFileInfo, DrawingFileList } from '../file-types';
import { megabytesText } from '../image-prepare';
import { DrawingFileListComponent } from './drawing-file-list.component';

/**
 * The `imageManager` dialog (annotation PRD D17, D26, M8): the drawing's pictures with how often each is used, its files with their size,
 * and deleting a file. A picture can be replaced by another file: the dialog answers which and the command opens the file dialog.
 * Deleting says first that older versions of the drawing lose the file too, because the server removes it for all of them (D33).
 */
@Component({
  selector: 'app-image-manager-dialog',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsFormComponent,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsTableComponent,
    DrawingFileListComponent,
    SparkIconComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './image-manager-dialog.component.html',
  styleUrl: './image-manager-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImageManagerDialogComponent {
  private readonly service = inject(DrawingFilesService);
  private readonly lang = inject(SparkLanguageService);

  readonly open = model(false);
  readonly drawingKey = input.required<string>();
  /** `imageList(document)` of the drawing. */
  readonly images = input<readonly ImageUse[]>([]);
  /** File id to the number of underlays that show it. */
  readonly pdfUses = input<Readonly<Record<string, number>>>({});
  readonly answered = output<ImageManagerAnswer>();
  /** A file was deleted: the caller may need to drop its tiles from the renderer. */
  readonly deleted = output<DrawingFileInfo>();

  protected readonly colors = Color;
  protected readonly list = signal<DrawingFileList | null>(null);
  protected readonly asking = signal<DrawingFileInfo | null>(null);
  protected readonly working = signal(false);
  protected readonly error = signal<string | null>(null);

  /** How often each file is used: the images by the drawing's definitions, the PDFs by the caller's count. */
  protected readonly uses = computed<Readonly<Record<string, number>>>(() => {
    const uses: Record<string, number> = { ...this.pdfUses() };
    for (const image of this.images()) if (image.fileId !== null) uses[image.fileId] = (uses[image.fileId] ?? 0) + image.uses;
    return uses;
  });

  protected readonly storageText = computed(() => {
    const list = this.list();
    return list === null ? null : fillText(this.lang.t('app.imageManagerStorage'), megabytesText(list.storageBytes), megabytesText(list.maxStorageBytes));
  });

  protected readonly warning = computed(() => {
    const file = this.asking();
    if (file === null) return null;
    const used = this.uses()[file.id] ?? 0;
    const text = fillText(this.lang.t('app.imageManagerDeleteAsk'), file.name);
    return used > 0 ? `${text} ${fillText(this.lang.t('app.imageManagerDeleteUsed'), used)}` : text;
  });

  constructor() {
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.asking.set(null);
        this.error.set(null);
        void this.refresh();
      });
    });
  }

  private async refresh(): Promise<void> {
    try {
      this.list.set(await this.service.list(this.drawingKey()));
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  protected ask(file: DrawingFileInfo): void {
    this.asking.set(file);
  }

  protected async confirmDelete(): Promise<void> {
    const file = this.asking();
    if (file === null) return;
    this.working.set(true);
    this.error.set(null);
    try {
      await this.service.delete(this.drawingKey(), file.id);
      this.asking.set(null);
      this.deleted.emit(file);
      await this.refresh();
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.working.set(false);
    }
  }

  protected replace(image: ImageUse): void {
    this.close({ replace: { name: image.name } });
  }

  protected close(answer: ImageManagerAnswer = { replace: null }): void {
    if (!this.open()) return;
    this.open.set(false);
    this.answered.emit(answer);
  }
}
