import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { createEnvironmentInjector, EnvironmentInjector, type Provider } from '@angular/core';
import { PartialDocument, toRecords, type CadRecords, type RecordObject } from '@mintplayer/mercator-cad';
import type { RemoteSave, SaveBatch } from '@mintplayer/mercator-render';
import type { LiveChannelEvent } from '@mintplayer/ng-spark/models';
import { SparkLiveService } from '@mintplayer/ng-spark/services';
import { from, Observable } from 'rxjs';
import { DrawingEditSession } from '../drawing-edit-session';
import type { DrawingNews } from '../drawing-news';
import { partOfBoard, partsOfDesign, SCHEMATIC } from '../drawing-parts';
import type { LeaseAnswer } from '../part-leases';
import type { ViewResponse } from '../view.protocol';
import { PartNeeded } from './edit-parts';
import type { OpenDesign } from './pcb-design-test-kit';
import { nextSave, takeRemote } from './remote-save';
import { WorkTogether } from './work-together';

// Several tabs at work on one design (docs/mercator_multi_board_PRD.md S11, §8.2), in one process: each has the page's session and the worker's
// side of it as they are, over a server in memory that does what `DrawingLeases`, `DrawingChannels` and `PATCH …/content` do.

interface LeaseBody {
  readonly origin: string;
  readonly parts?: readonly string[];
  readonly next: number;
  readonly end: number | null;
  readonly seed: number;
  readonly for?: string;
  readonly recipient?: string;
}

type LeaseNews = Extract<DrawingNews, { type: 'lease' }>;

const ROOM = 1 << 22;
const LEASE_MS = 120_000;

export class DrawingServer {
  version = 1;
  /** How many entities the last save said the drawing has. */
  entityCount: number | null = null;
  /** The records as they were sent, in the head or in a cell. */
  private readonly inHead = new Map<string, RecordObject>();
  private readonly inCells = new Map<string, RecordObject>();
  private readonly holders = new Map<string, string>();
  /** Parts that a save deleted. */
  private readonly gone = new Set<string>();
  private readonly ranges = new Map<string, { next: number; end: number | null }>();
  private readonly followers = new Set<(news: DrawingNews) => void>();
  /** The saves as the server keeps them, and the parts that tabs asked for and don't have yet. */
  private kept: { readonly version: number }[] = [];
  private requests: LeaseNews[] = [];

  private constructor(
    private head: Pick<CadRecords, 'schema' | 'document'>,
    /** How long an answer, or a message, is under way: each its own time, so they don't arrive in the order they were sent in. */
    readonly delay: () => Promise<void>,
  ) {}

  /** The server with a design as a tab has just opened it. */
  static async of(design: OpenDesign, delay: () => Promise<void>): Promise<DrawingServer> {
    const { head, blocks } = design.host.view.builder.currentRecords();
    const server = new DrawingServer(head, delay);
    for (const [handle, record] of head.records) server.inHead.set(handle, record);
    for (const [handle, record] of blocks) server.inCells.set(handle, record);
    for (const { name } of design.host.view.cells) for (const [handle, record] of await design.host.cellRecords(name)) server.inCells.set(handle, record);
    return server;
  }

  /** Every record of the drawing as another page opens it, by handle. */
  opened(): Map<string, string> {
    const partial = PartialDocument.open({ ...this.head, records: this.inHead } as CadRecords);
    partial.load([...this.inCells]);
    return textOf(toRecords(partial.document));
  }

  /** How many entities the cells hold. */
  get entities(): number {
    return [...this.inCells.values()].filter((record) => typeof record['$k'] === 'number').length;
  }

  /** Tells how the drawing stands and then what comes, as `DrawingChannels.Follow` does. */
  follow(tell: (news: DrawingNews) => void): () => void {
    for (const news of [{ type: 'state', version: this.version, crs: null } as const, ...this.requests]) tell(news);
    this.followers.add(tell);
    return () => void this.followers.delete(tell);
  }

  since(version: number): Promise<{ saves: object[] }> {
    const saves = this.kept.filter((save) => save.version > version);
    if (saves.length < this.version - version) return Promise.reject(new HttpErrorResponse({ status: 409, error: { code: 'saves.gone' } }));
    return Promise.resolve(JSON.parse(JSON.stringify({ saves })) as { saves: object[] });
  }

