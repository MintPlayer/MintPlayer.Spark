import type {
  Association,
  AnnotContext,
  BoundaryLine,
  CoordinateRow,
  CoordinateTableOptions,
  DimensionData,
  DimStyle,
  LabelOptions,
  LeaderInput,
  LeaderStyle,
  LegendItem,
  MultiLeaderInput,
  NorthArrowOptions,
  ScaleBarOptions,
  ShapeLookup,
} from '@mintplayer/mercator-annotate';
import type { Vec2 } from '@mintplayer/mercator-core';
import type { SheetViewFacts } from './annotation-space';
import type { SelectedEntity } from './selection';

// What the dimension, leader, label and table commands ask the worker to do (annotation PRD D4 to D8, D23, D28), as
// `Modification`'s `annotate` kind. The commands only ask; the plans in `dimension-plans.ts`, `leader-plans.ts` and
// `table-plans.ts` are pure functions over plain data that the worker calls with what it read from the records. The worker
// applies each op as one undoable command, so one undo takes back a dimension together with the ones that followed a shape.

/** What the page gives the commands about annotation: previews, styles and the shapes a reference can name. None without a page. */
export interface AnnotationHost {
  /** The text engine and styles the builder needs; null while fonts are not loaded (a preview then shows lines only). */
  context(): AnnotContext | null;
  /** The drawing's dimension styles, the current one's name, and how many dimensions use each (null where it cannot tell). */
  dimStyles(): readonly DimStyleInfo[];
  currentDimStyle(): string | null;
  /** Geometry of the shapes that references name, for resolving a pick and for previews. */
  shapes: ShapeLookup;
  /** The drawing's unit in metres (1 for a drawing in metres); the paper sizes are in mm. */
  unitsPerMetre?(): number;
  /** The current leader style's values (D1: sizes in mm on paper); defaults without it. */
  leaderStyle?(): Partial<LeaderStyle> | null;
  /** The drawing's multileader styles with their values in drawing units, and the current one's name (annotation PRD D29, M12). */
  leaderStyles?(): readonly LeaderStyleInfo[];
  currentLeaderStyle?(): string | null;
  /** The definition of a dimension of the drawing, for BASELINE, CONTINUE and the changes; null for an entity that is none. */
  dimension?(entity: SelectedEntity): DimensionDraft | null;
  /** The style a dimension has now (its name and values) and its own overrides; null for an entity that is none. */
  dimensionStyleOf?(entity: SelectedEntity): { readonly name: string; readonly style: DimStyle; readonly overrides: Partial<DimStyle> } | null;
  /** The dimension made last in this drawing, which BASELINE and CONTINUE go on from; null when there is none. */
  lastDimension?(): { readonly entity: SelectedEntity; readonly draft: DimensionDraft } | null;
  /** The options the labels of a line were made with (xdata `labelOptions`); null where it kept none. */
  labelOptions?(entity: SelectedEntity): (LabelOptions & { readonly lengths?: boolean }) | null;
  /** The boundary a polyline, parcel or line is, as its vertices; null for an entity that is none (labels, QDIM). */
  boundary?(entity: SelectedEntity): BoundaryLine | null;
  /** The points of the drawing with their numbers, names and heights, for the table of coordinates. */
  points?(entities: readonly SelectedEntity[]): readonly CoordinateRow[];
  /** What the drawing uses, for a legend (symbols, line styles, hatch patterns, each with its name). */
  legendItems?(): readonly LegendItem[];
  /** The views of the active sheet (its handle, scale n of 1:n, turn of north, frame): what a north arrow or a scale bar can belong to. None in model space. */
  views?(): readonly SheetViewFacts[];
}

/** One multileader style as the commands and the dialog see it. */
export interface LeaderStyleInfo {
  readonly name: string;
  /** Its values in drawing units. */
  readonly style: Partial<LeaderStyle>;
  readonly uses: number | null;
}

/** One dimension style as the commands and the dialog see it. */
export interface DimStyleInfo {
  readonly name: string;
  readonly style: DimStyle;
  readonly uses: number | null;
}

/** A dimension as the commands draw it: the definition without its style and without what only the worker can hold. */
export type DimensionDraft = Omit<DimensionData, 'style' | 'styleOverrides' | 'resolveHandle' | 'storedBlock' | 'id'>;

/** One dimension to add: its definition, the style it takes (null: the current one) and the shapes it follows (D6). */
export interface NewDimension {
  readonly draft: DimensionDraft;
  readonly style: string | null;
  readonly association: Association | null;
}

/** What a user changes in one dimension. The worker applies it with `applyDimensionChange` and builds the block again (`rebuildDimension`). */
export type DimensionChange =
  /** Typed text; `<>` stands for the measured value; ' ' shows none. */
  | { readonly kind: 'text'; readonly text: string }
  /** Back to the measured value. */
  | { readonly kind: 'measured' }
  /** The text at a place of the user's own, with an optional turn (radians). */
  | { readonly kind: 'moveText'; readonly at: Vec2; readonly rotation?: number }
  /** The text back at the place the style gives it. */
  | { readonly kind: 'resetText' }
  /** The dimension line through another point (a linear or aligned dimension: its distance). */
  | { readonly kind: 'moveLine'; readonly at: Vec2 }
  /** A definition point moved: the first or second point, or the vertex of an angle. */
  | { readonly kind: 'movePoint'; readonly slot: DimensionPointSlot; readonly at: Vec2 }
  | { readonly kind: 'flipArrows'; readonly which: 1 | 2 | 'both' }
  /** Another dimension style, by name. The overrides stay. */
  | { readonly kind: 'style'; readonly name: string }
  /** The dimension's own overrides of its style: merged into them, or all taken away with null. */
  | { readonly kind: 'overrides'; readonly overrides: Partial<DimStyle> | null };

