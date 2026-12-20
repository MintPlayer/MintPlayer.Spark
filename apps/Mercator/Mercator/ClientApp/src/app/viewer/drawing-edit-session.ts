import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import type { HandleState } from '@mintplayer/mercator-cad';
import type { CellNumbers, RemoteSave, SaveBatch, SaveOp } from '@mintplayer/mercator-render';
import type { StatedLink } from './annotate/annotation.protocol';
import { firstValueFrom } from 'rxjs';
import { PartLeases, type LeaseAnswer, type LeaseCall, type PartsNews } from './part-leases';

// The live channel and the saves of an open drawing, with the leases of its parts (docs/mercator_PRD.md D4, §5.36;
// ./part-leases.ts). The worker keeps the edits and makes each save's batch (view.worker.ts); this sends it, as only the
// page can: Angular's XSRF support adds the antiforgery header from a cookie a worker cannot read.

/** The saves: all saved, edits waiting or on their way, a save that failed (retried), or a conflict that needs a reopen. */
export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'failed' | 'conflict';

/** What the session asks of the viewer: the worker's side of a save, and another tab's save to show. */
export interface EditSessionHost {
  takeSave(): void;
  saved(version: number): void;
  saveFailed(): void;
  remote(save: RemoteSave): void;
  /** Parts this tab edits from now on, or no longer (docs/mercator_multi_board_PRD.md §8.2). */
  parts(news: PartsNews): void;
  /** The answer to a command that borrows parts. */
  borrowed(answer: PartsNews): void;
  /** Another tab stored a raster (§5.45), its images of `imageType`. */
  rasterStored(name: string, version: number, imageType: string): void;
}

/** The parts of the drawing that a save changes, and those of them that it deletes. */
export interface SavedParts {
  readonly parts: readonly string[];
  readonly gone: readonly string[];
}

/** The drawing as it was opened: the content's version, the tab's handles, its parts and the one in view. */
export interface OpenedParts {
  readonly version: number;
  readonly handles: HandleState;
  readonly parts: readonly string[];
  readonly inView: string;
}

/** A save goes a second after the last edit. */
const SAVE_DELAY_MS = 1_000;
/** A failed save, or a dropped live channel, is tried again after this. */
const RETRY_MS = 5_000;
/** Another tab saved first: the live channel brings its save, and this one is made anew on it. That takes a moment, and no longer than this. */
const BEHIND_RETRY_MS = 500;
const BEHIND_MS = 10_000;

type LiveMessage =
  | { type: 'ops'; version: number; origin: string | null; ops: SaveOp[]; cells: CellNumbers[]; entityCount: number | null }
  | { type: 'lease'; lease: 'request' | 'released' | 'taken'; origin: string | null; parts: string[]; for: string | null; recipient: string | null }
  | { type: 'restored'; version: number; origin: string | null }
  | { type: 'raster'; name: string; version: number; imageType: string; origin: string | null };

/**
 * The antiforgery token, from the cookie Angular's `HttpClient` reads, for a request it can't send: a `keepalive` one,
 * or the worker's raster uploads (§5.36), as a worker reads no cookies.
 */
export function xsrfToken(): string | null {
  const cookie = document.cookie.split('; ').find((c) => c.startsWith('XSRF-TOKEN='));
  return cookie === undefined ? null : decodeURIComponent(cookie.slice('XSRF-TOKEN='.length));
}

@Injectable()
export class DrawingEditSession {
  private readonly http = inject(HttpClient);
  /** This tab's name, which its lease and its saves carry; its own saves come back on the live channel with it. */
  readonly origin = crypto.randomUUID();
  readonly save = signal<SaveStatus>('saved');
  private readonly leases = new PartLeases({
    origin: this.origin,
    call: (path, call) => this.callLease(path, call),
    tell: (news) => this.host?.parts(news),
    saveAll: () => this.saveAll(),
    onScreen: () => document.visibilityState !== 'hidden',
    changed: () => this.partsChanged(),
  });
  /** Whether this tab may edit the part in view. */
  readonly lease = this.leases.status;
  /** Whether this tab has what there is only one of: the whole drawing, or a design's schematic. */
  readonly leads = this.leases.leads;
  /** The parts another tab is editing. */
  readonly elsewhere = this.leases.elsewhere;
  /** The part on screen that another tab asks to edit (D4's prompt); null when none does. */
  readonly handOverAsked = computed(() => this.leases.asked()?.part ?? null);
  /**
   * The drawing opens again: a snapshot was restored (D35, §5.44), here or in another tab, or this tab missed another one's save. Counts up.
   */
  readonly restored = signal(0);

