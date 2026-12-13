import { applyHbg18 } from './hbg18';

/**
 * Reads hBG18 from its GeoTIFF's bytes, through geotiff.js, which is imported here on first use. Like `loadBd72Grid`, this is
 * its own entry point, `@mintplayer/mercator-core/hbg18-grid`, outside the package's index, so that a bundle that never loads
 * the grid does not carry geotiff either (docs/mercator_PRD.md §5.31). Only the page may import it, never a worker (`bd72-grid.ts`).
 *
 * The file is a GeoTIFF of one band of 32-bit floats whose pixels are points (PROJ-data's `be_ign_hBG18.tif`): the first pixel
 * is the node at the tie point. A file of another shape is refused rather than read as one.
 */
export async function loadHbg18(bytes: ArrayBuffer): Promise<void> {
  const { fromArrayBuffer } = await import('geotiff');
  const image = await (await fromArrayBuffer(bytes)).getImage();
  const keys = image.getGeoKeys() as Record<string, number>;
  // GTRasterTypeGeoKey 2 is PixelIsPoint.
  if (keys['GTRasterTypeGeoKey'] !== 2 || image.getSamplesPerPixel() !== 1) throw new Error('hBG18: not a one-band grid of points');
  const [west, north] = image.getOrigin();
  const [resolutionX, resolutionY] = image.getResolution();
  const values = (await image.readRasters())[0] as ArrayLike<number>;
  const [columns, rows] = [image.getWidth(), image.getHeight()];
  if (values.length !== columns * rows || !(resolutionX > 0) || !(resolutionY < 0)) throw new Error('hBG18: unexpected layout');
  applyHbg18({ west, north, stepLongitude: resolutionX, stepLatitude: -resolutionY, columns, rows, values });
}
