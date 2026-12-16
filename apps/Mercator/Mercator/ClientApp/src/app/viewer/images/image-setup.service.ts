import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { EMPTY_IMAGE_SETUP, validateImageSetup, type ImageSetup } from './image-setup';

/** Reads and saves a drawing's image zones and named exports (docs/mercator_image_icon_export_PRD.md D4). */
@Injectable({ providedIn: 'root' })
export class ImageSetupService {
  private readonly http = inject(HttpClient);

  private static url(drawingKey: string): string {
    return `/api/mercator/drawings/${encodeURIComponent(drawingKey)}/image-setup`;
  }

  /** The drawing's setup; empty when it has none. */
  async get(drawingKey: string): Promise<ImageSetup> {
    const stored = await firstValueFrom(this.http.get<Partial<ImageSetup> | null>(ImageSetupService.url(drawingKey)));
    return { zones: stored?.zones ?? EMPTY_IMAGE_SETUP.zones, exports: stored?.exports ?? EMPTY_IMAGE_SETUP.exports };
  }

  /** Saves both lists whole and answers what the server kept. A setup that breaks a rule is never sent. */
  async put(drawingKey: string, setup: ImageSetup): Promise<ImageSetup> {
    const refusal = validateImageSetup(setup);
    if (refusal) throw new Error(refusal);
    const stored = await firstValueFrom(this.http.put<ImageSetup>(ImageSetupService.url(drawingKey), setup));
    return { zones: stored.zones, exports: stored.exports };
  }
}
