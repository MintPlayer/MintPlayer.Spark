import { BD72_GRID_FILE, bd72GridLoaded } from '@mintplayer/mercator-core';
import { loadBd72Grid } from '@mintplayer/mercator-core/bd72-grid';

/**
 * Loads NGI's grid between Lambert 72 and ETRS89 once (D20), from the app's `/grids/`. Until it has, BD72's coordinates are
 * approximate, and if it fails, they stay so. False when it can't be had.
 */
export async function loadLambertGrid(): Promise<boolean> {
  if (bd72GridLoaded()) return true;
  try {
    const response = await fetch(`/grids/${BD72_GRID_FILE}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    await loadBd72Grid(await response.arrayBuffer());
  } catch (error) {
    console.warn('NGI grid not loaded; BD72 coordinates stay approximate:', error);
  }
  return bd72GridLoaded();
}
