import type { DrawingSource } from '@mintplayer/mercator-drawing3d';
import type { Bend, Mat4 } from '@mintplayer/mercator-view3d';
import { DrawingInSpace, hiddenInPlan } from './drawing-in-space';
import type { StoredDrawing } from './stored-drawings';

interface Seen {
  readonly drawing: StoredDrawing;
  readonly inSpace: DrawingInSpace;
}

/**
 * A stored drawing in a window (docs/mercator_3d_views_PRD.md D27), with its layers as its plan shows them. After it was saved elsewhere, what was read
 * before stays in the picture until the new one is read: it doesn't go and come back.
 */
export class FollowedInSpace {
  private shown: Seen;
  private next: Seen | null = null;
  private place: Mat4 | null = null;
  private bend: Bend | null = null;
  private quiet: () => void;

  /** `changed`: something of it arrived, or it is another one. */
  constructor(
    drawing: StoredDrawing,
    private readonly changed: () => void,
    private readonly failed: () => void,
  ) {
    this.shown = { drawing, inSpace: new DrawingInSpace(drawing.space) };
    this.quiet = this.listen();
  }

  get source(): DrawingSource {
    return this.shown.inSpace.source;
  }

  /** The drawing as it is stored now, where it stands, and how it is converted into the scene's system first, where its own is another one. */
  put(drawing: StoredDrawing, place: Mat4, bend: Bend | null = null): void {
    [this.place, this.bend] = [place, bend];
    if (drawing !== (this.next ?? this.shown).drawing) this.follow(drawing);
    this.look();
  }

  stop(): void {
    this.quiet();
    this.next?.inSpace.stop();
    this.next = null;
    this.shown.inSpace.stop();
  }

  private follow(drawing: StoredDrawing): void {
    this.next?.inSpace.stop();
    const next: Seen = { drawing, inSpace: new DrawingInSpace(drawing.space) };
    this.next = next;
    // Its worker is gone: what it had still to read comes with the new one.
    this.source.failed = () => undefined;
    const swap = (): void => {
      if (this.next !== next) return;
      this.quiet();
      this.shown.inSpace.stop();
      [this.shown, this.next] = [next, null];
      this.quiet = this.listen();
      this.changed();
    };
    // One that can't be read says so in the window, as the first one does.
    next.inSpace.whole().then(swap, swap);
  }

  private look(): void {
    const { place, bend } = this;
    if (place === null) return;
    const hidden = hiddenInPlan((this.next ?? this.shown).drawing.layers);
    for (const seen of [this.shown, this.next]) seen?.inSpace.look({ place, bend, layers: seen.drawing.layers, hidden });
  }

  private listen(): () => void {
    this.source.failed = this.failed;
    return this.source.arrived(this.changed);
  }
}
