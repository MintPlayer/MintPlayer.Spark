import type { LiveChannelEvent } from '@mintplayer/ng-spark/models';
import type { SparkLiveService } from '@mintplayer/ng-spark/services';
import { repeat, takeWhile, timer, type Observable } from 'rxjs';

/** Where the news comes from: Spark's live service. */
export type NewsSource = Pick<SparkLiveService, 'watchChannel'>;

/** What can't be followed now is tried again after this: there were too many tabs, or the user was signed out. */
const AGAIN_MS = 30_000;

/** Follows a live channel until what it is about is gone. Coming back after the connection was away, it begins with `open` again. */
export function followChannel<T>(live: NewsSource, kind: string, key: string): Observable<LiveChannelEvent<T>> {
  return live.watchChannel<T>(kind, key).pipe(
    repeat({ delay: () => timer(AGAIN_MS) }),
    takeWhile(({ type }) => type !== 'gone', true),
  );
}