  private key = '';
  private host: EditSessionHost | null = null;
  private socket: WebSocket | null = null;
  private stopped = false;
  private saveTimer = 0;
  private socketTimer = 0;
  /** Edits wait in the worker. */
  private unsaved = false;
  /** Parts that a save was refused for: another tab has them, and the edits wait until they are here again. */
  private refused: readonly string[] = [];
  /** Since when saves are refused because another tab saved first. */
  private behindSince: number | null = null;
  /** The content's version up to which this tab has every save, and the ones past it that came early: a new connection goes on from there. */
  private version = 0;
  private readonly early = new Set<number>();
  private handles: HandleState = { next: 0, end: null, seed: 0 };
  /** How many requests that may have edited the drawing went to the worker. */
  private sent = 0;
  /** For each save asked of the worker and not answered yet: how many had gone before it. */
  private readonly asks: number[] = [];
  /** How many the worker had handled when it last answered: of a later one the page does not know yet whether it left edits to save. */
  private known = 0;
  private connected = false;
  /** Who waits for the last edit to be saved: each looks again at every change. A hidden tab's timers run once a second, or a minute. */
  private readonly waiting = new Set<() => void>();
  private readonly pageHide = (): void => {
    this.leases.leave();
    this.releaseOnExit();
  };
  private readonly pageShow = ({ persisted }: PageTransitionEvent): void => {
    if (persisted) this.leases.comeBack();
  };

  private get url(): string {
    return `/api/mercator/drawings/${encodeURIComponent(this.key)}`;
  }

  /** Takes the parts that are free and listens on the live channel. */
  start(key: string, opened: OpenedParts, host: EditSessionHost): void {
    this.key = key;
    this.host = host;
    this.version = opened.version;
    this.handles = opened.handles;
    addEventListener('pagehide', this.pageHide);
    addEventListener('pageshow', this.pageShow);
    this.connect();
    this.leases.start(opened.parts, opened.inView);
  }

  /** The drawing's parts now: a board came or went. */
  partsAre(parts: readonly string[]): void {
    if (this.host !== null) this.leases.change(parts);
  }

  /** The worker made boards, which are this tab's. */
  made(parts: readonly string[]): void {
    if (this.host !== null) this.leases.made(parts);
  }

  /** The part that is in view, and those of the other sketches on screen. */
  show(part: string, visible: readonly string[]): void {
    this.leases.show(part, visible);
  }

  /** Lets go what it holds and stops listening. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    removeEventListener('pagehide', this.pageHide);
    removeEventListener('pageshow', this.pageShow);
    this.leases.stop();
    clearTimeout(this.saveTimer);
    clearTimeout(this.socketTimer);
    this.socket?.close();
    this.socket = null;
    if (this.host !== null) this.http.post(`${this.url}/lease/release`, { origin: this.origin }).subscribe({ error: () => undefined });
  }

  /** Whether this tab may edit what is in view. */
  get editing(): boolean {
    return this.lease() === 'editing';
  }

  /** A request went to the worker that may edit the drawing: until it has answered, "saved" says nothing of it. */
  mayEdit(): void {
    this.sent++;
  }

  /** The worker applied an edit; `unsaved` is whether edits wait now. */
  edited(unsaved: boolean): void {
    this.unsaved = unsaved;
    if (!unsaved) {
      if (this.save() !== 'saving') this.saveIs('saved');
      return;
    }
    if (this.save() === 'saved') this.saveIs('unsaved');
    this.scheduleSave(SAVE_DELAY_MS);
  }

  /** Saves now: the page is hidden, or the user asked. */
  saveNow(): void {
    if (this.save() === 'conflict') return;
    this.scheduleSave(0);
  }

