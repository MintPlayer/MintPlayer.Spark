import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { SendAnswer } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsRadioComponent } from '@mintplayer/ng-bootstrap/radio';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { PcbBlockFacts, PcbNamedPart } from '../annotate/annotation.protocol';
import { ON_NO_BOARD } from './design-boards';
import type { BoardRow } from './pcb-boards-page';
import { PcbCopperSelectComponent } from './pcb-copper-select.component';

/** One way to send what was selected: which parts go, and the nets that are cut for it. */
interface Way {
  readonly parts: readonly PcbNamedPart[];
  /** Null when nobody counted them: what was selected, and nothing else. */
  readonly nets: readonly string[] | null;
  readonly cut: boolean;
  readonly text: 'app.pcbSendWhole' | 'app.pcbSendDivision' | 'app.pcbSendOnly';
}

/** The target that makes a board first. */
const NEW_BOARD = -2;

const sameParts = (a: readonly PcbNamedPart[], b: readonly PcbNamedPart[]): boolean => a.length === b.length && a.every(({ part }) => b.some((other) => other.part === part));

/**
 * "Send to board" (docs/mercator_multi_board_PRD.md D8, D44): what is joined by signals goes as one. The form names what that is, offers the
 * places where it can be parted with the fewest nets cut, and asks where it goes. The chosen parts are lit up in the drawing meanwhile.
 */
@Component({
  selector: 'app-pcb-send-dialog',
  imports: [
    BsButtonTypeDirective,
    BsFormComponent,
    BsFormControlDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsRadioComponent,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    PcbCopperSelectComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-send-dialog.component.html',
  styleUrl: './pcb-boards-dialogs.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbSendDialogComponent {
  readonly open = input.required<boolean>();
  readonly facts = input<PcbBlockFacts | null>(null);
  /** The boards of the implementation in view. */
  readonly boards = input.required<readonly BoardRow[]>();
  readonly submitted = output<SendAnswer>();
  readonly dismissed = output<void>();
  /** The parts that would go, to be lit up. */
  readonly lit = output<readonly number[]>();

  protected readonly colors = Color;
  protected readonly noBoard = ON_NO_BOARD;
  protected readonly newBoard = NEW_BOARD;

  protected readonly ways = computed<readonly Way[]>(() => {
    const facts = this.facts();
    if (facts === null) return [];
    const ways: Way[] = [{ parts: facts.block, nets: [], cut: false, text: 'app.pcbSendWhole' }];
    for (const { parts, nets } of facts.divisions) ways.push({ parts, nets, cut: true, text: 'app.pcbSendDivision' });
    if (!ways.some(({ parts }) => sameParts(parts, facts.selected))) ways.push({ parts: facts.selected, nets: null, cut: true, text: 'app.pcbSendOnly' });
    return ways;
  });
  protected readonly chosen = signal(0);
  protected readonly way = computed<Way | null>(() => this.ways()[this.chosen()] ?? null);
  protected readonly target = signal(NEW_BOARD);
  protected readonly name = signal('');
  protected readonly copper = signal(2);
  /** One layer: on the bottom, where the leads of the parts are soldered. */
  protected readonly copperBottom = signal(true);

  /** The boards it can go to: not the one it is on. */
  protected readonly targets = computed(() => this.boards().filter(({ id }) => id !== this.facts()?.board));

  private readonly reset = effect(() => {
    const facts = this.facts();
    if (facts === null || !this.open()) return;
    untracked(() => {
      // A block that is all there is on its board would only empty that board: then the first division is what was meant.
      const source = this.boards().find(({ id }) => id === facts.board);
      this.chosen.set(source !== undefined && facts.divisions.length > 0 && facts.block.length >= source.parts ? 1 : 0);
      this.target.set(this.targets()[0]?.id ?? NEW_BOARD);
      this.name.set('');
      const active = this.boards().find((board) => board.active);
      this.copper.set(active?.copper ?? 2);
      this.copperBottom.set(active?.copper !== 1 || active.copperBottom);
    });
  });
  private readonly light = effect(() => {
    const way = this.way();
    if (this.open() && way !== null) this.lit.emit(way.parts.map(({ part }) => part));
  });

  /** A new board wants a name of its own. */
  protected readonly valid = computed(() => {
    if (this.way() === null) return false;
    const name = this.name().trim().toUpperCase();
    return this.target() !== NEW_BOARD || (name !== '' && !this.boards().some((board) => board.name.toUpperCase() === name));
  });

  protected names(parts: readonly PcbNamedPart[]): string {
    return parts.map(({ designator }) => designator).join(', ');
  }

  protected apply(): void {
    const way = this.way();
    if (way === null || !this.valid()) return;
    const like = this.boards().find(({ active }) => active)?.id;
    const copper = { copperLayers: this.copper(), ...(this.copper() === 1 ? { copperBottom: this.copperBottom() } : {}) };
    const board = this.target() === NEW_BOARD ? { name: this.name().trim(), ...copper, ...(like === undefined ? {} : { like }) } : this.target();
    this.submitted.emit({ parts: way.parts.map(({ part }) => part), board, cut: way.cut });
  }
}
