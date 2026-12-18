// The live channels of other drawings of the user's, which this one shows or follows (docs/mercator_pcb_PRD.md §5.8 J5): a save there shows
// here within a second (D22).

/** A save's operations, as a live channel tells them: a head record's, or a cell's. */
export type SavedOps = readonly { readonly op: string; readonly cell?: string | null }[];

/** A drawing's saves are told once they stop for this long: a burst of edits is read once. */
const SETTLE_MS = 300;
/** A dropped channel is opened again after this. */
const RETRY_MS = 5_000;

export class LiveChannels {
  private readonly sockets = new Map<string, WebSocket>();
  private readonly settling = new Map<string, ReturnType<typeof setTimeout>>();
  private wanted: ReadonlySet<string> = new Set();
  private stopped = false;

  /** `saved` is called with a drawing's key after its saves; `counts` says which saves do. A restored snapshot always does. */
  constructor(
    private readonly saved: (key: string) => void,
    private readonly counts: (ops: SavedOps) => boolean = () => true,
  ) {}

  /** Listens to these drawings, by key, one socket each, and to no others. */
  listen(keys: ReadonlySet<string>): void {
    if (this.stopped) return;
    this.wanted = keys;
    for (const [key, socket] of this.sockets) {
      if (keys.has(key)) continue;
      this.sockets.delete(key);
      socket.close();
    }
    for (const key of keys) if (!this.sockets.has(key)) this.open(key);
  }

  private open(key: string): void {
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/mercator/drawings/${encodeURIComponent(key)}/live`);
    this.sockets.set(key, socket);
    socket.addEventListener('message', ({ data }) => {
      if (typeof data !== 'string') return;
      const message = JSON.parse(data) as { type: string; ops?: SavedOps };
      if ((message.type === 'ops' && this.counts(message.ops ?? [])) || message.type === 'restored') this.settle(key);
    });
    socket.addEventListener('close', () => {
      if (this.sockets.get(key) !== socket || this.stopped) return;
      this.sockets.delete(key);
      setTimeout(() => {
        if (!this.stopped && !this.sockets.has(key) && this.wanted.has(key)) this.open(key);
      }, RETRY_MS);
    });
  }

  private settle(key: string): void {
    clearTimeout(this.settling.get(key));
    this.settling.set(
      key,
      setTimeout(() => {
        this.settling.delete(key);
        if (!this.stopped && this.wanted.has(key)) this.saved(key);
      }, SETTLE_MS),
    );
  }

  /** The page closed: the channels go. */
  stop(): void {
    this.stopped = true;
    for (const socket of this.sockets.values()) socket.close();
    this.sockets.clear();
    for (const timer of this.settling.values()) clearTimeout(timer);
  }
}
