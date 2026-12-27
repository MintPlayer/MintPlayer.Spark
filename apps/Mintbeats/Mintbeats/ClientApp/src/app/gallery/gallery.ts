import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import type { QueryColumnFilter, QueryResultItem } from '@mintplayer/ng-spark/models';
import { SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import type { StoredSong } from '../song/song-content';

// The gallery's server (docs/mintbeats_PRD.md §8.1). The list is Spark's own query on Publication, so its search, rights and row rules are Spark's;
// one song with its music, somebody's page and a remix are /api/gallery.

export const PUBLICATION = 'Publication';

/** A song on a card. */
export interface GalleryCard {
  readonly key: string;
  readonly title: string;
  readonly composer: string | null;
  readonly author: string | null;
  readonly likes: number;
  readonly removed: boolean;
}

export interface PublishedSong extends StoredSong {
  readonly id: string;
  readonly title: string;
  readonly description: string | null;
  readonly composer: string | null;
  readonly arranger: string | null;
  readonly genre: string;
  readonly licence: string;
  readonly allowRemix: boolean;
  readonly origin: string;
  readonly originSource: string | null;
  readonly originUrl: string | null;
  readonly publishedAt?: string;
  readonly removed: boolean;
  readonly mine: boolean;
  readonly author: { readonly key: string | null; readonly name: string | null };
  readonly remixOf?: { readonly key: string | null; readonly title: string; readonly author: string | null };
  readonly remixes: readonly GalleryCard[];
}

export interface Artist {
  readonly name: string;
  readonly about: string | null;
  readonly mayEdit: boolean;
  readonly songs: readonly GalleryCard[];
}

export type GallerySort = 'newest' | 'liked';

export interface GalleryPage {
  readonly cards: readonly GalleryCard[];
  readonly total: number;
}

export const PAGE_SIZE = 24;

/** The page of a Creative Commons licence; null for one that has none. */
export function licenceUrl(licence: string): string | null {
  const paths: Readonly<Record<string, string>> = {
    CcBy: 'licenses/by/4.0/',
    CcBySa: 'licenses/by-sa/4.0/',
    CcByNc: 'licenses/by-nc/4.0/',
    Cc0: 'publicdomain/zero/1.0/',
  };
  return Object.hasOwn(paths, licence) ? `https://creativecommons.org/${paths[licence]}` : null;
}

/** The licence's own short name, the same in every language. */
export const licenceName = (licence: string): string | null =>
  new Map([['CcBy', 'CC BY 4.0'], ['CcBySa', 'CC BY-SA 4.0'], ['CcByNc', 'CC BY-NC 4.0'], ['Cc0', 'CC0']]).get(licence) ?? null;

export function cardOf(row: QueryResultItem): GalleryCard {
  const value = (key: string): unknown => row.values.find((v) => v.key === key)?.value;
  const text = (key: string): string | null => {
    const found = value(key);
    return typeof found === 'string' && found !== '' ? found : null;
  };
  return {
    key: row.id.replace(/^publications\//i, ''),
    title: text('Title') ?? '',
    composer: text('Composer'),
    author: text('AuthorName'),
    likes: Number(value('Likes') ?? 0),
    removed: text('RemovedAt') !== null,
  };
}

/** What a page of the gallery is asked with. The key breaks ties, so that no song is on two pages. */
export function galleryRequest(search: string, genre: string, sort: GallerySort, skip: number) {
  const sortColumns = [
    ...(sort === 'liked' ? [{ property: 'Likes', direction: 'descending' as const }] : []),
    { property: 'PublishedAt', direction: 'descending' as const },
  ];
  const columns: QueryColumnFilter[] = genre === '' ? [] : [{ name: 'Genre', includes: [genre] }];
  return { search: search.trim() || undefined, sortColumns, columns, skip, take: PAGE_SIZE };
}

export const isRefused = (error: unknown, status: number): boolean => error instanceof HttpErrorResponse && error.status === status;

@Injectable({ providedIn: 'root' })
export class GalleryApi {
  private readonly http = inject(HttpClient);
  private readonly spark = inject(SparkService);
  private readonly language = inject(SparkLanguageService);

  async list(search: string, genre: string, sort: GallerySort, skip: number): Promise<GalleryPage> {
    const result = await this.spark.executeQueryByName('GetPublications', galleryRequest(search, genre, sort, skip));
    return { cards: result.items.map(cardOf), total: result.totalItems };
  }

  /** The kinds of music, in the user's language. */
  async genres(): Promise<readonly { readonly key: string; readonly name: string }[]> {
    const lookup = await this.spark.getLookupReference('SongGenre');
    const language = this.language.language();
    return lookup.values.map((v) => ({ key: v.key, name: v.values[language] ?? v.values['en'] ?? v.key }));
  }

  async remix(key: string): Promise<string> {
    const made = await firstValueFrom(this.http.post<{ key: string }>(`/api/gallery/${encodeURIComponent(key)}/remix`, {}));
    return made.key;
  }

  async withdraw(key: string): Promise<void> {
    await firstValueFrom(this.http.delete(`/api/gallery/${encodeURIComponent(key)}`));
  }

  async saveArtist(key: string, page: { readonly name: string; readonly about: string }): Promise<void> {
    await firstValueFrom(this.http.post(`/api/gallery/artists/${encodeURIComponent(key)}`, page));
  }

  /** Why the server refused, in the user's language. */
  why(error: unknown): string {
    const code = error instanceof HttpErrorResponse ? (error.error as { code?: unknown } | null)?.code : undefined;
    const other = this.language.t('app.gallery.actionFailed');
    return typeof code === 'string' ? this.language.t(`songs.errors.${code}`, other) : other;
  }

  /** The publish form of a song, as Spark asks for it (the PublishSong action). It opens the song's page in the gallery when it is done. */
  async publish(songId: string): Promise<void> {
    const song = await this.spark.get('Song', songId);
    await this.spark.executeCustomAction('Song', 'PublishSong', song);
  }
}
