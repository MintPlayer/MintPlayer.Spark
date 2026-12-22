import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import type { PointDoubt } from '@mintplayer/mercator-cad';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsBadgeComponent } from '@mintplayer/ng-bootstrap/badge';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsDatatableCellDirective, BsDatatableComponent, type DatatableColumnDef, type RowEventDetail, type SelectionChangeEventDetail, type SortColumn } from '@mintplayer/ng-bootstrap/datatable';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsProgressBarComponent, BsProgressComponent } from '@mintplayer/ng-bootstrap/progress-bar';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { sparkDatatableLabels, SparkLanguageService } from '@mintplayer/ng-spark/services';
import type { ScreenBox } from './free-part';
import { qualityText } from './quality-text';
import type { PointRow } from './point-rows';
import { isDoubtful, type PointColumn } from './point-table';
import { EDITABLE_COLUMNS, isEditableColumn, type EditableColumn, type PointsHost } from './points-host';
import type { SurveyCodesHost } from './survey-codes-host';
import { SurveyCodesPanelComponent } from './survey-codes-panel.component';

/** The columns, with the key of their names and a width that fits what they hold. */
const COLUMNS: readonly { readonly name: PointColumn; readonly label: string; readonly width: number }[] = [
  { name: 'number', label: 'app.propPointNumber', width: 92 },
  { name: 'code', label: 'app.pointsCode', width: 96 },
  { name: 'height', label: 'app.propPointHeight', width: 92 },
  { name: 'x', label: 'app.pointsX', width: 104 },
  { name: 'y', label: 'app.pointsY', width: 104 },
  { name: 'quality', label: 'app.pointsQuality', width: 140 },
  // When it was measured, as its source gives it (docs/mercator_field_notes_PRD.md D51).
  { name: 'measured', label: 'app.pointsMeasured', width: 150 },
];

/** The text of each reason a point is marked (survey upload PRD D10, D11). */
const DOUBT_TEXTS: Readonly<Record<PointDoubt, string>> = { station: 'app.pointsDoubtStation', code: 'app.pointsDoubtCode', kind: 'app.pointsDoubtKind' };

/** A row's height, in px: the list holds a drawing's whole survey, and only what is in view is drawn. */
const ROW = 32;

/** The cell that is being changed. */
interface EditedCell {
  readonly handle: string;
  readonly column: EditableColumn;
  /** What was typed is no height. */
  readonly invalid: boolean;
}

/**
 * The points window (docs/mercator_surveying_PRD.md D4): the active sketch's survey points as a list that is searched, sorted
 * and changed in place. A click goes to a point in the drawing, and what is selected there is marked here. What the points'
 * codes leave open, and the redraw of their lines, take the list's place when they are asked for (D17, D18).
 */
