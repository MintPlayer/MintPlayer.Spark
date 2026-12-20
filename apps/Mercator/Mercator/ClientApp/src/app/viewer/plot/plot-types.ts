import type { PlotNotes } from '@mintplayer/mercator-plot/settings';

// What the plot dialog, the page and the drawing's worker say to each other (annotation PRD D13 to D16, M7, M13). Nothing here knows
// Angular or the DOM, so the page and the worker share it. The worker reads the whole drawing itself (`worker/plot/`): the page sends
// only the choices, and the bytes of the pen table when one is chosen (a few kilobytes).

export type PlotFormat = 'pdf' | 'svg' | 'png';

/** Where a model-space plot is taken from: a window the user chose, everything the drawing holds, or what the screen shows now. */
export type ModelAreaChoice = 'window' | 'extents' | 'screen';

export type PlotColorMode = 'color' | 'grey' | 'black';

export type Box = readonly [minX: number, minY: number, maxX: number, maxY: number];

/** One paper layout of the drawing (a sheet), as its page setup says it. */
export interface PlotSheetInfo {
  /** The layout's name: what a job names a sheet by. */
  readonly name: string;
  readonly widthMm: number;
  readonly heightMm: number;
  /** The plot rotation, in quarter turns (0 to 3). */
  readonly rotation: number;
  /** The pen table the drawing names for this sheet (`Layout.styleSheet`), or null. */
  readonly penTableName: string | null;
}

/** What the worker knows of the drawing before a plot: its sheets, and what a model-space plot needs. */
export interface PlotDrawingInfo {
  readonly sheets: readonly PlotSheetInfo[];
  /** The drawing's units in a metre, for a scale given as 1:n. */
  readonly unitsPerMetre: number;
  /** The drawing's scale 1:n (annotation PRD D29), which a model plot draws its weights at. */
  readonly drawingScale: number;
}

/** One sheet of a job: a paper layout by its name, or model space on a page of its own. */
export type PlotJobSheet =
  | { readonly kind: 'layout'; readonly name: string }
  | {
      readonly kind: 'model';
      /** The layout a board of a PCB design stands in, by its block record (hex); absent for model space. */
      readonly owner?: string;
      /** `null` is the extents of everything the drawing holds. */
      readonly window: Box | null;
      /** `null` fits the area on the page; otherwise the scale 1:n, in the drawing's units. */
      readonly denominator: number | null;
      readonly widthMm: number;
      readonly heightMm: number;
      readonly marginMm: number;
    };

/** Everything a plot or a preview needs, besides the drawing itself. */
export interface PlotJob {
  readonly format: PlotFormat;
  readonly sheets: readonly PlotJobSheet[];
  /** A PNG's resolution. */
  readonly dpi: number;
  /** A CTB or STB file; null plots with the colours and weights of the screen (D15). */
  readonly penBytes: Uint8Array | null;
  readonly color: PlotColorMode;
  /** Lineweights as the drawing has them, or every line as thin as the pen draws. */
  readonly lineweights: boolean;
  /** The PDF's title, and the base of the names of the files. */
  readonly title: string;
}

/** A file the plot made: one PDF, or an SVG or PNG per sheet. */
export interface PlotFile {
  readonly name: string;
  readonly blob: Blob;
}

// ------------------------------------------------------------------------------------------------ page to worker

export type PlotRequest =
  /** Asks for the sheets of the open drawing. */
  | { type: 'plotOpen' }
  /** A small picture of sheet `index` of the job; an older preview that is still being made stops. */
  | { type: 'plotPreview'; id: number; job: PlotJob; index: number }
  | { type: 'plot'; id: number; job: PlotJob }
  | { type: 'plotCancel'; id: number };

// ------------------------------------------------------------------------------------------------ worker to page

export type PlotResponse =
  | { type: 'plotInfo'; info: PlotDrawingInfo }
  | { type: 'plotProgress'; id: number; fraction: number; phase: string; sheet: number; sheets: number }
  | { type: 'plotPreviewed'; id: number; picture: Blob; widthPx: number; heightPx: number; notes: PlotNotes }
  | { type: 'plotDone'; id: number; files: readonly PlotFile[]; notes: PlotNotes; entities: number }
  | { type: 'plotFailed'; id: number; cancelled: boolean; reason: PlotFailure; message: string };

/** Why a plot failed, so that the page words it: the PNG is too large, the sheet has no paper or nothing to draw, or the rest. */
export type PlotFailure = 'tooLarge' | 'noPaper' | 'noSheet' | 'penTable' | 'other';

export const PLOT_REQUEST_TYPES: ReadonlySet<string> = new Set(['plotOpen', 'plotPreview', 'plot', 'plotCancel']);

export const isPlotRequest = (message: { type: string }): message is PlotRequest => PLOT_REQUEST_TYPES.has(message.type);
