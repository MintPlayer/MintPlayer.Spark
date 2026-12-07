import { ChangeDetectionStrategy, Component, computed, effect, input, model, output, signal, viewChildren } from '@angular/core';
import type { PropertyChange, StyleChanges, StyleKind, StyleRows, StyleTarget } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsTabControlComponent, BsTabPageComponent, BsTabPageHeaderDirective } from '@mintplayer/ng-bootstrap/tab-control';
import { SparkClientObjectFormComponent } from '@mintplayer/ng-spark/client-objects';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { LayerRefusal } from './shape-object';
import { STYLE_TYPES, mercatorStyleActions, type PatternOption, type StyleContext } from './style-objects';

/** What the dialog shows (§5.54): the worker's rows by kind, the names it offers, and the drawing's point symbol. */
export interface StyleDialogData {
  readonly rows: StyleRows;
  readonly layers: readonly string[];
  readonly linetypes: readonly string[];
  /** Styles PRD D43: the layers that take no new shapes (not Edit), marked in the Layer picker. */
  readonly closedLayers?: ReadonlySet<string>;
  /** Styles PRD D34: the Plane tab's Pattern list, the built-in patterns and the style drawings'; absent, the lookup's. */
  readonly patterns?: readonly PatternOption[];
  /** The drawing's `$PDMODE`: one symbol for all its points, shown and not set here (#752). */
  readonly pointMode: number;
}

const KINDS: readonly StyleKind[] = ['point', 'line', 'plane'];
const TARGETS: readonly StyleTarget[] = [...KINDS, 'border'];

/**
 * The Style dialog (owner, §5.54): the selection's point, line and plane styles, a tab each, and only the tabs of the
 * kinds it holds. Each tab is a client object on Spark's form (§5.55, D70, D71): a mode first for every ByLayer/ByBlock
 * property, then its field. OK saves every tab; each hands its changes to the dialog, which sends them as one change
 * that each entity takes for its own kind: one undo step. A tab that refuses keeps the dialog open, and what the other
 * tabs handed over is kept until OK succeeds or the dialog closes.
 */
@Component({
  selector: 'app-style-dialog',
  imports: [
    BsButtonTypeDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsTabControlComponent,
    BsTabPageComponent,
    BsTabPageHeaderDirective,
    SparkClientObjectFormComponent,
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
  /** Adds a layer to the drawing: a Layer field's Add new, at once and as its own undo step (D78). */
  readonly addLayer = input<(name: string) => Promise<LayerRefusal | null>>(() => Promise.resolve('readOnly'));
  /** OK: the changes made, by kind. */
  readonly applied = output<StyleChanges>();
  /** Styles PRD D28: the Point tab's Symbol button; the viewer opens the symbol picker for the points. */
  readonly pointSymbol = output<void>();

  protected readonly colors = Color;
  protected readonly actions = mercatorStyleActions;
  private readonly forms = viewChildren(SparkClientObjectFormComponent);

  /** What the tabs saved and OK has not yet written, by kind (D71). */
  private readonly collected = signal<Partial<Record<StyleTarget, readonly PropertyChange[]>>>({});
  private readonly applying = signal(false);

  /** The kinds the selection holds, in the tabs' order: each its type, its count, and the context its form loads from. */
  protected readonly tabs = computed(() => {
    const data = this.data();
    const angleUnit = this.angleUnit() === 'gon' ? 'gon' : 'deg';
    const addLayer = this.addLayer();
    return KINDS.flatMap((kind) => {
      const group = data?.rows[kind];
      if (data === null || group === undefined) return [];
      const context: StyleContext = {
        kind,
        rows: group.rows,
        borderRows: kind === 'plane' ? (data.rows.border?.rows ?? []) : [],
        layers: data.layers,
        linetypes: data.linetypes,
        closedLayers: data.closedLayers,
        patterns: data.patterns,
        angleUnit,
        addLayer,
        collect: (target, changes) => this.collect(target, changes),
      };
      return [{ kind, count: group.count, type: STYLE_TYPES[kind], context }];
    });
  });

  /** Whether OK has anything to write: a tab changed, or a tab saved before another refused. */
  protected readonly changed = computed(() => this.forms().some((form) => form.dirty()) || Object.keys(this.collected()).length > 0);

  constructor() {
    // However it closed (OK, Cancel, its close button, Escape, the backdrop), what was saved and not written goes.
    effect(() => {
      if (!this.open()) this.collected.set({});
    });
  }

  protected tabLabel(kind: StyleKind): string {
    return kind === 'point' ? 'app.stylePoint' : kind === 'line' ? 'app.styleLine' : 'app.stylePlane';
  }

  /** A tab's saved changes, merged with what it saved before: a property saved again keeps its latest value. */
  private collect(target: StyleTarget, changes: readonly PropertyChange[]): void {
    this.collected.update((collected) => {
      const kept = (collected[target] ?? []).filter((change) => !changes.some((c) => c.key === change.key));
      return { ...collected, [target]: [...kept, ...changes] };
    });
  }

  /** OK: every changed tab saves; once all did, their changes go out as one, and the dialog closes. */
  protected async ok(): Promise<void> {
    if (this.applying()) return;
    this.applying.set(true);
    try {
      for (const form of this.forms()) {
        if (form.dirty() && !(await form.save())) return;
      }
      const collected = this.collected();
      const changes: StyleChanges = {};
      for (const target of TARGETS) {
        const list = collected[target];
        if (list !== undefined && list.length > 0) changes[target] = list;
      }
      if (Object.keys(changes).length > 0) this.applied.emit(changes);
      this.open.set(false);
    } finally {
      this.applying.set(false);
    }
  }
}
