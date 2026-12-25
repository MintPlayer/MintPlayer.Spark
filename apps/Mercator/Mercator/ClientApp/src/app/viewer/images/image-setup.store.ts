import { computed, inject, Injectable, signal } from '@angular/core';
import { EMPTY_IMAGE_SETUP, newImageSetupId, validateImageSetup, type ImageCamera, type ImageExport, type ImageSetup, type ImageView, type ImageZone, type SceneSection } from './image-setup';
import { mergedSetup } from './image-setup-merge';
import { ImageSetupConflict, ImageSetupService, type ImageSetupOwner, type StoredImageSetup } from './image-setup.service';

// The open drawing's or project's image zones, cameras and named exports (docs/mercator_image_icon_export_PRD.md D3, D4,
// docs/mercator_3d_views_PRD.md D9). They are kept in the database beside the drawing, not in its records, so they have a history of their
// own: the frames on Model (M4), the 3D windows and the export (M8) change them through here, and every change is saved whole a second
// after the last one.

/** A save goes a second after the last change, as the drawing's own saves do. */
const SAVE_DELAY_MS = 1_000;
/** A failed save is tried again after this. */
const RETRY_MS = 5_000;
/** The undo history keeps this many steps. */
const HISTORY = 100;
/** So often a save is made again at once because another tab was first; then it waits as a failed one does. */
const CONFLICTS = 5;

export type ImageSetupSaveStatus = 'saved' | 'unsaved' | 'saving' | 'failed';

@Injectable()
export class ImageSetupStore {
  private readonly service = inject(ImageSetupService);

  private owner: ImageSetupOwner | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<void> | null = null;
  /** What the server has, as far as this page knows. */
  private base: StoredImageSetup = { setup: EMPTY_IMAGE_SETUP, revision: 0 };
  private readonly undoStack: ImageSetup[] = [];
  private readonly redoStack: ImageSetup[] = [];
  private readonly listeners: (() => void)[] = [];

  /** The setup as the page shows it, ahead of the server while a save waits. */
  readonly setup = signal<ImageSetup>(EMPTY_IMAGE_SETUP);
  readonly zones = computed(() => this.setup().zones);
  readonly cameras = computed(() => this.setup().cameras);
  readonly exports = computed(() => this.setup().exports);
  readonly sections = computed(() => this.setup().sections);
  readonly views = computed(() => this.setup().views);
  /** True once the setup has been read. */
  readonly loaded = signal(false);
  readonly status = signal<ImageSetupSaveStatus>('saved');
  private readonly depth = signal({ undo: 0, redo: 0 });
  readonly canUndo = computed(() => this.depth().undo > 0);
  readonly canRedo = computed(() => this.depth().redo > 0);

  /** Reads the setup of a drawing or a project; one that is opened again starts from what the server has, with an empty history. */
  async open(owner: ImageSetupOwner): Promise<void> {
    await this.flush();
    this.owner = owner;
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.depth.set({ undo: 0, redo: 0 });
    this.loaded.set(false);
    const stored = await this.service.get(owner);
    if (this.owner !== owner) return;
    this.base = stored;
    this.setup.set(stored.setup);
    this.status.set('saved');
    this.loaded.set(true);
  }

  /**
   * Hears every new change, from the frames on Model or the export dialog alike, and not an undo or a redo: the page's one Ctrl+Z
   * needs to know which history grew last (`HistoryLedger`).
   */
  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  zone(id: string): ImageZone | undefined {
    return this.zones().find((zone) => zone.id === id);
  }

  camera(id: string): ImageCamera | undefined {
    return this.cameras().find((camera) => camera.id === id);
  }

  export(id: string): ImageExport | undefined {
    return this.exports().find((exp) => exp.id === id);
  }

  /**
   * Applies a change and schedules its save. Answers the rule it breaks (and changes nothing) when it breaks one, so a caller can
   * show why: the server refuses the same setups.
   */
  change(edit: (setup: ImageSetup) => ImageSetup): string | null {
    const before = this.setup();
    const after = edit(before);
    if (after === before) return null;
    const refusal = validateImageSetup(after);
    if (refusal) return refusal;
    this.undoStack.push(before);
    if (this.undoStack.length > HISTORY) this.undoStack.shift();
    this.redoStack.length = 0;
    this.apply(after);
    for (const listener of this.listeners) listener();
    return null;
  }

  /** Adds a zone with a new id and answers it. */
  addZone(zone: Omit<ImageZone, 'id'>): ImageZone | string {
    const added: ImageZone = { ...zone, id: newImageSetupId() };
    return this.change((setup) => ({ ...setup, zones: [...setup.zones, added] })) ?? added;
  }

  changeZone(id: string, patch: Partial<Omit<ImageZone, 'id'>>): string | null {
    return this.change((setup) => ({ ...setup, zones: setup.zones.map((zone) => (zone.id === id ? { ...zone, ...patch } : zone)) }));
  }

  /** Removes a zone. Rows that pointed at it stay, shown as missing until they are pointed elsewhere (D3). */
  removeZone(id: string): string | null {
    return this.change((setup) => ({ ...setup, zones: setup.zones.filter((zone) => zone.id !== id) }));
  }

