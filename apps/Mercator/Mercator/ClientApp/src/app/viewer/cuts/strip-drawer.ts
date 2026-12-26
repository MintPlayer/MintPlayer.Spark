import { InjectionToken, type Signal } from '@angular/core';
import type { BoxCut } from '@mintplayer/mercator-view3d';
import type { SceneSection } from '../images/image-setup';

/** Makes a drawing of a strip of a point cloud (docs/mercator_3d_views_PRD.md D44): the page that has the clouds does it. */
export interface StripDrawer {
  /** The section whose drawing is being made, and how far it is, from 0 to 1. */
  readonly busy: Signal<{ readonly section: string; readonly part: number } | null>;
  /** Why the last one failed. */
  readonly error: Signal<string | null>;
  /** Where its drawing opens, and whether the strip was moved since; null when it has none. */
  drawingOf(section: SceneSection): { readonly link: readonly unknown[]; readonly outdated: boolean } | null;
  /** The first time a new drawing; after that the points of that one are collected again, and what was drawn over them stays. In millimetres, heights as they are. */
  make(section: SceneSection, strip: { readonly box: BoxCut; readonly level: boolean }): Promise<void>;
  /** The strip turned to the wall that stands along it (D43); null when there is none, which `error` says. */
  along(box: BoxCut): Promise<BoxCut | null>;
  stop(): void;
}

export const STRIP_DRAWER = new InjectionToken<StripDrawer>('StripDrawer');
