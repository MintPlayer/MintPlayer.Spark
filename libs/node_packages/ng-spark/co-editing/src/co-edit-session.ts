import { HttpErrorResponse } from '@angular/common/http';
import { computed, signal } from '@angular/core';
import type { LiveChannelEvent } from '@mintplayer/ng-spark/models';
import type { Observable, Subscription } from 'rxjs';
import { PartLeases, type LeaseAnswer, type LeaseCall, type PartsNews, type PartLeasesOptions } from './part-leases';

// The news and the saves of an open document, with the leases of its parts (docs/mercator_PRD.md D4, §5.36; ./part-leases.ts). The application keeps
// the edits and makes each save's batch; this sends them one at a time, goes on from the others' saves, finds out what became of a save without an
// answer, and says when two edits can't both be kept. An application derives from it and says where its server is.

/** The saves: all saved, edits waiting or on their way, a save that failed (retried), or a conflict that needs a reopen. */
export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'failed' | 'conflict';

/** A batch of edits, made on this version of the content. */
export interface CoEditBatch {
  readonly version: number;
}

/** A save as the server keeps it: the version it made, the tab it came from, and the application's own content. */
export type KeptSave<TSave> = TSave & { readonly origin: string | null };

/** The parts of the document that a save changes, and those of them that it deletes. */
export interface SavedParts {
  readonly parts: readonly string[];
  readonly gone: readonly string[];
}

/** The news every document has, as `EditorNews` tells it. An application's own messages go to `heardOther`. */
export type CoEditNews =
  /** How it stands: the first message after every `open`. */
  | { type: 'state'; version: number }
  /** A save. */
  | { type: 'saved'; version: number; origin: string | null }
  /** Other content: it has to be opened again. */
  | { type: 'restored'; version: number }
  | { type: 'lease'; lease: 'request' | 'released' | 'taken'; origin: string | null; parts: string[]; for: string | null; recipient: string | null; name?: string }
  /** The user may not see the document any more. */
  | { type: 'access-lost' };

/** What the session asks of the editor. */
export interface CoEditSessionHost<TSave, THandles = unknown> {
  takeSave(): void;
  saved(version: number): void;
  saveFailed(): void;
  /** Another tab's save to show. */
  remote(save: TSave): void;
  /** Parts this tab edits from now on, or no longer. */
  parts(news: PartsNews<THandles>): void;
  /** The answer to a command that borrows parts. */
  borrowed(answer: PartsNews<THandles>): void;
  /**
   * Another tab's saves can't be fetched any more, and this tab has unsaved edits. When the content of the parts those are in did not change, the
   * editor loads the rest anew, keeps them, and answers the version it now has; otherwise null, which is a conflict. Without this it is one always.
   */
  rebase?(): Promise<number | null>;
  /** The user may not edit the document any more. */
  accessLost?(): void;
}

/** The document as it was opened: the content's version, its parts and the one in view. */
export interface CoEditStart {
  readonly version: number;
  readonly parts: readonly string[];
  readonly inView: string;
}

export interface CoEditSessionOptions extends PartLeasesOptions {
  /** Whether a failed call means that the user has no access any more, beside the `access-lost` news. Default: none does. */
  readonly isAccessLost?: (error: unknown) => boolean;
}

/** A save goes a second after the last edit. */
const SAVE_DELAY_MS = 1_000;
/** A failed save, or other tabs' saves that could not be fetched, are tried again after this. */
const RETRY_MS = 5_000;
/** Another tab saved first: its save is fetched, and this one is made anew on it. That takes a moment, and no longer than this. */
const BEHIND_RETRY_MS = 500;
const BEHIND_MS = 10_000;

const errorOf = (error: unknown): { readonly code?: string; readonly version?: number } =>
  error instanceof HttpErrorResponse ? ((error.error as { code?: string; version?: number } | null) ?? {}) : {};

/** Whether the server said no. Without that a request may have gone through: its answer was lost, or a proxy gave one of its own. */
const isRefused = (error: unknown): boolean => error instanceof HttpErrorResponse && error.status >= 400 && error.status < 500;

export abstract class CoEditSession<
  TBatch extends CoEditBatch,
  TSave extends { readonly version: number },
  TNews extends { readonly type: string },
  THandles = unknown,
  THost extends CoEditSessionHost<TSave, THandles> = CoEditSessionHost<TSave, THandles>,
