import type { LiveChannelEvent } from '@mintplayer/ng-spark/models';
import type { Subscription } from 'rxjs';
import { followDrawing, type DrawingNews, type NewsSource } from '../drawing-news';

// The other drawings of the user's that this one shows (docs/mercator_pcb_PRD.md §5.8 J5): a save there shows here within a second (D22).

/** A drawing's saves are told once they stop for this long: a burst of edits is read once. */
const SETTLE_MS = 300;

interface Followed {
  following?: Subscription;
  /** The version it had when it was last heard of. */
  version: number | null;
  settling?: ReturnType<typeof setTimeout>;
}

export class FollowedDrawings {
  private readonly drawings = new Map<string, Followed>();
  private stopped = false;

  /**
   * `saved` is called with a drawing's key after its saves, also when those were made while the connection was away; with `drawnOnly` only after one that
   * changed something drawn.
   */
  constructor(
    private readonly live: NewsSource,
    private readonly saved: (key: string) => void,
    private readonly drawnOnly = false,
  ) {}

  /** Follows these drawings, by key, and no others. */
  follow(keys: ReadonlySet<string>): void {
    if (this.stopped) return;
    for (const [key, drawing] of this.drawings) if (!keys.has(key)) this.leave(key, drawing);
    for (const key of keys) {
      if (this.drawings.has(key)) continue;
      const drawing: Followed = { version: null };
      this.drawings.set(key, drawing);
      drawing.following = followDrawing(this.live, key).subscribe((event) => this.heard(key, drawing, event));
    }
  }

  private heard(key: string, drawing: Followed, event: LiveChannelEvent<DrawingNews>): void {
    // One that is deleted is told too: what shows it says so.
    if (event.type === 'gone') this.settle(key, drawing);
    if (event.type !== 'message') return;
    const { message } = event;
    if (message.type !== 'state' && message.type !== 'saved' && message.type !== 'restored') return;
    const before = drawing.version;
    drawing.version = message.version;
    const changed = message.type === 'state' ? before !== null && before !== message.version : message.type === 'restored' || message.entities || !this.drawnOnly;
    if (changed) this.settle(key, drawing);
  }

  private settle(key: string, drawing: Followed): void {
    clearTimeout(drawing.settling);
    drawing.settling = setTimeout(() => this.saved(key), SETTLE_MS);
  }

  private leave(key: string, { following, settling }: Followed): void {
    this.drawings.delete(key);
    following?.unsubscribe();
    clearTimeout(settling);
  }

  /** The page closed. */
  stop(): void {
    this.stopped = true;
    for (const [key, drawing] of this.drawings) this.leave(key, drawing);
  }
}
