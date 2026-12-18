import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import type { CellNumbers, RemoteSave, SaveBatch, SaveOp } from '@mintplayer/mercator-render';
import type { StatedLink } from './annotate/annotation.protocol';
import { firstValueFrom } from 'rxjs';

// The editing lease, the live channel and the saves of an open drawing (docs/mercator_PRD.md D4, §5.36). The worker
// keeps the edits and makes each save's batch (view.worker.ts); this sends it, as only the page can: Angular's XSRF
// support adds the antiforgery header from a cookie a worker cannot read.

/** The lease: asking, holding it (editing), held elsewhere, or asked of the holder. */
export type LeaseStatus = 'pending' | 'editing' | 'elsewhere' | 'asking';

/** The saves: all saved, edits waiting or on their way, a save that failed (retried), or a conflict that needs a reopen. */
export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'failed' | 'conflict';

/** What the session asks of the viewer: the worker's side of a save, and another tab's save to show. */
export interface EditSessionHost {
  takeSave(): void;
  saved(version: number): void;
  saveFailed(): void;
  remote(save: RemoteSave): void;
  /** Another tab stored a raster (§5.45), its images of `imageType`. */
  rasterStored(name: string, version: number, imageType: string): void;
}

/** The lease is renewed every 30 s and lasts 2 minutes (D4). */
const RENEW_MS = 30_000;
/** A save goes a second after the last edit. */
const SAVE_DELAY_MS = 1_000;
/** A failed save, or a dropped live channel, is tried again after this. */
const RETRY_MS = 5_000;

interface LeaseAnswer {
  held: boolean;
  expires: string;
}

