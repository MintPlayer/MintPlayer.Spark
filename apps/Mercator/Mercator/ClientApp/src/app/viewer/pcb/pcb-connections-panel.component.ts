import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PcbConnectionKind } from '@mintplayer/mercator-cad';
import { stackNets, suggestedOrders, type ConnectionChange, type StackOrder } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsDropdownDirective, BsDropdownItemComponent, BsDropdownMenuComponent } from '@mintplayer/ng-bootstrap/dropdown';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import type { PcbBoardState, PcbConnectionRow, PcbContactRow, PcbPlugRow, PcbStackRow } from '../annotate/annotation.protocol';
import { CONNECTION_KINDS, connectionNote, connectionOrder, connectionTitle, connectorChoices, connectorTitle, passing, sizesOf, type ConnectorChoice } from './connections';
import type { PcbBoardsPage } from './pcb-boards-page';

/**
 * The Connections window (docs/mercator_multi_board_PRD.md D17): what joins the boards of the implementation in view. On top what still needs the user: nets
 * that found no pin, and supplies nothing takes to another board. Then the connections; the chosen one with its kind, its connector, the boards it is on and
 * its pins, which light up their net and change places by picking two. A stack's boards follow, in their order (D41), and the supplies with
 * their currents (D13). Mercator makes and grows the connections itself; here the user has the last word.
 */
@Component({
  selector: 'app-pcb-connections-panel',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsDropdownDirective,
    BsDropdownItemComponent,
    BsDropdownMenuComponent,
    BsFormComponent,
    BsFormControlDirective,
    BsSelectComponent,
    BsSelectOption,
    BsTableComponent,
    FormsModule,
    SparkIconComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-connections-panel.component.html',
  styleUrl: './pcb-connections-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The rest goes to the drawing: Ctrl+Z takes a change back, a letter starts a command.
  host: { 'data-own-keys': 'ArrowDown ArrowUp Enter Space' },
})
export class PcbConnectionsPanelComponent {
  private readonly lang = inject(SparkLanguageService);

  /** The state of the board in view; null when the drawing is no design. */
  readonly state = input.required<PcbBoardState | null>();
  readonly boards = input.required<PcbBoardsPage>();
  /** The user wants the drawing of a cable. */
  readonly draw = output<PcbConnectionRow>();

  protected readonly colors = Color;
  protected readonly kinds = CONNECTION_KINDS;
  protected readonly titleOf = connectionTitle;
  protected readonly choices = connectorChoices;
  protected readonly sizes = sizesOf;
  protected readonly noteOf = connectionNote;

  protected readonly wiring = computed(() => this.state()?.wiring ?? null);
  private readonly chosenId = signal<number | null>(null);
  /** The connections there were when the user asked for another: the one that comes is the chosen one, until the user chooses. */
  private readonly before = signal<ReadonlySet<number> | null>(null);
  protected readonly chosen = computed<PcbConnectionRow | null>(() => {
    const all = this.wiring()?.connections ?? [];
    const before = this.before();
    const made = before === null ? undefined : all.find(({ id, own }) => own && !before.has(id));
    return made ?? all.find(({ id }) => id === this.chosenId()) ?? all[0] ?? null;
  });
  /** The pin that is to change places, by its number; another connection has none picked. */
  protected readonly picked = linkedSignal<number | undefined, number | null>({ source: () => this.chosen()?.id, computation: () => null });
  protected readonly pickedRow = computed<PcbContactRow | null>(() => this.chosen()?.contacts.find(({ number }) => number === this.picked()) ?? null);
  /** The other connections that the picked pin's net could go over: those with two of the boards that need it. */
  protected readonly elsewhere = computed<readonly PcbConnectionRow[]>(() => {
    const row = this.pickedRow();
    if (row === null || row.net === 0 || row.supply) return [];
    return (this.wiring()?.connections ?? []).filter((one) => one !== this.chosen() && one.plugs.filter(({ board }) => row.users.includes(board)).length > 1);
  });

  /** The stack of the chosen connection. */
  protected readonly stack = computed<PcbStackRow | null>(() => this.wiring()?.stacks.find(({ id }) => id === this.chosen()?.stack) ?? null);
  /** The pins that only pass through a board of the stack, over all its connections. */
  protected readonly passes = computed(() => this.stackConnections().reduce((sum, connection) => sum + passing(connection), 0));
  private readonly stackConnections = computed(() => (this.wiring()?.connections ?? []).filter(({ stack }) => stack !== null && stack === this.stack()?.id));
  /** The orders suggested for the stack, until it changes or the user is done with them. */
  protected readonly orders = linkedSignal<PcbStackRow | null, readonly StackOrder[] | null>({ source: this.stack, computation: () => null });

  /** The form of a new connection, while it is open. */
  protected readonly adding = signal<{ readonly from: number; readonly to: number; readonly kind: PcbConnectionKind } | null>(null);

  protected readonly supplies = computed(() => (this.wiring()?.nets ?? []).filter(({ supply }) => supply));
  protected readonly others = computed(() => (this.wiring()?.nets ?? []).filter(({ supply, name }) => !supply && name !== ''));

  protected markSupply(net: unknown): void {
    this.boards().markNet(String(net), { supply: true });
  }

