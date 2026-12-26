import { followChannel, type NewsSource } from '@mintplayer/ng-spark/co-editing';
import type { LiveChannelEvent } from '@mintplayer/ng-spark/models';
import type { Observable } from 'rxjs';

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

export { followChannel, type NewsSource } from '@mintplayer/ng-spark/co-editing';

export const followDrawing = (live: NewsSource, key: string): Observable<LiveChannelEvent<DrawingNews>> => followChannel(live, 'drawing', key);