type LiveMessage =
  | { type: 'ops'; version: number; origin: string | null; ops: SaveOp[]; cells: CellNumbers[]; entityCount: number | null }
  | { type: 'lease'; lease: 'request' | 'released'; origin: string | null }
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
  readonly lease = signal<LeaseStatus>('pending');
  /** Another tab asks to edit (D4's prompt). */
  readonly handOverAsked = signal(false);
  readonly save = signal<SaveStatus>('saved');
  /** A snapshot was restored (D35, §5.44), here or in another tab: counts up, and the viewer opens the drawing again. */
  readonly restored = signal(0);

  private key = '';
  private host: EditSessionHost | null = null;
  private socket: WebSocket | null = null;
  private stopped = false;
  private leaseTimer = 0;
  private saveTimer = 0;
  private socketTimer = 0;
  /** Edits wait in the worker. */
  private unsaved = false;
  /** The lease goes once the edits are saved. */
  private handingOver = false;
  /** How many requests that may have edited the drawing went to the worker. */
  private sent = 0;
  /** For each save asked of the worker and not answered yet: how many had gone before it. */
  private readonly asks: number[] = [];
  /** How many the worker had handled when it last answered: of a later one the page does not know yet whether it left edits to save. */
  private known = 0;
  private readonly pageHide = (): void => this.releaseOnExit();

  private get url(): string {
    return `/api/mercator/drawings/${encodeURIComponent(this.key)}`;
  }

  /** Asks for the lease and listens on the live channel. */
  start(key: string, host: EditSessionHost): void {
    this.key = key;
    this.host = host;
    addEventListener('pagehide', this.pageHide);
    this.connect();
    void this.take();
  }

  /** Lets the lease go (if held) and stops listening. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    removeEventListener('pagehide', this.pageHide);
    clearTimeout(this.leaseTimer);
    clearTimeout(this.saveTimer);
    clearTimeout(this.socketTimer);
    this.socket?.close();
    this.socket = null;
    if (this.lease() === 'editing') this.http.post(`${this.url}/lease/release`, { origin: this.origin }).subscribe({ error: () => undefined });
  }

  /** Whether this tab may edit: it holds the lease. */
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
      if (this.save() !== 'saving') this.save.set('saved');
      return;
    }
    if (this.save() === 'saved') this.save.set('unsaved');
    this.scheduleSave(SAVE_DELAY_MS);
  }

  /** Saves now: the page is hidden, or the user asked. */
  saveNow(): void {
    if (this.save() === 'conflict') return;
    this.scheduleSave(0);
  }

  /** The worker's batch: sent, or, without one, the edits are all saved (or one is on its way). */
  async send(batch: SaveBatch | null, unsaved: boolean, links: readonly StatedLink[] | null = null): Promise<void> {
    this.answered();
    this.unsaved = unsaved;
    if (batch === null) {
      if (!unsaved) {
        this.save.set('saved');
        this.afterSaved();
      }
      return;
    }
    this.save.set('saving');
    try {
      const answer = await firstValueFrom(
        this.http.patch<{ version: number }>(`${this.url}/content`, {
          version: batch.version,
          ops: batch.ops,
          cells: batch.cells,
          entityCount: batch.entityCount,
          // PCB PRD §5.8 J2: the links the drawing holds, stated with every save; none sent leaves the server's as they are.
          ...(links === null ? {} : { links }),
          origin: this.origin,
        }),
      );
      this.host?.saved(answer.version);
      // Edits made while it was on its way go next; with none, the worker answers with nothing and it reads saved.
      this.askSave();
    } catch (error) {
      this.host?.saveFailed();
      const code = error instanceof HttpErrorResponse ? (error.error as { code?: string } | null)?.code : undefined;
      if (code === 'lease') {
        // Another tab has it now: the edits wait for the lease.
        this.save.set('unsaved');
        this.lost();
      } else if (code === 'content.version') {
        this.save.set('conflict');
      } else {
        this.save.set('failed');
        this.scheduleSave(RETRY_MS);
      }
      if (this.handingOver) void this.release();
    }
  }

  /** The worker could not make the save: the edits wait, the bar says it failed, and it is tried again. */
  notMade(): void {
    this.answered();
    this.unsaved = true;
    this.save.set('failed');
    this.scheduleSave(RETRY_MS);
  }

  /** "Edit here": takes a free lease, or asks the holder for it. */
  async askToEdit(): Promise<void> {
    try {
      const answer = await firstValueFrom(this.http.post<LeaseAnswer>(`${this.url}/lease/request`, { origin: this.origin }, { observe: 'response' }));
      if (answer.status === 200) this.held();
      else {
        this.lease.set('asking');
        this.retryAt(answer.body?.expires);
      }
    } catch (error) {
      this.refused(error);
    }
  }

  /** The user agreed to hand the lease over: once the edits are saved, it goes. */
  handOver(): void {
    this.handOverAsked.set(false);
    this.handingOver = true;
    if (this.unsaved || this.save() === 'saving') this.saveNow();
    else void this.release();
  }

  /** The user keeps editing: the other tab tries again when the lease would expire, and is refused. */
  keepEditing(): void {
    this.handOverAsked.set(false);
  }

  private afterSaved(): void {
    if (this.handingOver) void this.release();
  }

  private scheduleSave(ms: number): void {
    clearTimeout(this.saveTimer);
    if (!this.editing || this.save() === 'conflict') return;
    this.saveTimer = setTimeout(() => this.askSave(), ms) as unknown as number;
  }

  private askSave(): void {
    this.asks.push(this.sent);
    this.host?.takeSave();
  }

  private answered(): void {
    this.known = this.asks.shift() ?? this.known;
  }

  private async take(): Promise<void> {
    if (this.stopped) return;
    try {
      await firstValueFrom(this.http.post<LeaseAnswer>(`${this.url}/lease`, { origin: this.origin }));
      this.held();
    } catch (error) {
      this.refused(error);
    }
  }

  private held(): void {
    const before = this.lease();
    this.lease.set('editing');
    clearTimeout(this.leaseTimer);
    this.leaseTimer = setTimeout(() => void this.take(), RENEW_MS) as unknown as number;
    if (before !== 'editing' && this.unsaved) this.scheduleSave(0);
  }

  private refused(error: unknown): void {
    if (this.stopped) return;
    if (error instanceof HttpErrorResponse && error.status === 409) {
      this.lost();
      this.retryAt((error.error as Partial<LeaseAnswer> | null)?.expires);
      return;
    }
    // The server could not be reached: the lease is tried again, and kept meanwhile if held.
    clearTimeout(this.leaseTimer);
    this.leaseTimer = setTimeout(() => void this.take(), RETRY_MS) as unknown as number;
  }

  private lost(): void {
    if (this.lease() !== 'asking') this.lease.set('elsewhere');
    this.handOverAsked.set(false);
    clearTimeout(this.saveTimer);
  }

  /** Tries again when the holder's lease would expire: a holder that went away loses it then. */
  private retryAt(expires: string | undefined): void {
    clearTimeout(this.leaseTimer);
    const at = expires === undefined ? Date.now() + RENEW_MS : Date.parse(expires);
    this.leaseTimer = setTimeout(() => void this.take(), Math.max(1_000, at - Date.now() + 500)) as unknown as number;
  }

  private async release(): Promise<void> {
    this.handingOver = false;
    clearTimeout(this.leaseTimer);
    clearTimeout(this.saveTimer);
    this.lease.set('elsewhere');
    try {
      await firstValueFrom(this.http.post(`${this.url}/lease/release`, { origin: this.origin }));
    } catch {
      // It expires on its own.
    }
  }

  /** The tab is closing: a `keepalive` request outlives it. HttpClient can't send one, so the token is read here. */
  private releaseOnExit(): void {
    if (this.lease() !== 'editing') return;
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
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${this.url}/live`);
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
   * when the save fails, a conflict stops it, the lease is gone, or it takes longer than `timeoutMs`: the caller keeps the drawing as it is.
   */
  async whenSaved(timeoutMs = 10_000): Promise<boolean> {
    const sent = this.sent;
    if (this.save() === 'saved' && (this.known >= sent || !this.editing)) return true;
    // A save that failed before is tried again now, not at its next turn.
    if (this.editing && this.save() === 'failed') this.save.set('unsaved');
    this.saveNow();
    const until = Date.now() + timeoutMs;
    while (this.save() !== 'saved' || this.known < sent) {
      if (!this.editing || this.save() === 'conflict' || this.save() === 'failed' || Date.now() > until) return false;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return true;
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
    if (message.origin === this.origin) return;
    if (message.type === 'ops') {
      this.host?.remote({ version: message.version, ops: message.ops, cells: message.cells ?? [], entityCount: message.entityCount ?? null });
      return;
    }
    if (message.lease === 'request' && this.editing) this.handOverAsked.set(true);
    else if (message.lease === 'released' && !this.editing) void this.take();
  }
}
