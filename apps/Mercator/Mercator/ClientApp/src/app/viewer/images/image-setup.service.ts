import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { EMPTY_IMAGE_SETUP, validateImageSetup, type ImageSetup } from './image-setup';

/** Whose setup it is: a drawing's, or a project's, which has no zones (docs/mercator_3d_views_PRD.md D9). */
export interface ImageSetupOwner {
  readonly kind: 'drawing' | 'project';
  readonly key: string;
}

const whole = (stored: Partial<ImageSetup> | null): ImageSetup => ({ ...EMPTY_IMAGE_SETUP, ...stored });

/** Reads and saves image zones, cameras and named exports (docs/mercator_image_icon_export_PRD.md D4). */
@Injectable({ providedIn: 'root' })
export class ImageSetupService {
  private readonly http = inject(HttpClient);

  private static url({ kind, key }: ImageSetupOwner): string {
    return `/api/mercator/${kind}s/${encodeURIComponent(key)}/image-setup`;
  }

  /** What is stored; empty when nothing is. */
  async get(owner: ImageSetupOwner): Promise<ImageSetup> {
    return whole(await firstValueFrom(this.http.get<Partial<ImageSetup> | null>(ImageSetupService.url(owner))));
  }

  /** Saves the lists whole and answers what the server kept. A setup that breaks a rule is never sent. */
  async put(owner: ImageSetupOwner, setup: ImageSetup): Promise<ImageSetup> {
    const refusal = validateImageSetup(setup);
    if (refusal) throw new Error(refusal);
    return whole(await firstValueFrom(this.http.put<ImageSetup>(ImageSetupService.url(owner), setup)));
  }
}
