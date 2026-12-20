import { ChangeDetectionStrategy, Component, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { TakeLayoutAnswer } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { PcbLayoutFacts } from '../annotate/annotation.protocol';

/**
 * TAKELAYOUT's form (docs/mercator_multi_board_PRD.md D43): the parts that are on both boards get the places they have on a board of another
 * implementation. It says which move, which stand as they do there already, and which only this board has and stay.
 */
@Component({
  selector: 'app-pcb-take-layout-dialog',
  imports: [BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, BsSelectComponent, BsSelectOption, FormsModule, TranslateKeyPipe],
  templateUrl: './pcb-take-layout-dialog.component.html',
  styleUrl: './pcb-boards-dialogs.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbTakeLayoutDialogComponent {
  readonly open = input.required<boolean>();
  /** The boards of the other implementations, named with theirs. */
  readonly boards = input.required<readonly { readonly id: number; readonly name: string }[]>();
  readonly facts = input<PcbLayoutFacts | null>(null);
  /** Another board chosen: the page asks the worker about it. */
  readonly asked = output<number>();
  readonly submitted = output<TakeLayoutAnswer>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly from = signal<number | null>(null);
  protected readonly copper = signal(true);
  protected readonly outline = signal(false);
  protected readonly rules = signal(false);

  private readonly reset = effect(() => {
    if (!this.open()) return;
    untracked(() => {
      this.from.set(null);
      this.copper.set(true);
      this.outline.set(false);
      this.rules.set(false);
    });
  });

  /** The board that the worker found to have the most of the same parts. */
  private readonly found = effect(() => {
    const facts = this.facts();
    if (facts !== null) untracked(() => this.from.set(facts.from));
  });

  protected choose(board: number): void {
    this.from.set(board);
    this.asked.emit(board);
  }

  protected apply(): void {
    const facts = this.facts();
    if (facts !== null) this.submitted.emit({ from: facts.from, copper: this.copper(), outline: this.outline(), rules: this.rules() });
  }
}
