import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, model, output } from '@angular/core';
import type { KindRows, PropertyChange, PropertyRow, ShapeKind, StyleTarget } from '@mintplayer/mercator-snap';
import { METRIC_SCALE, type LengthScale } from '@mintplayer/mercator-core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsOffcanvasComponent, BsOffcanvasHeaderDirective } from '@mintplayer/ng-bootstrap/offcanvas';
import { BsTabControlComponent, BsTabPageComponent, BsTabPageHeaderDirective } from '@mintplayer/ng-bootstrap/tab-control';
import { SparkClientObjectFormComponent } from '@mintplayer/ng-spark/client-objects';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { DrawingScaleComponent } from './styles/drawing-scale.component';
import { mercatorShapeActions, type LayerRefusal, type PatternOption, type ShapeContext } from './shape-object';

/** Where a form's edits go: every shape of the selection, or one kind's shapes (a tab), or the planes' border. */
export type PanelTarget = 'all' | StyleTarget;

/** One edit of the panel: a form's committed field, as the changes of its target. */
export interface PanelEdit {
  readonly target: PanelTarget;
  readonly changes: readonly PropertyChange[];
}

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
    BsOffcanvasComponent,
    BsOffcanvasHeaderDirective,
    BsTabControlComponent,
    BsTabPageComponent,
    BsTabPageHeaderDirective,
    DrawingScaleComponent,
    NgTemplateOutlet,
    SparkClientObjectFormComponent,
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
  /** Styles PRD D29: the drawing's scale, shown with nothing selected, where the panel is the drawing's own. */
  readonly drawingScale = input<number | null>(null);
  readonly scaleEditable = input(false);
  readonly scaleChosen = output<number>();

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
}
