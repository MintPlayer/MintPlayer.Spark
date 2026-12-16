// What the plot library takes and gives (annotation PRD D13 to D16, D22, D23).

import type { BlockRecord, CadDocument, Entity, Layout, PdfUnderlay, RasterImage } from '@mintplayer/mercator-cad';
import type { ImageInput } from '@mintplayer/mercator-pdf';
import type { DrawContext, DrawOptions } from '@mintplayer/mercator-render';
import type { FontSet, ReplacedFont } from '@mintplayer/mercator-text';
import type { PenTable } from './pen-table';

/**
 * Where a plot reads its drawing from. A drawing is only partly in memory (Mercator PRD D32, D33), so the entities of a block
 * come as a stream, in drawing order, one at a time; the tables and the block records are at hand in `document`.
 */
export interface PlotSource {
  /** The tables, layers, block records and layouts. The entities of its block records need not be loaded. */
  readonly document: CadDocument;
  /**
   * The entities of a block record (model space, a layout, a block definition) in the order they are drawn (SORTENTSTABLE's, see
   * {@link orderedEntities}). A plot reads a block's stream once per sheet, and a paper space's twice when its viewports come
   * first. Stop when `signal` aborts. With a `window` (minX, minY, maxX, maxY of the block's own coordinates, what a view shows) a source may leave out entities that
   * lie outside it, but the ones it gives are in the same order; a source that does not know where its entities lie gives them all.
   */
  entities(block: BlockRecord, signal?: AbortSignal, window?: readonly [number, number, number, number]): AsyncIterable<Entity>;
  /** The drawing's scale `1:n` (annotation PRD D29): what its print-size things (weights, dashes) are drawn at. Default 500. */
  readonly drawingScale?: number;
  /**
   * The opacity (0 to 1) an entity of this source is drawn at, or undefined for as drawn: an animation frame fades shapes (D14). The
   * entity is the one `entities` gave. Applied by the PNG and pixel plots; a source without it draws everything as before.
   */
  opacityOf?(entity: Entity): number | undefined;
  /** The file of a raster image, as the PDF writer takes it; null when it is not there (a plot says so). */
  image?(entity: RasterImage): Promise<ImageInput | null>;
  /** The PDF file behind an underlay; null when it is not there. */
  underlayFile?(entity: PdfUnderlay): Promise<{ bytes: Uint8Array; password?: string } | null>;
}

/** The progress of a plot: a phase and 0 to 1 over the whole plot. */
export interface PlotProgress {
  phase: 'fonts' | 'images' | 'viewports' | 'paper' | 'model' | 'writing';
  /** 0 to 1 over the whole plot (every sheet of a file). */
  fraction: number;
  /** The sheet being drawn, and how many there are. */
  sheet: number;
  sheets: number;
}

/** Where to take a model-space plot from. */
export type ModelArea =
  | { kind: 'extents' }
  | { kind: 'window'; box: readonly [number, number, number, number] };

/** How a model-space plot is scaled onto its page. */
export type ModelScale = { kind: 'fit' } | { kind: 'ratio'; mmPerUnit: number };

/** A picture as pixels, 8 bits per channel, rows from the top, alpha last (what a decoder gives for a JPEG or a PNG the plot cannot read itself). */
export interface DecodedPixels {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export interface PlotOptions {
  /**
   * Decodes a picture the plot cannot decode itself (a JPEG, an interlaced PNG), so that brightness, contrast and a see-through colour
   * can be applied and the result written again without loss. The app's worker gives one. Without it such a picture goes in unchanged
   * and the plot notes `image-adjust-skipped`.
   */
  pixels?: (input: import('@mintplayer/mercator-pdf').ImageInput) => Promise<DecodedPixels | null>;
  /** The fonts the texts are laid out in (a `FontSet.replaced` list ends in the notes). */
  fonts?: FontSet;
  /** The text engine of the drawing code, with the same fonts. */
  draw?: DrawOptions;
  /** A pen table: none plots with the colours and weights of the screen (D15). */
  pens?: PenTable | null;
  /** Lineweights as the drawing has them (default), or every line as thin as the pen draws (AutoCAD's "plot object lineweights" off). */
  lineweights?: boolean;
  /** The weight of a line whose weight is 0, in mm. Default 0.05. */
  hairlineMm?: number;
  signal?: AbortSignal;
  onProgress?(progress: PlotProgress): void;
  /** Called every so many entities: give the browser a turn. Default: a macrotask, so a page keeps painting. */
  yieldToOthers?(): Promise<void>;
  /** An entity the plot must not draw (a mark the app draws on the screen only, D23). */
  skip?(entity: Entity): boolean;
  /** Document information of a PDF. The author stays empty unless given; the date is never read from the clock. */
  title?: string;
  author?: string;
  subject?: string;
  creationDate?: Date;
  /** The page is the layout as the screen shows it, upright, whatever the plot rotation says (default false: the paper as it comes out). */
  uprightPages?: boolean;
  /** Hatch patterns as their real lines (default false: a tiling pattern, one small object). */
  hatchAsLines?: boolean;
  /** What lies behind the drawing in an SVG or PNG: `white` paper (default, as a print) or nothing at all (icons, cursors). A PDF is always white. */
  background?: 'white' | 'transparent';
  /** SVG only: each entity's output in its own `<g data-handle="…">`, the handle in hex, so a shape can be animated. Default false. */
  entityGroups?: boolean;
}

/** What a plot leaves out or could not do, as data: the app words it (annotation PRD D12, D21, D23). */
export interface PlotNotes {
  /** Fonts the drawing asked for and others stood in (D2). */
  replacedFonts: ReplacedFont[];
  /** Fonts whose licence forbids embedding: their texts are outlines. */
  fontsNotEmbedded: string[];
  /** Images and underlays whose file is not there: their frame is drawn, or nothing. */
  missingImages: string[];
  missingUnderlays: string[];
  /** External references whose file is not there (D21): block names. */
  missingReferences: string[];
  /** Views whose scale is not a number a view has (viewHeight 0 or less): they are not drawn. */
  viewsWithoutScale: { layout: string; index: number }[];
  /** What a plot never shows, counted: entities on layers that do not plot, invisible entities, views off. */
  skipped: { notPlotted: number; invisible: number; viewportsOff: number; viewportFrames: number };
  /** Things this plot cannot do, by a short code: `named-plot-styles`, `underlay-in-svg`, `gradients`, `brightness`. */
  unsupported: string[];
}

export function emptyNotes(): PlotNotes {
  return {
    replacedFonts: [],
    fontsNotEmbedded: [],
    missingImages: [],
    missingUnderlays: [],
    missingReferences: [],
    viewsWithoutScale: [],
    skipped: { notPlotted: 0, invisible: 0, viewportsOff: 0, viewportFrames: 0 },
    unsupported: [],
  };
}

/** What every plot returns besides its file. */
export interface PlotResult<T> {
  output: T;
  notes: PlotNotes;
  /** How many primitives the sheets sent, for the numbers of a run. */
  stats: { entities: number; paths: number; glyphs: number };
}

export type { DrawContext, Layout };
