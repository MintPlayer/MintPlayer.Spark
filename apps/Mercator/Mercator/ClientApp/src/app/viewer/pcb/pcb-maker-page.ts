import { computed, signal, untracked, type Signal } from '@angular/core';
import {
  boardMaker,
  hasMaker,
  makerDiffers,
  makerFor,
  makerIsStale,
  sizesOf,
  type BoardMaker,
  type MakerChoice,
  type MakerSource,
  type Modification,
  type PcbMakerFacts,
  type PcbOp,
  type PcbSizes,
} from '@mintplayer/mercator-snap';
import type { PcbBoardRow, PcbBoardState, PcbImplementationRow } from '../annotate/annotation.protocol';
import type { MakerAbilities, PcbMakersService } from './pcb-makers.service';

// Who makes the boards of the open design (docs/mercator_pcb_capabilities_PRD.md C-D1 to C-D5, C-D25 to C-D28): a board's own maker, else its
// implementation's, else the account's, else nobody. The boards that follow are kept up to date here, as steps that undo takes back, until their files
// for the fab are made. No choice changes any copper; the check then lists what the maker cannot make.

export interface MakerPageHost {
  readonly makers: PcbMakersService;
  readonly state: Signal<PcbBoardState | null>;
  /** The board in view, by its id; null on a sheet of a design without one. */
  readonly board: Signal<number | null>;
  /** The open drawing, so that a board's number is only known in its own design. */
  readonly drawing: Signal<string>;
  /** This tab may change the drawing. */
  readonly editing: Signal<boolean>;
  /** A board as the page calls it. */
  nameOf(board: number): string;
  say(key: string, ...values: (string | number)[]): void;
  modify(name: string, entities: readonly [], change: Modification): void;
  /** Runs the check, whose errors depend on the maker. */
  check(): void;
}

/** What a board follows, given who the account's maker is. */
const targetOf = (row: PcbBoardRow, implementation: PcbImplementationRow | null, account: string): { readonly source: MakerSource; readonly id: string } =>
  makerFor({ now: row.maker.id, from: row.makerFrom, pinned: row.pinned, implementation: implementation?.maker ?? '' }, account);

export class PcbMakerPage {
  /** The board in view, with its maker and the sizes it is drawn with; the design's first while a sheet is in view. */
  readonly row = computed<PcbBoardRow | null>(() => this.rows().find(({ id }) => id === this.host.board()) ?? null);
  private readonly rows = computed<readonly PcbBoardRow[]>(() => this.host.state()?.boards ?? []);
  /** The way to build the design that the board in view is of. */
  readonly implementation = computed<PcbImplementationRow | null>(() => this.implementationOf(this.row()));
  readonly list = computed(() => this.host.makers.list() ?? []);
  readonly account = computed(() => this.host.makers.account());
  /** The maker that the user is themselves (C-D7), whether they said what they can do or not; null for a visitor. */
  readonly myself = computed(() => this.host.makers.myself());
  readonly editing = computed(() => this.host.editing());
  readonly signedIn = computed(() => this.host.makers.signedIn());
  /** Where the maker of the board in view comes from (C-D28). */
  readonly source = computed<MakerSource>(() => {
    const row = this.row();
    return row === null ? 'none' : targetOf(row, this.implementation(), this.account() ?? '').source;
  });
  /** What the board in view would follow without a maker of its own: the one of the implementation, or of the account. */
  readonly above = computed(() => this.nameOf(this.implementation()?.maker || this.account() || ''));
  readonly accountName = computed(() => this.nameOf(this.account() ?? ''));

  /** The makers as their documents are now; null for one that is gone. */
  private readonly known = signal<ReadonlyMap<string, PcbMakerFacts | null>>(new Map());
  private readonly reading = new Set<string>();
  /** The board's numbers are not its maker's: those changed since its files were made, or the user took a step back. */
  readonly differs = computed(() => {
    const row = this.row();
    const now = row === null ? null : (this.known().get(row.maker.id) ?? null);
    return row !== null && now !== null && makerDiffers(row.maker, now);
  });
  readonly stale = computed(() => makerIsStale(this.row()?.maker.checked ?? '', new Date()));

  /** The window that asks who makes the user's boards (C-D25) was put away; it comes again with "Choose a manufacturer". */
  private readonly away = signal(false);
  private readonly wanted = signal(false);
  /** Asked once, when the first design is open; then when the user wants to choose. */
  readonly asks = computed(() => this.wanted() || (!this.away() && this.account() === null && this.editing() && this.rows().length > 0));

  /** What was put on a board in this session: one that the user takes back is not pressed on them again. */
  private readonly offered = new Set<string>();
  /** The user chose something that the account keeps: the check runs when the boards have it. */
  private chosen = false;
  /** The list is shown elsewhere, where the user may change it. */
  private elsewhere = false;

  constructor(private readonly host: MakerPageHost) {}

  private implementationOf(row: PcbBoardRow | null): PcbImplementationRow | null {
    return row === null ? null : (this.host.state()?.implementations.find(({ boards }) => boards.includes(row.id)) ?? null);
  }

