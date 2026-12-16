import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsProgressBarComponent } from '@mintplayer/ng-bootstrap/progress-bar';
import { BsRadioComponent } from '@mintplayer/ng-bootstrap/radio';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { AccountAssetsService } from '../files/account-assets.service';
import { ImageExportPanelComponent } from '../images/image-export-panel.component';
import type { ImageExportController } from '../images/image-export.controller';
import { PenTableEditorComponent } from './pen-table-editor.component';
import { fill, noteLines } from './plot-notes';
import type { PlotController } from './plot-controller';
import {
  isoNameOf,
  NAMED_PEN,
  PAPER_NAMES,
  PNG_DPIS,
  type Orientation,
  type PaperName,
  type PlotSettings,
  type PlotProblem,
} from './plot-settings';
import type { Box, PlotColorMode, PlotFormat, PlotSheetInfo } from './plot-types';

/**
 * The plot dialog (annotation PRD D12 to D16, M7, M13): what to plot (the open sheet, some, all, or model space by window, extents or
 * the screen), the format, the pen table, the file name, and a preview made by the same code as the plot. The state and the talk with
 * the worker are the controller's (`plot-controller.ts`); this is only the form. Its last choices are kept per drawing.
 */
@Component({
  selector: 'app-plot-dialog',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsCheckboxComponent,
    BsFormComponent,
    BsFormControlDirective,
    BsGridColumnDirective,
    BsGridComponent,
    BsGridRowDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsProgressBarComponent,
    BsRadioComponent,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    ImageExportPanelComponent,
    PenTableEditorComponent,
    RouterLink,
    TranslateKeyPipe,
  ],
  templateUrl: './plot-dialog.component.html',
  styleUrl: './plot-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlotDialogComponent {
  private readonly lang = inject(SparkLanguageService);
  private readonly assets = inject(AccountAssetsService);

  readonly open = input.required<boolean>();
  readonly controller = input.required<PlotController>();
  /** The drawing has edits that are not saved: the plot shows what is on the screen, and the dialog says so. */
  readonly unsaved = input(false);
  /** The viewer lets the user drag a window in model space; the dialog asks for it and the page gives the box back to the controller. */
  readonly pickWindow = output<void>();
  /** The user asked for the check of the plan (D12) before plotting. */
  readonly checkAsked = output<void>();
  /** The image export (#850 M8): given by the viewer beside the plot's controller. Without it the dialog is the plot alone. */
  readonly images = input<ImageExportController | null>(null);
  /** What the dialog does: plots a sheet, or exports the drawing's image zones as icons, cursors and images. */
  protected readonly mode = signal<'plot' | 'images'>('plot');
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly papers = PAPER_NAMES;
  protected readonly dpis = PNG_DPIS;
  protected readonly namedPen = NAMED_PEN;
  protected readonly penEditorOpen = signal(false);
  protected readonly addingPen = signal(false);
  protected readonly addPenError = signal<string | null>(null);
  /** The scale offered as 1:n for a model plot; any other number can be typed. */
  protected readonly scaleChoices: readonly number[] = [50, 100, 200, 250, 500, 1000, 2000, 5000];

  protected readonly noteTexts = computed(() => {
    const notes = this.controller().notes();
    return notes === null ? [] : noteLines(notes).map((line) => ({ severity: line.severity, text: fill(this.lang.t(line.key), line.params) }));
  });

  /** The failure's sentence: the reason's own text, else the library's message. */
  protected readonly failureText = computed(() => {
    const run = this.controller().run();
    const preview = this.controller().preview();
    const failed = run.state === 'failed' ? run : preview.state === 'failed' ? preview : null;
    if (failed === null || failed.reason === null) return null;
    const keys = { tooLarge: 'app.plotFailTooLarge', noPaper: 'app.plotFailNoPaper', noSheet: 'app.plotFailNoSheet', penTable: 'app.plotFailPenTable', other: 'app.plotFailOther' } as const;
    const text = this.lang.t(keys[failed.reason]);
    return failed.reason === 'other' && failed.message ? `${text} ${failed.message}` : text;
  });

  protected readonly selectedPenName = computed(() => {
    const c = this.controller();
    return c.chosenEntry()?.name ?? c.namedPenTable();
  });

  constructor() {
    effect(() => {
      const open = this.open();
      untracked(() => (open ? this.controller().open() : this.controller().close()));
    });
  }

  // ------------------------------------------------------------------------------------------------ the choices

  protected set(patch: Partial<PlotSettings>): void {
    this.controller().update(patch);
  }

  protected setFormat(format: PlotFormat): void {
    this.set({ format });
  }

  protected setColor(color: PlotColorMode): void {
    this.set({ color });
  }

  protected setPaper(paper: unknown): void {
    if (PAPER_NAMES.includes(paper as PaperName)) this.set({ paper: paper as PaperName });
  }

  protected setOrientation(orientation: Orientation): void {
    this.set({ orientation });
  }

  protected setDpi(dpi: unknown): void {
    if (typeof dpi === 'number') this.set({ dpi });
  }

  protected setPen(id: unknown): void {
    this.set({ penId: typeof id === 'string' ? id : '' });
  }

  protected setNumber(key: 'denominator' | 'marginMm', event: Event): void {
    const value = Number.parseFloat(String((event.target as HTMLInputElement).value).replace(',', '.'));
    if (Number.isFinite(value)) this.set({ [key]: value });
  }

  protected setWindowCorner(index: 0 | 1 | 2 | 3, event: Event): void {
    const value = Number.parseFloat(String((event.target as HTMLInputElement).value).replace(',', '.'));
    if (!Number.isFinite(value)) return;
    const box: [number, number, number, number] = [...(this.controller().windowBox() ?? [0, 0, 0, 0])] as [number, number, number, number];
    box[index] = value;
    this.controller().setWindowBox(box as Box);
  }

  protected setStem(event: Event): void {
    this.controller().fileStem.set((event.target as HTMLInputElement).value);
  }

  protected isoLabel(sheet: Pick<PlotSheetInfo, 'widthMm' | 'heightMm'>): string {
    const iso = isoNameOf(sheet.widthMm, sheet.heightMm);
    const size = `${sheet.widthMm} × ${sheet.heightMm} mm`;
    return iso === null ? size : `${iso.paper} ${this.lang.t(iso.orientation === 'landscape' ? 'app.plotLandscape' : 'app.plotPortrait')} (${size})`;
  }

  protected problemText(problem: PlotProblem): string {
    return this.lang.t(`app.plotProblem_${problem}`);
  }

  protected pngText(report: ReturnType<PlotController['pngReports']>[number]): string {
    const r = report.report;
    if (r.ok) return fill(this.lang.t('app.plotPngSize'), [String(r.widthPx), String(r.heightPx), String(r.megapixels)]);
    const key = r.reason === 'width' ? 'app.plotPngTooWide' : r.reason === 'height' ? 'app.plotPngTooTall' : 'app.plotPngEmpty';
    const base = fill(this.lang.t(key), [String(r.widthPx), String(r.heightPx), String(r.limit)]);
    return report.highest > 0 ? `${base} ${fill(this.lang.t('app.plotPngTryDpi'), [String(report.highest)])}` : base;
  }

  protected readonly decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

  protected percent(fraction: number): number {
    return Math.round(fraction * 100);
  }

  protected phaseText(phase: string): string {
    const known = ['fonts', 'images', 'viewports', 'paper', 'model', 'writing'];
    return this.lang.t(`app.plotPhase_${known.includes(phase) ? phase : 'paper'}`);
  }

  // ------------------------------------------------------------------------------------------------ the preview

  /** The keys that turn the pages of the preview. */
  protected onPreviewKey(event: KeyboardEvent): void {
    const c = this.controller();
    const count = c.pages().length;
    const turn: Record<string, number> = { ArrowRight: 1, PageDown: 1, ArrowDown: 1, ArrowLeft: -1, PageUp: -1, ArrowUp: -1, Home: -count, End: count };
    const by = turn[event.key];
    if (by === undefined) return;
    event.preventDefault();
    c.turnPage(by);
  }

  /** A click on the right half of the picture turns to the next page, on the left half to the one before. */
  protected onPreviewClick(event: MouseEvent): void {
    const target = event.currentTarget as HTMLElement;
    const box = target.getBoundingClientRect();
    this.controller().turnPage(event.clientX < box.left + box.width / 2 ? -1 : 1);
  }

  // ------------------------------------------------------------------------------------------------ the pen table

  /** The user gives the file of the table the drawing names but the account lacks. */
  protected async addPenTable(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file === undefined) return;
    this.addingPen.set(true);
    this.addPenError.set(null);
    try {
      await this.assets.upload(file, file.name);
      await this.controller().refreshPenTables();
    } catch (error) {
      this.addPenError.set(this.assets.say(error));
    } finally {
      this.addingPen.set(false);
    }
  }

  /** The editor saved a table: the list is read again, and the plot uses it when it is the one chosen. */
  protected async onPenSaved(): Promise<void> {
    await this.controller().refreshPenTables();
  }
}
