import { signal, type Signal } from '@angular/core';
import type { Cut } from '@mintplayer/mercator-view3d';
import { nextSectionName, type CameraScene, type SceneSection } from '../images/image-setup';
import type { ImageSetupStore } from '../images/image-setup.store';
import { cutOf, keptCut } from './scene-cuts';

// The cuts that were kept with a name (docs/mercator_3d_views_PRD.md D36), as the 3D windows of a drawing or a project use them. They are in the
// image setup beside the cameras, so they are saved, undone and downloaded with those.

/** Whose numbers a section is in. */
export type SectionOwner = Pick<SceneSection, 'board' | 'drawing'>;

export interface SceneSectionsOptions {
  readonly store: Pick<ImageSetupStore, 'sections' | 'addSection' | 'changeSection' | 'removeSection'>;
  readonly editable: Signal<boolean>;
  /** What waits to be kept is an earlier step than this one. */
  readonly commit: () => void;
}

export const ownerOf = ({ board, drawing }: CameraScene): SectionOwner => ({ board, drawing: drawing != null });

/** Whether a window that shows this has the numbers that the section is in. */
export const seesSection = (section: SectionOwner, scene: CameraScene): boolean => section.board === scene.board && (!section.drawing || scene.drawing != null);

export class SceneSections {
  readonly all: Signal<readonly SceneSection[]>;
  readonly editable: Signal<boolean>;
  /** The rule that a change broke. */
  readonly error = signal<string | null>(null);

  constructor(private readonly options: SceneSectionsOptions) {
    this.all = options.store.sections;
    this.editable = options.editable;
  }

  /** Answers its id, or null when it wasn't kept. */
  add(cut: Cut, owner: SectionOwner): string | null {
    if (!this.editable()) return null;
    this.options.commit();
    const added = this.options.store.addSection({ name: nextSectionName(this.all()), board: owner.board, drawing: owner.drawing, cut: keptCut(cut) });
    this.error.set(typeof added === 'string' ? added : null);
    return typeof added === 'string' ? null : added.id;
  }

  rename(id: string, name: string): void {
    this.put(id, { name });
  }

  move(id: string, cut: Cut): void {
    this.put(id, { cut: keptCut(cut) });
  }

  remove(id: string): void {
    if (!this.editable()) return;
    this.options.commit();
    this.error.set(this.options.store.removeSection(id));
  }

  private put(id: string, patch: { readonly name?: string; readonly cut?: SceneSection['cut'] }): void {
    const now = this.all().find((section) => section.id === id);
    if (now === undefined || !this.editable()) return;
    // The server answers with every field of a cut, so the two are compared as the window has them.
    const same = (patch.name === undefined || patch.name === now.name) && (patch.cut === undefined || JSON.stringify(cutOf(patch.cut)) === JSON.stringify(cutOf(now.cut)));
    if (same) return;
    this.options.commit();
    this.error.set(this.options.store.changeSection(id, patch));
  }
}
