import { applyBd72Grid } from './transforms';

/**
 * Reads NGI's grid from its GeoTIFF's bytes, through geotiff.js; from then on BD72 ↔ ETRS89 goes through it within its
 * area, as PROJ's transformation does (S6: within 0.064 mm). geotiff.js is imported here, on first use, so a page that
 * never transforms never loads it.
 *
 * This is its own entry point, `@mintplayer/mercator-core/bd72-grid`, outside the package's index. A bundler emits the
 * chunk of a dynamic import for every bundle that reaches the import, even when the call is tree-shaken away. Through
 * the index, mercator-snap brought `import('geotiff')` into the viewer's worker, and the production build emitted
 * geotiff (306 kB) with nothing to load it (docs/mercator_PRD.md §5.31).
 */
export async function loadBd72Grid(bytes: ArrayBuffer): Promise<void> {
  const { fromArrayBuffer } = await import('geotiff');
  await applyBd72Grid(await fromArrayBuffer(bytes));
}
