import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { defaultDimStyle, type CoordinateColumn } from '@mintplayer/mercator-annotate';
import type { CoordinateDialogAnswer } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { coordinateCells, COLUMN_HEADERS } from './annot-samples';
import { answerOf, chosenColumns, moveColumn, previewOptions, setColumn, startForm, type CoordinateDialogData, type CoordinateForm } from './coordinate-form';
import { parseNumber } from './dim-fields';

/** How many rows the preview shows. */
const PREVIEW_ROWS = 5;

/**
 * COORDTABLE's form (annotation PRD D8, M11), and the first half of COORDCSV's: which columns, in what order, how many decimals, the
 * decimal sign, the order of the rows, the title and the text height; and a preview of the first rows as the table will write them.
 * For a CSV file (`data.csv`) the title and the height are left out, and the separator that follows the decimal sign is said.
 */
@Component({
  selector: 'app-coordinate-table-dialog',
  imports: [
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
    BsSelectComponent,
    BsSelectOption,
    BsTableComponent,
    FormsModule,
    TranslateKeyPipe,
  ],
  templateUrl: './coordinate-table-dialog.component.html',
  styleUrl: './coordinate-table-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CoordinateTableDialogComponent {
  readonly open = input.required<boolean>();
  readonly data = input<CoordinateDialogData | undefined>(undefined);
  readonly submitted = output<CoordinateDialogAnswer>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly form = signal<CoordinateForm | null>(null);
  protected readonly invalid = signal<ReadonlySet<'decimalsXy' | 'decimalsZ' | 'height'>>(new Set());

  protected readonly columns = computed(() => this.form()?.columns ?? []);
  protected readonly header = computed(() => chosenColumns(this.form() ?? startForm({ rows: [], columns: [], scale: null })).map((c) => COLUMN_HEADERS[c]));
  protected readonly preview = computed(() => {
    const [form, data] = [this.form(), this.data()];
    return form === null || data === undefined ? [] : coordinateCells(data.rows, previewOptions(form), PREVIEW_ROWS, defaultDimStyle);
  });
  protected readonly canApply = computed(() => {
    const form = this.form();
    return form !== null && chosenColumns(form).length > 0 && this.invalid().size === 0;
  });
  protected readonly rowCount = computed(() => this.data()?.rows.length ?? 0);

  constructor() {
    effect(() => {
      const data = this.data();
      if (!this.open() || data === undefined) return;
      untracked(() => {
        this.form.set(startForm(data));
        this.invalid.set(new Set());
      });
    });
  }

  protected columnKey(column: CoordinateColumn): string {
    return `app.coordColumn_${column}`;
  }

  protected tick(column: CoordinateColumn, on: boolean): void {
    this.form.update((f) => (f === null ? f : setColumn(f, column, on)));
  }

  protected move(column: CoordinateColumn, by: -1 | 1): void {
    this.form.update((f) => (f === null ? f : moveColumn(f, column, by)));
  }

  protected set<K extends keyof CoordinateForm>(key: K, value: CoordinateForm[K]): void {
    this.form.update((f) => (f === null ? f : { ...f, [key]: value }));
  }

  protected setDecimals(key: 'decimalsXy' | 'decimalsZ', text: string): void {
    const n = parseNumber(text);
    const ok = Number.isInteger(n) && n >= 0 && n <= 6;
    this.mark(key, ok);
    if (ok) this.set(key, n);
  }

  protected setHeight(text: string): void {
    const n = parseNumber(text);
    const ok = Number.isFinite(n) && n > 0 && n <= 50;
    this.mark('height', ok);
    if (ok) this.set('textHeightMm', n);
  }

  protected apply(): void {
    const form = this.form();
    if (form !== null && this.canApply()) this.submitted.emit(answerOf(form));
  }

  private mark(key: 'decimalsXy' | 'decimalsZ' | 'height', ok: boolean): void {
    this.invalid.update((set) => {
      const next = new Set(set);
      if (ok) next.delete(key);
      else next.add(key);
      return next;
    });
  }
}
