import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { BoardFormRequest, BoardsChange } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsColorPickerComponent } from '@mintplayer/ng-bootstrap/color-picker';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { BoardRow, ImplementationRow } from './pcb-boards-page';
import { PcbCopperSelectComponent } from './pcb-copper-select.component';

const TITLES: Readonly<Record<BoardFormRequest['form'], string>> = {
  newBoard: 'app.cmdPcbNewBoard',
  board: 'app.pcbBoardFormBoard',
  newImplementation: 'app.cmdPcbNewImplementation',
  implementation: 'app.pcbBoardFormImplementation',
};

/**
 * The form of a board or an implementation (docs/mercator_multi_board_PRD.md D2, D42): a new one, or the name (and a board's colour on the sheets)
 * of one that is there. A new board takes the rules, the thickness and the finish of one the user picks. A new implementation starts with one
 * empty board, or as a copy of another with what stands on its boards.
 */
@Component({
  selector: 'app-pcb-board-form-dialog',
  imports: [
    BsButtonTypeDirective,
    BsColorPickerComponent,
    BsFormComponent,
    BsFormControlDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    PcbCopperSelectComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-board-form-dialog.component.html',
  styleUrl: './pcb-boards-dialogs.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbBoardFormDialogComponent {
  readonly open = input.required<boolean>();
  readonly about = input<BoardFormRequest | null>(null);
  readonly boards = input.required<readonly BoardRow[]>();
  readonly implementations = input.required<readonly ImplementationRow[]>();
  readonly submitted = output<readonly BoardsChange[]>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly title = computed(() => TITLES[this.about()?.form ?? 'newBoard']);
  protected readonly name = signal('');
  protected readonly copper = signal(2);
  /** One layer: on the bottom, where the leads of the parts are soldered. */
  protected readonly copperBottom = signal(true);
  /** The board whose settings a new one takes; null for none. */
  protected readonly like = signal<number | null>(null);
  /** The implementation a new one is a copy of; null for an empty one. */
  protected readonly copyOf = signal<number | null>(null);
  protected readonly color = signal('#000000');
  /** How many of the board are made (D33). */
  protected readonly count = signal(1);

  /** The board the form is about, when it is about one that is there. */
  private readonly board = computed(() => {
    const about = this.about();
    return about?.form === 'board' ? (this.boards().find(({ id }) => id === about.board) ?? null) : null;
  });
  private readonly implementation = computed(() => {
    const about = this.about();
    return about?.form === 'implementation' ? (this.implementations().find(({ id }) => id === about.implementation) ?? null) : null;
  });

  private readonly reset = effect(() => {
    if (!this.open() || this.about() === null) return;
    untracked(() => {
      const active = this.boards().find((board) => board.active);
      this.name.set(this.board()?.name ?? this.implementation()?.name ?? '');
      this.color.set(this.board()?.color ?? '#000000');
      this.count.set(this.board()?.count ?? 1);
      this.copper.set(active?.copper ?? 2);
      this.copperBottom.set(active?.copper !== 1 || active.copperBottom);
      this.like.set(active?.id ?? null);
      this.copyOf.set(this.implementations().find((one) => one.active)?.id ?? null);
    });
  });

  /** A name of its own among the others of its kind. */
  protected readonly valid = computed(() => {
    const name = this.name().trim().toUpperCase();
    const form = this.about()?.form;
    const others = form === 'newBoard' || form === 'board' ? this.boards().filter((board) => board !== this.board()) : this.implementations().filter((one) => one !== this.implementation());
    return name !== '' && Number.isInteger(this.count()) && this.count() >= 1 && !others.some((other) => other.name.toUpperCase() === name);
  });

  protected apply(): void {
    const about = this.about();
    if (about === null || !this.valid()) return;
    const name = this.name().trim();
    const like = this.like();
    const copyOf = this.copyOf();
    const copper = { copperLayers: this.copper(), ...(this.copper() === 1 ? { copperBottom: this.copperBottom() } : {}) };
    const changes: BoardsChange[] = [];
    if (about.form === 'newBoard') changes.push({ do: 'new', board: { name, ...copper, ...(like === null ? {} : { like }) } });
    else if (about.form === 'newImplementation') changes.push({ do: 'newImplementation', name, board: { name: '', ...copper, ...(like === null ? {} : { like }) }, ...(copyOf === null ? {} : { copyOf }) });
    else if (about.form === 'implementation') changes.push({ do: 'renameImplementation', implementation: about.implementation, name });
    else {
      if (name !== this.board()?.name) changes.push({ do: 'rename', board: about.board, name });
      if (this.color().toLowerCase() !== this.board()?.color.toLowerCase()) changes.push({ do: 'color', board: about.board, color: this.color() });
      if (this.count() !== this.board()?.count) changes.push({ do: 'count', board: about.board, count: this.count() });
    }
    this.submitted.emit(changes);
  }
}
