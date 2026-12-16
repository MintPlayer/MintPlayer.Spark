import type { StyleDisplay, StyleItemKind, StyleLayerSettings, StyleSize } from '@mintplayer/mercator-snap';

// What the page and the worker say about a style drawing (docs/mercator_styles_symbols_PRD.md D2, D5, D23, M3, M14): one
// request and one answer in view.protocol.ts carry these, so the shared protocol file stays one line each.

/** The commands that mean something in a style drawing only (D23): the Draw window and the palette offer them there alone. */
export const STYLE_DRAWING_COMMANDS: readonly string[] = ['hotspot', 'snapPoint'];

/** The kind of drawing, as `Drawing.Kind` (the server's `EMercatorDrawingKind`). */
export type DrawingKind = 'Drawing' | 'StyleDrawing' | 'PcbDesign' | 'PcbSymbol' | 'PcbFootprint';

/** Whether a drawing is a PCB design, symbol or footprint (docs/mercator_pcb_PRD.md D1, D6): some commands refuse it (F7). */
export const isPcbKind = (kind: DrawingKind | undefined): boolean => kind === 'PcbDesign' || kind === 'PcbSymbol' || kind === 'PcbFootprint';

export type { StyleLayerSettings };

/** Why a layer was not added (the same words the sidebar's Add layer uses). */
export type StyleLayerRefusal = 'empty' | 'invalid' | 'duplicate' | 'readOnly';

/** A row of the Styles panel: an item of the style drawing and its state (D23). `invalid` is the reason's translation key. */
export interface StyleRow {
  /** `group$name`. */
  readonly key: string;
  readonly name: string;
  readonly layer: string;
  readonly kind: StyleItemKind;
  readonly size: StyleSize;
  readonly display: StyleDisplay;
  readonly rotatable: boolean;
  readonly north: boolean;
  readonly hotspots: number;
  readonly snapPoints: number;
  readonly shapes: number;
  /** The reason's key (`styleItem.reason.<r>`), or null when the item is valid. */
  readonly invalid: string | null;
  /** The extent of the item's shapes and points, [minX, minY, maxX, maxY], or null when it has none. */
  readonly box: [number, number, number, number] | null;
}

/** What the page asks of a style drawing. */
export type StyleOp =
  /** The Styles panel's rows. */
  | { op: 'items' }
  /** "Add layer" (D5): the layer with its pairs, as one command. */
  | { op: 'addLayer'; name: string; settings: StyleLayerSettings }
  /** The layer's settings changed later (D5): one command. */
  | { op: 'setSettings'; layer: string; settings: StyleLayerSettings }
  /** A `.lin` or `.pat` file's text: each definition becomes an item, all of them as one command (M14). */
  | { op: 'importFile'; format: 'lin' | 'pat'; text: string }
  /** Pythagoras' `PYTHAGOR.LIB` (D48, M17): its symbols, line styles and patterns become items, as one command. */
  | { op: 'importFile'; format: 'lib'; bytes: Uint8Array }
  /** The text of a `.lin` or `.pat` file of the drawing's valid items (M14). */
  | { op: 'exportFile'; format: 'lin' | 'pat' };

/** What the worker answers. */
export type StyleResult =
  | { op: 'items'; name: string; rows: StyleRow[] }
  | { op: 'addLayer'; refused: StyleLayerRefusal | null }
  | { op: 'setSettings'; ok: boolean }
  | { op: 'importFile'; added: number; unreadable: number; refused: number; dropped: number }
  | { op: 'exportFile'; format: 'lin' | 'pat'; text: string; count: number };
