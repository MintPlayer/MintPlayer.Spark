import { DrawingSource } from '@mintplayer/mercator-drawing3d';
import type { LayerState } from '@mintplayer/mercator-render';
import { mat4Scale, type Bend, type HeightRange, type Mat4 } from '@mintplayer/mercator-view3d';
import type { WorkerSpace } from './worker-space';

/** How a window or a camera wants to see the drawing. */
export interface DrawingLook {
  /** From the drawing's units to where it stands, in millimetres, with its heights as much larger as they are shown. */
  readonly place: Mat4;
  /** Into the scene's system first, where the drawing's own is another one (docs/mercator_field_scans_PRD.md D41). */
  readonly bend?: Bend | null;
  readonly layers: readonly LayerState[];
  /** The names of the layers that are left out. */
  readonly hidden: ReadonlySet<string>;
}

/** From a drawing's units, of so many millimetres, to millimetres: everything in 3D is in those. `stretch`: how many times larger its heights are shown than they are. */
export const inMillimetres = (unit: number, stretch: number): Mat4 => mat4Scale(unit, unit, unit * stretch);

/** The names of the layers that the plan hides. */
export const hiddenInPlan = (layers: readonly LayerState[]): ReadonlySet<string> => new Set(layers.filter(({ mode }) => mode === 'hidden').map(({ name }) => name));

/** The heights that most of these have together, in the scene; null when they are all flat. */
export const heightsOf = (sources: readonly DrawingSource[]): HeightRange | null => together(sources.map((source) => source.heights3d()));

/** From the lowest of these to the highest; null when there are none. */
export function together(ranges: readonly (HeightRange | null)[]): HeightRange | null {
  const all = ranges.filter((range) => range !== null);
  return all.length === 0 ? null : { low: Math.min(...all.map(({ low }) => low)), high: Math.max(...all.map(({ high }) => high)) };
}

/**
 * The open drawing in 3D (docs/mercator_3d_views_PRD.md D24), as it is now: it follows every edit, saved or not. A window has one, and so has
 * whoever makes the cameras' pictures, each with a look of its own; the cells come from the same worker.
 */
export class DrawingInSpace {
  readonly source: DrawingSource;
  private readonly unfollow: () => void;
  private edits: Promise<void>;
  private asked = 0;
  private place: Mat4 | null = null;
  private bend: Bend | null = null;

  constructor(private readonly space: WorkerSpace) {
    this.source = new DrawingSource(space);
    this.edits = this.readEdits();
    this.unfollow = space.follow((change) => {
      if (change === 'letters') this.source.lettersChanged();
      else this.source.changed(change === 'all' ? space.cells.map(({ id }) => id) : change);
      this.edits = this.readEdits();
    });
  }

  look({ place, bend = null, layers, hidden }: DrawingLook): void {
    const off = new Set(layers.flatMap(({ name }, i) => (hidden.has(name) ? [i] : [])));
    this.source.hides = (layer, top) => off.has(layer) || off.has(top);
    if (bend === this.bend && this.place?.every((value, i) => value === place[i])) return this.source.changed([]);
    [this.place, this.bend] = [place, bend];
    this.source.put(place, bend);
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
