import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { SparkProgress, SparkProgressComponent } from '@mintplayer/ng-spark/files';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { fillText } from '../../../fill-text';
import { DrawingFilesService } from '../drawing-files.service';
import type { ImageFileAnswer } from '../file-dialogs';
import type { DrawingFileInfo, DrawingFileList } from '../file-types';
import { inspectImage, isWorldFileName, megabytesText, pictureToUpload, readGeoTiffTags, storageAfter, type InspectedImage } from '../image-prepare';
import { DrawingFileListComponent } from './drawing-file-list.component';

/** What the picker offers; a world file may be chosen with its picture. */
const ACCEPT = '.png,.jpg,.jpeg,.tif,.tiff,.bmp,.gif,.webp,.tfw,.jgw,.pgw,.bpw,.gfw,.wpw,.wld,.tifw,.jpgw,.jpegw,.pngw,.bmpw,.gifw,.webpw';

/**
 * The `imageFile` dialog (annotation PRD D17, D25, M8): adds a picture to the drawing, or takes one the drawing has. Before anything is
 * sent it says the size in pixels and megabytes and what it will take of the account's storage; a BMP or an uncompressed TIFF is written as
 * PNG without loss and everything else goes as it is. A world file chosen with the picture, or a GeoTIFF's tags, come back with the answer, so
 * the command can place it. While it works, Cancel stops it; after a failure the same button adds it again.
 */
@Component({
  selector: 'app-image-file-dialog',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsFormComponent,
    BsFormControlDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    DrawingFileListComponent,
    SparkProgressComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './image-file-dialog.component.html',
  styleUrl: './image-file-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImageFileDialogComponent {
  private readonly service = inject(DrawingFilesService);
  private readonly lang = inject(SparkLanguageService);

  readonly open = model(false);
  readonly drawingKey = input.required<string>();
  /** The handle of the image whose file is replaced, when the command is a replacement. */
  readonly replacing = input<string | null>(null);
  /** Once, with what the command needs, or null when the user gave up. */
  readonly answered = output<ImageFileAnswer | null>();

  protected readonly colors = Color;
  protected readonly accept = ACCEPT;
  protected readonly list = signal<DrawingFileList | null>(null);
  protected readonly pictures = computed<readonly DrawingFileInfo[]>(() => (this.list()?.files ?? []).filter((f) => f.kind === 'image'));
  protected readonly inspected = signal<InspectedImage | null>(null);
  protected readonly problem = signal<string | null>(null);
  protected readonly progress = signal<SparkProgress | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly storage = computed(() => {
    const list = this.list();
    const image = this.inspected();
    if (list === null || image === null) return null;
    // A converted picture takes at most what it was; the real size is known after it is written.
    const after = storageAfter(list.storageBytes, list.maxStorageBytes, image.bytes);
    return { ...after, text: fillText(this.lang.t('app.imageFileStorage'), megabytesText(after.after), megabytesText(after.max)) };
  });

  protected readonly facts = computed(() => {
    const image = this.inspected();
    if (image === null) return null;
    return {
      size: fillText(this.lang.t('app.imageFileSize'), image.header.width, image.header.height, image.megapixels, megabytesText(image.bytes)),
      cut: this.lang.t(image.cutBy === 'browser' ? 'app.imageFileCutBrowser' : 'app.imageFileCutServer'),
      convert: image.willConvert ? this.lang.t('app.imageFileConvert') : null,
      place: image.geoTiff !== null ? this.lang.t('app.imageFilePlaceGeoTiff') : image.worldFile !== null ? fillText(this.lang.t('app.imageFilePlaceWorld'), image.worldFile.name) : null,
      warnings: image.warnings.map((w) => this.lang.t(`app.imageFileWarning_${w}`)),
    };
  });

  private abort: AbortController | null = null;

  constructor() {
    // Each time it opens it starts clean and reads the drawing's files.
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.inspected.set(null);
        this.problem.set(null);
        this.error.set(null);
        this.progress.set(null);
        void this.refresh();
      });
    });
  }

  private async refresh(): Promise<void> {
    try {
      this.list.set(await this.service.list(this.drawingKey()));
    } catch (error) {
      this.list.set(null);
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  protected async pick(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const chosen = [...(input.files ?? [])];
    this.inspected.set(null);
    this.problem.set(null);
    this.error.set(null);
    const picture = chosen.find((f) => !isWorldFileName(f.name)) ?? null;
    if (picture === null) return;
    const result = await inspectImage(picture, chosen.filter((f) => f !== picture));
    if (result.ok) this.inspected.set(result.image);
    else this.problem.set(this.lang.t(result.reason === 'notPicture' ? 'app.imageFileNotPicture' : 'app.imageFileUnreadable'));
  }

  protected async add(): Promise<void> {
    const image = this.inspected();
    if (image === null || !image.acceptable || this.busy()) return;
    const abort = new AbortController();
    this.abort = abort;
    this.busy.set(true);
    this.error.set(null);
    const phases = [
      ...(image.willConvert ? [{ key: 'convert', label: this.lang.t('app.imageFileConverting'), unit: 'none' as const }] : []),
      { key: 'upload', label: this.lang.t('app.imageFileUploading'), unit: 'bytes' as const },
    ];
    const progress = new SparkProgress(phases);
    this.progress.set(progress);
    try {
      let upload = { blob: image.file as Blob, name: image.file.name };
      if (image.willConvert) {
        progress.start('convert');
        upload = await pictureToUpload(image);
        progress.finish('convert');
      }
      abort.signal.throwIfAborted();
      progress.start('upload', upload.blob.size);
      const stored = await this.service.upload(this.drawingKey(), upload.blob, upload.name, {
        signal: abort.signal,
        onProgress: (done, total) => progress.report('upload', done, total),
      });
      progress.finish('upload');
      this.finish({
        file: { id: stored.id, name: stored.name, pixelsWide: stored.width, pixelsHigh: stored.height },
        worldFile: image.worldFile?.text ?? null,
        geoTiff: image.geoTiff,
      });
    } catch (error) {
      progress.fail();
      if (error instanceof DOMException && error.name === 'AbortError') this.progress.set(null);
      else this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.busy.set(false);
      this.abort = null;
    }
  }

  /** A picture the drawing has already: no upload; a GeoTIFF's tags are read from it again. */
  protected async useExisting(file: DrawingFileInfo): Promise<void> {
    this.error.set(null);
    let geoTiff = null;
    if (/\.tiff?$/i.test(file.name)) {
      this.busy.set(true);
      try {
        geoTiff = await readGeoTiffTags(await this.service.download(this.drawingKey(), file.id));
      } catch (error) {
        this.error.set(error instanceof Error ? error.message : String(error));
        this.busy.set(false);
        return;
      }
      this.busy.set(false);
    }
    this.finish({ file: { id: file.id, name: file.name, pixelsWide: file.width, pixelsHigh: file.height }, worldFile: null, geoTiff });
  }

  protected cancel(): void {
    if (this.busy()) this.abort?.abort();
    else this.finish(null);
  }

  /** The window's own close (Escape, the backdrop) is a cancel; while it works only Cancel stops it. */
  protected closeRequested(open: boolean): void {
    if (!open) this.cancel();
  }

  private finish(answer: ImageFileAnswer | null): void {
    // The window reports its closing after an answer too: the answer counts once.
    if (!this.open()) return;
    this.open.set(false);
    this.answered.emit(answer);
  }
}
