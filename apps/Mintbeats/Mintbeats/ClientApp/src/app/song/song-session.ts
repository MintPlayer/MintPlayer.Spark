import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, signal } from '@angular/core';
import {
  CoEditSession, followChannel, type CoEditNews, type CoEditSessionHost, type KeptSave, type LeaseAnswer, type LeaseCall,
} from '@mintplayer/ng-spark/co-editing';
import type { LiveChannelEvent } from '@mintplayer/ng-spark/models';
import { SparkLiveService } from '@mintplayer/ng-spark/services';
import { SONG_FORMAT } from '@mintplayer/music-formats';
import { SONG_PART } from '@mintplayer/music-model';
import { firstValueFrom, type Observable } from 'rxjs';
import type { SongChanges, SongContent } from './song-content';
import type { SongBatch } from './song-document';

// The news and the saves of an open song, with the leases of its tracks (docs/mintbeats_PRD.md D7, D36-D39). When to save and how to go on from
// somebody else's save is the shared CoEditSession; here is where a song's server is.

/** Somebody's save, as the server keeps it. */
export interface SongSave {
  readonly version: number;
  readonly userName: string | null;
  readonly changes: SongChanges;
}

/** How long the holder of a track has to answer somebody who wants it; then it goes (D38). */
const HAND_OVER_MS = 30_000;

const isAccessLost = (error: unknown): boolean => error instanceof HttpErrorResponse && (error.status === 403 || error.status === 404);

/** The antiforgery token, from the cookie that Angular's HttpClient reads, for a request that outlives the page. */
function xsrfToken(): string | null {
  const cookie = document.cookie.split('; ').find((c) => c.startsWith('XSRF-TOKEN='));
  return cookie === undefined ? null : decodeURIComponent(cookie.slice('XSRF-TOKEN='.length));
}

export const songUrl = (key: string): string => `/api/songs/${encodeURIComponent(key)}`;

/** Make it in an injection context. */
export class SongSession extends CoEditSession<SongBatch, SongSave, CoEditNews> {
  private readonly http = inject(HttpClient);
  private readonly live = inject(SparkLiveService);
  private readonly url: string;
  /** A newer page saved the song, so the server takes no saves of this one: it would drop what it doesn't know (D74). */
  readonly isOutdated = signal(false);

  constructor(
    private readonly key: string,
    /** A viewer hears the news and holds nothing. */
    private readonly mayHold: boolean,
  ) {
    super({
      leading: [SONG_PART],
      claims: 'on-demand',
      askWhenHidden: true,
      handOverLimit: { ms: HAND_OVER_MS, then: 'give' },
      isAccessLost,
    });
    this.url = songUrl(key);
  }

  start(opened: { readonly version: number; readonly parts: readonly string[]; readonly inView: string }, host: CoEditSessionHost<SongSave>): void {
    this.begin(opened, host);
  }

  load(): Promise<SongContent> {
    return firstValueFrom(this.http.get<SongContent>(`${this.url}/content`));
  }

  /** The document's next save, or null when there is none to make. */
  send(batch: SongBatch | null, unsaved: boolean): Promise<void> {
    return this.sendBatch(batch, unsaved, batch ?? { parts: [], gone: [] }, async ({ version, changes }) => {
      try {
        return await firstValueFrom(
          this.http.patch<{ version: number; gained?: readonly string[] }>(`${this.url}/content`, {
            baseVersion: version,
            format: SONG_FORMAT,
            origin: this.origin,
            ...changes,
          }),
        );
      } catch (error) {
        if (error instanceof HttpErrorResponse && (error.error as { readonly code?: unknown } | null)?.code === 'outdated') this.isOutdated.set(true);
        throw error;
      }
    });
  }

  protected override follow(): Observable<LiveChannelEvent<CoEditNews>> {
    return followChannel<CoEditNews>(this.live, 'song', this.key);
  }

  protected override async savesSince(version: number): Promise<readonly KeptSave<SongSave>[]> {
    const answer = await firstValueFrom(
      this.http.get<{ saves: readonly KeptSave<SongSave>[] }>(`${this.url}/content/saves`, { params: { since: version } }),
    );
    return answer.saves;
  }

  protected override postLease(path: string, call: LeaseCall): Promise<LeaseAnswer | null> {
    return firstValueFrom(this.http.post<LeaseAnswer | null>(`${this.url}/${path}`, { origin: this.origin, ...call }));
  }

  protected override releaseAll(): void {
    if (this.mayHold) this.http.post(`${this.url}/lease/release`, { origin: this.origin }).subscribe({ error: () => undefined });
  }

  protected override releaseOnExit(): void {
    if (!this.mayHold) return;
    const token = xsrfToken();
    void fetch(`${this.url}/lease/release`, {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', ...(token === null ? {} : { 'X-XSRF-TOKEN': token }) },
      body: JSON.stringify({ origin: this.origin }),
    }).catch(() => undefined);
  }
}
