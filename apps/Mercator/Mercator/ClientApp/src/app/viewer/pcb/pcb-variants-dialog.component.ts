import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { VALUE_PARAMETER, type VariantSettings, type VariantsAnswer } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsToggleButtonComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { PcbAdvancedAnswer, PcbVariantsFacts } from '../annotate/annotation.protocol';

/** A part in a variant as the form edits it: fitted or not, and its own value there ('' keeps the design's). */
interface VariantRow {
  readonly fitted: boolean;
  readonly value: string;
}

/** A variant as the form edits it: its name and, by part id, what differs from the design. */
interface VariantDraft {
  readonly name: string;
  readonly rows: ReadonlyMap<number, VariantRow>;
}

const draftOf = (variant: VariantSettings): VariantDraft => ({
  name: variant.name,
  rows: new Map(
    variant.parts.map((part) => [part.part, { fitted: part.fitted, value: part.parameters.find((p) => p.name.toUpperCase() === VALUE_PARAMETER.toUpperCase())?.value ?? '' }]),
  ),
});

/** A variant as the design stores it: only the parts that differ (not fitted, or another value). */
export function settingsOf(draft: VariantDraft): VariantSettings {
  const parts = [...draft.rows]
    .filter(([, row]) => !row.fitted || row.value.trim() !== '')
    .map(([part, row]) => ({ part, fitted: row.fitted, parameters: row.value.trim() === '' ? [] : [{ name: VALUE_PARAMETER, value: row.value.trim() }] }));
  return { name: draft.name.trim(), parts };
}

/**
 * VARIANTS' form (docs/mercator_pcb_PRD.md §5.9 A10, D24): the assembly variants, each a list of the parts it leaves off and the values
 * it changes, and which one the outputs build. An empty active variant builds the design as drawn.
 */
@Component({
  selector: 'app-pcb-variants-dialog',
  imports: [
    BsButtonTypeDirective,
    BsFormComponent,
    BsFormControlDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsSelectComponent,
    BsSelectOption,
    BsTableComponent,
    BsToggleButtonComponent,
    FormsModule,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-variants-dialog.component.html',
  styleUrl: './pcb-variants-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbVariantsDialogComponent {
  readonly open = input.required<boolean>();
  readonly facts = input<PcbAdvancedAnswer>(null);
  readonly submitted = output<VariantsAnswer>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly read = computed(() => {
    const facts = this.facts();
    return facts !== null && !Array.isArray(facts) && 'active' in facts && 'variants' in facts ? (facts as PcbVariantsFacts) : null;
  });
  protected readonly drafts = signal<VariantDraft[]>([]);
  protected readonly active = signal('');
  /** The variant the table shows, by its place in `drafts`. */
  protected readonly shown = signal(0);
  protected readonly newName = signal('');

  private readonly reset = effect(() => {
    const read = this.read();
    if (read === null) return;
    untracked(() => {
      this.drafts.set(read.variants.map(draftOf));
      this.active.set(read.active);
      this.shown.set(0);
      this.newName.set('');
    });
  });

  protected readonly current = computed(() => this.drafts()[this.shown()] ?? null);
  /** Whether every variant has a name of its own. */
  protected readonly valid = computed(() => {
    const names = this.drafts().map((draft) => draft.name.trim().toUpperCase());
    return names.every((name) => name !== '') && new Set(names).size === names.length;
  });

  protected rowOf(draft: VariantDraft, part: number): VariantRow {
    return draft.rows.get(part) ?? { fitted: true, value: '' };
  }

  protected setRow(part: number, change: Partial<VariantRow>): void {
    const at = this.shown();
    this.drafts.update((drafts) =>
      drafts.map((draft, i) => {
        if (i !== at) return draft;
        const rows = new Map(draft.rows);
        rows.set(part, { ...this.rowOf(draft, part), ...change });
        return { ...draft, rows };
      }),
    );
  }

  protected add(): void {
    const name = this.newName().trim();
    if (name === '' || this.drafts().some((draft) => draft.name.trim().toUpperCase() === name.toUpperCase())) return;
    this.drafts.update((drafts) => [...drafts, { name, rows: new Map() }]);
    this.shown.set(this.drafts().length - 1);
    this.newName.set('');
  }

  protected remove(): void {
    const at = this.shown();
    const removed = this.drafts()[at];
    if (removed === undefined) return;
    this.drafts.update((drafts) => drafts.filter((_, i) => i !== at));
    if (this.active().toUpperCase() === removed.name.trim().toUpperCase()) this.active.set('');
    this.shown.set(Math.max(0, at - 1));
  }

  protected rename(name: string): void {
    const at = this.shown();
    const before = this.drafts()[at]?.name ?? '';
    this.drafts.update((drafts) => drafts.map((draft, i) => (i === at ? { ...draft, name } : draft)));
    if (this.active() !== '' && this.active().toUpperCase() === before.trim().toUpperCase()) this.active.set(name.trim());
  }

  protected apply(): void {
    if (!this.valid()) return;
    const variants = this.drafts().map(settingsOf);
    const active = variants.some((variant) => variant.name.toUpperCase() === this.active().toUpperCase()) ? this.active() : '';
    this.submitted.emit({ variants, active });
  }
}
