import { ATLAS_SIZE, type GlyphAtlas, type GlyphPixels } from '@mintplayer/mercator-render';

// The glyph atlas in pages (annotation PRD D2, M2): the worker's atlas has many pages of 1 MB, and the page mirrors them. The worker
// posts each page whose version moved since it last posted it; the page's mirror keeps the pages and their versions, which the
// renderer uploads as the layers of a texture array.

/** One page as posted: its number, its version in the worker, and its pixels. */
export interface AtlasPageMessage {
  readonly index: number;
  readonly version: number;
  readonly pixels: Uint8Array;
}

/** What the worker posts: the pages that changed, and the atlas version they belong to. */
export interface AtlasUpdate {
  readonly pages: readonly AtlasPageMessage[];
  readonly version: number;
}

/** The worker's side: remembers what it posted, and copies only the pages that moved. */
export class AtlasPoster {
  private posted: number[] = [];
  private postedVersion = 0;

  /** Forgets everything: the page has a new mirror (a drawing was opened). */
  reset(): void {
    this.posted = [];
    this.postedVersion = 0;
  }

  /** The update for the atlas as it is now; null when the page has all of it. Each page is a copy, so it can be transferred. */
  update(atlas: Pick<GlyphAtlas, 'pages' | 'pageVersions' | 'version'>): AtlasUpdate | null {
    if (atlas.version === this.postedVersion) return null;
    const pages: AtlasPageMessage[] = [];
    atlas.pages.forEach((page, index) => {
      const version = atlas.pageVersions[index];
      if (this.posted[index] === version) return;
      this.posted[index] = version;
      pages.push({ index, version, pixels: page.slice() });
    });
    this.postedVersion = atlas.version;
    return { pages, version: atlas.version };
  }
}

/** The page's side: the atlas as the renderer reads it (`GlyphPixels`). */
export class AtlasMirror implements GlyphPixels {
  readonly pages: Uint8Array[] = [new Uint8Array(ATLAS_SIZE * ATLAS_SIZE)];
  readonly pageVersions: number[] = [0];
  version = 0;

  constructor(readonly capPx: number) {}

  /** Page 0, which an atlas of one page is. */
  get pixels(): Uint8Array {
    return this.pages[0];
  }

  apply(update: AtlasUpdate): void {
    for (const page of update.pages) {
      while (this.pages.length <= page.index) {
        this.pages.push(new Uint8Array(ATLAS_SIZE * ATLAS_SIZE));
        this.pageVersions.push(0);
      }
      this.pages[page.index].set(page.pixels);
      this.pageVersions[page.index] = page.version;
    }
    this.version = update.version;
  }
}
