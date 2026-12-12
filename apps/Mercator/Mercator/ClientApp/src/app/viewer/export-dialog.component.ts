import { ChangeDetectionStrategy, Component, computed, input, model, output, signal } from '@angular/core';
import { exportVersions, type ExportFormat, type ExportOptions } from '@mintplayer/mercator-cad';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsDropdownDirective, BsDropdownItemComponent, BsDropdownMenuComponent } from '@mintplayer/ng-bootstrap/dropdown';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsRadioComponent } from '@mintplayer/ng-bootstrap/radio';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/** The export's file extension by format. */
export const EXPORT_EXTENSIONS: Record<ExportFormat, string> = { dwg: '.dwg', dxf: '.dxf', 'dxf-binary': '.dxf' };

/**
 * The Export dialog (PRD §5.43): the format (DWG, DXF, binary DXF) and the version; the default version is the one the
 * drawing came in, which the worker works out when `version` is null. While an export runs it shows its progress, and
 * Cancel stops it.
 */
@Component({
  selector: 'app-export-dialog',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsDropdownDirective,
    BsDropdownItemComponent,
    BsDropdownMenuComponent,
    BsFormComponent,
    BsGridColumnDirective,
    BsGridComponent,
    BsGridRowDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsRadioComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './export-dialog.component.html',
  styleUrl: './export-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExportDialogComponent {
  readonly open = model(false);
  /** Unsaved edits are not in the file (the export reads what is saved): the dialog says so. */
  readonly unsaved = input(false);
  /** The running export's cells read of all, or null while none runs. */
  readonly progress = input<{ done: number; total: number } | null>(null);
  /** The last export's failure, or null. */
  readonly error = input<string | null>(null);
  readonly start = output<ExportOptions>();
  readonly cancel = output<void>();

  protected readonly colors = Color;
  protected readonly formats: readonly ExportFormat[] = ['dwg', 'dxf', 'dxf-binary'];
  protected readonly formatLabels: Record<ExportFormat, string> = { dwg: 'app.exportDwg', dxf: 'app.exportDxf', 'dxf-binary': 'app.exportDxfBinary' };
  protected readonly formatTitles: Record<ExportFormat, string> = { dwg: 'app.exportDwgTitle', dxf: 'app.exportDxfTitle', 'dxf-binary': 'app.exportDxfBinaryTitle' };
  protected readonly format = signal<ExportFormat>('dwg');
  /** The chosen version, or null for the drawing's own. */
  protected readonly version = signal<number | null>(null);
  protected readonly versions = computed(() => exportVersions(this.format()));
  protected readonly versionLabel = computed(() => this.versions().find((v) => v.version === this.version())?.label ?? null);
  protected readonly running = computed(() => this.progress() !== null);

  protected choose(format: ExportFormat): void {
    this.format.set(format);
    // A version the new format cannot write falls back to the drawing's own.
    if (!exportVersions(format).some((v) => v.version === this.version())) this.version.set(null);
  }

  /** The version the dropdown chose: a number, or null for the drawing's own. */
  protected chooseVersion(value: unknown): void {
    this.version.set(typeof value === 'number' ? value : null);
  }

  protected go(): void {
    this.start.emit({ format: this.format(), version: this.version() });
  }
}
