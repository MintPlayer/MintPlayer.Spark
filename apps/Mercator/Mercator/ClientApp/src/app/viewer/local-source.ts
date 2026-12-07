import type { ImportManifest, ImportManifestCell } from '../import/import.protocol';
import type { DrawingIndex } from './view.protocol';

// A drawing the worker serves from the browser's private file system instead of the server (styles PRD D46): the starter
// style drawing has no stored records (the server cannot write them, S10), so the page converts its DXF source with the
// streaming import, which leaves the head, the chunks and the cells in an OPFS directory, and this module answers the
// worker's index and cell reads from there. The worker and the page both import it, so it holds no Angular.

/** The starter's key (`MercatorStarter.Key` on the server). */
export const STARTER_KEY = '00000000-0000-4000-8000-000000000d46';

/** Whether a drawing key is the starter's. */
export const isStarterKey = (key: string): boolean => key.toLowerCase() === STARTER_KEY;

/**
 * A cell's server name, as `importCellName` (import/drawing-import.service.ts) names it: that file is the page's and holds
 * Angular, which a worker does not import.
 */
const cellNameOf = (cell: ImportManifestCell): string => (cell.owner !== null ? `${cell.owner}:${cell.key.split('/').join(':')}` : `pack:${cell.pack}`);

async function read(directory: FileSystemDirectoryHandle, name: string): Promise<File> {
  return await (await directory.getFileHandle(name)).getFile();
}

/**
 * The answer `GET /api/mercator/drawings/{key}` gives for the starter (its name, kind and version, with an empty head),
 * with the head, the chunks and the cells of a kept import in the OPFS directory `directory` in its place.
 */
export async function localIndex(directory: string, base: DrawingIndex): Promise<DrawingIndex> {
  const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(directory);
  const manifest = JSON.parse(await (await read(folder, 'manifest.json')).text()) as ImportManifest;
  const head = JSON.parse(await (await read(folder, 'head.json')).text()) as DrawingIndex['head'];
  const chunksFile = await read(folder, 'chunks');
  const chunks: DrawingIndex['chunks'] = {};
  for (const chunk of manifest.chunks) chunks[chunk.key] = JSON.parse(await chunksFile.slice(chunk.at, chunk.at + chunk.bytes).text()) as DrawingIndex['chunks'][string];
  return {
    ...base,
    generation: 'local',
    complete: true,
    kind: 'StyleDrawing',
    readOnly: true,
    head,
    chunks,
    cells: manifest.cells.map((cell) => ({
      cell: cellNameOf(cell),
      entities: cell.entities,
      primitives: cell.primitives,
      records: cell.entities,
      bytes: cell.bytes,
      gzipBytes: cell.gzipBytes,
      version: 1,
      box: cell.box,
    })),
    rasters: [],
  };
}

/** A cell's gzip'd records, by its server name, from the kept import. */
export async function localCell(directory: string, name: string): Promise<ArrayBuffer> {
  const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(directory);
  const manifest = JSON.parse(await (await read(folder, 'manifest.json')).text()) as ImportManifest;
  const cell = manifest.cells.find((c) => cellNameOf(c) === name);
  if (cell === undefined) throw new Error(`The local drawing has no cell ${name}.`);
  const cells = await read(folder, 'cells');
  return await cells.slice(cell.at, cell.at + cell.gzipBytes).arrayBuffer();
}