  /** The saves are not kept any more. */
  forget(): void {
    this.kept = [];
  }

  post(url: string, body: LeaseBody): Promise<LeaseAnswer | null> {
    if (url.endsWith('/release')) {
      const mine = [...this.holders].filter(([part, holder]) => holder === body.origin && (body.parts?.includes(part) ?? true)).map(([part]) => part);
      for (const part of mine) this.holders.delete(part);
      if (body.parts === undefined) this.ranges.delete(body.origin);
      if (mine.length > 0) this.lease('released', body, mine);
      return Promise.resolve(null);
    }
    const parts = (body.parts ?? ['']).filter((part) => !this.gone.has(part));
    const gained = parts.filter((part) => !this.holders.has(part));
    for (const part of gained) this.holders.set(part, body.origin);
    const held = parts.filter((part) => this.holders.get(part) === body.origin);
    const others = parts.filter((part) => !held.includes(part));
    if (gained.length > 0) this.lease('taken', body, gained);
    if (url.endsWith('/request') && others.length > 0) this.lease('request', body, others);
    const expires = new Date(Date.now() + LEASE_MS).toISOString();
    return Promise.resolve({ held, elsewhere: others.map((part) => ({ part, expires })), expires, handles: this.rangeOf(body), version: gained.length > 0 ? this.version : null });
  }

  private rangeOf({ origin, next, end, seed }: LeaseBody): { from: number; end: number | null } {
    const known = this.ranges.get(origin);
    const others = [...this.ranges].filter(([other]) => other !== origin).map(([, range]) => range);
    let range = { next: Math.max(next, known?.next ?? 0), end: known === undefined ? end : known.end };
    if (known === undefined && others.length > 0) {
      for (const other of others) other.end ??= other.next + ROOM;
      range = { next: Math.max(seed, ...others.map((other) => other.end!)), end: null };
    }
    this.ranges.set(origin, range);
    return { from: range.next, end: range.end };
  }

  patch(body: SaveBatch & { readonly origin: string; readonly parts: readonly string[]; readonly gone?: readonly string[] }): Promise<{ version: number; gained: string[] }> {
    const refuse = (code: string): Promise<never> => Promise.reject(new HttpErrorResponse({ status: 409, error: { code, version: this.version } }));
    if (body.parts.length === 0 || body.parts.some((part) => this.holders.has(part) && this.holders.get(part) !== body.origin)) return refuse('lease');
    if (body.version !== this.version) return refuse('content.version');
    const gained = this.ranges.has(body.origin) ? body.parts.filter((part) => !this.holders.has(part)) : [];
    for (const part of gained) this.holders.set(part, body.origin);
    for (const part of body.parts) this.gone.delete(part);
    for (const part of body.gone ?? []) {
      this.holders.delete(part);
      this.gone.add(part);
    }
    this.version++;
    this.entityCount = body.entityCount;
    for (const op of body.ops) {
      if (op.op === 'head') this.head = op.value as typeof this.head;
      else if (op.op === 'upsert') (op.cell === null ? this.inHead : this.inCells).set(op.handle, op.value);
      else (op.cell === null ? this.inHead : this.inCells).delete(op.handle);
    }
    const { version } = this;
    this.kept.push({ version, origin: body.origin, ops: body.ops, cells: body.cells, entityCount: body.entityCount } as { version: number });
    this.tell({ type: 'saved', version, origin: body.origin, entities: body.cells.length > 0 });
    if (gained.length > 0) this.lease('taken', { origin: body.origin }, gained);
    return Promise.resolve({ version: this.version, gained });
  }

  private lease(lease: 'request' | 'released' | 'taken', { origin, for: purpose, recipient }: Pick<LeaseBody, 'origin' | 'for' | 'recipient'>, parts: readonly string[]): void {
    const news: LeaseNews = { type: 'lease', lease, origin, parts: [...parts], for: purpose ?? null, recipient: recipient ?? null };
    if (lease !== 'released') {
      const left = this.requests.map((request) => (request.origin === origin ? { ...request, parts: request.parts.filter((part) => !parts.includes(part)) } : request));
      this.requests = left.filter((request) => request.parts.length > 0);
    }
    if (lease === 'request') this.requests.push(news);
    this.tell(news);
  }

