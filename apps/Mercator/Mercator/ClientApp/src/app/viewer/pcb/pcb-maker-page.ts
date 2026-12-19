import { computed, signal, untracked, type Signal } from '@angular/core';
import { makerDiffers, makerIsStale, raisedSizes, sizesOf, startSizes, type Modification, type PcbMakerFacts, type PcbOp, type PcbSizes } from '@mintplayer/mercator-snap';
import type { PcbBoardRow, PcbBoardState } from '../annotate/annotation.protocol';
import type { PcbMakersService } from './pcb-makers.service';

// Who makes the board in view (docs/mercator_pcb_quality_PRD.md Q-D21d): the board's own maker, else the account's, else none. Choosing one changes
// no copper. The check then runs at once, and lists what that maker cannot make.

export interface MakerPageHost {
  readonly makers: PcbMakersService;
  readonly state: Signal<PcbBoardState | null>;
  /** The board in view, by its id; null on a sheet of a design without one. */
  readonly board: Signal<number | null>;
  /** The open drawing, so that a board's number is only known in its own design. */
  readonly drawing: Signal<string>;
  /** This tab may change the drawing. */
  readonly editing: Signal<boolean>;
  say(key: string, ...values: (string | number)[]): void;
  modify(name: string, entities: readonly [], change: Modification): void;
  /** Runs the check, whose errors depend on the maker. */
  check(): void;
}

export class PcbMakerPage {
  /** The board in view, with its maker and the sizes it is drawn with. */
  readonly row = computed<PcbBoardRow | null>(() => this.host.state()?.boards.find(({ id }) => id === this.host.board()) ?? null);
  readonly list = computed(() => this.host.makers.list() ?? []);
  readonly account = computed(() => this.host.makers.account());
  readonly editing = computed(() => this.host.editing());
  readonly signedIn = computed(() => this.host.makers.signedIn());

  /** The board's maker as their document is now; null while it is read, and when it is gone. */
  private readonly now = signal<PcbMakerFacts | null>(null);
  /** The board's numbers are not its maker's: those changed since, or somebody typed others. */
  readonly differs = computed(() => {
    const [row, now] = [this.row(), this.now()];
    return row !== null && now !== null && now.id === row.maker.id && makerDiffers(row.maker, now);
  });
  readonly stale = computed(() => makerIsStale(this.row()?.maker.checked ?? '', new Date()));

  /** The maker being read, so that an answer that comes late is left. */
  private reading = '';
  /** The boards that took the account's maker over in this session: one that the user takes back stays without. */
  private readonly offered = new Set<string>();
  /** The list is shown elsewhere, where the user may change it. */
  private away = false;

  constructor(private readonly host: MakerPageHost) {}

  /**
   * Called again when the board, its maker, the account's or the right to change the drawing changes. Reads the board's maker, and gives a board
   * without one the account's, as a step that undo takes back.
   */
  follow(): void {
    const row = this.row();
    const account = this.account();
    const editing = this.editing();
    const key = this.key();
    if (row === null) return;
    untracked(() => {
      if (this.host.makers.list() === null) void this.host.makers.load();
      if (this.reading !== row.maker.id) void this.read(row.maker.id);
      if (row.maker.id !== '' || !account || !editing || this.offered.has(key)) return;
      this.offered.add(key);
      void this.take(account, 'pcbMakerFromAccount');
    });
  }

  private key(): string {
    return `${this.host.drawing()}/${this.row()?.id}`;
  }

  private async read(id: string): Promise<void> {
    this.reading = id;
    this.now.set(null);
    const facts = await this.host.makers.facts(id);
    if (this.reading === id) this.now.set(facts);
  }

  /** The user chose who makes the board. The first choice is also what their next boards take. */
  async choose(id: string): Promise<void> {
    if (!this.host.editing()) {
      this.host.say('pcbLibraryNotEditing');
      return;
    }
    // The account's maker is for the boards after this one, which has its answer: `follow` would give it to this board as a step of its own.
    this.offered.add(this.key());
    if (!this.account() && this.account() !== undefined) await this.useForNew(id);
    await this.take(id);
  }

  /** "I don't know yet": it isn't asked again. */
  async unknown(): Promise<void> {
    await this.useForNew('');
  }

  /** The user's next boards take this maker. */
  async useForNew(id: string): Promise<void> {
    try {
      await this.host.makers.setAccount(id);
    } catch {
      this.host.say('pcbMakerNotSaved');
    }
  }

  /** The numbers of the board's maker as they are now. */
  async takeOver(): Promise<void> {
    const row = this.row();
    if (row !== null && row.maker.id !== '') await this.choose(row.maker.id);
  }

  private async take(id: string, said?: string): Promise<void> {
    const row = this.row();
    if (row === null) return;
    const maker = await this.host.makers.facts(id);
    if (maker === null) {
      this.host.say('pcbMakerGone');
      return;
    }
    // Another maker starts with its own sizes, or the ones the user drew with last for it; the same one only raises what it can't make any more.
    const sizes = row.maker.id === id ? raisedSizes(row.sizes, maker) : startSizes(maker, this.host.makers.lastSizes(id));
    if (row.maker.id === id) this.now.set(maker);
    this.change('pcbMaker', row.id, { op: 'maker', maker, sizes });
    this.host.say(said ?? 'pcbMakerTaken', maker.name);
    // The check shows its window, which is for a choice of the user's, not for a design that is only opened.
    if (said === undefined) this.host.check();
  }

  private change(name: string, board: number, op: PcbOp): void {
    this.host.modify(name, [], { kind: 'pcb', board, op });
  }

  /** The sizes a change of the board draws with from now on are the ones its maker's next board starts with (Q-D21e). */
  remember(op: PcbOp): void {
    const row = this.row();
    if (row === null) return;
    const [maker, sizes]: readonly [string, PcbSizes] =
      op.op === 'sizes' ? [row.maker.id, { ...sizesOf(row.sizes), ...op.sizes }] : op.op === 'rules' ? [op.rules.maker.id, op.rules.sizes] : ['', row.sizes];
    if (maker !== '') void this.host.makers.remember(maker, sizes);
  }

  /** The list, or the form of a report, opens in another tab of the browser. */
  left(): void {
    this.away = true;
  }

  /** The user is back on this page: what they changed there is read. */
  back(): void {
    if (!this.away) return;
    this.away = false;
    void this.host.makers.load();
    const id = this.row()?.maker.id ?? '';
    if (id !== '') void this.read(id);
  }
}
