import type { CadDocument, Entity } from '@mintplayer/mercator-cad';
import type { RasterDrawer, SceneStats } from '@mintplayer/mercator-render';
import type { DrawingFonts } from './drawing-fonts';

// Rasters are stored on the server, so they must not keep a stand-in font (annotation PRD D2). A drawer lays its texts out when its
// entities are set, which asks for the fonts; this waits until what was asked has arrived and sets the entities again, so the
// pictures drawn after it have the real letters. It stops after a few rounds: a font that never arrives keeps its stand-in.

const ROUNDS = 3;

export async function setEntitiesWithFonts(drawer: Pick<RasterDrawer, 'setEntities'>, fonts: DrawingFonts, document: CadDocument, entities: Iterable<Entity>): Promise<SceneStats> {
  const list = [...entities];
  let stats = drawer.setEntities(document, list);
  for (let round = 0; round < ROUNDS; round++) {
    const arrived = fonts.arrived;
    await fonts.settled();
    if (fonts.arrived === arrived) break;
    stats = drawer.setEntities(document, list);
  }
  return stats;
}