  private nameOf(id: string): string {
    if (id === '') return '';
    return (
      this.host.makers.list()?.find((maker) => maker.id === id)?.name ??
      this.known().get(id)?.name ??
      this.host.state()?.implementations.find(({ maker }) => maker === id)?.makerName ??
      this.rows().find(({ maker }) => maker.id === id)?.maker.name ??
      ''
    );
  }

  /**
   * Called again when a board, a maker, the account's or the right to change the drawing changes. Reads the makers, and gives the boards that follow
   * the one they have to have, with its numbers as they are now, in one step.
   */
  follow(): void {
    const [rows, account, editing, known] = [this.rows(), this.account(), this.editing(), this.known()];
    const fresh = this.host.makers.fresh();
    if (rows.length === 0) return;
    untracked(() => {
      if (!fresh) void this.host.makers.load();
      const targets = rows.map((row) => ({ row, ...targetOf(row, this.implementationOf(row), account ?? '') }));
      const ids = new Set([...targets.map(({ id }) => id), ...rows.map(({ maker }) => maker.id)].filter((id) => id !== ''));
      const unread = [...ids].filter((id) => !known.has(id));
      for (const id of unread) void this.read(id);
      if (!editing || unread.length > 0) return;
      const changes: BoardMaker[] = [];
      for (const { row, source, id } of targets) {
        const maker = known.get(id) ?? null;
        // Whom the account has is not known (yet), or the maker is gone: the board stays as it is.
        if (source === 'pinned' || (source === 'none' && account === undefined) || (id !== '' && maker === null)) continue;
        const change = this.changeOf(row, maker);
        if (change === null || this.offered.has(this.key(change))) continue;
        this.offered.add(this.key(change));
        changes.push(change);
      }
      if (changes.length === 0) return;
      this.change(changes);
      const names = [...new Set(changes.map(({ maker }) => maker.name).filter((name) => name !== ''))];
      if (names.length > 0) this.host.say(this.chosen ? 'pcbMakerTaken' : 'pcbMakerFollowed', names.join(', '));
      // The check shows its window, which is for a choice of the user's, not for a design that is only opened.
      if (this.chosen) this.host.check();
      this.chosen = false;
    });
  }

  private changeOf(row: PcbBoardRow, maker: PcbMakerFacts | null): BoardMaker | null {
    return boardMaker(row.id, row.maker, row.sizes, maker, maker === null ? null : this.host.makers.lastSizes(maker.id));
  }

  /** A maker put on a board, by its numbers. */
  private key({ board, maker }: BoardMaker): string {
    return `${this.host.drawing()}/${board}/${JSON.stringify(maker)}`;
  }

  private async read(id: string): Promise<PcbMakerFacts | null> {
    if (this.reading.has(id)) return null;
    this.reading.add(id);
    const facts = await this.host.makers.facts(id);
    this.reading.delete(id);
    this.known.update((known) => new Map([...known, [id, facts]]));
    return facts;
  }

  /** The user chose who makes the boards of this implementation; empty follows the account. A drawing without one has the choice on its board. */
  async choose(id: string): Promise<void> {
    const implementation = this.implementation();
    if (implementation === null) return this.chooseBoard(id);
    await this.take(id, (name) => ({ level: 'implementation', implementation: implementation.id, maker: id === '' ? null : { id, name } }), (row) => ({
      row,
      implementation: this.implementationOf(row)?.id === implementation.id ? { ...implementation, maker: id } : this.implementationOf(row),
    }));
  }

  /** The user chose who makes the board in view; empty follows the implementation or the account. */
  async chooseBoard(id: string): Promise<void> {
    const shown = this.row();
    if (shown === null) return;
    const own = id !== '';
    await this.take(id, () => ({ level: 'board', board: shown.id, own }), (row) => ({
      row: row.id === shown.id ? { ...row, pinned: '', makerFrom: own ? 'board' : 'above', maker: own ? { ...row.maker, id } : row.maker } : row,
      implementation: this.implementationOf(row),
    }));
  }

  /** "Follow again" (C-D3), after the files for the fab were made; on a board that follows, its maker's numbers after a step back. */
  async followAgain(): Promise<void> {
    const row = this.row();
    if (row !== null) await this.chooseBoard(row.makerFrom === 'above' ? '' : row.maker.id);
  }

  /** Every hole of a component on this board plated (C-D15), in one step. */
  plateAll(): void {
    const row = this.row();
    if (row !== null) this.host.modify('pcbRepair', [], { kind: 'pcb', board: row.id, op: { op: 'repair', repair: 'plateAll', handles: [] } });
  }