  private tell(news: DrawingNews): void {
    for (const follower of this.followers) follower(JSON.parse(JSON.stringify(news)) as DrawingNews);
  }
}

/** A tab's live socket, with the one drawing it follows: the news comes in its order, each a while under way. */
export class LiveLine {
  private open = (): void => undefined;
  private close = (): void => undefined;

  constructor(private readonly server: DrawingServer) {}

  watchChannel(): Observable<LiveChannelEvent<DrawingNews>> {
    return new Observable((subscriber) => {
      this.open = () => {
        let there = true;
        let before: Promise<void> = Promise.resolve();
        const come = (event: LiveChannelEvent<DrawingNews>): void => {
          before = before.then(() => this.server.delay()).then(() => void (there && subscriber.next(event)));
        };
        come({ type: 'open' });
        const leave = this.server.follow((message) => come({ type: 'message', message }));
        this.close = () => {
          there = false;
          leave();
        };
      };
      this.open();
      return () => {
        this.close();
        this.open = () => undefined;
      };
    });
  }

  /** The connection is away for this long: what was under way, and what is told meanwhile, never comes. */
  async away(ms: number): Promise<void> {
    this.close();
    await new Promise((resolve) => setTimeout(resolve, ms));
    this.open();
  }
}

const messages = (): ((deliver: () => void) => void) => {
  let before: Promise<void> = Promise.resolve();
  return (deliver) => {
    before = before.then(() => new Promise((resolve) => setTimeout(resolve))).then(deliver);
  };
};

/** One tab: the design as its worker has it, and its page's session. */
export class DesignTab {
  readonly session: DrawingEditSession;
  readonly line: LiveLine;
  /** How many of its next saves go through without an answer. */
  unanswered = 0;
  /** What went wrong that no command of the user's says: a conflict, or a board that could not follow. */
  readonly failures: string[] = [];
  private readonly together: WorkTogether;
  /** The messages between the page and its worker: each way in their order, and under way for a moment. */
  private readonly toWorker = messages();
  private readonly toPage = messages();

  constructor(
    readonly design: OpenDesign,
    private readonly server: DrawingServer,
    parent: EnvironmentInjector,
  ) {
    const { view } = design.host;
    const call = <T>(answer: () => Promise<T>): Observable<T> => from(server.delay().then(answer).finally(() => server.delay()));
    const http = {
      get: (_: string, { params }: { params: { since: number } }) => call(() => server.since(params.since)),
      post: (url: string, body: LeaseBody) => call(() => server.post(url, body)),
      patch: (_: string, body: SaveBatch & { origin: string; parts: string[] }) => {
        const sent = JSON.parse(JSON.stringify(body)) as typeof body;
        return call(async () => {
          const answer = await server.patch(sent);
          if (this.unanswered === 0) return answer;
          this.unanswered--;
          throw new HttpErrorResponse({ status: 0 });
        });
      },
    };
    this.line = new LiveLine(server);
    const providers: Provider[] = [DrawingEditSession, { provide: HttpClient, useValue: http }, { provide: SparkLiveService, useValue: this.line }];
    this.session = createEnvironmentInjector(providers, parent).get(DrawingEditSession);
    // The page hears of every edit, as the worker tells it (`edited`).
    const { applyEdit } = design.host;
    design.host.applyEdit = async (...edit) => {
      await applyEdit(...edit);
      this.edited();
    };
    this.together = new WorkTogether({
      styles: design.host,
      applyRemote: async (save) => {
        const { operations, collides } = takeRemote(view, save);
        if (collides) this.failures.push('conflict');
        design.host.take(operations);
        view.saves.remote(save, () => ({ primitives: 1, box: null }));
        this.edited();
      },
      post: (message) => this.toPage(() => this.receive(message)),
      failed: (error) => this.failed(error),
    });
    const { together, session } = this;
    const queue = (job: () => Promise<void> | void): void => this.toWorker(() => together.queue(job));
    view.edits = Promise.resolve();
    session.start(
      'drawing',
      { version: view.saves.version, crs: '', handles: view.seed.state, parts: partsOfDesign(design.design.boards), inView: SCHEMATIC },
      {
        takeSave: () =>
          queue(() => {
            const { batch, ...parts } = nextSave(view);
            const [{ unsaved }, { state }] = [view.saves, view.seed];
            this.toPage(() => void session.send(batch, unsaved, null, parts, state));
          }),
        saved: (version) =>
          queue(async () => {
            if (view.saves.saved(version) === null) return;
            view.parts.saved(view.saves.waits);
            await together.drain();
          }),
        saveFailed: () => queue(() => view.saves.failed()),
        remote: (save: RemoteSave) => {
          this.toWorker(() => together.receive(save));
          queue(() => together.drain());
        },
        parts: ({ held, lost, version, handles }) => queue(() => together.change({ type: 'parts', held: [...held], lost: [...lost], version, handles })),
        borrowed: ({ held, version, handles }) => this.toWorker(() => together.borrowed({ type: 'borrowed', held: [...held], version, handles })),
        rasterStored: () => undefined,
      },
    );
  }

