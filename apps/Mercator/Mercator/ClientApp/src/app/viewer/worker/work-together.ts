import { designPieceMember, isDesignPiece, keepingEntries, ownersOf, rebasedLists, type Command, type Operation, type RecordObject } from '@mintplayer/mercator-cad';
import type { RemoteSave } from '@mintplayer/mercator-render';
import { isPcbDesign } from '@mintplayer/mercator-snap';
import type { StylesHost } from '../styles/styles-host';
import type { Opened } from '../view.worker';
import type { ViewRequest, ViewResponse } from '../view.protocol';
import { SCHEMATIC } from '../drawing-parts';
import { hasPart, PartNeeded } from './edit-parts';
import { BoardFollower } from './pcb-follow';

// Several tabs at work on one drawing (docs/mercator_multi_board_PRD.md D40, §8.2). Each holds parts of it (./edit-parts.ts); the page asks the
// server for them, and this is the worker's side: the other tabs' saves in their order, a command that needs another tab's part, and this tab's
// boards that follow what another tab did to the schematic.

/** How long a save that another one builds on may stay away before this tab says it lost track. */
const CATCH_UP_MS = 10_000;
/** The boards could not follow, as a part they need was busy: they try again after this. */
const FOLLOW_AGAIN_MS = 3_000;
/** A command that needs other tabs' parts asks this often at most: each time another one may turn out to be missing, or be gone again. */
const MAX_ASKS = 10;

type PartsMessage = Extract<ViewRequest, { type: 'parts' }>;
type BorrowedMessage = Extract<ViewRequest, { type: 'borrowed' }>;
type Job = () => Promise<void> | void;

/** Parts that are this tab's once it has seen the save that whoever had them made last. */
interface Gain {
  readonly held: readonly string[];
  readonly version: number;
  readonly settled: (held: boolean) => void;
}

export interface TogetherHost {
  readonly styles: StylesHost;
  /** Applies another tab's save and draws what it changed. */
  applyRemote(save: RemoteSave): Promise<void>;
  post(message: ViewResponse): void;
  /** Something went wrong that nobody waits for. */
  failed(error: unknown): void;
}

export class WorkTogether {
  /** The other tabs' saves that came ahead of one this tab has not seen yet, by version. */
  private readonly early = new Map<number, RemoteSave>();
  private gains: Gain[] = [];
  private gapTimer: ReturnType<typeof setTimeout> | undefined;
  /** Another tab changed what this tab's boards follow. */
  private followDue = false;
  /** The boards could not follow: the part they need was busy. They try again after a while, or with the next news of another tab. */
  private followTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly boards: BoardFollower;
  /** A command waits for another tab's part. The edits after it wait too, but not the bookkeeping: the other tab may need it to go on. */
  private waiting = false;
  private asked: ((answer: BorrowedMessage) => void) | null = null;
  private meanwhile: Promise<void> = Promise.resolve();
  /** The bookkeeping that has not had its turn yet, in its order. */
  private readonly jobs: Job[] = [];

  constructor(private readonly host: TogetherHost) {
    this.boards = new BoardFollower(host.styles);
    this.view.parts.made = (parts) => host.post({ type: 'made', parts });
  }

  private get view(): Opened {
    return this.host.styles.view;
  }

  /**
   * Puts a job of the page's bookkeeping (a save, a part that comes or goes, another tab's save) after the edits that came before it, and has the
   * boards follow what it brought. While a command waits for another tab it goes at once: the other tab may be waiting for this one. The boards
   * follow after the command then, as that is an edit too.
   */
  queue(job: Job): void {
    this.jobs.push(job);
    if (this.waiting) this.meanwhile = this.meanwhile.then(() => this.nextJob());
    else {
      this.view.edits = this.view.edits
        .then(() => this.nextJob())
        .then(() => this.follow())
        .catch((error: unknown) => this.host.failed(error));
    }
  }

  private async nextJob(): Promise<void> {
    try {
      await this.jobs.shift()?.();
    } catch (error) {
      this.host.failed(error);
    }
  }

