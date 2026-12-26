import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsProgressBarComponent } from '@mintplayer/ng-bootstrap/progress-bar';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { fill } from '../plot/plot-notes';
import { ImageExportController } from './image-export.controller';
import { previewSizeOf, type ExportProblem } from './image-export-plan';
import { IMAGE_EXPORT_FORMATS, IMAGE_PRESETS, isAnimatedFormat, isCursorFormat, isSizedFormat, isSquareFormat, maxSizeOf, missingRows, type ImageExportFormat, type ImageExportRow, type ImagePreset, type ImageSource, type RowImageFormat } from './image-setup';

/** What a row is made from, as the value of its choice in the list. */
const sourceValue = ({ kind, id }: ImageSource): string => `${kind}/${id}`;

/**
 * The image export section of the plot dialog (docs/mercator_image_icon_export_PRD.md D3, D7, D11, D12, D18, D19): named exports with their format,
 * rows and presets, the clip of an animated one, a cursor's hot spot, the preview of every row at 100 % on light and on dark, and the files
 * it made. The state and the talk with the worker are the controller's; the changes go through the drawing's image setup.
 */
@Component({
  selector: 'app-image-export-panel',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsCheckboxComponent,
    // The name, size and fps fields take Bootstrap's look inside the plot dialog's <bs-form> (form-controls.spec).
    BsFormControlDirective,
    BsGridColumnDirective,
    BsGridComponent,
    BsGridRowDirective,
    BsProgressBarComponent,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    SparkIconComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './image-export-panel.component.html',
  styleUrl: './image-export-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImageExportPanelComponent {
  private readonly lang = inject(SparkLanguageService);

  readonly controller = input.required<ImageExportController>();

  constructor() {
    // The panel is on screen only while the dialog shows the image export: it opens the controller (clips, preview) and closes it with it.
    effect(() => {
      const c = this.controller();
      untracked(() => c.open());
    });
    // A change to the exports, the zones or the cameras (here, an undo, a frame on Model) makes the preview again.
    effect(() => {
      const c = this.controller();
      c.exports();
      c.zones();
      c.cameras();
      untracked(() => c.schedulePreview());
    });
    inject(DestroyRef).onDestroy(() => this.controller().close());
  }

  protected readonly colors = Color;
  protected readonly presets = IMAGE_PRESETS;
  protected readonly rowFormats: readonly RowImageFormat[] = ['bmp', 'png'];
  /** The format a new export starts as. */
  protected readonly newFormat = signal<ImageExportFormat>('ico');
  protected readonly copied = signal(false);

  protected readonly decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

  /** The presets that fit the format of the export being edited. */
  protected readonly fittingPresets = computed<ImagePreset[]>(() => {
    const exp = this.controller().selected();
    if (exp === null) return [];
    return IMAGE_PRESETS.filter((preset) => preset.format === exp.format || (exp.format === 'ani' && preset.format === 'cur'));
  });

  protected isSized = isSizedFormat;
  protected isSquare = isSquareFormat;
  protected previewSize = previewSizeOf;
  protected valueOf = sourceValue;
  protected isAnimated = isAnimatedFormat;
  protected isCursor = isCursorFormat;
  protected maxSize = maxSizeOf;

  /** The animated formats are offered only when the drawing has a clip to play (the still SVG and WebP are always there). */
  protected formatDisabled(format: ImageExportFormat): boolean {
    return (format === 'ani' || format === 'gif' || format === 'apng') && !this.controller().clipsAvailable();
  }

  protected problemText(problem: ExportProblem): string {
    return this.lang.t(`app.imgProblem_${problem}`);
  }

  protected failureText(): string | null {
    const run = this.controller().run();
    const preview = this.controller().preview();
    const failed = run.state === 'failed' ? run : preview.state === 'failed' ? preview : null;
    if (failed === null || failed.reason === null) return null;
    const text = this.lang.t(`app.imgFail_${failed.reason}`);
    return failed.reason === 'other' && failed.message ? `${text} ${failed.message}` : text;
  }

  protected errorText(): string | null {
    const error = this.controller().error();
    if (error === null) return null;
    if (error === 'outside') return this.lang.t('app.imgErrOutside');
    if (error === 'permission') return this.lang.t('app.imgErrPermission');
    return error;
  }

  protected isMissing(row: ImageExportRow): boolean {
    return missingRows({ rows: [row] }, { zones: this.controller().zones(), cameras: this.controller().cameras(), views: this.controller().views() }).length > 0;
  }

  protected canCreate(format: ImageExportFormat): boolean {
    return this.controller().firstSource(format) !== null && !this.formatDisabled(format);
  }

  protected percent(fraction: number): number {
    return Math.round(fraction * 100);
  }

  protected hotspotText(): string {
    const exp = this.controller().selected();
    const h = exp?.hotspot ?? { x: 0, y: 0 };
    return fill(this.lang.t('app.imgHotspotValue'), [this.decimal.format(h.x * 100), this.decimal.format(h.y * 100)]);
  }

  protected folderText(): string {
    return fill(this.lang.t('app.imgSavedInFolder'), [this.controller().result()?.folder ?? this.controller().folderName() ?? '']);
  }

  protected saveFolderText(): string {
    const name = this.controller().folderName();
    return name === null ? this.lang.t('app.imgSaveFolder') : fill(this.lang.t('app.imgSaveFolderAgain'), [name]);
  }

  // ------------------------------------------------------------------------------------------------ the form

  protected onName(event: Event): void {
    this.controller().rename((event.target as HTMLInputElement).value);
  }

  protected onSize(index: number, row: ImageExportRow, side: 'both' | 'width' | 'height', event: Event): void {
    const pixels = Number.parseInt((event.target as HTMLInputElement).value, 10);
    if (side === 'both') this.controller().setRowSize(index, pixels);
    else this.controller().setRowSize(index, side === 'width' ? pixels : row.width, side === 'height' ? pixels : row.height);
  }

  protected onFps(event: Event): void {
    const value = Number.parseFloat((event.target as HTMLInputElement).value.replace(',', '.'));
    this.controller().setFps(Number.isFinite(value) && value > 0 ? value : null);
  }

  protected onMatte(event: Event): void {
    this.controller().setMatte((event.target as HTMLInputElement).value);
  }

  protected setSelected(id: unknown): void {
    if (typeof id === 'string') this.controller().select(id);
  }

  protected setNewFormat(format: unknown): void {
    if (IMAGE_EXPORT_FORMATS.includes(format as ImageExportFormat)) this.newFormat.set(format as ImageExportFormat);
  }

  protected setFormat(format: unknown): void {
    if (IMAGE_EXPORT_FORMATS.includes(format as ImageExportFormat)) this.controller().setFormat(format as ImageExportFormat);
  }

  protected setClip(clip: unknown): void {
    this.controller().setClip(typeof clip === 'string' && clip !== '' ? clip : null);
  }

  protected setRowSource(index: number, value: unknown): void {
    const c = this.controller();
    const sources = [...c.zones().map(({ id }): ImageSource => ({ kind: 'zone', id })), ...c.cameras().map(({ id }): ImageSource => ({ kind: 'camera', id })), ...c.views().map(({ id }): ImageSource => ({ kind: 'view', id }))];
    const source = sources.find((one) => sourceValue(one) === value);
    if (source !== undefined) c.setRowSource(index, source);
  }

  protected setRowFormat(index: number, format: unknown): void {
    if (format === 'bmp' || format === 'png') this.controller().setRowFormat(index, format);
  }

  protected applyPreset(preset: ImagePreset): void {
    const source = this.controller().selected()?.rows[0]?.source ?? this.controller().firstSource(preset.format);
    if (source !== null) this.controller().applyPreset(preset, source);
  }

  /** The frame of a row's preview that is showing. */
  protected frameUrl(urls: readonly string[]): string | null {
    return urls.length === 0 ? null : urls[this.controller().frame() % urls.length];
  }

  protected async copySnippet(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      // The text is on the screen to select.
    }
  }
}
