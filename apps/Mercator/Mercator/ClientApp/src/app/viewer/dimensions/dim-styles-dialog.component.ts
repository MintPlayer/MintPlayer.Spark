import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import type { AnnotContext, DimStyle } from '@mintplayer/mercator-annotate';
import type { DimStyleDialogAnswer, DimStyleDialogData } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsBadgeComponent } from '@mintplayer/ng-bootstrap/badge';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { AnnotPictureComponent } from './annot-picture.component';
import { dimensionPicture } from './annot-samples';
import { DimFieldsComponent } from './dim-fields.component';
import { add, entryOf, isUsed, nameProblem, remove, rename, select, setCurrent, setStyle, startState, styleOps, type StyleEntry, type StylesState } from './dim-styles-state';

/**
 * DIMSTYLE's form (annotation PRD D4, M10): the drawing's dimension styles with new, copy, rename, delete (not while a dimension uses
 * it) and "make current"; the fields of the chosen one in groups, sizes in mm on paper; and a live picture of a sample dimension that
 * the real builder draws in the style as it is being edited. It answers the ops of the whole form, so one undo takes it all back.
 */
@Component({
  selector: 'app-dim-styles-dialog',
  imports: [
    AnnotPictureComponent,
    BsBadgeComponent,
    BsButtonTypeDirective,
    BsFormComponent,
    BsFormControlDirective,
    BsGridColumnDirective,
    BsGridComponent,
    BsGridRowDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsTableComponent,
    DimFieldsComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './dim-styles-dialog.component.html',
  styleUrl: './dim-styles-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DimStylesDialogComponent {
  readonly open = input.required<boolean>();
  readonly data = input<DimStyleDialogData | undefined>(undefined);
  /** The builder's text engine and styles, for the picture; without it the picture's texts are placed by an estimate. */
  readonly context = input<AnnotContext | null>(null);
  readonly submitted = output<DimStyleDialogAnswer>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly state = signal<StylesState | null>(null);
  /** What the name field holds while it is typed in; the style is renamed when the name is good. */
  protected readonly typedName = signal<string | null>(null);

  protected readonly selected = computed<StyleEntry | null>(() => {
    const state = this.state();
    return state === null ? null : entryOf(state, state.selected);
  });
  protected readonly unitsPerMetre = computed(() => this.data()?.unitsPerMetre ?? 1);
  protected readonly scale = computed(() => this.data()?.scale ?? null);
  protected readonly fields = computed(() => this.data()?.fields ?? []);
  protected readonly picture = computed(() => {
    const entry = this.selected();
    return entry === null ? null : dimensionPicture(entry.style, this.unitsPerMetre(), this.context(), this.scale());
  });
  protected readonly problem = computed(() => {
    const state = this.state();
    const typed = this.typedName();
    const entry = this.selected();
    return state === null || typed === null || entry === null ? null : nameProblem(state, typed, entry.id);
  });
  private readonly ops = computed(() => {
    const [state, data] = [this.state(), this.data()];
    return state === null || data === undefined ? [] : styleOps(state, data.styles, data.current);
  });
  protected readonly canApply = computed(() => this.ops().length > 0 && this.problem() === null);
  protected readonly canDelete = computed(() => {
    const [state, entry] = [this.state(), this.selected()];
    return state !== null && entry !== null && state.entries.length > 1 && !isUsed(state, entry);
  });

  constructor() {
    effect(() => {
      const data = this.data();
      if (!this.open() || data === undefined) return;
      untracked(() => {
        this.state.set(startState(data.styles, data.current));
        this.typedName.set(null);
      });
    });
  }

  protected isCurrent(entry: StyleEntry): boolean {
    return this.state()?.current === entry.id;
  }

  protected choose(entry: StyleEntry): void {
    this.update(select, entry.id);
    this.typedName.set(null);
  }

  protected newStyle(): void {
    this.state.update((s) => (s === null ? s : add(s, null, this.freeName('Style'))));
    this.typedName.set(null);
  }

  protected copyStyle(): void {
    const entry = this.selected();
    if (entry === null) return;
    this.state.update((s) => (s === null ? s : add(s, entry.id)));
    this.typedName.set(null);
  }

  protected deleteStyle(): void {
    const entry = this.selected();
    if (entry !== null && this.canDelete()) this.update(remove, entry.id);
    this.typedName.set(null);
  }

  protected makeCurrent(): void {
    const entry = this.selected();
    if (entry !== null) this.update(setCurrent, entry.id);
  }

  protected typeName(text: string): void {
    const entry = this.selected();
    const state = this.state();
    this.typedName.set(text);
    if (entry !== null && state !== null && nameProblem(state, text, entry.id) === null) this.update(rename, entry.id, text);
  }

  protected change(changes: Partial<DimStyle>): void {
    const entry = this.selected();
    if (entry !== null) this.update(setStyle, entry.id, changes);
  }

  protected apply(): void {
    if (!this.canApply()) return;
    this.submitted.emit({ ops: this.ops() });
  }

  protected usesText(entry: StyleEntry): string {
    return entry.uses === null ? '' : String(entry.uses);
  }

  private update<A extends unknown[]>(step: (state: StylesState, id: number, ...rest: A) => StylesState, id: number, ...rest: A): void {
    this.state.update((s) => (s === null ? s : step(s, id, ...rest)));
  }

  private freeName(base: string): string {
    const taken = new Set((this.state()?.entries ?? []).map((e) => e.name.toLowerCase()));
    for (let i = 1; ; i++) {
      const name = `${base} ${i}`;
      if (!taken.has(name.toLowerCase())) return name;
    }
  }
}
