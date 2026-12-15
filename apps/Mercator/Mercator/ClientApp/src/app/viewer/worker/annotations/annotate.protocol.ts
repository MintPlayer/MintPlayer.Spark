import type { BoundaryLine, CoordinateRow, DimStyle, LabelOptions, LeaderStyle, LegendItem } from '@mintplayer/mercator-annotate';
import type { DimensionDraft, PlanData, SelectedEntity } from '@mintplayer/mercator-snap';
import type { TypedNumberRow } from '@mintplayer/mercator-snap';

// What the page and the worker say to each other about dimensions, leaders, labels and tables (annotation PRD D4 to D8, D23). The
// changes travel as `modify` requests (`kind: 'annotate'`); this is the rest: what the commands need to know before they ask, and
// what the worker tells without being asked.

/** What every command may ask without a selection: the dimension styles and the unit. The worker posts it when it changes. */
export interface AnnotateSnapshot {
  readonly dimStyles: readonly { readonly name: string; readonly style: DimStyle; /** The dimensions that use it. */ readonly uses?: number }[];
  readonly currentDimStyle: string | null;
  /** The multileader styles of the drawing with their values in drawing units, and the one new leaders take (annotation PRD D29, M12). */
  readonly leaderStyles: readonly { readonly name: string; readonly style: Partial<LeaderStyle> }[];
  readonly currentLeaderStyle: string | null;
  readonly unitsPerMetre: number;
  /** What the drawing uses, for a legend. */
  readonly legendItems: readonly LegendItem[];
  /** The dimension made last, which BASELINE and CONTINUE go on from; null for none. */
  readonly lastDimension: { readonly handle: string; readonly draft: DimensionDraft } | null;
}

/** What a selection is, for the commands that start from one (they ask synchronously; the page asks the worker when the selection is made). */
export interface AnnotateDescription {
  readonly dimensions: readonly { readonly handle: string; readonly draft: DimensionDraft; readonly styleName: string; readonly style: DimStyle; readonly overrides: Partial<DimStyle> }[];
  readonly boundaries: readonly { readonly handle: string; readonly line: BoundaryLine; readonly labelOptions: (LabelOptions & { readonly lengths?: boolean }) | null }[];
  /** The survey points among the shapes, as the table of coordinates takes them (annotation PRD D8): the point's handle with its row. */
  readonly points: readonly { readonly handle: string; readonly row: CoordinateRow }[];
  /** The leaders among them (a LEADER or a MULTILEADER), for the shape menu's entries. */
  readonly leaders: readonly string[];
}

export type AnnotateQuery =
  /** The shapes of a selection, as the commands start from them. */
  | { readonly kind: 'describe'; readonly handles: readonly string[] }
  /** The rows of the typed numbers' panel (D23) and the marks on the screen. */
  | { readonly kind: 'typedNumbers' }
  /** What the drawing uses, for a legend (symbols, line styles, hatch patterns): read when the legend command starts. */
  | { readonly kind: 'legend' }
  /** The check before plotting (D12): the data the worker read from the drawing. */
  | { readonly kind: 'plan'; readonly parcels: readonly string[]; readonly coordinateSystem: string | null }
  /** Where shapes are, by their handles: what a click on a finding of the check selects (the cell of each, so the page can select it). */
  | { readonly kind: 'locate'; readonly handles: readonly string[] };

export type AnnotateAnswer =
  | { readonly kind: 'locate'; readonly entities: readonly SelectedEntity[] }
  | { readonly kind: 'describe'; readonly description: AnnotateDescription }
  | { readonly kind: 'typedNumbers'; readonly rows: readonly TypedNumberRow[]; readonly marks: readonly { readonly id: string; readonly at: readonly [number, number] }[] }
  | { readonly kind: 'legend'; readonly items: readonly LegendItem[] }
  | { readonly kind: 'plan'; readonly data: PlanData };

/** The page asks (the answer has the same `seq`). */
export type AnnotateRequest = { readonly type: 'annotate'; readonly seq: number; readonly query: AnnotateQuery };

/** The worker tells: the snapshot after a change, an answer, and the notice that a dimension looks different now (once per drawing). */
export type AnnotateResponse =
  | { readonly type: 'annotateSnapshot'; readonly snapshot: AnnotateSnapshot }
  | { readonly type: 'annotateAnswer'; readonly seq: number; readonly answer: AnnotateAnswer }
  | { readonly type: 'annotateNotice'; readonly key: 'messageDimLooksDifferent' };