export type DimensionPointSlot = 'firstPoint' | 'secondPoint' | 'angleVertex';

/** One change of the dimension styles. As `TextStyleOp`: one command for all the ops of a dialog. */
export type DimStyleOp =
  | { readonly op: 'create'; readonly name: string; readonly from: string | null; readonly changes: Partial<DimStyle> }
  | { readonly op: 'change'; readonly name: string; readonly changes: Partial<DimStyle> }
  | { readonly op: 'rename'; readonly name: string; readonly to: string }
  /** A style no dimension uses; the worker refuses one that is used by a dimension it cannot see. */
  | { readonly op: 'remove'; readonly name: string }
  | { readonly op: 'current'; readonly name: string };

/** A change of dimensions (the selected ones, where it says so). */
export type DimensionOp =
  | { readonly op: 'create'; readonly items: readonly NewDimension[] }
  | { readonly op: 'change'; readonly change: DimensionChange }
  /** The dimension stops following its shapes (DIMDISASSOCIATE). */
  | { readonly op: 'dissociate' }
  /** The one selected dimension follows these shapes (DIMREASSOCIATE); the dimension line and text stay as they are. */
  | { readonly op: 'associate'; readonly association: Association }
  /** D23: `settle` marks the typed numbers as meant; `measured` takes the measured value back; `unsettle` takes the mark away. */
  | { readonly op: 'typed'; readonly mode: 'settle' | 'unsettle' | 'measured' }
  /** D28: the dimensions are built again from their old blocks, as after a change; `onlyAssociated` for the ones that follow shapes. */
  | { readonly op: 'rebuild' }
  | { readonly op: 'styles'; readonly ops: readonly DimStyleOp[] };

/** A change of leaders (the selected ones, where it says so). */
export type LeaderOp =
  /** A text leader (LEADER, QLEADER). */
  | { readonly op: 'create'; readonly input: LeaderInput }
  /** A multileader (MLEADER). */
  | { readonly op: 'createMulti'; readonly input: MultiLeaderInput }
  | { readonly op: 'text'; readonly text: string }
  /** One more arrow on a multileader, from its content to a point. */
  | { readonly op: 'addArrow'; readonly to: Vec2 }
  /** The arrow nearest to a point goes. A multileader keeps one at least. */
  | { readonly op: 'removeArrow'; readonly near: Vec2 }
  | { readonly op: 'style'; readonly style: Partial<LeaderStyle> }
  /** The landing's length; the text moves with its end. */
  | { readonly op: 'landing'; readonly distance: number }
  /** The tip of one line moves to a point (a grip does the same in place). */
  | { readonly op: 'moveTip'; readonly line: number; readonly to: Vec2 }
  /** The text, with its landing, moves to a place. */
  | { readonly op: 'moveText'; readonly to: Vec2 }
  /** The multileader styles of the drawing (the leader style dialog): one command for all the ops of a dialog. */
  | { readonly op: 'styles'; readonly ops: readonly LeaderStyleOp[] };

/** One change of the multileader styles. Values are in drawing units. */
export type LeaderStyleOp =
  | { readonly op: 'create'; readonly name: string; readonly from: string | null; readonly values: Partial<LeaderStyle> }
  | { readonly op: 'change'; readonly name: string; readonly values: Partial<LeaderStyle> }
  | { readonly op: 'current'; readonly name: string };

/** Labels on a boundary (D7). `line` is the boundary as the worker reads it. */
export type LabelOp =
  /** Makes the labels of one line; the worker calls `planLabels` with the existing ones and applies the plan. */
  | { readonly op: 'make'; readonly line: BoundaryLine; readonly options: LabelOptions & { readonly lengths?: boolean } }
  /** Makes them again for lines that changed: those moved by hand stay where they are. */
  | { readonly op: 'refresh'; readonly lines: readonly { readonly line: BoundaryLine; readonly options: LabelOptions & { readonly lengths?: boolean } }[] }
  | { readonly op: 'remove'; readonly keys: readonly string[] };

/** Tables, legends, north arrows and scale bars (D8). Each is made again, in the place it has, by `refresh`. */
export type TableOp =
  | { readonly op: 'coordinates'; readonly rows: readonly CoordinateRow[]; readonly options: CoordinateTableOptions; readonly source: TableSource }
  | { readonly op: 'legend'; readonly items: readonly LegendItem[]; readonly at: Vec2; readonly id: string; readonly textHeightMm: number; readonly title: string }
  /** `followView` is the handle of the view of the sheet it belongs to, or null. The worker takes the scale and the turn from that view itself (sheets round). */
  | { readonly op: 'north'; readonly options: NorthArrowOptions; readonly followView: string | null }
  | { readonly op: 'scaleBar'; readonly options: ScaleBarOptions; readonly followView: string | null }
  /** The tables and legends given (all when none) are made again when their keys no longer match what the drawing holds. */
  | { readonly op: 'refresh'; readonly ids: readonly string[] };

/** Where a table's rows come from, so it can be made again (D8): picked points, or the corners of a boundary. */
export type TableSource =
  | { readonly kind: 'points'; readonly handles: readonly string[] }
  | { readonly kind: 'boundary'; readonly handle: string };

export type AnnotateOp =
  | { readonly kind: 'dimension'; readonly op: DimensionOp }
  | { readonly kind: 'leader'; readonly op: LeaderOp }
  | { readonly kind: 'label'; readonly op: LabelOp }
  | { readonly kind: 'table'; readonly op: TableOp };

/** The `Modification` the commands give the worker. */
export interface AnnotateChange {
  readonly kind: 'annotate';
  readonly annotate: AnnotateOp;
}
