import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, input, model, output, signal, untracked, viewChild } from '@angular/core';
import type { KindRows, PropertyChange, PropertyRow, ShapeKind, StyleTarget } from '@mintplayer/mercator-snap';
import { METRIC_SCALE, type LengthScale } from '@mintplayer/mercator-core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsDatatableCellDirective, BsDatatableComponent, type DatatableColumnDef } from '@mintplayer/ng-bootstrap/datatable';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsOffcanvasComponent, BsOffcanvasHeaderDirective } from '@mintplayer/ng-bootstrap/offcanvas';
import { BsTabControlComponent, BsTabPageComponent, BsTabPageHeaderDirective } from '@mintplayer/ng-bootstrap/tab-control';
import { SparkClientObjectFormComponent } from '@mintplayer/ng-spark/client-objects';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { sparkDatatableLabels, SparkLanguageService } from '@mintplayer/ng-spark/services';
import { cornerHeightText, cornerLength, cornerRows, heightToSend, typedHeight, type CornerRow } from './corner-list';
import { fieldView, type PointFieldOf } from './points/field-view';
import type { PcbPartModel } from './annotate/annotation.protocol';
import { PcbModelFactsComponent } from './pcb/pcb-model-facts.component';
import type { PropertyCorner } from './view.protocol';
import { DrawingScaleComponent } from './styles/drawing-scale.component';
import { mercatorShapeActions, type LayerRefusal, type PatternOption, type ShapeContext } from './shape-object';

/** Where a form's edits go: every shape of the selection, or one kind's shapes (a tab), or the planes' border. */
export type PanelTarget = 'all' | StyleTarget;

/** One edit of the panel: a form's committed field, as the changes of its target. */
export interface PanelEdit {
  readonly target: PanelTarget;
  readonly changes: readonly PropertyChange[];
}

/** A corner's typed height (leftovers PRD D30): the corner's index from 0, and its height in drawing units, null for none. */
export interface CornerEdit {
  readonly index: number;
  readonly height: number | null;
}

/** A corner's row is 32 px, as the points window's: a polyline holds thousands, and only the rows in view are drawn. */
const CORNER_ROW = 32;

/** One form of the panel: all the selected shapes, or one kind's (a tab). */
interface PanelForm {
  readonly target: 'all' | ShapeKind;
  readonly label: string;
  readonly count: number;
  readonly context: ShapeContext;
  /** Styles PRD D28: its shapes are points, so it offers their symbol. */
  readonly points: boolean;
  /** #753 D10: how many of its planes have no border, which the note says. */
  readonly borderless: number;
}

const TAB_LABELS: Readonly<Record<'all' | ShapeKind, string>> = {
  all: 'app.propertiesAll',
  point: 'app.stylePoint',
  line: 'app.styleLine',
  plane: 'app.stylePlane',
  other: 'app.propertiesOther',
};

const KIND_ORDER: readonly ShapeKind[] = ['point', 'line', 'plane', 'other'];

/**
 * The properties panel (PRD §5.38, M6): the selection's rows, one value each or *varies*, which the worker answers from
 * the real entities. Spark's own form renders them (docs/spark_client_objects_PRD.md, #753): the rows are a
 * `MercatorShape`, a JSON-only virtual type whose labels, groups, lookups and rights come from the server, and a
 * committed field goes out as the row change it always was. The panel follows the selection and stays open beside the
 * drawing, so it has no backdrop.
 *
 * Since #811 it is the one place to edit a shape (docs/mercator_style_editor_PRD.md D1): the Style dialog's abilities
 * moved here. A selection of several kinds shows "All objects" and a tab per kind, as Pythagoras' "Bewerk kenmerken"
 * does (D2); a plane's Fill and Border are part of the form (D3); points offer their symbol (D4). Each field commits
 * when it is changed, one undo step each (D5).
 */
