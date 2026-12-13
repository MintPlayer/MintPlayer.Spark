import { HBG18_FILE, hbg18Loaded } from '@mintplayer/mercator-core';
import { loadHbg18 } from '@mintplayer/mercator-core/hbg18-grid';

/**
 * Loads NGI's height model hBG18 once (surveying PRD D27, D34), from the app's `/grids/`, as the page loads the BD72 grid. A GPS
 * job holds heights above the ellipsoid only, so without the model it has no Ostend heights. False when it can't be had.
 */
export async function loadHeightModel(): Promise<boolean> {
  if (hbg18Loaded()) return true;
  try {
    const response = await fetch(`/grids/${HBG18_FILE}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    await loadHbg18(await response.arrayBuffer());
  } catch (error) {
    console.warn('hBG18 not loaded; a GPS job has no heights without it:', error);
  }
  return hbg18Loaded();
}
