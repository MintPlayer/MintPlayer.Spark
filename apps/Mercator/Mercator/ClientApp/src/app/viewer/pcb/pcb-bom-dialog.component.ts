import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsToggleButtonComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { PcbBomPart } from '../annotate/annotation.protocol';
import { bomColumns, bomGroups, type BomEdit, type BomGroup } from './pcb-outputs';

/**
 * BOM (docs/mercator_pcb_PRD.md §5.7 F5, D19): the design's parts grouped by component, footprint and parameters, each group's
 * designators and count. A parameter typed once is set on every part of the groups chosen (an LCSC number for every 10k 0603), as one
 * step; an empty value drops the part's own and the component's shows again.
 */
@Component({
  selector: 'app-pcb-bom-dialog',
  imports: [
    BsButtonTypeDirective,
    BsFormComponent,
    BsFormControlDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsTableComponent,
    BsToggleButtonComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-bom-dialog.component.html',
  styleUrl: './pcb-bom-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbBomDialogComponent {
  readonly open = input.required<boolean>();
  /** Null while the worker reads them. */
  readonly parts = input<readonly PcbBomPart[] | null>(null);
  readonly submitted = output<BomEdit>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly groups = computed<BomGroup[]>(() => bomGroups(this.parts() ?? []));
  protected readonly columns = computed(() => bomColumns(this.groups()));
  /** The groups chosen, by key. */
  protected readonly chosen = signal<ReadonlySet<string>>(new Set());
  protected readonly name = signal('');
  protected readonly value = signal('');
  protected readonly canSet = computed(() => this.chosen().size > 0 && this.name().trim() !== '');

  constructor() {
    // A list read again keeps the groups that are still there chosen (a group's key changes with what was set).
    effect(() => {
      const keys = new Set(this.groups().map((group) => group.key));
      untracked(() => this.chosen.update((chosen) => new Set([...chosen].filter((key) => keys.has(key)))));
    });
  }

  protected toggle(group: BomGroup, on: boolean): void {
    this.chosen.update((chosen) => {
      const next = new Set(chosen);
      if (on) next.add(group.key);
      else next.delete(group.key);
      return next;
    });
  }

  /** A cell's parameter chosen as the one to set, with its value to start from. */
  protected pick(group: BomGroup, name: string): void {
    this.chosen.set(new Set([group.key]));
    this.name.set(name);
    this.value.set(group.parameters[name] ?? '');
  }

  protected apply(): void {
    if (!this.canSet()) return;
    const parts = this.groups()
      .filter((group) => this.chosen().has(group.key))
      .flatMap((group) => group.parts);
    this.submitted.emit({ parts, name: this.name().trim(), value: this.value() });
  }
}