  addCamera(camera: Omit<ImageCamera, 'id'>): ImageCamera | string {
    const added: ImageCamera = { ...camera, id: newImageSetupId() };
    return this.change((setup) => ({ ...setup, cameras: [...setup.cameras, added] })) ?? added;
  }

  changeCamera(id: string, patch: Partial<Omit<ImageCamera, 'id'>>): string | null {
    return this.change((setup) => ({ ...setup, cameras: setup.cameras.map((camera) => (camera.id === id ? { ...camera, ...patch } : camera)) }));
  }

  /** Removes a camera. Rows that pointed at it stay, as they do for a zone. */
  removeCamera(id: string): string | null {
    return this.change((setup) => ({ ...setup, cameras: setup.cameras.filter((camera) => camera.id !== id) }));
  }

  addExport(exp: Omit<ImageExport, 'id'>): ImageExport | string {
    const added = { ...exp, id: newImageSetupId() } as ImageExport;
    return this.change((setup) => ({ ...setup, exports: [...setup.exports, added] })) ?? added;
  }

  changeExport(id: string, patch: Partial<Omit<ImageExport, 'id'>>): string | null {
    return this.change((setup) => ({ ...setup, exports: setup.exports.map((exp) => (exp.id === id ? ({ ...exp, ...patch } as ImageExport) : exp)) }));
  }

  removeExport(id: string): string | null {
    return this.change((setup) => ({ ...setup, exports: setup.exports.filter((exp) => exp.id !== id) }));
  }

  addSection(section: Omit<SceneSection, 'id'>): SceneSection | string {
    const added: SceneSection = { ...section, id: newImageSetupId() };
    return this.change((setup) => ({ ...setup, sections: [...setup.sections, added] })) ?? added;
  }

  changeSection(id: string, patch: Partial<Omit<SceneSection, 'id'>>): string | null {
    return this.change((setup) => ({ ...setup, sections: setup.sections.map((section) => (section.id === id ? { ...section, ...patch } : section)) }));
  }

  /** Removes a section. The cameras that were cut by it keep their copy (D36). */
  removeSection(id: string): string | null {
    return this.change((setup) => ({ ...setup, sections: setup.sections.filter((section) => section.id !== id) }));
  }

  addView(view: Omit<ImageView, 'id'>): ImageView | string {
    const added: ImageView = { ...view, id: newImageSetupId() };
    return this.change((setup) => ({ ...setup, views: [...setup.views, added] })) ?? added;
  }

  changeView(id: string, patch: Partial<Omit<ImageView, 'id'>>): string | null {
    return this.change((setup) => ({ ...setup, views: setup.views.map((view) => (view.id === id ? { ...view, ...patch } : view)) }));
  }

  /** Removes a view. Rows that pointed at it stay, as they do for a zone. */
  removeView(id: string): string | null {
    return this.change((setup) => ({ ...setup, views: setup.views.filter((view) => view.id !== id) }));
  }

  undo(): boolean {
    const previous = this.undoStack.pop();
    if (!previous) return false;
    this.redoStack.push(this.setup());
    this.apply(previous);
    return true;
  }

  redo(): boolean {
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push(this.setup());
    this.apply(next);
    return true;
  }

  /** Sends a waiting save now; the page calls it before it closes the drawing. */
  async flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
      await this.save();
    }
    await this.saving;
  }

  private apply(setup: ImageSetup): void {
    this.setup.set(setup);
    this.depth.set({ undo: this.undoStack.length, redo: this.redoStack.length });
    this.status.set('unsaved');
    this.schedule(SAVE_DELAY_MS);
  }

  /** What another tab saved, with the changes of this one on top. The steps of the history get it too, or an undo would take it away again. */
  private bringIn(stored: StoredImageSetup): void {
    const base = this.base.setup;
    const onTop = (own: ImageSetup): ImageSetup => mergedSetup(base, own, stored.setup);
    for (const stack of [this.undoStack, this.redoStack]) stack.splice(0, stack.length, ...stack.map(onTop));
    this.setup.set(onTop(this.setup()));
    this.base = stored;
  }

  private schedule(delay: number): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.save();
    }, delay);
  }

  /**
   * Saves the latest setup, one save at a time. A change made during a save has its own timer (`apply`), so it goes after this one
   * and nothing is lost. When another tab saved in between, its changes are brought in first (D37).
   */
  private async save(): Promise<void> {
    while (this.saving) await this.saving;
    const owner = this.owner;
    if (owner === null || this.timer !== null || this.status() === 'saved') return;
    this.status.set('saving');
    const run = (async () => {
      for (let attempt = 0; attempt < CONFLICTS; attempt++) {
        const sent = this.setup();
        try {
          const { revision } = await this.service.put(owner, sent, this.base.revision);
          if (this.owner !== owner) return;
          this.base = { setup: sent, revision };
          if (this.setup() === sent) this.status.set('saved');
          return;
        } catch (error) {
          if (this.owner !== owner) return;
          if (!(error instanceof ImageSetupConflict)) break;
          this.bringIn(error.stored);
        }
      }
      this.status.set('failed');
      this.schedule(RETRY_MS);
    })();
    this.saving = run;
    try {
      await run;
    } finally {
      if (this.saving === run) this.saving = null;
    }
  }
}
