import { computed, signal, type Signal } from '@angular/core';
import type { OrbitCamera, PlacedCamera, Vec3 } from '@mintplayer/mercator-view3d';
import type { CameraScene, ImageCamera, ImageView, ScenePoint } from '../images/image-setup';
import type { ImageSetupStore } from '../images/image-setup.store';
import type { WindowCuts } from '../cuts/scene-cuts';
import { SceneSections } from '../cuts/scene-sections';

// The cameras of a drawing or a project as its 3D windows use them (docs/mercator_3d_views_PRD.md D6, D7): which one is looked through, and
// what the user changes by turning, zooming and switching things off meanwhile. They are kept in the image setup, beside the exports.

/** How a window was before a camera was looked through. */
export interface WindowBefore {
  readonly window: OrbitCamera;
  readonly moved: boolean;
  readonly scene: CameraScene;
  readonly cuts: WindowCuts;
}

export interface WindowMemory {
  before: WindowBefore | null;
}

/** A 3D window, as the cameras see it. */
export interface SceneView {
  /** What the window shows now, as a camera keeps it. */
  scene(): CameraScene;
  /** Shows what a camera sees. */
  show(scene: CameraScene): void;
  /** Whether this window can show that. */
  sees(scene: CameraScene): boolean;
  /** Of a window with two pictures, a board alone and everything, that take each other's place: what it was is kept for both (F34). */
  memory?(): WindowMemory | undefined;
}

/** The steps back and forward, where no other history has them. */
export interface CameraHistory {
  readonly canUndo: Signal<boolean>;
  readonly canRedo: Signal<boolean>;
  undo(): boolean;
  redo(): boolean;
}

export interface SceneCamerasOptions {
  readonly store: Pick<ImageSetupStore, 'cameras' | 'camera' | 'addCamera' | 'changeCamera' | 'removeCamera' | 'loaded' | 'sections' | 'addSection' | 'changeSection' | 'removeSection' | 'views' | 'addView' | 'changeView' | 'removeView'>;
  /** Whether the user may change them now. */
  readonly editable: () => boolean;
  /** Opens the exports, which make images of the cameras. */
  readonly openExports: () => void;
  /** A drawing has one history for everything, in its toolbar; a project gives its own here. */
  readonly history?: CameraHistory;
}

/** A change made by hand is kept once the hand has been still for this long: a turn of the view is one step to undo. */
export const CAMERA_IDLE_MS = 400;

const pointOf = ([x, y, z]: Vec3): ScenePoint => ({ x, y, z });
const vectorOf = ({ x, y, z }: ScenePoint): Vec3 => [x, y, z];

export const placedOf = ({ position, aim, up, lens, width, height }: ImageCamera): PlacedCamera => ({ position: vectorOf(position), aim: vectorOf(aim), up: vectorOf(up), lens, width, height });

export const keptOf = ({ position, aim, up, lens, width, height }: PlacedCamera): Pick<ImageCamera, 'position' | 'aim' | 'up' | 'lens' | 'width' | 'height'> => ({
  position: pointOf(position),
  aim: pointOf(aim),
  up: pointOf(up),
  lens,
  width,
  height,
});

/** Something that a command asks of the 3D window. When there is none, the first that comes does it. */
export class WindowWish {
  private does: (() => void) | null = null;
  private wanted = false;

  /** A window can do it now. Answers how it says that it no longer can. */
  ready(does: () => void): () => void {
    this.does = does;
    if (this.wanted) {
      this.wanted = false;
      does();
    }
    return () => {
      if (this.does === does) this.does = null;
    };
  }

  /** False: there is no such window yet. */
  ask(): boolean {
    this.wanted = this.does === null;
    this.does?.();
    return !this.wanted;
  }
}

export class SceneCameras {
  readonly all = computed(() => this.options.store.cameras());
  /** Whether there can be any: not in a starter drawing, and not before they were read. */
  readonly usable = computed(() => this.options.store.loaded());
  readonly editable = computed(() => this.usable() && this.options.editable());
  /** The rule that a change broke. */
  readonly error = signal<string | null>(null);