@Component({
  selector: 'app-points-panel',
  imports: [
    BsAlertComponent,
    BsBadgeComponent,
    BsButtonTypeDirective,
    BsCheckboxComponent,
    BsDatatableCellDirective,
    BsDatatableComponent,
    BsFormComponent,
    BsFormControlDirective,
    BsProgressBarComponent,
    BsProgressComponent,
    SparkIconComponent,
    SurveyCodesPanelComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './points-panel.component.html',
  styleUrl: './points-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The rest goes to the drawing: Ctrl+Z takes a change back, Delete erases the selected points, a letter starts a command.
  host: { 'data-own-keys': 'ArrowDown ArrowUp Enter F2 Space' },
})
export class PointsPanelComponent {
  private readonly lang = inject(SparkLanguageService);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly host = input.required<PointsHost>();
  readonly codes = input.required<SurveyCodesHost>();
  /** The active sketch's block record; null until the drawing has opened. */
  readonly owner = input.required<string | null>();
  /** The user asks for a command: RENUMBER, on the points that are selected, or the import of points. */
  readonly run = output<string>();

  protected readonly colors = Color;
  protected readonly rowHeight = ROW;
  protected readonly search = signal('');
  protected readonly twice = signal(false);
  protected readonly notFixed = signal(false);
  protected readonly sort = signal<SortColumn[]>([{ property: 'number', direction: 'ascending' }]);
  protected readonly editing = signal<EditedCell | null>(null);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  protected readonly labels = computed(() => sparkDatatableLabels(this.lang));
  protected readonly columns = computed<DatatableColumnDef[]>(() => {
    this.lang.language();
    // Few surveys say how well their points were measured: without one that does, the column would be empty.
    const measured = this.measured();
    // Likewise a drawing whose points came from no kept job has no times.
    const timed = this.counts().timed > 0;
    return COLUMNS.filter(({ name }) => (measured || name !== 'quality') && (timed || name !== 'measured')).map(({ name, label, width }) => ({ name, label: this.lang.t(label), width }));
  });
  private readonly measured = computed(() => this.counts().measured > 0);
  protected readonly counts = computed(() => {
    this.host().revision();
    return this.host().table.counts(this.owner() ?? '');
  });
  /** Nothing is used twice any more: the box would leave an empty list behind. */
  protected readonly onlyTwice = computed(() => this.twice() && this.counts().twice > 0);
  private readonly onlyNotFixed = computed(() => this.notFixed() && this.counts().notFixed > 0);
  /** Likewise: once the last mark is gone, the list is whole again. */
  private readonly onlyDoubtful = computed(() => this.host().onlyDoubtful() && this.counts().doubtful > 0);
  private readonly order = computed<string[]>(() => {
    this.host().order();
    const [sort] = this.sort();
    return this.host()
      .table.rows({
        owner: this.owner() ?? '',
        text: this.search(),
        twice: this.onlyTwice(),
        notFixed: this.onlyNotFixed(),
        doubtful: this.onlyDoubtful(),
        sort: { column: (sort?.property as PointColumn | undefined) ?? 'number', descending: sort?.direction === 'descending' },
      })
      .map((row) => row.handle);
  });
  protected readonly rows = computed<PointRow[]>(() => {
    this.host().revision();
    const { table } = this.host();
    return this.order().flatMap((handle) => table.get(handle) ?? []);
  });
  protected readonly selected = computed(() => [...this.host().selected()]);
  /** The selected points, as the table has them now. */
  protected readonly selectedRows = computed<PointRow[]>(() => {
    this.host().revision();
    const { table } = this.host();
    return this.selected().flatMap((handle) => table.get(handle) ?? []);
  });
  /** "Checked" has something to do when a selected point is marked. */
  protected readonly canCheck = computed(() => this.selectedRows().some(isDoubtful));
  /** A style drawing has no survey points (D1). */
  readonly styleDrawing = input(false);
  protected readonly countText = computed(() => {
    const total = this.counts().points;
    const shown = this.rows().length;
    if (total === 1 && shown === 1) return this.lang.t('app.pointsCountOne');
    return shown === total ? this.text('app.pointsCount', total) : this.text('app.pointsCountSome', shown, total);
  });
  protected readonly emptyText = computed(() => this.lang.t(this.counts().points === 0 ? 'app.pointsEmpty' : 'app.pointsNoneFound'));
  protected readonly twiceText = computed(() => this.text('app.pointsTwice', this.counts().twice));
  protected readonly notFixedText = computed(() => this.text('app.pointsNotFixedCount', this.counts().notFixed));
  protected readonly doubtfulText = computed(() => this.text('app.pointsDoubtfulCount', this.counts().doubtful));

  /** What the codes leave open, and those that changed since their lines were drawn. */
  protected readonly open = computed(() => this.codes().problems() + this.codes().changed());

  protected readonly keyOfRow = (row: unknown): string => (row as PointRow).handle;

  constructor() {
    // The list is told of the points only while it is there.
    effect((onCleanup) => {
      const host = this.host();
      if (this.styleDrawing()) return;
      untracked(() => host.watch(true));
      host.window = () => this.windowBox();
      onCleanup(() => {
        host.window = () => null;
        host.watch(false);
      });
    });
    // What a kept survey leaves open depends on the library it came from too.
    effect(() => {
      const { libraries } = this.codes();
      if (!this.styleDrawing()) untracked(() => void libraries.load());
    });
    effect(() => {
      const field = this.field()?.nativeElement;
      if (field === undefined) return;
      field.focus();
      field.select();
    });
  }

  protected pointOf(row: unknown): PointRow {
    return row as PointRow;
  }

  protected readonly isDoubtful = isDoubtful;

  /** Why the surveyor has to look at a point: the reasons, one after the other. */
  protected doubtText(point: PointRow): string {
    this.lang.language();
    return (point.doubts ?? []).map((doubt) => this.lang.t(DOUBT_TEXTS[doubt])).join(' ');
  }

  protected textOf(point: PointRow, column: string): string {
    return column === 'quality' ? qualityText(point.quality, this.lang.t('app.pointsNotFixed')) : this.host().text(point, column);
  }

  protected isEdited(row: unknown, column: string): boolean {
    const editing = this.editing();
    return editing !== null && editing.column === column && editing.handle === (row as PointRow).handle;
  }

  /** A click goes to the point; with Ctrl or Shift it only changes what is selected. */
  protected clicked({ row, originalEvent }: RowEventDetail<unknown>): void {
    const { ctrlKey, metaKey, shiftKey } = originalEvent as MouseEvent | KeyboardEvent;
    if (!ctrlKey && !metaKey && !shiftKey) this.host().show(row as PointRow);
  }

  protected chosen({ selectedRows }: SelectionChangeEventDetail<unknown>): void {
    this.host().select(selectedRows.filter((row) => row !== undefined) as PointRow[]);
  }

  protected edit(point: PointRow, column: string): void {
    if (isEditableColumn(column) && this.host().mayEdit(point)) this.editing.set({ handle: point.handle, column, invalid: false });
  }

  /** F2 on a row changes its number; Enter and the arrows are the list's own. */
  protected rowKeyDown(event: Event): void {
    const row = event.target instanceof Element ? event.target.closest('tr') : null;
    const handle = row?.querySelector<HTMLElement>('[data-point]')?.dataset['point'];
    const point = handle === undefined ? undefined : this.host().table.get(handle);
    if (point === undefined) return;
    event.preventDefault();
    this.edit(point, 'number');
  }

  protected fieldKeyDown(event: KeyboardEvent, point: PointRow): void {
    // The list would take the arrows and Enter, and the drawing the rest.
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      this.close(event.target as HTMLElement);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const row = (event.target as HTMLElement).closest('tr');
      if (this.commit(event.target as HTMLInputElement, point)) row?.focus();
      return;
    }
    if (event.key !== 'Tab') return;
    const editing = this.editing();
    if (editing === null) return;
    const next = EDITABLE_COLUMNS[EDITABLE_COLUMNS.indexOf(editing.column) + (event.shiftKey ? -1 : 1)];
    if (next === undefined) return;
    event.preventDefault();
    if (this.commit(event.target as HTMLInputElement, point)) this.edit(point, next);
  }

  /** Leaving the field takes what was typed, and drops what is no height. */
  protected left(event: Event, point: PointRow): void {
    const editing = this.editing();
    const input = event.target as HTMLInputElement;
    // Tab goes on to another cell, whose field is the one that is edited now.
    if (editing === null || input.dataset['pointField'] !== editing.column) return;
    this.host().change(point, editing.column, input.value);
    this.editing.set(null);
  }

  /** Goes to a point that a problem names. */
  protected show(handle: string): void {
    const point = this.host().table.get(handle);
    if (point !== undefined) this.host().show(point);
  }

  protected retry(): void {
    this.host().watch(true);
  }

  private commit(input: HTMLInputElement, point: PointRow): boolean {
    const editing = this.editing();
    if (editing === null) return false;
    if (!this.host().change(point, editing.column, input.value)) {
      this.editing.set({ ...editing, invalid: true });
      return false;
    }
    this.editing.set(null);
    return true;
  }

  private close(field: HTMLElement): void {
    const row = field.closest('tr');
    this.editing.set(null);
    row?.focus();
  }

  /** The window's place, with its caption and its frame. */
  private windowBox(): ScreenBox {
    const { left, top, right, bottom } = this.element.nativeElement.getBoundingClientRect();
    return { left: left - 8, top: top - 32, right: right + 8, bottom: bottom + 8 };
  }

  private text(key: string, ...values: number[]): string {
    const language = this.lang.language();
    return values.reduce<string>((text, value, i) => text.replace(`{${i}}`, value.toLocaleString(language)), this.lang.t(key));
  }
}
