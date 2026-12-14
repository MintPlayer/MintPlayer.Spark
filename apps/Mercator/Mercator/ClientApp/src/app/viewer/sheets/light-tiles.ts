import { PRIMITIVE_BYTES, type LayerState, type Tile } from '@mintplayer/mercator-render';

// A sheet is white paper (annotation PRD D9): everything drawn on it is drawn for a light background, as AutoCAD does, where the
// colour 7 is black. The tiles of a drawing come from the worker with that colour resolved for the dark screen (white). A
// layout's own cells and the model through its views are therefore shown through a copy whose white is black: the colour
// bytes of each primitive are the first three of its PRIMITIVE_BYTES, and a layer's colour is a texel of the layer state.
//
// A colour that is exactly white on the dark screen is the colour 7 (or a true colour that is pure white, which AutoCAD
// would keep white on a sheet: the one case where this differs, and a white that is meant to show on white paper is
// invisible anyway).

const WHITE = 255;

/** The colour bytes of a primitive array with white made black; the array itself when nothing in it is white. */
function lightBytes(bytes: Uint8Array): Uint8Array {
  let copy: Uint8Array | null = null;
  for (let at = 0; at + 2 < bytes.length; at += PRIMITIVE_BYTES) {
    if (bytes[at] !== WHITE || bytes[at + 1] !== WHITE || bytes[at + 2] !== WHITE) continue;
    copy ??= bytes.slice();
    copy[at] = 0;
    copy[at + 1] = 0;
    copy[at + 2] = 0;
  }
  return copy ?? bytes;
}

/** A tile for a light background: the same geometry, with the colour bytes of its five primitive kinds made light. */
export function lightTile(tile: Tile): Tile {
  const segmentBytes = lightBytes(tile.segmentBytes);
  const arcBytes = lightBytes(tile.arcBytes);
  const pointBytes = lightBytes(tile.pointBytes);
  const glyphBytes = lightBytes(tile.glyphBytes);
  const hatchBytes = lightBytes(tile.hatchBytes);
  if (segmentBytes === tile.segmentBytes && arcBytes === tile.arcBytes && pointBytes === tile.pointBytes && glyphBytes === tile.glyphBytes && hatchBytes === tile.hatchBytes) return tile;
  return { ...tile, segmentBytes, arcBytes, pointBytes, glyphBytes, hatchBytes };
}

export const lightTiles = (tiles: readonly Tile[]): Tile[] => tiles.map(lightTile);

/** The layers' colours for a light background: a layer that is white on the dark screen is black on the paper. */
export function lightLayers(states: readonly LayerState[]): LayerState[] {
  return states.map((state) => (state.rgb[0] === WHITE && state.rgb[1] === WHITE && state.rgb[2] === WHITE ? { ...state, rgb: [0, 0, 0] as LayerState['rgb'] } : state));
}
