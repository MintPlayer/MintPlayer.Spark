import { DrawingSource } from '@mintplayer/mercator-drawing3d';
import type { LayerState } from '@mintplayer/mercator-render';
import { mat4Scale } from '@mintplayer/mercator-view3d';
import type { WorkerSpace } from './worker-space';

/** How a window or a camera wants to see the drawing. */
export interface DrawingLook {
  /** Millimetres in one of the drawing's units: everything in 3D is in millimetres. */
  readonly unit: number;
  /** How many times larger its heights are shown than they are. */
  readonly stretch: number;
  readonly layers: readonly LayerState[];
  /** The names of the layers that are left out. */
  readonly hidden: ReadonlySet<string>;
}

/** The names of the layers that the plan hides. */
export const hiddenInPlan = (layers: readonly LayerState[]): ReadonlySet<string> => new Set(layers.filter(({ mode }) => mode === 'hidden').map(({ name }) => name));

/**
 * The open drawing in 3D (docs/mercator_3d_views_PRD.md D24), as it is now: it follows every edit, saved or not. A window has one, and so has
 * whoever makes the cameras' pictures, each with a look of its own; the cells come from the same worker.
 */
export class DrawingInSpace {
  readonly source: DrawingSource;
  private readonly unfollow: () => void;
  private edits: Promise<void>;
  private asked = 0;
  private scale = [0, 0];

  constructor(private readonly space: WorkerSpace) {
    this.source = new DrawingSource(space);
    this.edits = this.readEdits();
    this.unfollow = space.follow((change) => {
      if (change === 'letters') this.source.lettersChanged();
      else this.source.changed(change === 'all' ? space.cells.map(({ id }) => id) : change);
      this.edits = this.readEdits();
    });
  }

  look({ unit, stretch, layers, hidden }: DrawingLook): void {
    const off = new Set(layers.flatMap(({ name }, i) => (hidden.has(name) ? [i] : [])));
    this.source.hides = (layer, top) => off.has(layer) || off.has(top);
    if (this.scale[0] === unit && this.scale[1] === stretch) return this.source.changed([]);
    this.scale = [unit, stretch];
    this.source.put(mat4Scale(unit, unit, unit * stretch));
  }

  /** Everything is read, or as much as fits, with what was edited: for a picture, which can't wait for more. */
  async whole(signal?: AbortSignal): Promise<void> {
    await this.edits;
    await this.source.whole(signal);
  }

  stop(): void {
    this.asked++;
    this.unfollow();
  }

  private readEdits(): Promise<void> {
    const asked = ++this.asked;
    const reading = this.space.edits().then((content) => {
      if (asked === this.asked) this.source.putExtra('edits', content);
    });
    // Whoever makes a picture hears of it from `whole`; a window says it once, as for a cell.
    reading.catch((error: unknown) => {
      if (asked === this.asked) this.source.failed(error);
    });
    return reading;
  }
}
