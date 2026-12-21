import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import type { HandleState } from '@mintplayer/mercator-cad';
import type { RemoteSave, SaveBatch } from '@mintplayer/mercator-render';
import type { LiveChannelEvent } from '@mintplayer/ng-spark/models';
import { SparkLiveService } from '@mintplayer/ng-spark/services';
import type { StatedContent } from './annotate/annotation.protocol';
import { firstValueFrom, type Subscription } from 'rxjs';
import { followDrawing, type DrawingNews } from './drawing-news';
import { PartLeases, type LeaseAnswer, type LeaseCall, type PartsNews } from './part-leases';

// The news and the saves of an open drawing, with the leases of its parts (docs/mercator_PRD.md D4, §5.36; ./drawing-news.ts,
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

/** The drawing as it was opened: the content's version, its coordinate system, the tab's handles, its parts and the one in view. */
export interface OpenedParts {
  readonly version: number;
  readonly crs: string;
  readonly handles: HandleState;
  readonly parts: readonly string[];
  readonly inView: string;
}

/** A save goes a second after the last edit. */
const SAVE_DELAY_MS = 1_000;
/** A failed save, or other tabs' saves that could not be fetched, are tried again after this. */
const RETRY_MS = 5_000;
/** Another tab saved first: its save is fetched, and this one is made anew on it. That takes a moment, and no longer than this. */
const BEHIND_RETRY_MS = 500;
const BEHIND_MS = 10_000;

/** A save as the server keeps it. */
type KeptSave = RemoteSave & { readonly origin: string | null };

const errorOf = (error: unknown): { readonly code?: string; readonly version?: number } =>
  error instanceof HttpErrorResponse ? ((error.error as { code?: string; version?: number } | null) ?? {}) : {};

/** PCB PRD §5.8 J2, multi-board PRD D27: the links and the boards the drawing holds, as a request states them; what isn't sent leaves the server's as it is. */
const statedIn = (stated: StatedContent | null): Partial<StatedContent> => ({
  ...(stated === null || stated.links === null ? {} : { links: stated.links }),
  ...(stated === null || stated.design === null ? {} : { design: stated.design }),
});