  /** One choice, and what comes of it for every board: `seen` is a board, and its implementation, as they are after it. */
  private async take(
    id: string,
    choice: (name: string) => MakerChoice,
    seen: (row: PcbBoardRow) => { readonly row: PcbBoardRow; readonly implementation: PcbImplementationRow | null },
  ): Promise<void> {
    if (!this.host.editing()) {
      this.host.say('pcbLibraryNotEditing');
      return;
    }
    const account = this.account() ?? '';
    const targets = this.rows().map((row) => ({ now: row, after: targetOf(seen(row).row, seen(row).implementation, account) }));
    const facts = new Map<string, PcbMakerFacts | null>();
    for (const one of new Set([id, ...targets.map(({ after }) => after.id)])) if (one !== '') facts.set(one, await this.host.makers.facts(one));
    if (id !== '' && (facts.get(id) ?? null) === null) {
      this.host.say('pcbMakerGone');
      return;
    }
    this.known.update((known) => new Map([...known, ...facts]));
    const changes = targets.flatMap(({ now, after }) => {
      const maker = facts.get(after.id) ?? null;
      return after.source === 'pinned' || (after.id !== '' && maker === null) ? [] : (this.changeOf(now, maker) ?? []);
    });
    for (const change of changes) this.offered.add(this.key(change));
    this.change(changes, choice(facts.get(id)?.name ?? ''));
    const name = facts.get(id)?.name ?? this.nameOf(targets.find(({ now }) => now.id === this.row()?.id)?.after.id ?? '');
    if (name === '') this.host.say('pcbMakerNobody');
    else this.host.say('pcbMakerTaken', name);
    // Those whose files are made did not come along (C-D3).
    const stayed = targets.filter(({ now, after }) => after.source === 'pinned' && this.implementationOf(now)?.id === this.implementation()?.id && now.maker.id !== id);
    if (stayed.length > 0) this.host.say('pcbMakerPinnedStay', stayed.map(({ now }) => this.host.nameOf(now.id)).join(', '));
    this.host.check();
  }

  private change(boards: readonly BoardMaker[], choice?: MakerChoice): void {
    const [first] = boards;
    const board = this.row()?.id ?? first?.board;
    this.host.modify('pcbMaker', [], { kind: 'pcb', ...(board === undefined ? {} : { board }), op: { op: 'maker', ...(choice === undefined ? {} : { choice }), boards } });
  }

  // ---- The account, and the question ----

  /**
   * The answer to "Who makes your boards?" (C-D25): the account's, so the boards of every design that has no maker of its own follow it. For a visitor,
   * and in a design that already has its maker, it is this implementation's.
   */
  async answer(id: string): Promise<void> {
    this.away.set(true);
    this.wanted.set(false);
    if (this.account() === undefined || this.source() === 'implementation' || this.source() === 'board') {
      await this.choose(id);
      return;
    }
    this.chosen = true;
    if (await this.useForAll(id)) return;
    this.chosen = false;
    await this.choose(id);
  }

  /** "I don't know yet": it isn't asked again. */
  async unknown(): Promise<void> {
    this.away.set(true);
    this.wanted.set(false);
    if (this.account() === null) await this.useForAll('');
  }

  /** The window is put away without an answer. */
  later(): void {
    this.away.set(true);
    this.wanted.set(false);
  }

  /** "Choose a manufacturer" beside an error that comes from having none (C-D26). */
  ask(): void {
    this.wanted.set(true);
  }

  /** The account's maker: who makes every board that has no other. Whether it could be kept. */
  async useForAll(id: string): Promise<boolean> {
    try {
      await this.host.makers.setAccount(id);
      return true;
    } catch {
      this.host.say('pcbMakerNotSaved');
      return false;
    }
  }

  /** What the user can do who makes their own boards (C-D7). Gives the maker that they are; null when it could not be kept, which is said. */
  async sayMyself(abilities: MakerAbilities): Promise<string | null> {
    try {
      const id = await this.host.makers.setMyself(abilities);
      // The boards that follow them get the new numbers.
      this.chosen = this.rows().some(({ maker, pinned }) => maker.id === id && pinned === '');
      await this.read(id);
      const facts = this.known().get(id) ?? null;
      if (facts === null || this.rows().every(({ maker }) => maker.id !== id || hasMaker(maker, facts))) this.chosen = false;
      return id;
    } catch {
      this.host.say('pcbMakerMyselfNotSaved');
      return null;
    }
  }

  /** The sizes a change of the board draws with from now on are the ones its maker's next board starts with (Q-D21e). */
  remember(op: PcbOp): void {
    const row = this.row();
    if (row === null || row.maker.id === '') return;
    const sizes: PcbSizes | null = op.op === 'sizes' ? { ...sizesOf(row.sizes), ...op.sizes } : op.op === 'rules' ? op.rules.sizes : null;
    if (sizes !== null) void this.host.makers.remember(row.maker.id, sizes);
  }

  /** The list, or the form of a report, opens in another tab of the browser. */
  left(): void {
    this.elsewhere = true;
  }

  /** The user is back on this page: what they changed there is read. */
  back(): void {
    if (!this.elsewhere) return;
    this.elsewhere = false;
    void this.host.makers.load();
    for (const id of this.known().keys()) void this.read(id);
  }
}