  /**
   * Runs a command, an undo or a redo. One that would change a part another tab holds is taken back as a whole; the page asks for the part, and the
   * command runs again on the drawing as it is by then. A part that was lent goes back afterwards.
   */
  command(run: () => Promise<void>): Promise<void> {
    this.boards.userDid();
    return this.withParts(run);
  }

  private async withParts(run: () => Promise<void>): Promise<void> {
    let asked = false;
    try {
      for (let asks = 0; ; asks++) {
        const { history, parts } = this.view;
        const [last, depth] = [history.last, history.depth];
        parts.ahead.length = 0;
        try {
          return await run();
        } catch (error) {
          if (!(error instanceof PartNeeded)) throw error;
          await this.takeBack(last, depth);
          asked = true;
          if (asks === MAX_ASKS || !(await this.ask(error.parts))) throw error;
        }
      }
    } finally {
      if (asked) this.host.post({ type: 'commandDone' });
    }
  }

  /** Puts the drawing back as it was before a command that stopped halfway. */
  private async takeBack(last: Opened['history']['last'], depth: number): Promise<void> {
    const { view } = this;
    const { history, parts } = view;
    // Put in the document ahead of the command, and in no command yet.
    const ahead = parts.ahead.splice(0);
    for (const command of ahead.reverse()) this.host.styles.prepare({ name: command.name, operations: command.inverses, inverses: command.operations });
    parts.ahead.length = 0;
    // A command of several steps: those that were done already.
    while (history.depth > depth && history.last !== null && history.last !== last) {
      const done = history.withdraw()!;
      await this.host.styles.applyEdit(done.inverses, ownersOf(done), performance.now());
    }
    restoreDesign(view);
    parts.forgetGone(view);
  }

  private async ask(parts: readonly string[]): Promise<boolean> {
    this.waiting = true;
    // What came after the command, and before it turned out to wait.
    for (const _ of this.jobs) this.meanwhile = this.meanwhile.then(() => this.nextJob());
    try {
      const answer = await new Promise<BorrowedMessage>((resolve) => {
        this.asked = resolve;
        this.host.post({ type: 'borrow', parts: [...parts] });
      });
      this.asked = null;
      if (answer.held.length > 0 && !(await this.gain(answer))) return false;
    } finally {
      this.waiting = false;
      await this.meanwhile;
    }
    // A board that another tab deleted meanwhile is not waited for: the command runs on the drawing without it.
    return parts.every((part) => this.view.parts.holds(part) || !hasPart(this.view, part));
  }

  /** The page's answer to `borrow`. */
  borrowed(answer: BorrowedMessage): void {
    this.asked?.(answer);
  }

  /** Parts that this tab has from now on, or no longer has. */
  async change(message: PartsMessage): Promise<void> {
    const { parts } = this.view;
    parts.change([], message.lost);
    const isNew = message.held.some((part) => !parts.holds(part));
    const gained = this.gain(message);
    // A board that was another tab's until now is brought in step here.
    if (isNew) void gained.then((held) => held && this.queue(() => void (this.followDue ||= parts.shared)));
  }