  /** The worker's batch: sent, or, without one, the edits are all saved (or one is on its way). */
  async send(batch: SaveBatch | null, unsaved: boolean, links: readonly StatedLink[] | null, { parts, gone }: SavedParts, handles: HandleState): Promise<void> {
    this.answered();
    this.unsaved = unsaved;
    this.handles = handles;
    if (batch === null) {
      this.saveIs(unsaved ? this.save() : 'saved');
      if (!unsaved) this.leases.settled();
      return;
    }
    this.saveIs('saving');
    try {
      await this.leases.quiet();
      const answer = await firstValueFrom(
        this.http.patch<{ version: number; gained?: readonly string[] }>(`${this.url}/content`, {
          version: batch.version,
          ops: batch.ops,
          cells: batch.cells,
          entityCount: batch.entityCount,
          // PCB PRD §5.8 J2: the links the drawing holds, stated with every save; none sent leaves the server's as they are.
          ...(links === null ? {} : { links }),
          parts,
          ...(gone.length === 0 ? {} : { gone }),
          origin: this.origin,
        }),
      );
      this.behindSince = null;
      this.seen(answer.version);
      this.host?.saved(answer.version);
      this.leases.saved(answer.gained ?? [], gone);
      // Edits made while it was on its way go next; with none, the worker answers with nothing and it reads saved.
      this.askSave();
    } catch (error) {
      this.host?.saveFailed();
      const code = error instanceof HttpErrorResponse ? (error.error as { code?: string } | null)?.code : undefined;
      if (code === 'lease') {
        // Another tab has one of its parts now: the edits wait until it is here again.
        this.refused = parts;
        this.saveIs('unsaved');
        void this.leases.take();
      } else if (code === 'content.version' && Date.now() - (this.behindSince ??= Date.now()) < BEHIND_MS) {
        this.saveIs('unsaved');
        this.scheduleSave(BEHIND_RETRY_MS);
      } else if (code === 'content.version') {
        this.saveIs('conflict');
      } else {
        this.saveIs('failed');
        this.scheduleSave(RETRY_MS);
      }
    }
  }

  /** The worker could not make the save: the edits wait, the bar says it failed, and it is tried again. */
  notMade(): void {
    this.answered();
    this.unsaved = true;
    this.saveIs('failed');
    this.scheduleSave(RETRY_MS);
  }

  /** "Edit here": takes the part in view when it is free, or asks the tab that has it. */
  askToEdit(): void {
    void this.leases.ask();
  }

  /** The user agreed to hand the part in view over: once the edits are saved, it goes. */
  handOver(): void {
    this.leases.handOver();
  }

  /** The user keeps editing. */
  keepEditing(): void {
    this.leases.keep();
  }

  /** A command in the worker waits for parts that another tab holds. */
  async borrow(parts: readonly string[]): Promise<void> {
    this.host?.borrowed(await this.leases.borrow(parts));
  }

  /** It is done, or was given up. */
  commandDone(): void {
    this.leases.commandDone();
  }

  /** Another tab changed what this one changed too: one of the two is lost. */
  conflict(): void {
    clearTimeout(this.saveTimer);
    this.saveIs('conflict');
  }

  /** Another tab's save is missing here. With nothing to lose the drawing opens again; else it is a conflict. */
  behind(): void {
    if (this.save() === 'saved' && !this.unsaved) this.restored.update((n) => n + 1);
    else this.conflict();
  }

  private partsChanged(): void {
    if (this.refused.length === 0 || !this.refused.every((part) => this.leases.holds(part))) return;
    this.refused = [];
    if (this.unsaved) this.scheduleSave(0);
  }

  private async callLease(path: string, call: LeaseCall): Promise<LeaseAnswer | null> {
    const answer = await firstValueFrom(this.http.post<LeaseAnswer | null>(`${this.url}/${path}`, { origin: this.origin, ...call, ...this.handles }));
    if (answer !== null) this.handles = { ...this.handles, next: Math.max(this.handles.next, answer.handles.from), end: answer.handles.end };
    return answer;
  }