/** Whether the server said no. Without that a request may have gone through: its answer was lost, or a proxy gave one of its own. */
const isRefused = (error: unknown): boolean => error instanceof HttpErrorResponse && error.status >= 400 && error.status < 500;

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
  private readonly live = inject(SparkLiveService);
  /** This tab's name, which its lease and its saves carry; its own saves come back as news with it. */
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
  /** Whether this tab hears what the others do. It doesn't while the server refuses it, as when the user has too many tabs open. */
  readonly hears = signal(true);

  private key = '';
  private crs = '';
  private host: EditSessionHost | null = null;
  private following: Subscription | null = null;
  /** The news began once: from then on an `open` says that the connection was away. */
  private opened = false;
  /** The news, worked off one by one: a save is fetched before the lease that was let go after it is heard of. */
  private news: Promise<void> = Promise.resolve();
  private stopped = false;
  private saveTimer = 0;
  /** Edits wait in the worker. */
  private unsaved = false;
  /** Parts that a save was refused for: another tab has them, and the edits wait until they are here again. */
  private refused: readonly string[] = [];
  /** Since when saves are refused because another tab saved first. */
  private behindSince: number | null = null;
  /** The content's version up to which this tab has every save, and the last of those that was its own. */
  private version = 0;
  private own = 0;
  /** The version that a save of this tab's has if it went through: it had no answer. The worker has it on its way until this tab knows. */
  private unanswered: number | null = null;
  private handles: HandleState = { next: 0, end: null, seed: 0 };
  /** How many requests that may have edited the drawing went to the worker. */
  private sent = 0;
  /** Of those, how many change the drawing for sure (`changing`): the page reads "unsaved" from the moment one goes. */
  private changes = 0;
  /** For each save asked of the worker and not answered yet: how many requests, and how many changes, had gone before it. */
  private readonly asks: { readonly sent: number; readonly changes: number }[] = [];
  /** How many the worker had handled when it last answered: of a later one the page does not know yet whether it left edits to save. */
  private known = 0;
  /** How many changes the worker had handled when it last answered: a later one is on its way, and nothing says "saved" before it is. */
  private changesKnown = 0;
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

  /** Takes the parts that are free and follows the drawing. */
  start(key: string, opened: OpenedParts, host: EditSessionHost): void {
    this.key = key;
    this.host = host;
    this.version = opened.version;
    this.crs = opened.crs;
    this.handles = opened.handles;
    addEventListener('pagehide', this.pageHide);
    addEventListener('pageshow', this.pageShow);
    this.following = followDrawing(this.live, key).subscribe((event) => this.heard(event));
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
    this.following?.unsubscribe();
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

  /**
   * A request went to the worker that changes the drawing (`changesDrawing`): the page reads "unsaved" from now on, though the worker has not
   * told of the edit yet, so leaving the page asks first and a wait for "saved" waits for this edit too. Read "saved" in between, the last
   * edit was left behind by a page that went at once (found in an E2E run of #921: a rectangle drawn just before the page was left never
   * reached the server). A command that is refused leaves nothing to save: the save asked a moment later says so, and it reads saved again.
   */
  changing(): void {
    this.mayEdit();
    if (!this.editing) return;
    this.changes++;
    if (this.save() === 'saved') this.saveIs('unsaved');
    this.scheduleSave(SAVE_DELAY_MS);
  }

  /** The worker applied an edit; `unsaved` is whether edits wait now. */
  edited(unsaved: boolean): void {
    this.unsaved = unsaved;
    if (!unsaved) {
      if (this.save() === 'saving') return;
      // An edit of this page's that the worker has not handled yet is still to be saved: asked now, the worker answers once it has.
      if (this.changesKnown >= this.changes) this.saveIs('saved');
      else this.scheduleSave(0);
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
  async send(batch: SaveBatch | null, unsaved: boolean, stated: StatedContent | null, { parts, gone }: SavedParts, handles: HandleState): Promise<void> {
    this.answered();
    this.unsaved = unsaved;
    this.handles = handles;
    if (batch === null) {
      // A change that went after this save was asked is on its way to the worker: not saved yet, and its own save follows.
      const settled = !unsaved && this.changesKnown >= this.changes;
      this.saveIs(settled ? 'saved' : unsaved ? this.save() : 'unsaved');
      if (settled) this.leases.settled();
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
          ...statedIn(stated),
          parts,
          ...(gone.length === 0 ? {} : { gone }),
          origin: this.origin,
        }),
      );
      this.behindSince = null;
      this.ownSaved(answer.version);
      this.host?.saved(answer.version);
      this.leases.saved(answer.gained ?? [], gone);
      // Edits made while it was on its way go next; with none, the worker answers with nothing and it reads saved.
      this.askSave();
    } catch (error) {
      const { code, version } = errorOf(error);
      if (!isRefused(error)) {
        // It may be stored all the same: the next try finds out first.
        this.unanswered = batch.version + 1;
        this.saveIs('failed');
        this.scheduleSave(RETRY_MS);
        this.settleUnanswered();
        return;
      }
      this.host?.saveFailed();
      if (code === 'lease') {
        // Another tab has one of its parts now: the edits wait until it is here again.
        this.refused = parts;
        this.saveIs('unsaved');
        void this.leases.take();
      } else if (code === 'content.version' && Date.now() - (this.behindSince ??= Date.now()) < BEHIND_MS) {
        this.saveIs('unsaved');
        void this.inTurn(() => this.reach(version ?? this.version)).then(() => this.scheduleSave(this.version > batch.version ? 0 : BEHIND_RETRY_MS));
      } else if (code === 'content.version') {
        this.saveIs('conflict');
      } else {
        this.saveIs('failed');
        this.scheduleSave(RETRY_MS);
      }
    }
  }

  /** What the drawing holds at `version`, which the server does not know yet. When it isn't taken, the next save says it. */
  state(version: number, stated: StatedContent): void {
    this.http.patch(`${this.url}/content`, { version, ...statedIn(stated), origin: this.origin }).subscribe({ error: () => undefined });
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
    if (answer === null) return null;
    this.handles = { ...this.handles, next: Math.max(this.handles.next, answer.handles.from), end: answer.handles.end };
    // The worker waits for this version before it changes a part that is this tab's now.
    const { version } = answer;
    if (version !== null && version > this.version) void this.inTurn(() => this.reach(version));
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
    if (this.unanswered !== null) return void this.findOut();
    this.asks.push({ sent: this.sent, changes: this.changes });
    this.host?.takeSave();
  }

  private answered(): void {
    const ask = this.asks.shift();
    if (ask === undefined) return;
    this.known = ask.sent;
    this.changesKnown = ask.changes;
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

  private heard(event: LiveChannelEvent<DrawingNews>): void {
    if (event.type === 'error') this.hears.set(false);
    else if (event.type === 'message') void this.inTurn(() => this.receive(event.message));
    else if (event.type === 'gone') void this.inTurn(() => this.behind());
    else {
      this.hears.set(true);
      // Its leases may have ended while the connection was away.
      if (this.opened) void this.leases.take();
      this.opened = true;
    }
  }

  private inTurn(work: () => Promise<void> | void): Promise<void> {
    this.news = this.news.then(() => (this.stopped ? undefined : work())).catch((error: unknown) => console.error('News of the drawing could not be worked off:', error));
    return this.news;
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

  private receive(message: DrawingNews): Promise<void> | void {
    switch (message.type) {
      case 'state':
        // Another system leaves the version as it is.
        if ((message.crs ?? '') !== this.crs) return this.restored.update((n) => n + 1);
        return this.reach(message.version);
      case 'saved':
        // Its own save is nothing new to this tab.
        if (message.origin === this.origin && message.version === this.version + 1) return this.ownSaved(message.version);
        return this.reach(message.version);
      case 'restored':
        return this.restored.update((n) => n + 1);
      case 'raster':
        // The tab that put it knows its version already; the worker ignores a version it holds.
        return this.host?.rasterStored(message.name, message.version, message.imageType);
      case 'lease':
        if (message.origin !== this.origin) this.leases.heard(message.lease, message.parts, message.origin, message.for, message.recipient);
    }
  }

  /** Fetches the saves up to this version that this tab doesn't have. */
  private async reach(version: number): Promise<void> {
    while (version > this.version && !this.stopped) {
      const saves = await this.missed();
      if (saves === 'failed') await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      // They are not all kept any more.
      else if (saves.length === 0) return this.behind();
      else for (const save of saves) this.take(save);
    }
  }

  /** The saves after the ones this tab has; none when that can't be told any more. */
  private async missed(): Promise<readonly KeptSave[] | 'failed'> {
    try {
      return (await firstValueFrom(this.http.get<{ saves: readonly KeptSave[] }>(`${this.url}/saves`, { params: { since: this.version } }))).saves;
    } catch (error) {
      const refused = isRefused(error) && [404, 409].includes((error as HttpErrorResponse).status);
      return refused ? [] : 'failed';
    }
  }

  private take({ origin, ...save }: KeptSave): void {
    // The answer to this tab's own save may have been faster.
    if (save.version <= this.version || this.stopped) return;
    if (origin === this.origin) return this.ownSaved(save.version);
    this.version = save.version;
    this.behindSince = null;
    this.host?.remote(save);
    this.settleUnanswered();
  }

  private ownSaved(version: number): void {
    this.own = Math.max(this.own, version);
    this.version = Math.max(this.version, version);
    this.settleUnanswered();
  }

  /** A save had no answer. Once this tab knows which save came after the one it was made on, it knows whether that is the one. */
  private settleUnanswered(): void {
    const version = this.unanswered;
    if (version === null || this.version < version) return;
    if (this.own !== version) return this.notStored();
    this.unanswered = null;
    this.behindSince = null;
    this.host?.saved(version);
    // The answer would have said which parts it got this tab.
    void this.leases.take();
    this.scheduleSave(0);
  }

  private notStored(): void {
    this.unanswered = null;
    this.host?.saveFailed();
    if (this.save() === 'conflict') return;
    this.saveIs('unsaved');
    this.scheduleSave(0);
  }

  /** Asks whether the save without an answer is stored, and goes on with the next one. */
  private findOut(): Promise<void> {
    return this.inTurn(async () => {
      if (this.unanswered === null) return;
      const saves = await this.missed();
      if (saves === 'failed') {
        this.saveIs('failed');
        this.scheduleSave(RETRY_MS);
        return;
      }
      for (const save of saves) this.take(save);
      if (this.unanswered !== null) this.notStored();
    });
  }
}
