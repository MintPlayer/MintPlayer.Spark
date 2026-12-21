import type { LiveChannelEvent } from '@mintplayer/ng-spark/models';
import type { SparkLiveService } from '@mintplayer/ng-spark/services';
import { repeat, takeWhile, timer, type Observable } from 'rxjs';

// The news of a drawing (docs/spark_live_channels_PRD.md §6.4), over the one live socket of this tab: the open drawing's, and that of each drawing it
// shows. News says that there is a save; the save itself is fetched, as a large one would hold up everything else on the socket.

/** What the server tells of a drawing (`DrawingChannels`). */
export type DrawingNews =
  /** How it stands: the first message after every `open`. */
  | { type: 'state'; version: number; crs: string | null }
  /** A save; `entities` says whether it changed anything drawn. */
  | { type: 'saved'; version: number; origin: string | null; entities: boolean }
  /** Other content, or another coordinate system: it has to be opened again. */
  | { type: 'restored'; version: number }
  | { type: 'lease'; lease: 'request' | 'released' | 'taken'; origin: string | null; parts: string[]; for: string | null; recipient: string | null }
  | { type: 'raster'; name: string; version: number; imageType: string };

/** Where the news comes from: Spark's live service. */
export type NewsSource = Pick<SparkLiveService, 'watchChannel'>;

/** What can't be followed now is tried again after this: there were too many tabs, or the user was signed out. */
const AGAIN_MS = 30_000;

/** Follows one of Mercator's channels until what it is about is gone. Coming back after the connection was away, it begins with `open` again. */
export function followChannel<T>(live: NewsSource, kind: string, key: string): Observable<LiveChannelEvent<T>> {
  return live.watchChannel<T>(kind, key).pipe(
    repeat({ delay: () => timer(AGAIN_MS) }),
    takeWhile(({ type }) => type !== 'gone', true),
  );
}

export const followDrawing = (live: NewsSource, key: string): Observable<LiveChannelEvent<DrawingNews>> => followChannel(live, 'drawing', key);