  protected choose(id: number): void {
    this.before.set(null);
    this.chosenId.set(id);
  }

  protected change(change: ConnectionChange): void {
    this.boards().connection(change);
  }

  /** "J2 on Main". */
  protected plugText(plug: PcbPlugRow): string {
    return this.filled('app.pcbConnectionPlug', plug.designator, this.boards().boardName(plug.board));
  }

  protected filled(key: string, ...values: (string | number)[]): string {
    return values.reduce<string>((text, value, at) => text.replace(`{${at}}`, String(value)), this.lang.t(key));
  }

  protected colorOf(board: number): string {
    return this.boards().rows().find(({ id }) => id === board)?.color ?? '';
  }

  /** "2.54 mm, 2 rows". */
  protected connectorText(choice: ConnectorChoice): string {
    return connectorTitle(choice, (key) => this.lang.t(key), this.lang.language());
  }

  protected kindOf({ kind }: PcbConnectionRow): PcbConnectionKind {
    return CONNECTION_KINDS.find(({ name }) => name === kind)!.kind;
  }

  protected orderOf(connection: PcbConnectionRow): string | null {
    return connectionOrder(connection, (key) => this.lang.t(key));
  }

  protected isConnector({ family, rows }: PcbConnectionRow, choice: ConnectorChoice): boolean {
    return choice.family === family && choice.rows === rows;
  }

  protected connectorOf(connection: PcbConnectionRow): ConnectorChoice | null {
    return this.connectors().find((choice) => this.isConnector(connection, choice)) ?? null;
  }
  /** The chosen connection's connectors: the same objects while its kind is, as a select compares them. */
  protected readonly connectors = computed(() => connectorChoices(this.kindOfChosen()));
  private readonly kindOfChosen = computed(() => this.chosen()?.kind ?? 'stacked');

  protected readonly sizesOfChosen = computed(() => {
    const connection = this.chosen();
    if (connection === null) return [];
    const sizes = sizesOf(connection);
    return sizes.includes(connection.pins) ? sizes : [connection.pins, ...sizes];
  });

  protected valueOf(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  /** An empty field, or no number, gives back the default. */
  protected numberOf(event: Event): number {
    const value = Number(this.valueOf(event).replace(',', '.'));
    return Number.isFinite(value) && value > 0 ? value : 0;
  }

  /** A pin picked: the first waits for the second, which changes places with it. */
  protected pick(connection: PcbConnectionRow, number: number): void {
    const first = this.picked();
    this.picked.set(first === null ? number : null);
    if (first !== null && first !== number) this.change({ do: 'swap', connection: connection.id, contacts: [first, number] });
  }

  protected carry(connection: PcbConnectionRow, net: number, to: number | null): void {
    this.picked.set(null);
    if (to !== null) this.change({ do: 'carry', connection: connection.id, net, to });
  }

  protected free(connection: PcbConnectionRow, contact: number): void {
    this.picked.set(null);
    this.change({ do: 'free', connection: connection.id, contact });
  }

  /** The boards of a stack from the top down, as they lie. */
  protected fromTop(stack: PcbStackRow): PcbStackRow['boards'] {
    return [...stack.boards].reverse();
  }

  /** A board one place up or down. */
  protected move(stack: PcbStackRow, board: number, up: boolean): void {
    const boards = stack.boards.map((one) => one.board);
    const at = boards.indexOf(board);
    const to = at + (up ? 1 : -1);
    [boards[at], boards[to]] = [boards[to], boards[at]];
    this.change({ do: 'order', stack: stack.id, boards });
  }

  protected suggest(stack: PcbStackRow): void {
    this.orders.set(suggestedOrders(stack.boards.map(({ board }) => board), stackNets(this.stackConnections())));
  }

  /** "Display, Main, Power": from the top down, as the list shows them. */
  protected orderText({ boards }: StackOrder): string {
    return [...boards].reverse().map((board) => this.boards().boardName(board)).join(', ');
  }

  protected sameOrder(stack: PcbStackRow, { boards }: StackOrder): boolean {
    return boards.every((board, at) => stack.boards[at]?.board === board);
  }

  protected startAdding(): void {
    const [from, to] = this.boards().rows();
    if (to !== undefined) this.adding.set({ from: from.id, to: to.id, kind: PcbConnectionKind.Stacked });
  }

  protected add(): void {
    const adding = this.adding();
    this.adding.set(null);
    if (adding === null || adding.from === adding.to) return;
    this.before.set(new Set(this.wiring()?.connections.map(({ id }) => id)));
    this.change({ do: 'new', boards: [adding.from, adding.to], kind: adding.kind });
  }

  /** A connection for the supplies that stand apart between two boards. */
  protected join([from, to]: readonly [number, number]): void {
    const nets = this.wiring()?.apart.filter(({ boards }) => boards.includes(from) && boards.includes(to)).length ?? 1;
    this.change({ do: 'new', boards: [from, to], kind: PcbConnectionKind.Stacked, nets });
  }

  protected useText(row: PcbContactRow, at: number): string {
    return this.lang.t(row.net === 0 ? 'app.pcbPinSpare' : row.uses[at] === 'used' ? 'app.pcbPinUsed' : row.uses[at] === 'passes' ? 'app.pcbPinPasses' : 'app.pcbPinIdle');
  }
}
