import type { UserFont } from '@mintplayer/mercator-text';
import type { UserFontSource } from '../fonts/drawing-fonts';
import type { AccountAsset, AccountAssetList } from './file-types';

// The account's own fonts for a worker (annotation PRD D2, M2): `UserFontSource` of `viewer/fonts/drawing-fonts.ts`, over the server's
// `GET /api/mercator/assets`. A font a drawing asks for by its file name (`verdana.ttf`, `txt.shx`) is found among them before any stand-in
// is chosen. WORKER SAFE: only `fetch`.

const ASSETS_URL = '/api/mercator/assets';

/** The kinds of asset that are fonts; a CTB or STB is a pen table (`pen-tables.ts` of the plot dialog reads those). */
export const isFontAsset = (asset: Pick<AccountAsset, 'kind'>): boolean => asset.kind === 'font' || asset.kind === 'shx';

/**
 * The files themselves are kept by their SHA-256 for as long as the worker lives, so opening another drawing asks the server for the list
 * (a few hundred bytes) and for no font again. The browser's own cache covers the next visit: the download answers with an ETag.
 */
const bytesBySha = new Map<string, Uint8Array>();

/**
 * Gives the worker the account's fonts. A visitor who is not signed in, a server that does not answer, or a font that cannot be fetched
 * leaves that font out: a drawing is shown with the stand-in fonts then, never refused.
 */
export function accountUserFonts(fetcher: typeof fetch = (input, init) => fetch(input, init)): UserFontSource {
  return {
    async list(): Promise<readonly UserFont[]> {
      let assets: readonly AccountAsset[];
      try {
        const response = await fetcher(ASSETS_URL, { credentials: 'same-origin' });
        if (!response.ok) return [];
        assets = ((await response.json()) as AccountAssetList).assets.filter(isFontAsset);
      } catch {
        return [];
      }
      const fonts: UserFont[] = [];
      for (const asset of assets) {
        let bytes = bytesBySha.get(asset.sha256);
        if (bytes === undefined) {
          try {
            const response = await fetcher(asset.download, { credentials: 'same-origin' });
            if (!response.ok) continue;
            bytes = new Uint8Array(await response.arrayBuffer());
            bytesBySha.set(asset.sha256, bytes);
          } catch {
            continue;
          }
        }
        fonts.push({ name: asset.name, bytes });
      }
      return fonts;
    },
  };
}

/** Forgets the fonts kept in memory (a font was deleted on the account page). */
export function forgetUserFontBytes(): void {
  bytesBySha.clear();
}