  private failed(error: unknown): void {
    this.failures.push(String(error instanceof Error ? error.stack : error));
  }

  private receive(message: ViewResponse): void {
    if (message.type === 'borrow') void this.session.borrow(message.parts);
    else if (message.type === 'commandDone') this.session.commandDone();
    else if (message.type === 'made') this.session.made(message.parts);
    else this.failures.push(message.type);
  }

  private edited(): void {
    const [parts, { unsaved }] = [partsOfDesign(this.design.design.boards), this.design.host.view.saves];
    this.toPage(() => {
      this.session.partsAre(parts);
      this.session.edited(unsaved);
    });
  }

  /** What the user looks at: the sheets, or a board. */
  look(at: string | null): void {
    this.session.show(at === null ? SCHEMATIC : partOfBoard(this.design.board(at).id), []);
  }

  /** A command of the user's, after the ones before it. False when a part it needs was busy. */
  run(command: (design: OpenDesign) => Promise<unknown>, after = (): Promise<void> => this.together.follow()): Promise<boolean> {
    const { view } = this.design.host;
    this.session.mayEdit();
    return new Promise((resolve, reject) => {
      this.toWorker(() => {
        const done = view.edits.then(() =>
          this.together.command(async () => void (await command(this.design))).then(
            () => true,
            (error: unknown) => {
              if (error instanceof PartNeeded) return false;
              throw error;
            },
          ),
        );
        done.then(resolve, reject);
        view.edits = done.then(after, () => undefined).catch((error: unknown) => this.failed(error));
      });
    });
  }

  undo(): Promise<boolean> {
    return this.back('undo');
  }

  redo(): Promise<boolean> {
    return this.back('redo');
  }

  /** There may be nothing to take back: another tab took over what this one did. */
  private back(way: 'undo' | 'redo'): Promise<boolean> {
    const { view } = this.design.host;
    return this.run(
      async (design) => {
        if ((way === 'undo' ? view.history.last : view.history.next) !== null) await design[way]();
      },
      () => this.together.followAfterUndo(),
    );
  }

  /** Whether nothing waits here any more: no edit, no save, and no board that has to follow another tab. */
  async settled(): Promise<boolean> {
    const { view } = this.design.host;
    await view.edits;
    return !view.saves.unsaved && view.saves.version === this.server.version && this.session.save() === 'saved' && !this.together['followDue'];
  }

  /** Every record of the drawing as this tab has it, by handle. */
  async records(): Promise<Map<string, string>> {
    return textOf(await this.design.records());
  }
}

/** Resolves once nothing happens in any of the tabs any more. One at rest may still get what another one saves. */
export async function allSettled(...tabs: DesignTab[]): Promise<void> {
  for (let quiet = 0; quiet < 3; ) {
    let settled = true;
    for (const tab of tabs) settled = (await tab.settled()) && settled;
    quiet = settled ? quiet + 1 : 0;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

export const textOf = (records: CadRecords): Map<string, string> => new Map([...records.records].sort(([a], [b]) => (a < b ? -1 : 1)).map(([handle, record]) => [handle, JSON.stringify(record)]));
