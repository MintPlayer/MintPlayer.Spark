import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { SplitBalance } from '@mintplayer/mercator-pcb';
import type { SplitAnswer } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import type { PcbNamedPart, PcbSplitFacts, PcbSplitLink } from '../annotate/annotation.protocol';
import { connectorTitle } from './connections';
import type { BoardRow, ImplementationRow, SplitQuestion } from './pcb-boards-page';

/** A board as the user says it: 0 for a size that follows from its parts. The key stays with it when one before it is taken away. */
interface BoardField {
  readonly key: number;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly closed: boolean;
}

/** The choice of nobody: Mercator says which board. */
const FREE = -1;
/** More boards than this don't make a proposal anybody can read. */
const MOST_BOARDS = 12;

/**
 * "Suggest a split" (docs/mercator_multi_board_PRD.md D18, D19): Mercator divides the parts of the design over the boards the user asks for. Each change
 * in the form brings a new proposal; parts can be put on a board and signals kept on one, and nothing happens to the design before it is accepted.
 */
@Component({
  selector: 'app-pcb-split-dialog',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsCheckboxComponent,
    BsFormComponent,
    BsFormControlDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    SparkIconComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-split-dialog.component.html',
  styleUrl: './pcb-split-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbSplitDialogComponent {
  private readonly lang = inject(SparkLanguageService);

  readonly open = input.required<boolean>();
  /** The proposal; null until there is one. */
  readonly facts = input<PcbSplitFacts | null>(null);
  /** The proposal is being made again: what `facts` says is from before the last change. */
  readonly busy = input(false);
  /** The boards of the implementation in view: a design that has several starts with those names. */
  readonly rows = input.required<readonly BoardRow[]>();
  readonly implementations = input.required<readonly ImplementationRow[]>();
  readonly asked = output<SplitQuestion>();
  readonly submitted = output<SplitAnswer>();
  readonly dismissed = output<void>();
  /** The chosen parts, to be lit up in the drawing. */
  readonly lit = output<readonly number[]>();

  protected readonly colors = Color;
  protected readonly free = FREE;
  protected readonly balances: readonly { readonly key: SplitBalance; readonly text: string }[] = [
    { key: 'few', text: 'app.pcbSplitFew' },
    { key: 'between', text: 'app.pcbSplitBetween' },
    { key: 'even', text: 'app.pcbSplitEven' },
  ];

  protected readonly name = signal('');
  protected readonly boards = signal<readonly BoardField[]>([]);
  protected readonly balance = signal<SplitBalance>('between');
  /** The board each part is put on, by the board's key. */
  private readonly fixed = signal<ReadonlyMap<number, number>>(new Map());
  /** The signals that are not cut; null while they are still those the design has marked. */
  private readonly kept = signal<readonly string[] | null>(null);
  /** The parts the user pressed on. */
  protected readonly chosen = signal<ReadonlySet<number>>(new Set());
  private nextKey = 0;

  private readonly reset = effect(() => {
    if (!this.open()) return;
    untracked(() => {
      const names = this.rows().map(({ name }) => name);
      this.boards.set(names.length > 1 ? names.map((name) => this.made(name)) : [1, 2].map((n) => this.made(this.numbered(n))));
      this.name.set(this.unused(this.lang.t('app.pcbSplitProposal'), this.implementations()));
      this.balance.set('between');
      this.fixed.set(new Map());
      this.kept.set(null);
      this.chosen.set(new Set());
    });
  });

  /** What the proposal follows from. A name is no part of it. */
  private readonly question = computed<SplitQuestion>(
    () => {
      const boards = this.boards();
      return {
        boards: boards.map(({ width, height, closed }) => ({ width, height, closed })),
        balance: this.balance(),
        fixed: [...this.fixed()].map(([part, key]) => ({ part, board: boards.findIndex((board) => board.key === key) })),
        kept: this.kept(),
      };
    },
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );
  private readonly asking = effect(() => {
    const question = this.question();
    if (this.open() && question.boards.length > 0) untracked(() => this.asked.emit(question));
  });
  private readonly lighting = effect(() => {
    const chosen = this.chosen();
    if (this.open()) untracked(() => this.lit.emit([...chosen]));
  });

  /** The proposal per board, while there is one for as many boards as the form has. */
  protected readonly proposed = computed(() => {
    const facts = this.facts();
    return facts !== null && facts.boards.length === this.boards().length ? facts.boards : null;
  });

  /** The chosen parts, by designator. */
  protected readonly chosenNames = computed(() => {
    const chosen = this.chosen();
    return this.named((this.facts()?.boards ?? []).flatMap(({ parts }) => parts).filter(({ part }) => chosen.has(part)));
  });

  /** The board all chosen parts are put on; nobody's choice when they differ. */
  protected readonly target = computed(() => {
    const fixed = this.fixed();
    const keys = new Set([...this.chosen()].map((part) => fixed.get(part) ?? FREE));
    return keys.size === 1 ? [...keys][0] : FREE;
  });

  protected readonly valid = computed(() => !this.busy() && this.proposed() !== null && this.apart());

  /** Whether the implementation and its boards each have a name of their own. */
  protected readonly apart = computed(() => {
    const names = this.boards().map(({ name }) => name.trim().toUpperCase());
    const name = this.name().trim().toUpperCase();
    return name !== '' && !this.implementations().some((one) => one.name.toUpperCase() === name) && names.every((each, at) => each !== '' && names.indexOf(each) === at);
  });

  protected readonly mayAdd = computed(() => this.boards().length < MOST_BOARDS);

  private made(name: string): BoardField {
    return { key: this.nextKey++, name, width: 0, height: 0, closed: false };
  }

  private numbered(n: number): string {
    return this.lang.t('app.pcbBoardNumber').replace('{n}', String(n));
  }

  /** A name as it is, or with the first number that makes it differ from the others. */
  private unused(name: string, others: readonly { readonly name: string }[]): string {
    const taken = new Set(others.map((other) => other.name.toUpperCase()));
    for (let n = 1; ; n++) {
      const tried = n === 1 ? name : `${name} ${n}`;
      if (!taken.has(tried.toUpperCase())) return tried;
    }
  }

  protected add(): void {
    const taken = new Set(this.boards().map(({ name }) => name.trim().toUpperCase()));
    // One more number than there are boards: one of them is free.
    const names = Array.from({ length: taken.size + 1 }, (_, at) => this.numbered(this.boards().length + 1 + at));
    this.boards.update((boards) => [...boards, this.made(names.find((name) => !taken.has(name.toUpperCase())) ?? names[0])]);
  }

  protected remove(key: number): void {
    this.fixed.update((fixed) => new Map([...fixed].filter(([, board]) => board !== key)));
    this.boards.update((boards) => boards.filter((board) => board.key !== key));
  }

  protected change(key: number, change: Partial<Omit<BoardField, 'key'>>): void {
    this.boards.update((boards) => boards.map((board) => (board.key === key ? { ...board, ...change } : board)));
  }

  protected resize(key: number, side: 'width' | 'height', typed: string): void {
    const value = Number(typed);
    this.change(key, { [side]: Number.isFinite(value) && value > 0 ? value : 0 });
  }

  protected isFixed(part: number): boolean {
    return this.fixed().has(part);
  }

  /** A part, or what it stays together with, chosen or not any more. */
  protected choose(part: number): void {
    const unit = this.facts()?.units.find((parts) => parts.includes(part)) ?? [part];
    this.chosen.update((chosen) => {
      const now = new Set(chosen);
      for (const one of unit) if (chosen.has(part)) now.delete(one);
      else now.add(one);
      return now;
    });
  }

  protected chooseSheet(parts: readonly number[]): void {
    this.chosen.set(new Set(parts));
  }

  protected clear(): void {
    this.chosen.set(new Set());
  }

  /** The chosen parts go on this board whatever else is proposed; `FREE` leaves them to Mercator again. */
  protected put(key: number): void {
    this.fixed.update((fixed) => {
      const now = new Map(fixed);
      for (const part of this.chosen()) if (key === FREE) now.delete(part);
      else now.set(part, key);
      return now;
    });
  }

  /** A signal that has to stay on one board, or may be cut again. */
  protected keep(net: string, kept: boolean): void {
    const now = this.facts()?.kept ?? [];
    this.kept.set(kept ? [...new Set([...now, net])].sort() : now.filter((one) => one !== net));
  }

  protected named(parts: readonly PcbNamedPart[]): string {
    return parts.map(({ designator }) => designator).join(', ');
  }

  protected filled(key: string, ...values: (string | number)[]): string {
    return values.reduce<string>((text, value, at) => text.replace(`{${at}}`, String(value)), this.lang.t(key));
  }

  protected percent(full: number): number {
    return Math.round(Math.min(full, 9.99) * 100);
  }

  /** "Main – Display". */
  protected linkBoards({ boards }: PcbSplitLink): string {
    return boards.map((at) => this.boards()[at]?.name ?? '').join(' – ');
  }

  protected connector(link: PcbSplitLink): string {
    return connectorTitle(link, (key) => this.lang.t(key), this.lang.language());
  }

  protected apply(): void {
    const proposed = this.proposed();
    if (proposed === null || !this.valid()) return;
    this.submitted.emit({
      name: this.name().trim(),
      boards: this.boards().map(({ name }, at) => ({ name: name.trim(), width: proposed[at].width, height: proposed[at].height, parts: proposed[at].parts.map(({ part }) => part) })),
      kept: this.facts()!.kept,
    });
  }
}
