import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import type { TypedMode, TypedNumberRow } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsBadgeComponent } from '@mintplayer/ng-bootstrap/badge';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { allTicked, counts, differenceText, idsFor, pruned, toggled, visibleRows } from './typed-numbers-state';

/** What a button of the panel asks: the dimensions (by id) and what to do with their typed numbers. */
export interface TypedNumbersAction {
  readonly mode: TypedMode;
  readonly ids: readonly string[];
}

/**
 * The typed numbers panel (annotation PRD D23, the owner's idea): every dimension whose number was typed, with the measured length and
 * the difference. A number that differs by more than its rounding is marked, and a click zooms to it. "Use the measured length" and
 * "It is meant this way" act on the ticked rows (one or several). It is a dockable panel like the points panel; it knows nothing of
 * the worker: the rows go in, the zoom and the actions come out.
 */
@Component({
  selector: 'app-typed-numbers-panel',
  imports: [BsBadgeComponent, BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsTableComponent, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './typed-numbers-panel.component.html',
  styleUrl: './typed-numbers-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The rest goes to the drawing: Ctrl+Z takes a change back, a letter starts a command.
  host: { 'data-own-keys': 'ArrowDown ArrowUp Enter Space' },
})
export class TypedNumbersPanelComponent {
  private readonly lang = inject(SparkLanguageService);

  /** The dimensions with a typed number, as `typedNumberRows` gives them. */
  readonly rows = input.required<readonly TypedNumberRow[]>();
  /** The worker is still reading the dimensions. */
  readonly reading = input(false);
  /** The drawing is a style drawing: it has no dimensions to list. */
  readonly styleDrawing = input(false);
  /** A row's number was clicked: go to the dimension. */
  readonly zoom = output<TypedNumberRow>();
  /** A button was pressed: do this to these dimensions. */
  readonly act = output<TypedNumbersAction>();

  protected readonly colors = Color;
  protected readonly onlyDiffering = signal(false);
  protected readonly ticked = signal<ReadonlySet<string>>(new Set());

  protected readonly summary = computed(() => counts(this.rows()));
  /** Once nothing differs any more the box would leave an empty list behind: the list is whole again. */
  protected readonly filtering = computed(() => this.onlyDiffering() && this.summary().differing > 0);
  protected readonly shown = computed(() => visibleRows(this.rows(), this.filtering()));
  protected readonly allOn = computed(() => this.shown().length > 0 && this.shown().every((r) => this.ticked().has(r.id)));
  protected readonly settleIds = computed(() => idsFor(this.shown(), this.ticked(), 'settle'));
  protected readonly measuredIds = computed(() => idsFor(this.shown(), this.ticked(), 'measured'));
  protected readonly unsettleIds = computed(() => idsFor(this.shown(), this.ticked(), 'unsettle'));

  constructor() {
    // A dimension that has left the list (it was settled, or its text taken away) loses its tick.
    effect(() => {
      const rows = this.rows();
      untracked(() => this.ticked.update((t) => pruned(t, rows)));
    });
  }

  protected tick(row: TypedNumberRow, on: boolean): void {
    this.ticked.update((t) => toggled(t, row.id, on));
  }

  protected tickAll(on: boolean): void {
    this.ticked.set(allTicked(this.shown(), on));
  }

  protected difference(row: TypedNumberRow): string {
    return differenceText(row, this.lang.language());
  }

  protected press(mode: TypedMode): void {
    const ids = mode === 'settle' ? this.settleIds() : mode === 'unsettle' ? this.unsettleIds() : this.measuredIds();
    if (ids.length > 0) this.act.emit({ mode, ids });
  }

  /** The status in words: a mark is never only a colour. */
  protected statusKey(row: TypedNumberRow): string {
    return row.marked ? 'app.typedStatusDiffers' : row.settled ? 'app.typedStatusMeant' : 'app.typedStatusSame';
  }
}
