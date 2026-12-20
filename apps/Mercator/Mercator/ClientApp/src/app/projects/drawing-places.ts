import type { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import type { ProjectLink } from './project-page';

// Where a drawing belongs (docs/mercator_multi_board_PRD.md D30), for the lists and the editor: the projects that list it, and the drawings it has a link
// with, whichever of the two holds that link.

/** A drawing's place, as `GET /api/mercator/projects/around` has it. */
export interface DrawingPlace {
  readonly key: string;
  readonly projects: readonly { readonly key: string; readonly name: string }[];
  readonly links: readonly ProjectLink[];
}

/** One drawing's place; null for one that isn't the user's own. */
export async function placeOf(http: Pick<HttpClient, 'get'>, key: string): Promise<DrawingPlace | null> {
  const { drawings } = await firstValueFrom(http.get<{ drawings: DrawingPlace[] }>(`/api/mercator/projects/around?drawings=${encodeURIComponent(key)}`));
  return drawings[0] ?? null;
}

/** The places of a whole list, by the drawings' keys: one that belongs nowhere is not in it. */
export async function placesOf(http: Pick<HttpClient, 'get'>, kind: string): Promise<ReadonlyMap<string, DrawingPlace>> {
  const { drawings } = await firstValueFrom(http.get<{ drawings: DrawingPlace[] }>(`/api/mercator/projects/around?kind=${encodeURIComponent(kind)}`));
  return new Map(drawings.map((place) => [place.key, place]));
}

/** The projects, by name. */
export const projectNames = (place: DrawingPlace | undefined): string => (place?.projects ?? []).map(({ name }) => name).join(', ');

/** The drawings it has a link with, each once, by name. One that is gone has no name any more. */
export function linkedNames(place: DrawingPlace | undefined): string {
  const names = (place?.links ?? []).flatMap(({ holderKey, holderName, sourceName }) => (holderKey === place!.key ? (sourceName ?? []) : holderName));
  return [...new Set(names)].sort((a, b) => a.localeCompare(b)).join(', ');
}
