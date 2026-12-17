import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { PcbBoardFormat, PcbFabFacts } from '../annotate/annotation.protocol';
import type { BoardExportChoice } from './pcb-outputs';

/** The formats BOARDEXPORT offers, in the form's order. */
export const BOARD_FORMATS: readonly { readonly value: PcbBoardFormat; readonly label: string }[] = [
  { value: 'dxf', label: 'DXF' },
  { value: 'dwg', label: 'DWG' },
  { value: 'pdf', label: 'PDF' },
];

/**
 * BOARDEXPORT's form (docs/mercator_pcb_PRD.md §5.7 F6): the board as a drawing, every layer named as KiCad names it, as DXF or DWG;
 * or the layers chosen plotted to a PDF at the board's real size (an assembly drawing, a check print).
 */
@Component({
  selector: 'app-pcb-board-export-dialog',
  imports: [
    BsButtonTypeDirective,
    BsCheckboxComponent,
    BsFormComponent,
    BsGridColumnDirective,
    BsGridComponent,
    BsGridRowDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-board-export-dialog.component.html',
  styleUrl: './pcb-rules-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbBoardExportDialogComponent {
  readonly open = input.required<boolean>();
  /** The board's layers; null while the worker reads them. */
  readonly facts = input<PcbFabFacts | null>(null);
  readonly busy = input(false);
  readonly submitted = output<BoardExportChoice>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly formats = BOARD_FORMATS;
  protected readonly format = signal<PcbBoardFormat>('dxf');
  protected readonly shown = signal<ReadonlySet<string>>(new Set());
  protected readonly valid = computed(() => this.format() !== 'pdf' || this.shown().size > 0);

  constructor() {
    // Every layer is shown at first.
    effect(() => {
      const facts = this.facts();
      untracked(() => this.shown.set(new Set(facts?.layers ?? [])));
    });
  }

  protected toggle(layer: string, on: boolean): void {
    this.shown.update((shown) => {
      const next = new Set(shown);
      if (on) next.add(layer);
      else next.delete(layer);
      return next;
    });
  }

  protected apply(): void {
    const facts = this.facts();
    if (facts === null || !this.valid() || this.busy()) return;
    const all = this.shown().size === facts.layers.length;
    this.submitted.emit({ format: this.format(), layers: this.format() !== 'pdf' || all ? null : facts.layers.filter((layer) => this.shown().has(layer)) });
  }
}
