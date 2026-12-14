import type { AccountAsset, AccountAssetList } from './file-types';

// The account's own pen tables (CTB and STB; annotation PRD D15, M13) for whoever plots: the list is a few hundred bytes, and a table's
// bytes are fetched when the user picks it. WORKER SAFE: only `fetch`.

const ASSETS_URL = '/api/mercator/assets';

export interface PenTableEntry {
  readonly id: string;
  readonly name: string;
  readonly kind: 'ctb' | 'stb';
  readonly bytes: number;
  readonly download: string;
}

/** The account's CTB and STB files; empty for a visitor who is not signed in or a server that does not answer. */
export async function listPenTables(fetcher: typeof fetch = (input, init) => fetch(input, init)): Promise<readonly PenTableEntry[]> {
  try {
    const response = await fetcher(ASSETS_URL, { credentials: 'same-origin' });
    if (!response.ok) return [];
    return ((await response.json()) as AccountAssetList).assets
      .filter((a): a is AccountAsset & { kind: 'ctb' | 'stb' } => a.kind === 'ctb' || a.kind === 'stb')
      .map((a) => ({ id: a.id, name: a.name, kind: a.kind, bytes: a.bytes, download: a.download }));
  } catch {
    return [];
  }
}

/** The file of one pen table; null when it cannot be fetched. */
export async function fetchPenTable(entry: Pick<PenTableEntry, 'download'>, fetcher: typeof fetch = (input, init) => fetch(input, init)): Promise<Uint8Array | null> {
  try {
    const response = await fetcher(entry.download, { credentials: 'same-origin' });
    return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
  } catch {
    return null;
  }
}