  /** The command: a camera from what the 3D window shows. */
  readonly here = new WindowWish();
  /** The command: the view of the 3D window is kept. */
  readonly view = new WindowWish();
  /** The command: a cut in the 3D window. */
  readonly section = new WindowWish();

  private readonly chosen = signal<string | null>(null);
  /** The camera that is looked through. */
  readonly through = computed<ImageCamera | null>(() => this.all().find(({ id }) => id === this.chosen()) ?? null);

  /** While a pointer is down, the hand isn't still. */
  pressed = false;
  private readonly waiting = new Map<string, () => Partial<Omit<ImageCamera, 'id'>>>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The camera as the last change by hand left it: the window that made the change shows it already. */
  private own: ImageCamera | null = null;

  /** The buttons for it are among the cameras' tools. */
  readonly history: CameraHistory | null;
  /** The sections beside them (D36): the same windows show both, and they have one history. */
  readonly sections: SceneSections;
  /** The views that pictures are made of (D38). */
  readonly views = computed(() => this.options.store.views());

  constructor(private readonly options: SceneCamerasOptions) {
    this.history = options.history ?? null;
    this.sections = new SceneSections({ store: options.store, editable: this.editable, commit: () => this.commit() });
  }

  /** A turn that isn't kept yet is the latest change, so it is kept first. */
  undo(): void {
    this.commit();
    this.history?.undo();
  }

  redo(): void {
    this.commit();
    this.history?.redo();
  }

  look(id: string | null): void {
    this.commit();
    this.own = null;
    this.chosen.set(id);
  }

  add(camera: Omit<ImageCamera, 'id'>): void {
    if (!this.editable()) return;
    this.commit();
    const added = this.options.store.addCamera(camera);
    this.error.set(typeof added === 'string' ? added : null);
    if (typeof added !== 'string') this.look(added.id);
  }

  change(id: string, patch: Partial<Omit<ImageCamera, 'id'>>): void {
    this.commit();
    this.put(id, patch);
  }

  private put(id: string, patch: Partial<Omit<ImageCamera, 'id'>>): void {
    const now = this.options.store.camera(id);
    if (now === undefined || !this.editable() || Object.entries(patch).every(([key, value]) => JSON.stringify(now[key as keyof ImageCamera]) === JSON.stringify(value))) return;
    this.error.set(this.options.store.changeCamera(id, patch));
  }

  remove(id: string): void {
    if (!this.editable()) return;
    if (this.chosen() === id) this.look(null);
    this.error.set(this.options.store.removeCamera(id));
  }

  addView(view: Omit<ImageView, 'id'>): void {
    if (!this.editable()) return;
    this.commit();
    const added = this.options.store.addView(view);
    this.error.set(typeof added === 'string' ? added : null);
  }

  changeView(id: string, patch: Partial<Omit<ImageView, 'id'>>): void {
    if (!this.editable()) return;
    this.commit();
    this.error.set(this.options.store.changeView(id, patch));
  }

  removeView(id: string): void {
    if (!this.editable()) return;
    this.commit();
    this.error.set(this.options.store.removeView(id));
  }

  openExports(): void {
    this.commit();
    this.options.openExports();
  }

  /** Changes the camera that is looked through once the hand is still. Of each `kind` of change the last one counts, and it is asked for only then. */
  later(kind: 'place' | 'scene', change: () => Partial<Omit<ImageCamera, 'id'>>): void {
    if (this.through() === null || !this.editable()) return;
    this.waiting.set(kind, change);
    this.schedule();
  }

  /** Keeps what waits now. */
  commit(): void {
    clearTimeout(this.timer);
    const id = this.chosen();
    const changes = [...this.waiting.values()];
    this.waiting.clear();
    if (id === null || changes.length === 0) return;
    this.put(id, Object.assign({}, ...changes.map((change) => change())));
    this.own = this.options.store.camera(id) ?? null;
  }

  /** Whether the window shows this camera already, because the user made it so there. Not after another one came between: an undo goes back to it. */
  isOwn(camera: ImageCamera): boolean {
    if (camera !== this.own) this.own = null;
    return this.own !== null;
  }

  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => (this.pressed ? this.schedule() : this.commit()), CAMERA_IDLE_MS);
  }
}
