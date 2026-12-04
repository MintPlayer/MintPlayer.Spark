import { ChangeDetectionStrategy, Component, computed, effect, input, model, output, signal } from '@angular/core';
import type { PropertyChange, PropertyRow, PropertyValue, StyleChanges, StyleKind, StyleRows } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsTabControlComponent, BsTabPageComponent, BsTabPageHeaderDirective } from '@mintplayer/ng-bootstrap/tab-control';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { angleUnitOf, parsePropertyText, propertyLabel, propertyText } from './property-text';

/** What the dialog shows (§5.54): the worker's rows by kind, the names it offers, and the drawing's point symbol. */
export interface StyleDialogData {
  readonly rows: StyleRows;
  readonly layers: readonly string[];
  readonly linetypes: readonly string[];
  /** The drawing's `$PDMODE`: one symbol for all its points, shown and not set here (#752). */
  readonly pointMode: number;
}

const KINDS: readonly StyleKind[] = ['point', 'line', 'plane'];

/**
 * The Style dialog (owner, §5.54): the selection's point, line and plane styles, a tab each, and only the tabs of the
 * kinds it holds. A row shows one value or *varies*; what is typed is kept per tab, and OK sends it all as one change,
 * which each entity takes for its own kind: one undo step.
 */
@Component({
  selector: 'app-style-dialog',
  imports: [
    BsButtonTypeDirective,
    BsFormComponent,
    BsFormControlDirective,
    BsGridColumnDirective,
    BsGridComponent,
    BsGridRowDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsTabControlComponent,
    BsTabPageComponent,
    BsTabPageHeaderDirective,
    TranslateKeyPipe,
  ],
  templateUrl: './style-dialog.component.html',
  styleUrl: './style-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StyleDialogComponent {
  /**
   * Whether the dialog shows. The viewer keeps it mounted and opens it through this, rather than mounting it already
   * open, which gave bs-modal no closed-to-open change to animate, nor an open-to-closed one (§5.54).
   */
  readonly open = model(false);
  /** The worker's answer for the entities the dialog was opened for; null before the first. */
  readonly data = input<StyleDialogData | null>(null);
  readonly angleUnit = input<string>('deg');
  /** OK: the changes typed, by kind. */
  readonly applied = output<StyleChanges>();

  protected readonly colors = Color;
  protected readonly label = propertyLabel;
  /** The kinds the selection holds, in the tabs' order, with their rows and how many entities each has. */
  protected readonly tabs = computed(() =>
    KINDS.flatMap((kind) => {
      const group = this.data()?.rows[kind];
      return group === undefined ? [] : [{ kind, count: group.count, rows: group.rows }];
    }),
  );
  /** What was typed, by kind and row key. */
  private readonly edits = signal<Partial<Record<StyleKind, Readonly<Record<string, PropertyValue>>>>>({});
  protected readonly changed = computed(() => Object.values(this.edits()).some((rows) => Object.keys(rows ?? {}).length > 0));

  constructor() {
    // However it closed (OK, Cancel, its close button, Escape, the backdrop), what was typed goes with it.
    effect(() => {
      if (!this.open()) this.edits.set({});
    });
  }

  protected tabLabel(kind: StyleKind): string {
    return kind === 'point' ? 'app.stylePoint' : kind === 'line' ? 'app.styleLine' : 'app.stylePlane';
  }

  /** A row as its field shows it: what was typed, or else the selection's value. */
  protected shown(kind: StyleKind, row: PropertyRow): string {
    const typed = this.edits()[kind]?.[row.key];
    return propertyText(typed === undefined ? row : { ...row, value: typed, varies: false }, angleUnitOf(this.angleUnit()));
  }

  protected listOf(row: PropertyRow): string | null {
    return row.kind === 'layer' ? 'style-layers' : row.kind === 'linetype' ? 'style-linetypes' : null;
  }

  /** A field's new text: kept when it parses to another value, else the field goes back to what it showed. */
  protected commit(kind: StyleKind, row: PropertyRow, event: Event): void {
    const field = event.target as HTMLInputElement;
    const value = parsePropertyText(row, field.value, angleUnitOf(this.angleUnit()));
    const others = Object.fromEntries(Object.entries(this.edits()[kind] ?? {}).filter(([key]) => key !== row.key));
    if (value === null) {
      field.value = this.shown(kind, row);
      return;
    }
    const same = !row.varies && value === row.value;
    this.edits.update((edits) => ({ ...edits, [kind]: same ? others : { ...others, [row.key]: value } }));
  }

  protected ok(): void {
    const changes: StyleChanges = {};
    for (const [kind, rows] of Object.entries(this.edits()) as [StyleKind, Readonly<Record<string, PropertyValue>>][]) {
      const list: PropertyChange[] = Object.entries(rows).map(([key, value]) => ({ key, value }));
      if (list.length > 0) changes[kind] = list;
    }
    this.applied.emit(changes);
    this.open.set(false);
  }
}