  /**
   * Before a part goes to another tab. After a conflict nothing here can be saved any more, so the part may go. The worker is asked in any case:
   * it brings the boards in step by itself after another tab's save, and what it did may not have been heard of here yet.
   */
  private async saveAll(): Promise<boolean> {
    this.mayEdit();
    return (await this.whenSaved()) || this.save() === 'conflict';
  }

  private saveIs(status: SaveStatus): void {
    this.save.set(status);
    for (const look of [...this.waiting]) look();
  }

  private scheduleSave(ms: number): void {
    clearTimeout(this.saveTimer);
    if (this.refused.length > 0 || this.save() === 'conflict') return;
    if (ms === 0) this.askSave();
    else this.saveTimer = setTimeout(() => this.askSave(), ms) as unknown as number;
  }

  private askSave(): void {
    this.asks.push(this.sent);
    this.host?.takeSave();
  }

  private answered(): void {
    this.known = this.asks.shift() ?? this.known;
  }

  /** The tab is closing: a `keepalive` request outlives it. HttpClient can't send one, so the token is read here. It may be about to get a part. */
  private releaseOnExit(): void {
    const token = xsrfToken();
    void fetch(`${this.url}/lease/release`, {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', ...(token === null ? {} : { 'X-XSRF-TOKEN': token }) },
      body: JSON.stringify({ origin: this.origin }),
    }).catch(() => undefined);
  }

  private connect(): void {
    if (this.stopped) return;
    // What another tab saved since the version this one has comes first: nothing is missed when the connection was away for a moment.
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${this.url}/live?since=${this.version}`);
    const again = this.connected;
    this.connected = true;
    if (again) socket.addEventListener('open', () => void this.leases.take());
    this.socket = socket;
    socket.addEventListener('message', ({ data }) => {
      if (typeof data === 'string') this.receive(JSON.parse(data) as LiveMessage);
    });
    socket.addEventListener('close', () => {
      if (this.socket !== socket || this.stopped) return;
      this.socket = null;
      this.socketTimer = setTimeout(() => this.connect(), RETRY_MS) as unknown as number;
    });
  }

  /**
   * Saves what waits and resolves once everything is saved, the last edit too, which may still be on its way to the worker: a snapshot
   * is taken of the stored drawing, so the page saves first (§5.44), as it does before it goes elsewhere (command UI PRD D65). False
   * when the save fails, a conflict stops it, another tab has a part it changed, or it takes longer than `timeoutMs`: the caller keeps the drawing as it is.
   */
  async whenSaved(timeoutMs = 10_000): Promise<boolean> {
    const sent = this.sent;
    if (this.save() === 'saved' && (this.known >= sent || !this.leases.any)) return true;
    // A save that failed before is tried again now, not at its next turn.
    if (this.save() === 'failed') this.saveIs('unsaved');
    this.saveNow();
    return new Promise((resolve) => {
      const done = (saved: boolean): void => {
        clearTimeout(late);
        this.waiting.delete(look);
        resolve(saved);
      };
      const look = (): void => {
        if (this.save() === 'saved' && this.known >= sent) done(true);
        else if (this.refused.length > 0 || this.save() === 'conflict' || this.save() === 'failed') done(false);
      };
      const late = setTimeout(() => done(false), timeoutMs);
      this.waiting.add(look);
      look();
    });
  }

  private receive(message: LiveMessage): void {
    if (message.type === 'restored') {
      this.restored.update((n) => n + 1);
      return;
    }
    if (message.type === 'raster') {
      // The tab that put it knows its version already; the worker ignores a version it holds.
      this.host?.rasterStored(message.name, message.version, message.imageType);
      return;
    }
    if (message.type === 'ops') this.seen(message.version);
    if (message.origin === this.origin) return;
    if (message.type === 'ops') {
      this.host?.remote({ version: message.version, ops: message.ops, cells: message.cells ?? [], entityCount: message.entityCount ?? null });
      // The save that was made before this one came is made again at once.
      if (this.behindSince !== null && this.save() === 'unsaved') this.scheduleSave(0);
      return;
    }
    this.leases.heard(message.lease, message.parts, message.origin, message.for, message.recipient);
  }

  private seen(version: number): void {
    if (version > this.version) this.early.add(version);
    while (this.early.delete(this.version + 1)) this.version++;
  }
}
