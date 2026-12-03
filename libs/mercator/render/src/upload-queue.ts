/**
 * The vertex data a page hands the GPU per frame (§5.19): 4 MB. A batch of cells uploaded at once made the GPU process
 * copy it all before the next frame, a 33 ms frame in a trace of the corpus's largest DWG, and up to 237 ms in its runs.
 */
export const UPLOAD_BYTES_PER_FRAME = 4 * 2 ** 20;

/**
 * What a page has received and not yet uploaded, a frame's worth at a time (§5.19): each frame takes what fits its
 * budget, in the order it arrived, and always at least one item, so one larger than the budget still goes, alone.
 */
export class UploadQueue<T> {
  private readonly items: { item: T; bytes: number }[] = [];
  private queued = 0;

  constructor(readonly budget: number = UPLOAD_BYTES_PER_FRAME) {}

  /** The items waiting. */
  get length(): number {
    return this.items.length;
  }

  /** Their bytes, in all. */
  get bytes(): number {
    return this.queued;
  }

  push(item: T, bytes: number): void {
    this.items.push({ item, bytes });
    this.queued += bytes;
  }

  /** The next frame's share. */
  take(): T[] {
    const taken: T[] = [];
    let bytes = 0;
    while (this.items.length > 0 && (taken.length === 0 || bytes + this.items[0].bytes <= this.budget)) {
      const next = this.items.shift()!;
      bytes += next.bytes;
      this.queued -= next.bytes;
      taken.push(next.item);
    }
    return taken;
  }
}