  /** Resolves once the parts are this tab's: who had them before may have saved what it has not seen yet. False when that save does not come. */
  private gain({ held, version, handles }: Pick<PartsMessage, 'held' | 'version' | 'handles'>): Promise<boolean> {
    const { parts, saves, seed } = this.view;
    if (handles !== undefined) seed.range(handles.from, handles.end);
    if (version === undefined || version === null || version <= saves.version) {
      parts.change(held, []);
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      const late = setTimeout(() => {
        this.gains = this.gains.filter((one) => one !== gain);
        this.host.post({ type: 'behind' });
        resolve(false);
      }, CATCH_UP_MS);
      const gain: Gain = {
        held,
        version,
        settled: (ok) => {
          clearTimeout(late);
          resolve(ok);
        },
      };
      this.gains.push(gain);
    });
  }

  /** Another tab's save, as it comes from the live channel. */
  receive(save: RemoteSave): void {
    this.early.set(save.version, save);
  }

  /** The saves that came, in their order. */
  async drain(): Promise<void> {
    const { view } = this;
    for (;;) {
      const save = this.early.get(view.saves.version + 1);
      if (save === undefined) break;
      this.early.delete(save.version);
      view.parts.shared = true;
      this.followDue ||= movesBoards(view, save);
      await this.host.applyRemote(save);
    }
    const { version } = view.saves;
    for (const early of [...this.early.keys()]) if (early <= version) this.early.delete(early);
    for (const gain of this.gains.filter((one) => one.version <= version)) {
      view.parts.change(gain.held, []);
      gain.settled(true);
    }
    this.gains = this.gains.filter((one) => one.version > version);
    this.watchGap();
  }

  /** A save that is missing: the live channel was away for a moment, and what it did not bring is nowhere to be had. */
  private watchGap(): void {
    clearTimeout(this.gapTimer);
    if (this.early.size === 0) return;
    this.gapTimer = setTimeout(() => {
      // This tab's own save may be the one between them, and a large one takes its time.
      if (this.view.saves.saving) this.watchGap();
      else if (this.early.size > 0) this.host.post({ type: 'behind' });
    }, CATCH_UP_MS);
  }

  /** Brings the boards this tab holds in step with what another tab did. */
  async follow(): Promise<void> {
    // What another tab saves while this waits for a part makes it due again.
    while (this.followDue) {
      this.followDue = false;
      clearTimeout(this.followTimer);
      try {
        await this.withParts(() => this.boards.follow());
      } catch (error) {
        if (!(error instanceof PartNeeded)) throw error;
        this.followDue = true;
        this.followTimer = setTimeout(() => this.queue(() => undefined), FOLLOW_AGAIN_MS);
        return;
      }
    }
  }

  /** After an undo or a redo of a command from before another tab took a board: that board does not go back with it. */
  async followAfterUndo(): Promise<void> {
    this.followDue ||= this.view.parts.shared;
    await this.follow();
  }

  /** Once the drawing is closed. */
  stop(): void {
    clearTimeout(this.gapTimer);
    clearTimeout(this.followTimer);
    for (const gain of this.gains.splice(0)) gain.settled(false);
  }
}

/**
 * The command an undo or a redo is of, and what it does now; null when there is none. A list that another tab changed since (layers, blocks)
 * keeps what that tab did (§8.2 item 4), and in a design, which several tabs change at once, what that tab may use by now stays.
 */
export function historyStep(view: Opened, way: 'undo' | 'redo'): { readonly command: Command; readonly operations: readonly Operation[] } | null {
  const { history, parts, saves } = view;
  const command = way === 'undo' ? history.last : history.next;
  if (command === null) return null;
  const [does, undoes] = way === 'undo' ? [command.inverses, command.operations] : [command.operations, command.inverses];
  const isShared = isPcbDesign(view.builder.entities([]).document);
  const operations = rebasedLists(isShared ? keepingEntries(does, undoes, (handle) => saves.mayBeKnown(handle)) : does, undoes, (handle) => saves.listOf(handle));
  parts.claim(view, operations, undoes);
  if (way === 'undo') history.undo();
  else history.redo();
  return { command, operations };
}

/**
 * Whether a save of another tab can change what this tab's boards must be: the schematic, or, for the tab that keeps the nets, a footprint (a net
 * that no board has any more goes).
 */
function movesBoards(view: Opened, save: RemoteSave): boolean {
  if (view.design.pieces.size === 0) return false;
  return save.ops.some((op) => {
    if (op.op === 'head') return false;
    if (isDesignPiece(op.handle)) return designPieceMember(op.handle) !== 'boards';
    if (op.cell === null) return false;
    return view.sheetOwners.has(op.cell.split(':')[0]) || (view.parts.holds(SCHEMATIC) && (op.op === 'delete' || op.value.$t === 'Insert'));
  });
}

/** The design in the open document made again from its records: commands change it in place before they are recorded. */
export function restoreDesign(view: Opened): void {
  if (view.design.pieces.size === 0) return;
  const base = (view.contentHead.document['header'] as RecordObject | undefined)?.['pcb'];
  if (base === undefined) return;
  const pieces = [...view.design.pieces].map(([handle, record]): Operation => ({ op: 'put', handle, record }));
  view.builder.apply([{ op: 'header', set: { pcb: base }, unset: [] }, ...pieces]);
}
