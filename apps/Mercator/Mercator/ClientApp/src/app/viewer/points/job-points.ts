import { ETRS89, ostendHeight, transformPoint } from '@mintplayer/mercator-core';
import type { PlaceOnGrid } from '@mintplayer/mercator-formats';

/**
 * Belgian Lambert 72 and the Ostend height, through NGI's two grids: where a Trimble `.job`'s GPS points land (surveying PRD D27,
 * D34). Both grids have to be loaded before a job is read. A point outside the grid, where the conversion would be 10 to 30 cm off,
 * has no position and is named, as a JobXML's are. `formats` takes this as an argument, because it imports nothing of core.
 */
export const lambert72: PlaceOnGrid = (longitude, latitude, height) => {
  const moved = transformPoint(ETRS89, 'EPSG:31370', [longitude, latitude]);
  if (moved.approximate || !Number.isFinite(moved.point[0]) || !Number.isFinite(moved.point[1])) return null;
  return { x: moved.point[0], y: moved.point[1], z: ostendHeight(longitude, latitude, height) };
};
