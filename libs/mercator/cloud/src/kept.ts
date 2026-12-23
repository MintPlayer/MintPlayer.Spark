import type { FoundCloud } from './look';
import type { CloudDisk } from './tiles/disk';
import type { CloudIndex } from './tiles/make';

// The last file of a cloud's folder (docs/mercator_point_clouds_PRD.md D2): a folder without it was never finished.

const INDEX = 'index.json';

/** A cloud as its folder has it. */
export interface KeptCloud {
  readonly index: CloudIndex;
  /** The name of each part, in the order of the index. */
  readonly names: readonly string[];
  readonly files: readonly { readonly name: string; readonly points: number }[];
  /**
   * Of a cloud of a job's scans: the job's source (docs/mercator_field_notes_PRD.md D42), and the record of the station that placed each part, in
   * the order of the index; null for a part of a file that came beside the job. The drawing's corrections of that source move the scans by their
   * stations (docs/mercator_field_scans_PRD.md D23, D34).
   */
  readonly scans?: { readonly source: string; readonly stations: readonly (number | null)[] };
}

/** `source` is that of the job whose scans these are, when they are. */
export async function keepCloud(disk: CloudDisk, index: CloudIndex, { files }: Pick<FoundCloud, 'files'>, source: string | null = null): Promise<KeptCloud> {
  const names = files.flatMap(({ name, parts }) => parts.map((part, i) => (parts.length === 1 ? name : `${name}: ${part.name ?? i + 1}`)));
  const stations = files.flatMap(({ parts, station }) => parts.map(() => station?.record ?? null));
  let at = 0;
  const kept: KeptCloud = {
    index,
    names,
    files: files.map(({ name, parts }) => ({ name, points: index.parts.slice(at, (at += parts.length)).reduce((sum, { count }) => sum + count, 0) })),
    ...(source !== null && stations.some((station) => station !== null) ? { scans: { source, stations } } : {}),
  };
  const writer = await disk.create(INDEX);
  try {
    writer.append(new TextEncoder().encode(JSON.stringify(kept)));
  } finally {
    writer.close();
  }
  return kept;
}

/**
 * What a folder holds of a cloud that is on the server and wasn't made here (docs/mercator_field_notes_PRD.md D55): the server's index, whose tiles are in
 * slabs, and beside it what was fetched. `index.json` is the sign of a cloud that was made in this browser: a folder with this alone is a cache, and
 * `keptIn` doesn't take it for a complete cloud.
 */
const REMOTE = 'remote.json';

/** Keeps the server's index as the cache's: the first file of a cache folder. */
export const keepRemote = (cache: { write(name: string, bytes: Uint8Array): Promise<void> }, kept: KeptCloud): Promise<void> =>
  cache.write(REMOTE, new TextEncoder().encode(JSON.stringify(kept)));

/** Null for a folder that is no cache of a cloud of the server. */
export async function cachedIn(disk: Pick<CloudDisk, 'open'>): Promise<KeptCloud | null> {
  try {
    const file = await disk.open(REMOTE);
    const kept = JSON.parse(new TextDecoder().decode(await file.read(0, file.size))) as KeptCloud;
    return kept.index.version === 1 ? kept : null;
  } catch {
    return null;
  }
}

/** Null for a folder that isn't finished, or was made by an older version of this. */
export async function keptIn(disk: Pick<CloudDisk, 'open'>): Promise<KeptCloud | null> {
  try {
    const file = await disk.open(INDEX);
    const kept = JSON.parse(new TextDecoder().decode(await file.read(0, file.size))) as KeptCloud;
    return kept.index.version === 1 ? kept : null;
  } catch {
    return null;
  }
}
