import { applyBd72Grid, type Bd72GridImage } from './transforms';

/**
 * Reads NGI's grid from its GeoTIFF's bytes, through geotiff.js; from then on BD72 ↔ ETRS89 goes through it within its
 * area, as PROJ's transformation does (S6: within 0.064 mm). geotiff.js is imported here, on first use, so a page that
 * never transforms never loads it.
 *
 * This is its own entry point, `@mintplayer/mercator-core/bd72-grid`, outside the package's index. A bundler emits the
 * chunk of a dynamic import for every bundle that reaches the import, even when the call is tree-shaken away. Through
 * the index, mercator-snap brought `import('geotiff')` into the viewer's worker, and the production build emitted
 * geotiff (306 kB) with nothing to load it (docs/mercator_PRD.md §5.31).
 *
 * Only the page may import this, never a worker. Both bundles then hold geotiff's shared chunks under the same names, and Angular's
 * chunk optimizer, which removes the page's by name, takes the worker's along: the worker's import fails in the production build
 * only. A worker gets the values instead (`bd72Grid`, `applyBd72Grid`).
 */
export async function loadBd72Grid(bytes: ArrayBuffer): Promise<void> {
  const { fromArrayBuffer } = await import('geotiff');
  const file = await fromArrayBuffer(bytes);
  const images: Bd72GridImage[] = [];
  for (let index = 0; index < (await file.getImageCount()); index++) {
    const image = await file.getImage(index);
    const [latitude, longitude] = (await image.readRasters()) as unknown as readonly ArrayLike<number>[];
    const scale = Array.from(image.fileDirectory.getValue('ModelPixelScale') as ArrayLike<number>);
    images.push({ columns: image.getWidth(), rows: image.getHeight(), box: image.getBoundingBox(), scale, latitude, longitude });
  }
  await applyBd72Grid({ images });
}