@Component({
  selector: 'app-properties-panel',
  imports: [
    BsButtonTypeDirective,
    BsDatatableCellDirective,
    BsDatatableComponent,
    BsFormComponent,
    BsFormControlDirective,
    BsOffcanvasComponent,
    BsOffcanvasHeaderDirective,
    BsTabControlComponent,
    BsTabPageComponent,
    BsTabPageHeaderDirective,
    DrawingScaleComponent,
    NgTemplateOutlet,
    PcbModelFactsComponent,
    SparkClientObjectFormComponent,
    SparkIconComponent,
    TranslateKeyPipe,
  ],
  // The colour's renderers (D14) come from the viewer (§5.55, D77).
  templateUrl: './properties-panel.component.html',
  styleUrl: './properties-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PropertiesPanelComponent {
  readonly open = model(false);
  readonly rows = input.required<readonly PropertyRow[]>();
  /** How many entities the rows are of; 0 for the drawing's current properties. */
  readonly selected = input.required<number>();
  /** #811 D2: each kind's rows when the selection holds more than one kind; then the panel shows tabs. */
  readonly kinds = input<KindRows | undefined>(undefined);
  /** #811 D4: the one kind of the selection when there is one, so the panel knows to offer the points' symbol. */
  readonly kind = input<ShapeKind | null>(null);
  /** #811 D3: how many planes the selection holds, their Border rows and how many of them have no border. */
  readonly planes = input(0);
  readonly border = input<readonly PropertyRow[]>([]);
  readonly borderless = input(0);
  /** The drawing's `$PDMODE`: one symbol for all its points (§5.18), shown beside the Symbol button. */
  readonly pointMode = input(0);
  /** Styles PRD D34: the Pattern list; absent, the lookup's built-in patterns. */
  readonly patterns = input<readonly PatternOption[] | undefined>(undefined);
  /** The drawing's layers and linetypes: the Layer and Linetype fields' candidates. */
  readonly layers = input<readonly string[]>([]);
  readonly linetypes = input<readonly string[]>([]);
  readonly angleUnit = input<string>('deg');
  /** The length unit and the drawing's unit (line tools PRD D22): the lengths in the panel follow it. */
  readonly lengthScale = input<LengthScale>(METRIC_SCALE);
  /** Styles PRD D43: the layers that take no new shapes, marked in the Layer field. */
  readonly closedLayers = input<ReadonlySet<string>>(new Set());
  /** Adds a layer to the drawing: the Layer field's Add new (D13). */
  readonly addLayer = input<(name: string) => Promise<LayerRefusal | null>>(() => Promise.resolve('readOnly'));
  readonly edited = output<PanelEdit>();
  /** Styles PRD D28: the Symbol button; the viewer opens the symbol picker for the selected points. */
  readonly pointSymbol = output<void>();
  /** Simulation PRD D35: what the selected parts of a design are in a simulation; null for any other selection. */
  readonly model = input<PcbPartModel | null>(null);
  readonly chooseModel = output<void>();
  /** Simulation PRD D36: the one instrument selected, by its name; null for any other selection. */
  readonly instrument = input<string | null>(null);
  readonly openInstrument = output<void>();
  /** Styles PRD D29: the drawing's scale, shown with nothing selected, where the panel is the drawing's own. */
  readonly drawingScale = input<number | null>(null);
  readonly scaleEditable = input(false);
  readonly scaleChosen = output<number>();
  /** Leftovers PRD D11: whether the drawing can be edited here. Without it every field of the panel is read-only. */
  readonly editable = input(true);
  /** Leftovers PRD D30: the corners of the one selected polyline; null for any other selection. */
  readonly corners = input<readonly PropertyCorner[] | null>(null);
  /** A corner's height was typed. */
  readonly cornerEdited = output<CornerEdit>();
  /** What the surveyor noted on the one selected point (docs/mercator_field_notes_PRD.md D51); null for any other selection. */
  readonly field = input<PointFieldOf | null>(null);
  /** Whether the report of a job is being made (D52): the button waits. */
  readonly reporting = input(false);
  /** The report of the selected point's job was asked for, by its source. */
  readonly report = output<string>();
  protected readonly fieldShown = computed(() => {
    const field = this.field();
    return field === null ? null : fieldView(field, this.lengthScale().unit);
  });

  private readonly lang = inject(SparkLanguageService);
  protected readonly rowHeight = CORNER_ROW;
  protected readonly cornerLabels = computed(() => sparkDatatableLabels(this.lang));
  protected readonly cornerColumns = computed<DatatableColumnDef[]>(() => {
    this.lang.language();
    return [
      { name: 'number', label: this.lang.t('app.propertiesCornerNumber'), width: 64 },
      { name: 'x', label: 'X', width: 112 },
      { name: 'y', label: 'Y', width: 112 },
      { name: 'height', label: this.lang.t('app.propHeightZ'), width: 112 },
    ];
  });
  protected readonly cornerData = computed<CornerRow[]>(() => cornerRows(this.corners() ?? []));
  protected readonly cornerKey = (row: unknown): string => String((row as CornerRow).number);
  /** The corner whose height is being typed, by its index from 0. */
  protected readonly editingCorner = signal<number | null>(null);
  /** What is typed in it is no height. */
  protected readonly cornerInvalid = signal(false);
  private readonly cornerField = viewChild<ElementRef<HTMLInputElement>>('cornerField');

  protected readonly actions = mercatorShapeActions;
  protected readonly colors = Color;

  /**
   * The forms: one over the whole selection, and with several kinds one per kind after it, each loaded from its rows.
   * New rows (the worker's answer to a selection or an edit) make them again, and each form loads again from them.
   */
  protected readonly forms = computed<readonly PanelForm[]>(() => {
    const angleUnit = this.angleUnit() === 'gon' ? 'gon' : 'deg';
    const base = {
      layers: this.layers(),
      linetypes: this.linetypes(),
      closedLayers: this.closedLayers(),
      angleUnit,
      lengthScale: this.lengthScale(),
      addLayer: this.addLayer(),
      patterns: this.patterns(),
      readOnly: !this.editable(),
    } as const;
    const form = (target: 'all' | ShapeKind, rows: readonly PropertyRow[], count: number, planes: boolean, points: boolean): PanelForm => ({
      target,
      label: TAB_LABELS[target],
      count,
      points,
      borderless: planes ? this.borderless() : 0,
      context: {
        ...base,
        rows,
        planes,
        borderRows: planes ? this.border() : [],
        edit: (change) => this.edited.emit({ target, changes: [change] }),
        editBorder: (changes) => this.edited.emit({ target: 'border', changes }),
      },
    });
    const kinds = this.kinds();
    const all = form('all', this.rows(), this.selected(), this.planes() > 0, kinds === undefined && this.kind() === 'point');
    if (kinds === undefined) return [all];
    const tabs = KIND_ORDER.flatMap((kind) => {
      const group = kinds[kind];
      return group === undefined ? [] : [form(kind, group.rows, group.count, kind === 'plane', kind === 'point')];
    });
    return [all, ...tabs];
  });

  constructor() {
    // The field of the corner being typed takes the focus, also the next one after Enter.
    effect(() => {
      const field = this.cornerField()?.nativeElement;
      if (field === undefined) return;
      field.focus();
      field.select();
    });
    // Another selection without corners, or a drawing that is locked meanwhile, ends what was being typed. A new answer for the
    // same polyline does not: after Enter the next corner's field is already open when it comes.
    effect(() => {
      if (this.corners() === null || !this.editable()) untracked(() => this.editingCorner.set(null));
    });
  }

  protected cornerOf(row: unknown): CornerRow {
    return row as CornerRow;
  }

  protected cornerText(row: CornerRow, column: string): string {
    const scale = this.lengthScale();
    return column === 'number' ? String(row.number) : column === 'x' ? cornerLength(row.x, scale) : column === 'y' ? cornerLength(row.y, scale) : cornerHeightText(row.height, scale);
  }

  protected editCorner(row: CornerRow): void {
    if (!this.editable()) return;
    this.cornerInvalid.set(false);
    this.editingCorner.set(row.number - 1);
  }

  protected cornerTyped(event: Event): void {
    this.cornerInvalid.set(!typedHeight((event.target as HTMLInputElement).value, this.lengthScale()).ok);
  }

  /** Enter takes the height and goes to the next corner, Escape puts the old text back; the command line never sees the keys. */
  protected cornerKeyDown(event: KeyboardEvent, row: CornerRow): void {
    event.stopPropagation();
    const input = event.target as HTMLInputElement;
    if (event.key === 'Escape') {
      event.preventDefault();
      input.value = cornerHeightText(row.height, this.lengthScale());
      this.editingCorner.set(null);
      this.cornerInvalid.set(false);
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (!this.commitCorner(input, row)) return;
    this.editingCorner.set(row.number < this.cornerData().length ? row.number : null);
  }

  /** Leaving the field takes what was typed; text that is no height is dropped. */
  protected cornerLeft(event: Event, row: CornerRow): void {
    if (this.editingCorner() !== row.number - 1) return;
    this.commitCorner(event.target as HTMLInputElement, row);
    this.editingCorner.set(null);
    this.cornerInvalid.set(false);
  }

  /** Whether the text is a height (or none); a changed one goes out. */
  private commitCorner(input: HTMLInputElement, row: CornerRow): boolean {
    const scale = this.lengthScale();
    if (!typedHeight(input.value, scale).ok) {
      this.cornerInvalid.set(true);
      return false;
    }
    const send = heightToSend(input.value, row.height, scale);
    if (send !== undefined) this.cornerEdited.emit({ index: row.number - 1, height: send.height });
    return true;
  }
}
