import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { EMPTY_IMAGE_SETUP, validateImageSetup, type ImageSetup } from './image-setup';

/** Whose setup it is: a drawing's, or a project's, which has no zones (docs/mercator_3d_views_PRD.md D9). */
export interface ImageSetupOwner {
  readonly kind: 'drawing' | 'project';
  readonly key: string;
}

/** What the server has, and which save it is of (docs/mercator_3d_views_PRD.md D37). */
export interface StoredImageSetup {
  readonly setup: ImageSetup;
  readonly revision: number;
}

/** Another tab saved in between, so nothing was saved. */
export class ImageSetupConflict extends Error {
  constructor(readonly stored: StoredImageSetup) {
    super('The setup was changed elsewhere.');
  }
}

type Answer = (Partial<ImageSetup> & { readonly revision?: number }) | null;

function whole(answer: Answer): StoredImageSetup {
  const { revision = 0, ...stored } = answer ?? {};
  return { setup: { ...EMPTY_IMAGE_SETUP, ...stored }, revision };
}

/** Reads and saves image zones, cameras and named exports (docs/mercator_image_icon_export_PRD.md D4). */
@Injectable({ providedIn: 'root' })
export class ImageSetupService {
  private readonly http = inject(HttpClient);

  private static url({ kind, key }: ImageSetupOwner): string {
    return `/api/mercator/${kind}s/${encodeURIComponent(key)}/image-setup`;
  }

  /** What is stored; empty when nothing is. */
  async get(owner: ImageSetupOwner): Promise<StoredImageSetup> {
    return whole(await firstValueFrom(this.http.get<Answer>(ImageSetupService.url(owner))));
  }

  /**
   * Saves the lists whole and answers what the server kept. A setup that breaks a rule is never sent. Throws an {@link ImageSetupConflict}
   * when `revision`, the one that it started from, isn't the last one.
   */
  async put(owner: ImageSetupOwner, setup: ImageSetup, revision: number): Promise<StoredImageSetup> {
    const refusal = validateImageSetup(setup);
    if (refusal) throw new Error(refusal);
    try {
      return whole(await firstValueFrom(this.http.put<Answer>(ImageSetupService.url(owner), { ...setup, revision })));
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 409) throw new ImageSetupConflict(whole(error.error as Answer));
      throw error;
    }
  }
}