> {
  /** This tab's name, which its lease and its saves carry; its own saves come back as news with it. */
  readonly origin = crypto.randomUUID();
  readonly save = signal<SaveStatus>('saved');
  private readonly leases: PartLeases<THandles>;
  /** Whether this tab may edit the part in view. */
  readonly lease: PartLeases<THandles>['status'];
  /** Whether this tab has what there is only one of. */
  readonly leads: PartLeases<THandles>['leads'];
  /** The parts another tab is editing, and their holders' names when the server tells them. */
  readonly elsewhere: PartLeases<THandles>['elsewhere'];
  readonly holders: PartLeases<THandles>['holders'];
  /** The request of another tab for a part on screen (D4's prompt), and that part; null when none. */
  readonly handOverRequest = computed(() => this.leases.asked());
  readonly handOverAsked = computed(() => this.leases.asked()?.part ?? null);
  /** The document opens again: other content, or this tab missed another one's save. Counts up. */
  readonly restored = signal(0);
  /** Whether this tab hears what the others do. It doesn't while the server refuses it, as when the user has too many tabs open. */
  readonly hears = signal(true);
  /** The user may not edit the document any more. Nothing is saved or taken from here on. */
  readonly accessLost = signal(false);

  protected host: THost | null = null;
  private following: Subscription | null = null;
  /** The news began once: from then on an `open` says that the connection was away. */
  private opened = false;
  /** The news, worked off one by one: a save is fetched before the lease that was let go after it is heard of. */
  private news: Promise<void> = Promise.resolve();
  private stopped = false;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  /** Edits wait in the editor. */
  private unsaved = false;
  /** Parts that a save was refused for: another tab has them, and the edits wait until they are here again. */
  private refused: readonly string[] = [];
  /** Since when saves are refused because another tab saved first. */
  private behindSince: number | null = null;
  /** The content's version up to which this tab has every save, and the last of those that was its own. */
  private version = 0;
  private own = 0;
  /** The version that a save of this tab's has if it went through: it had no answer. The editor has it on its way until this tab knows. */
  private unanswered: number | null = null;
  /** The unsaved edits are being moved onto other content. */
  private rebasing = false;
  /** How many requests that may have edited the document went to the editor. */
  private sent = 0;
  /** Of those, how many change the document for sure (`changing`): the page reads "unsaved" from the moment one goes. */
  private changes = 0;
  /** For each save asked of the editor and not answered yet: how many requests, and how many changes, had gone before it. */
  private readonly asks: { readonly sent: number; readonly changes: number }[] = [];
  /** How many the editor had handled when it last answered: of a later one the page does not know yet whether it left edits to save. */
  private known = 0;
  /** How many changes the editor had handled when it last answered: a later one is on its way, and nothing says "saved" before it is. */
  private changesKnown = 0;
  /** Who waits for the last edit to be saved: each looks again at every change. A hidden tab's timers run once a second, or a minute. */
  private readonly waiting = new Set<() => void>();
  private readonly pageHide = (): void => {
    this.leases.leave();
    this.releaseOnExit();
  };
  private readonly pageShow = ({ persisted }: PageTransitionEvent): void => {
    if (persisted) this.leases.comeBack();
  };

  constructor(private readonly options: CoEditSessionOptions = {}) {
    this.leases = new PartLeases<THandles>(
      {
        origin: this.origin,
        call: (path, call) => this.leaseCall(path, call),
        tell: (news) => this.host?.parts(news),
        saveAll: () => this.saveAll(),
        onScreen: () => document.visibilityState !== 'hidden',
        changed: () => this.partsChanged(),
      },
      options,
    );
    this.lease = this.leases.status;
    this.leads = this.leases.leads;
    this.elsewhere = this.leases.elsewhere;
    this.holders = this.leases.holders;
  }

  /** The document's news. */
  protected abstract follow(): Observable<LiveChannelEvent<TNews>>;
  /** The saves after this version; it fails with 404 or 409 when they can't be told any more. */
  protected abstract savesSince(version: number): Promise<readonly KeptSave<TSave>[]>;
  /** A lease call; this tab's name goes along. */
  protected abstract postLease(path: string, call: LeaseCall): Promise<LeaseAnswer<THandles> | null>;
  /** Lets go all that this tab holds, without waiting for it. */
  protected abstract releaseAll(): void;
  /** The same while the page is closing: with a request that outlives it. */
  protected abstract releaseOnExit(): void;

  /** Whether this news of how the document stands means it has to be opened again, whatever the version says. */
  protected reopens(_news: TNews): boolean {
    return false;
  }

  /** News of the application's own. */
  protected heardOther(_news: TNews): void | Promise<void> {}

  /** Takes the parts and follows the document. */
  protected begin(opened: CoEditStart, host: THost): void {
    this.host = host;
    this.version = opened.version;
    addEventListener('pagehide', this.pageHide);
    addEventListener('pageshow', this.pageShow);
    this.following = this.follow().subscribe((event) => this.heard(event));
    this.leases.start(opened.parts, opened.inView);
  }

  /** The document's parts now: one came or went. */
  partsAre(parts: readonly string[]): void {
    if (this.host !== null) this.leases.change(parts);
  }

  /** The editor made parts, which are this tab's. */
  made(parts: readonly string[]): void {
    if (this.host !== null) this.leases.made(parts);
  }

  /** The part that is in view, and those of the other views on screen. */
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
    if (this.host !== null && !this.accessLost()) this.releaseAll();
  }

  /** Whether this tab may edit what is in view. */
  get editing(): boolean {
    return this.lease() === 'editing';
  }

  /** A request went to the editor that may edit the document: until it has answered, "saved" says nothing of it. */
  mayEdit(): void {
    this.sent++;
  }

  /**
   * A request went to the editor that changes the document: the page reads "unsaved" from now on, though the editor has not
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

  /** The editor applied an edit; `unsaved` is whether edits wait now. */
  edited(unsaved: boolean): void {
    this.unsaved = unsaved;
    if (!unsaved) {
      if (this.save() === 'saving') return;
      // An edit of this page's that the editor has not handled yet is still to be saved: asked now, the editor answers once it has.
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

  /** The editor's batch: sent with `post`, or, without one, the edits are all saved (or one is on its way). */
  protected async sendBatch(
    batch: TBatch | null,
    unsaved: boolean,
    { parts, gone }: SavedParts,
    post: (batch: TBatch) => Promise<{ readonly version: number; readonly gained?: readonly string[] }>,
  ): Promise<void> {
    this.answered();
    this.unsaved = unsaved;
    if (batch === null) {
      // A change that went after this save was asked is on its way to the editor: not saved yet, and its own save follows.
      const settled = !unsaved && this.changesKnown >= this.changes;
      this.saveIs(settled ? 'saved' : unsaved ? this.save() : 'unsaved');
      if (settled) this.leases.settled();
      return;
    }
    this.saveIs('saving');
    try {
      await this.leases.quiet();
      const answer = await post(batch);
      this.behindSince = null;
      this.ownSaved(answer.version);
      this.host?.saved(answer.version);
      this.leases.saved(answer.gained ?? [], gone);
      // Edits made while it was on its way go next; with none, the editor answers with nothing and it reads saved.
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
      if (this.options.isAccessLost?.(error)) return this.loseAccess();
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

  /** The editor could not make the save: the edits wait, the bar says it failed, and it is tried again. */
  notMade(): void {
    this.answered();
    this.unsaved = true;
    this.saveIs('failed');
    this.scheduleSave(RETRY_MS);
  }

  /** "Edit here": takes the part in view when it is free, or asks the tab that has it. With `force` it is taken from that tab. */
  askToEdit(options?: { readonly force?: boolean }): void {
    void this.leases.ask(options);
  }

  /** The user edits this part, or the one in view: takes it when it is free. Whether this tab holds it now. */
  claim(part?: string): Promise<boolean> {
    return this.leases.claim(part);
  }

  /** Lets parts go once they are saved. */
  release(parts: readonly string[]): Promise<void> {
    return this.leases.release(parts);
  }

  /** The user agreed to hand the part in view over: once the edits are saved, it goes. */
  handOver(): void {
    this.leases.handOver();
  }

  /** The user keeps editing. */
  keepEditing(): void {
    this.leases.keep();
  }

  /** A command in the editor waits for parts that another tab holds. */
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

  /**
   * Another tab's save is missing here. With nothing to lose the document opens again; else the editor keeps its unsaved edits if it can
   * (`rebase`), and it is a conflict if not.
   */
  behind(): void | Promise<void> {
    if (this.save() === 'saved' && !this.unsaved) return this.restored.update((n) => n + 1);
    if (this.host?.rebase === undefined || this.save() === 'conflict') return this.conflict();
    return this.rebase();
  }

  private async rebase(): Promise<void> {
    if (this.rebasing) return;
    this.rebasing = true;
    clearTimeout(this.saveTimer);
    let version: number | null = null;
    try {
      version = (await this.host?.rebase?.()) ?? null;
    } catch (error) {
      console.error('The unsaved edits could not be moved:', error);
    } finally {
      this.rebasing = false;
    }
    if (version === null) return this.conflict();
    // A save without an answer is moot: its edits are among the ones that were kept, or in what was loaded.
    if (this.unanswered !== null) {
      this.unanswered = null;
      this.host?.saveFailed();
    }
    this.version = version;
    this.behindSince = null;
    this.saveIs('unsaved');
    this.scheduleSave(0);
  }

  private loseAccess(): void {
    if (this.accessLost() || this.stopped) return;
    this.accessLost.set(true);
    clearTimeout(this.saveTimer);
    this.following?.unsubscribe();
    this.leases.loseAccess();
    // Whoever waits for a save looks again.
    this.saveIs(this.save());
    this.host?.accessLost?.();
  }

  private partsChanged(): void {
    if (this.refused.length === 0 || !this.refused.every((part) => this.leases.holds(part))) return;
    this.refused = [];
    if (this.unsaved) this.scheduleSave(0);
  }

  private async leaseCall(path: string, call: LeaseCall): Promise<LeaseAnswer<THandles> | null> {
    let answer: LeaseAnswer<THandles> | null;
    try {
      answer = await this.postLease(path, call);
    } catch (error) {
      if (!this.options.isAccessLost?.(error)) throw error;
      this.loseAccess();
      return null;
    }
    if (answer === null) return null;
    // The editor waits for this version before it changes a part that is this tab's now.
    const { version } = answer;
    if (version !== null && version > this.version) void this.inTurn(() => this.reach(version));
    return answer;
  }

  /**
   * Before a part goes to another tab. After a conflict nothing here can be saved any more, so the part may go. The editor is asked in any case:
   * it may bring its parts in step by itself after another tab's save, and what it did may not have been heard of here yet.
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
    if (this.refused.length > 0 || this.save() === 'conflict' || this.accessLost()) return;
    if (ms === 0) this.askSave();
    else this.saveTimer = setTimeout(() => this.askSave(), ms);
  }

  private askSave(): void {
    if (this.rebasing || this.accessLost()) return;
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

  private heard(event: LiveChannelEvent<TNews>): void {
    if (event.type === 'error') this.hears.set(false);
    else if (event.type === 'message') {
      // Not in its turn: nothing that waits there may be done any more.
      if (event.message.type === 'access-lost') this.loseAccess();
      else void this.inTurn(() => this.receive(event.message));
    } else if (event.type === 'gone') void this.inTurn(() => this.behind());
    else {
      this.hears.set(true);
      // Its leases may have ended while the connection was away.
      if (this.opened) void this.leases.take();
      this.opened = true;
    }
  }

  private inTurn(work: () => Promise<void> | void): Promise<void> {
    this.news = this.news
      .then(() => (this.stopped || this.accessLost() ? undefined : work()))
      .catch((error: unknown) => console.error('News of the document could not be worked off:', error));
    return this.news;
  }

  /**
   * Saves what waits and resolves once everything is saved, the last edit too, which may still be on its way to the editor: a snapshot
   * is taken of the stored content, so the page saves first (§5.44), as it does before it goes elsewhere (command UI PRD D65). False
   * when the save fails, a conflict stops it, another tab has a part it changed, or it takes longer than `timeoutMs`: the caller keeps the document as it is.
   */
  async whenSaved(timeoutMs = 10_000): Promise<boolean> {
    const sent = this.sent;
    if (this.save() === 'saved' && (this.known >= sent || !this.leases.any)) return true;
    if (this.accessLost()) return false;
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
        else if (this.refused.length > 0 || this.save() === 'conflict' || this.save() === 'failed' || this.accessLost()) done(false);
      };
      const late = setTimeout(() => done(false), timeoutMs);
      this.waiting.add(look);
      look();
    });
  }

  private receive(message: TNews): Promise<void> | void {
    const news = message as { readonly type: string } as CoEditNews;
    switch (news.type) {
      case 'state':
        if (this.reopens(message)) return this.restored.update((n) => n + 1);
        return this.reach(news.version);
      case 'saved':
        // Its own save is nothing new to this tab.
        if (news.origin === this.origin && news.version === this.version + 1) return this.ownSaved(news.version);
        return this.reach(news.version);
      case 'restored':
        return this.restored.update((n) => n + 1);
      case 'lease':
        if (news.origin !== this.origin) this.leases.heard(news.lease, news.parts, news.origin, news.for, news.recipient, news.name);
        return;
      default:
        return this.heardOther(message);
    }
  }

  /** Fetches the saves up to this version that this tab doesn't have. */
  private async reach(version: number): Promise<void> {
    while (version > this.version && !this.stopped && !this.accessLost()) {
      const saves = await this.missed();
      if (saves === 'failed') await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      // They are not all kept any more.
      else if (saves.length === 0) return this.behind();
      else for (const save of saves) this.take(save);
    }
  }

  /** The saves after the ones this tab has; none when that can't be told any more. */
  private async missed(): Promise<readonly KeptSave<TSave>[] | 'failed'> {
    try {
      return await this.savesSince(this.version);
    } catch (error) {
      if (this.options.isAccessLost?.(error)) this.loseAccess();
      const refused = isRefused(error) && [404, 409].includes((error as HttpErrorResponse).status);
      return refused ? [] : 'failed';
    }
  }

  private take({ origin, ...save }: KeptSave<TSave>): void {
    // The answer to this tab's own save may have been faster.
    if (save.version <= this.version || this.stopped) return;
    if (origin === this.origin) return this.ownSaved(save.version);
    this.version = save.version;
    this.behindSince = null;
    this.host?.remote(save as unknown as TSave);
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
