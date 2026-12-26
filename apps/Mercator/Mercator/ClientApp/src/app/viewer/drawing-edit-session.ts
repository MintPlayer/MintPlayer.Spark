import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { HandleState } from '@mintplayer/mercator-cad';
import type { RemoteSave, SaveBatch } from '@mintplayer/mercator-render';
import { CoEditSession, type CoEditSessionHost, type KeptSave, type LeaseCall, type SavedParts } from '@mintplayer/ng-spark/co-editing';
import type { LiveChannelEvent } from '@mintplayer/ng-spark/models';
import { SparkLiveService } from '@mintplayer/ng-spark/services';
import type { StatedContent } from './annotate/annotation.protocol';
import { firstValueFrom, type Observable } from 'rxjs';
import { followDrawing, type DrawingNews } from './drawing-news';
import { SCHEMATIC, WHOLE } from './drawing-parts';
import type { LeaseAnswer } from './part-leases';
import type { HandleRange } from './view.protocol';

// The news and the saves of an open drawing, with the leases of its parts (docs/mercator_PRD.md D4, §5.36; ./drawing-news.ts,
// ./part-leases.ts). The worker keeps the edits and makes each save's batch (view.worker.ts); this sends it, as only the
// page can: Angular's XSRF support adds the antiforgery header from a cookie a worker cannot read. When to save, how to go on
// from another tab's save and what to do with one that had no answer is the shared `CoEditSession`; here is what a drawing has of its own.

export type { SavedParts, SaveStatus } from '@mintplayer/ng-spark/co-editing';

/** What the session asks of the viewer: the worker's side of a save, and another tab's save to show. */
export interface EditSessionHost extends CoEditSessionHost<RemoteSave, HandleRange> {
  /** Another tab stored a raster (§5.45), its images of `imageType`. */
  rasterStored(name: string, version: number, imageType: string): void;
}

/** The drawing as it was opened: the content's version, its coordinate system, the tab's handles, its parts and the one in view. */
export interface OpenedParts {
  readonly version: number;
  readonly crs: string;
  readonly handles: HandleState;
  readonly parts: readonly string[];
  readonly inView: string;
}

/** PCB PRD §5.8 J2, multi-board PRD D27: the links and the boards the drawing holds, as a request states them; what isn't sent leaves the server's as it is. */
const statedIn = (stated: StatedContent | null): Partial<StatedContent> => ({
  ...(stated === null || stated.links === null ? {} : { links: stated.links }),
  ...(stated === null || stated.design === null ? {} : { design: stated.design }),
});

/**
 * The antiforgery token, from the cookie Angular's `HttpClient` reads, for a request it can't send: a `keepalive` one,
 * or the worker's raster uploads (§5.36), as a worker reads no cookies.
 */
export function xsrfToken(): string | null {
  const cookie = document.cookie.split('; ').find((c) => c.startsWith('XSRF-TOKEN='));
  return cookie === undefined ? null : decodeURIComponent(cookie.slice('XSRF-TOKEN='.length));
}

@Injectable()
export class DrawingEditSession extends CoEditSession<SaveBatch, RemoteSave, DrawingNews, HandleRange, EditSessionHost> {
  private readonly http = inject(HttpClient);
  private readonly live = inject(SparkLiveService);

  private key = '';
  private crs = '';
  private handles: HandleState = { next: 0, end: null, seed: 0 };

  constructor() {
    super({ whole: WHOLE, leading: [WHOLE, SCHEMATIC] });
  }

  private get url(): string {
    return `/api/mercator/drawings/${encodeURIComponent(this.key)}`;
  }

  /** Takes the parts that are free and follows the drawing. */
  start(key: string, opened: OpenedParts, host: EditSessionHost): void {
    this.key = key;
    this.crs = opened.crs;
    this.handles = opened.handles;
    this.begin(opened, host);
  }

  /** The worker's batch: sent, or, without one, the edits are all saved (or one is on its way). */
  send(batch: SaveBatch | null, unsaved: boolean, stated: StatedContent | null, saved: SavedParts, handles: HandleState): Promise<void> {
    this.handles = handles;
    const { parts, gone } = saved;
    return this.sendBatch(batch, unsaved, saved, (made) =>
      firstValueFrom(
        this.http.patch<{ version: number; gained?: readonly string[] }>(`${this.url}/content`, {
          version: made.version,
          ops: made.ops,
          cells: made.cells,
          entityCount: made.entityCount,
          ...statedIn(stated),
          parts,
          ...(gone.length === 0 ? {} : { gone }),
          origin: this.origin,
        }),
      ),
    );
  }

  /** What the drawing holds at `version`, which the server does not know yet. When it isn't taken, the next save says it. */
  state(version: number, stated: StatedContent): void {
    this.http.patch(`${this.url}/content`, { version, ...statedIn(stated), origin: this.origin }).subscribe({ error: () => undefined });
  }

  protected override follow(): Observable<LiveChannelEvent<DrawingNews>> {
    return followDrawing(this.live, this.key);
  }

  protected override async savesSince(version: number): Promise<readonly KeptSave<RemoteSave>[]> {
    return (await firstValueFrom(this.http.get<{ saves: readonly KeptSave<RemoteSave>[] }>(`${this.url}/saves`, { params: { since: version } }))).saves;
  }

  protected override async postLease(path: string, call: LeaseCall): Promise<LeaseAnswer | null> {
    const answer = await firstValueFrom(this.http.post<LeaseAnswer | null>(`${this.url}/${path}`, { origin: this.origin, ...call, ...this.handles }));
    if (answer !== null) this.handles = { ...this.handles, next: Math.max(this.handles.next, answer.handles.from), end: answer.handles.end };
    return answer;
  }

  protected override releaseAll(): void {
    this.http.post(`${this.url}/lease/release`, { origin: this.origin }).subscribe({ error: () => undefined });
  }

  /** The tab is closing: a `keepalive` request outlives it. HttpClient can't send one, so the token is read here. It may be about to get a part. */
  protected override releaseOnExit(): void {
    const token = xsrfToken();
    void fetch(`${this.url}/lease/release`, {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', ...(token === null ? {} : { 'X-XSRF-TOKEN': token }) },
      body: JSON.stringify({ origin: this.origin }),
    }).catch(() => undefined);
  }

  /** Another system leaves the version as it is. */
  protected override reopens(message: DrawingNews): boolean {
    return message.type === 'state' && (message.crs ?? '') !== this.crs;
  }

  protected override heardOther(message: DrawingNews): void {
    // The tab that put it knows its version already; the worker ignores a version it holds.
    if (message.type === 'raster') this.host?.rasterStored(message.name, message.version, message.imageType);
  }
}
