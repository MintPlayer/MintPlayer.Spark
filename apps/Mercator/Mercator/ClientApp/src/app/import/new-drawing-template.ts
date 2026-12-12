import { readCadFile, UnitsType, type CadDocument } from '@mintplayer/mercator-cad';

/**
 * The new-drawing template (`libs/mercator/cad/templates/new-drawing.dxf`, served at `/templates/`), read afresh: what New
 * imports, and what a Pythagoras drawing is built into (styles PRD D49). Our documents start bare; the template brings the
 * standard tables and objects, with their handles.
 */
export async function newDrawingTemplate(): Promise<CadDocument> {
  const response = await fetch('/templates/new-drawing.dxf');
  if (!response.ok) throw new Error(`The new-drawing template answered ${response.status}.`);
  const { document } = readCadFile(new Uint8Array(await response.arrayBuffer()));
  // A new Mercator drawing is in metres, never an assumed unit (line tools PRD D23, D25).
  document.header.insUnits = UnitsType.Meters;
  return document;
}
