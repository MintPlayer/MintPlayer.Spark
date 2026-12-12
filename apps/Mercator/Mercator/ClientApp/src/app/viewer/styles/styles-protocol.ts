import type { SymbolGeometry, SymbolStyle } from '@mintplayer/mercator-render';
import type { StaleItem, StyleDrawingData } from '@mintplayer/mercator-snap';
import type { LibraryUse } from './style-uses';

// The page-worker messages of the styles work (docs/mercator_styles_symbols_PRD.md D25, D29, D31), as members of
// `ViewRequest` and `ViewResponse` (view.protocol.ts).

export type StylesRequest =
  /** The drawing's scale, 1:`scale` (D29): one command that also rewrites the print-size items (D29, D31). */
  | { type: 'drawingScale'; name: string; scale: number }
  /** The drawing's own unit (line tools PRD D23): one command that sets the header's `$INSUNITS` and nothing else. */
  | { type: 'drawingUnit'; name: string; insUnits: number }
  /** Update from library (D25): the copies of these style drawings' items are replaced by the drawing's current ones. */
  | { type: 'updateStyles'; name: string; library: LibraryUse[] }
  /** Which copies in the drawing are older than their source, given the library's drawings (D25). */
  | { type: 'staleStyles'; seq: number; drawings: StyleDrawingData[] };

/** A print-size symbol block, for the GPU: its geometry in millimetres around the hotspot, and how it is shown (D31). */
export interface SymbolBlockInfo {
  /** The block's handle, hex: what its instances name. */
  id: string;
  geometry: SymbolGeometry;
  style: SymbolStyle;
}

/** One INSERT of a print-size symbol block, as the renderer places it. */
export interface SymbolInstanceData {
  /** The INSERT's handle, hex. */
  handle: string;
  block: string;
  x: number;
  y: number;
  rotation: number;
  /** The user's own factor on top of the print size: the INSERT's scale over n/1000. */
  scale: number;
  rgb: [number, number, number];
  byLayer: boolean;
  /** The layer's index in the draw context's order, -1 for none. */
  layer: number;
}

export type StylesResponse =
  /** The drawing's scale after open, a command, an undo or a redo. */
  | { type: 'scale'; scale: number }
  /** The drawing's `$INSUNITS` after open, a command, an undo or a redo. */
  | { type: 'drawingUnit'; insUnits: number }
  /** Print-size symbols: blocks that are new or changed, instances put (new or moved) and removed, by INSERT handle. */
  | { type: 'symbols'; blocks: SymbolBlockInfo[]; put: SymbolInstanceData[]; removed: string[] }
  | { type: 'staleStyles'; seq: number; stale: StaleItem[] };
