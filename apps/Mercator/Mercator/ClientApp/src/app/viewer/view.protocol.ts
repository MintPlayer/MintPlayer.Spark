import type { SheetTemplate } from '@mintplayer/mercator-snap';
import type { ClipboardExtents, Draft, DrawingContent, ExportOptions, GroupInfo, HandleState, PointSource, SideView, SkippedShapes } from '@mintplayer/mercator-cad';
import type { SpaceContent } from '@mintplayer/mercator-drawing3d';
import type { LayerState, LayerStateMode, LayoutTab, NamedView, PointSymbol, RasterCell, RemoteSave, SaveBatch, Tile, ViewportView } from '@mintplayer/mercator-render';
import type {
  Grip,
  HiddenState,
  Modification,
  OrganiseChange,
  PackedSnaps,
  PlacedCorner,
  PlaneDraft,
  PlaneFill,
  PropertyChange,
  PropertyRow,
  QuickSelectQuery,
  SelectedEntity,
  SnappedPlace,
  KindRows,
  ShapeKind,
} from '@mintplayer/mercator-snap';

/** The handles a tab gives its new records, as the server says (multi-board PRD §8.2 item 6): `end` null when no other tab's range comes after. */
export interface HandleRange {
  readonly from: number;
  readonly end: number | null;
}

/**
 * The Properties panel's data (§5.38; #811, docs/mercator_style_editor_PRD.md D10): the selection's rows, how many
 * entities they are of, and the names the drawing's layers and linetypes offer. Since the panel took the Style dialog's
 * place it also has what the dialog's answer had: each kind's rows when the selection holds more than one (its tabs),
 * how many planes it holds, their Border rows and how many have none, and the drawing's `$PDMODE`.
 */
export interface PropertiesAnswer {
  readonly rows: PropertyRow[];
  readonly selected: number;
  readonly layers: string[];
  readonly linetypes: string[];
  readonly kinds?: KindRows;
  /** The selection's one kind, when it has one; null with none or several. */
  readonly kind: ShapeKind | null;
  readonly planes: number;
  readonly border: PropertyRow[];
  readonly borderless: number;
  readonly pointMode: number;
  /**
   * The corners of the one selected polyline, flat or 3D (leftovers PRD D30): where each is, its height (null: none) and whether a
   * point is linked to it. Null for any other selection.
   */
  readonly corners: PropertyCorner[] | null;
  /**
   * The job and record the one selected surveyed point was made from (docs/mercator_field_notes_PRD.md D42, D51): the page reads its field
   * data from the kept job. Null for any other selection, and for a point without the link.
   */
  readonly pointSource: PointSource | null;
  /** The simulation model of the selected parts of a design (simulation PRD D35); null for any other selection, and for parts whose models differ. */
  readonly simulation: PcbPartModel | null;
}

/** One corner of the Properties window's list. */
export interface PropertyCorner {
  readonly x: number;
  readonly y: number;
  readonly height: number | null;
  readonly linked: boolean;
}
import type { ImportIntoViewRequest, ImportPlacedResponse } from '../import/import-into.protocol';
import type { PcbPartModel, StatedContent, StatedDesign, StatedLink } from './annotate/annotation.protocol';
import type { PointReading } from './points/drawing-points';
import type { ImportPointsViewRequest, ImportPointsViewResponse } from './points/import-points.protocol';
import type { JobSwitchViewRequest, JobSwitchViewResponse } from './points/job-switch.protocol';
import type { PointLabelNames } from './points/point-label-names';
import type { PointRow } from './points/point-rows';
import type { FitViewRequest, FitViewResponse } from './fit/fit.protocol';
import type { ParcelsViewRequest, ParcelsViewResponse } from './parcels/parcels.protocol';
import type { SurveyCodesViewRequest, SurveyCodesViewResponse } from './points/survey-codes.protocol';
import type { Report } from '@mintplayer/mercator-survey';
import type { TextOp } from './worker/text-ops';
import type { UcsAckResponse, UcsRequest, UcsStateResponse } from './worker/ucs-protocol';
import type { AnimateEdit, AnimationAckResponse, AnimationFrameResponse, AnimationRequest, AnimationStateResponse } from './animation/animation.protocol';
import type { AtlasUpdate } from './fonts/atlas-pages';
import type { AnnotationRequest, AnnotationResponse } from './annotate/annotation.protocol';
import type { AnnotateRequest, AnnotateResponse } from './worker/annotations/annotate.protocol';
import type { PlotRequest, PlotResponse } from './plot/plot-types';
import type { ImageExportRequest, ImageExportResponse } from './images/image-export-types';
import type { StyleUses } from './styles/style-uses';
import type { StylesRequest, StylesResponse } from './styles/styles-protocol';
import type { PicturesResponse } from './pictures/picture-types';
import type { SheetInfo, ViewEdit } from './sheets/sheet-info';

import type { DrawingKind, StyleOp, StyleResult } from './style-protocol';

// The viewer's worker and its page (D33, PRD §5.17, S17). The worker fetches the drawing's index, its cells and its
// rasters, keeps them in the cache, and draws the cells into scenes; the page plans each view, holds what it shows
// within its budgets, and asks for what it lacks.

/** The OPFS directory of the viewer's cache (§5.17); a change of account empties it (§5.26). */
export const VIEW_CACHE_DIRECTORY = 'mercator-view';

/** `GET /api/mercator/drawings/{key}`: the content, the cells' index and the rasters' index. */
export interface DrawingIndex extends DrawingContent {
  key: string;
  name: string;
  /** The drawing's horizontal CRS, an EPSG code (D6), and its vertical datum or null. */
  crs: string;
  verticalDatum: string | null;
  version: number;
  generation: string;
  complete: boolean;
  /** Styles PRD D23: the drawing's kind; and D46: the starter is read-only, with the DXF source the client converts. */
  kind?: DrawingKind;
  readOnly?: boolean;
  source?: string;
  sourceVersion?: string;
  /** What the server knows of the drawing without reading it: its links, the source by its key, and a PCB design's boards (multi-board PRD D27). */
  links?: StatedLink[];
  design?: StatedDesign | null;
  cells: { cell: string; entities: number; primitives: number; records: number; bytes: number; gzipBytes: number; version: number; box: [number, number, number, number] | null }[];
  rasters: { raster: string; count: number; type: string; version: number }[];
}

/**
 * A layout's tab and its index (§5.23). Its cells are numbered from `firstCell` in the worker's list, after the layouts
 * before it; its rasters are `cellKey`s, and the worker names them `${owner}/${cellKey}`.
 */
export interface OpenedLayout extends LayoutTab {
  firstCell: number;
  cells: RasterCell[];
  rasters: string[];
  /** Its named views: model space's for the model tab, paper space's for the others (§5.22, §5.23). */
  views: NamedView[];
}

/** Where a paste puts the copy (D10): 'offset' moves it by the request's offset, 'original' keeps its coordinates. */
export type ClipboardPasteMode = 'offset' | 'original';

export type ViewRequest =
  // `local` (styles PRD D46): the OPFS directory of a converted import the worker serves instead of the server (the starter).
  | { type: 'open'; key: string; cache: boolean; local?: string }
  // Styles PRD D5, D23, M3, M14: a style drawing's items, its layers and its .lin/.pat files (style-protocol.ts).
  | { type: 'styles'; seq: number; op: StyleOp }
  /** What the views lack, nearest first: the cells by their number in the worker's list, the rasters by `owner/cellKey`. */
  | { type: 'want'; cells: number[]; rasters: string[] }
  /** A layout's viewports, from all of its cells (§5.23). */
  | { type: 'viewports'; owner: string }
  // Annotation PRD D9, D2 (M5): a sheet's paper and views; a view edited by hand (one command); the vector texts of large-letter tiles.
  | { type: 'sheetInfo'; owner: string }
  | { type: 'viewEdit'; owner: string; name: string; handle: string; edit: ViewEdit }
  | { type: 'textTwins'; seq: number; cells: number[]; tiles: string[] }
  /** Annotation PRD D22: cells drawn again with a view's correction factor for texts and line weights. */
  | { type: 'correctedCells'; correction: number; cells: number[] }
  /** The object snaps of cells the view draws as vectors, while a measuring tool is armed (§5.24). */
  | { type: 'snaps'; cells: number[] }
  /** 3D views PRD D24: cells in space, and what a layout's edit layer holds; the answer to both is `space`. */
  | { type: 'space'; seq: number; cells: number[] }
  | { type: 'spaceEdits'; seq: number; owner: string }
  /**
   * A drawing tool's entities, added to a layout's block record (`owner`) as one undoable command (§5.33). `links` are
   * the points the tool snapped to a vertex in linked mode: a new vertex there shares a node (§5.42). `current` is the
   * user's current style, which the new entities take (#761 §4.4). `corners` are the places the command was given, each with
   * its height (docs/mercator_leftovers_PRD.md D28, D29), and a link has the height that was chosen where it snapped.
   */
  // Styles PRD D39: `texts` are TEXT's and MTEXT's ops, made into entities with the current text style; `scale` is the drawing's 1:n.
  // `pointLabels`: what the layers of the survey points' labels are called when the drawing has none yet (surveying PRD D7).
  | { type: 'draw'; owner: string; name: string; drafts: Draft[]; texts?: TextOp[]; scale?: number; links?: SnappedPlace[]; corners?: PlacedCorner[]; current?: PropertyChange[]; pointLabels: PointLabelNames }
  /** Reads the drawing's survey points ahead of the first one drawn, which needs the next number (surveying PRD D3). */
  | { type: 'readPoints' }
  /** Whether the page shows the survey points: while it does, it is told every one, and each change (surveying PRD D4). */
  | { type: 'watchPoints'; on: boolean }
  /** The survey points with a number (surveying PRD D6): reads the drawing's points first when that was not done. */
  | { type: 'findPoints'; seq: number; number: string }
  /** The survey points read from a source (docs/mercator_field_notes_PRD.md D42), for the job's report (D52); answered as `findPoints` is. */
  | { type: 'sourcePoints'; seq: number; source: string }
  /**
   * A report as a PDF (the job's report, docs/mercator_field_notes_PRD.md D52), written here, where the plot's PDF writer is: `pageOf` is the
   * text of a page's number, `{0}` the page and `{1}` how many. Answered by `reportPdfWritten`.
   */
  | { type: 'reportPdf'; seq: number; report: Report; pageOf: string }
  /** How many survey points of a sketch carry a mark that says to look at them (survey upload PRD D11): reads the drawing's points first. */
  | { type: 'countDoubts'; owner: string }
  /** Every cell's pictures and pages, for the image manager's counts over the whole drawing (annotation PRD D17); answered by `pictures` messages. */
  | { type: 'scanPictures' }
  /** The heights of the survey points at these places of a layout, for the distance on the ground (surveying PRD D28). */
  | { type: 'heightsAt'; seq: number; owner: string; places: readonly (readonly [number, number])[] }
  // Surveying PRD D8, D12: the import of survey points.
  | ImportPointsViewRequest
  | JobSwitchViewRequest
  | SurveyCodesViewRequest
  // Surveying PRD D21, D31: fitting onto points, and paste special.
  | FitViewRequest
  // Annotation PRD M2, M6: the questions of the blocks, attributes and text styles dialogs.
  | AnnotationRequest
  // Annotation PRD D4 to D8, D23 (M4, M10, M11, M14): the questions of the dimension, leader, label and table commands, and of the typed numbers' panel.
  | AnnotateRequest
  | PlotRequest
  // The image export (#850 M8): clips, previews and exports of the image zones.
  | ImageExportRequest
  // Surveying PRD D23, D24: the parcels form.
  | ParcelsViewRequest
  // Styles PRD D37: the coordinate systems; D45: import into the open drawing.
  | UcsRequest
  // D17, S9 (image and icon export PRD, M7): the clips, the keys and the editor's frame.
  | AnimationRequest
  | ImportIntoViewRequest
  /**
   * A modify command's change to selected entities, as one undoable command (§5.37): each by its handle and the cell
   * its snaps came from (null for the edit layer's).
   */
  // Styles PRD D21, D25: `styles` are the linetypes and library items the change needs the drawing to gain, in the same command.
  // `current`: the user's current style, which a change that adds a shape (Insert symbol, Hotspot, Snap point) gives it, as `draw` does.
  | { type: 'modify'; owner: string; name: string; entities: SelectedEntity[]; change: Exclude<Modification, OrganiseChange>; styles?: StyleUses; current?: PropertyChange[]; pointLabels: PointLabelNames; animate?: AnimateEdit }
  // Styles PRD D25, D29: the drawing's scale, update from library, which copies are stale.
  | StylesRequest
  /** The grips of the selected entities, by their handles (§5.38); the worker answers with none past 100 entities. */
  | { type: 'grips'; seq: number; entities: SelectedEntity[] }
  /**
   * The properties panel's rows for the selected entities, or with none the current ones (§5.38): the user's current
   * style (`current`, #761 §4.4) over the drawing's header.
   */
  | { type: 'properties'; seq: number; entities: SelectedEntity[]; current?: PropertyChange[] }
  /** One entity's style, to copy (§5.54). */
  | { type: 'styleOf'; seq: number; entity: SelectedEntity }
  /**
   * Quick select (§5.38): the entities of the cells the page draws as vectors (and of the layout `owner`'s edit layer)
   * that answer `query`, leaving out the layers the page hides.
   */
  | { type: 'quickSelect'; seq: number; owner: string; cells: number[]; hidden: string[]; query: QuickSelectQuery }
  /**
   * An organising command (§5.41): draw order, groups, hide and isolate. `cells` are the cells the page holds as vectors
   * (their numbers in the worker's list): the cells that are drawn again after a hide, and where TEXTTOFRONT looks.
   */
  | { type: 'organise'; owner: string; name: string; entities: SelectedEntity[]; change: OrganiseChange; cells: number[] }
  /** The LINK toggle (§5.42): the mode is stored in the drawing, by an undoable command of the head. */
  | { type: 'linkMode'; name: string; linked: boolean }
  /**
   * A layer added to the drawing (the properties sidebar's Layer field): an undoable, saved command of the head, as the
   * LINK toggle is. Answered by `layerAdded` with the same `seq`.
   */
  | { type: 'addLayer'; seq: number; name: string; command: string }
  /** Styles PRD D33: a plane, the associative hatch of a boundary the page found, in the fill style `fill` at `1:printScale`. */
  | { type: 'plane'; owner: string; name: string; draft: PlaneDraft; fill: PlaneFill; printScale: number; current?: PropertyChange[]; styles?: StyleUses }
  /** Styles PRD D43: a layer's state (the layer by its name) as an undoable, saved command of the head. */
  | { type: 'layerMode'; name: string; layer: string; mode: LayerStateMode }
  /**
   * The linked vertices of the cells the page holds as vectors (their numbers in the worker's list) and of the layout
   * `owner`'s edit layer, which the overlay marks while a command or grips are active (§5.42).
   */
  | { type: 'linkMarks'; seq: number; owner: string; cells: number[] }
  /** Styles PRD D42: the comment of one shape, for the tooltip on hover. */
  | { type: 'commentOf'; seq: number; entity: SelectedEntity }
  /**
   * The shape clipboard's copy (docs/mercator_shortcuts_PRD.md D29-D34): the worker reads the entities' records and the head
   * rows they name, writes the payload to IndexedDB itself and answers `shapesCopied` with the metadata only. With `cut` it
   * also erases them in the same command (one undo). `base` is the point a paste at a point hangs them by.
   */
  | { type: 'copyShapes'; seq: number; id: string; name: string; entities: SelectedEntity[]; cut?: boolean; base?: [number, number]; seen?: 'space' | SideView }
  /**
   * The shape clipboard's paste into the layout `owner`: `offset` is added to every shape in mode 'offset' (the page
   * decides it, D10), 'original' pastes at the source's coordinates. At a point it is `pasteSpecial` with a plan that changes
   * nothing. Answered by `edited` and `shapesPasted`.
   */
  | { type: 'pasteShapes'; seq: number; owner: string; name: string; mode: ClipboardPasteMode; offset: [number, number]; /** The files of the copy's pictures in this drawing, by their id in the drawing it came from (copied by the page). */ files?: Record<string, string> }
  /** Copy and paste in one command, without touching IndexedDB (DUPLICATE). Answered like `pasteShapes`. */
  | { type: 'duplicateShapes'; seq: number; owner: string; name: string; entities: SelectedEntity[]; offset: [number, number] }
  /** Undoes the last command, or does the last one undone again (D12). */
  | { type: 'undo' }
  | { type: 'redo' }
  /** The next save's batch, if one waits and none is on its way (§5.36). */
  | { type: 'save' }
  /**
   * The save on its way went through, giving the content `version`; or it failed, and its edits wait again. Saved, the
   * worker draws the rasters over it again and uploads them with `token`, the antiforgery token it can't read (§5.36).
   */
  | { type: 'saved'; version: number; token: string | null }
  | { type: 'saveFailed' }
  /**
   * Parts of the drawing this tab edits from now on, and parts it no longer does (docs/mercator_multi_board_PRD.md §8.2). With a new part comes the
   * content's version: whoever had it before may have saved what this tab has not seen yet. `handles` are the tab's own from now on.
   */
  | { type: 'parts'; held: string[]; lost: string[]; version?: number | null; handles?: HandleRange }
  /** The answer to `borrow`: the parts the tab has for the command that waits, or none. */
  | { type: 'borrowed'; held: string[]; version?: number | null; handles?: HandleRange }
  /** Another tab's save, from the live channel: applied to the edit layer, outside the history (§5.36). */
  | { type: 'remote'; save: RemoteSave }
  /**
   * Another tab stored a raster (§5.45), its images of `imageType`: a raster this tab shows at an older version is
   * fetched again, and one it has none of is taken up.
   */
  | { type: 'rasterStored'; name: string; version: number; imageType: string }
  /**
   * Exports the saved drawing as a DWG or DXF (§5.43). With a `handle` (the file the page's save picker made) the worker
   * writes the file as it goes; without one it answers with the whole file as a Blob.
   */
  | { type: 'export'; options: ExportOptions; handle: FileSystemFileHandle | null }
  /** Stops the export that is running; its file is closed with what was written. */
  | { type: 'exportCancel' }
  /** Writes the saved drawing into an OPFS directory, for a conversion to another coordinate system (surveying PRD D26). */
  | { type: 'store'; directory: string };

/** A grip, and the entity it belongs to (§5.38). */
export interface GripPoint extends Grip {
  handle: string;
  /** The height of the corner it is of (docs/mercator_leftovers_PRD.md D30), null for none; absent for a grip that is no corner. */
  height?: number | null;
}

/** What the history would undo and redo next, by the commands' names; null when nothing (D12). */
export interface EditHistoryState {
  undo: string | null;
  redo: string | null;
}

/** What opening took, in milliseconds. */
export interface ViewOpenStats {
  indexMs: number;
  indexBytes: number;
  headMs: number;
  blockCells: number;
  blockMs: number;
  cacheMs: number;
  cacheBytes: number;
}

/** One batch of cells drawn: how many, from where, and what each step took. */
export interface ViewBatchStats {
  cells: number;
  primitives: number;
  cached: number;
  fetchMs: number;
  parseMs: number;
  /** The scenes, in all; then its parts: opening the head, loading the blocks and the cells, drawing. */
  sceneMs: number;
  openMs: number;
  blocksMs: number;
  cellsMs: number;
  drawMs: number;
}

export type ViewResponse =
  | { type: 'progress'; label: string; done: number; total: number }
  | {
      type: 'opened';
      name: string;
      /** The content's version, which the live channel goes on from, and the tab's handles. */
      version: number;
      handles: HandleState;
      /** The drawing's CRS, for the coordinate readout (§5.25). */
      crs: string;
      generation: string;
      /** The layouts' tabs, model space first (§5.23). */
      layouts: OpenedLayout[];
      linetypes: Float32Array;
      /** The drawing's layers as it has them, by the index primitives and raster pixels carry (§5.21). */
      layers: LayerState[];
      /** The drawing's `$PDMODE` symbol, as its rasters were drawn with. */
      pointSymbol: PointSymbol;
      /** The drawing's groups (§5.41). */
      groups: GroupInfo[];
      /** The LINK mode the drawing stores (§5.42); null when it stores none, and the user's default applies. */
      linkMode: boolean | null;
      /** Styles PRD D23: a style drawing has the Styles panel and the Hotspot and Snap point commands. */
      kind: DrawingKind;
      /** Whether its schematic and its boards are parts that tabs edit apart (multi-board PRD §8.2). */
      parted: boolean;
      /** The design whose boards it was made for and does not show yet, by its key (multi-board PRD D29), with those boards; null for any other drawing. */
      boardsWaiting: { readonly design: string; readonly boards: readonly number[] } | null;
      capPx: number;
      stats: ViewOpenStats;
    }
  // Styles PRD D5, D23, M3, M14: the answer to a `styles` request (style-protocol.ts).
  | { type: 'styles'; seq: number; result: StyleResult }
  // Annotation PRD D2: the atlas in pages; only the pages that changed.
  | ({ type: 'atlas' } & AtlasUpdate)
  | { type: 'cells'; cells: { cell: number; tiles: Tile[] }[]; stats: ViewBatchStats }
  /** A raster's images, by `owner/cellKey`: its colours, and its layer ids (§5.21). */
  | { type: 'raster'; key: string; image: ImageBitmap; layer: ImageBitmap; cached: boolean; ms: number }
  /** A layout's viewports that show model space (§5.23). */
  | { type: 'viewports'; owner: string; viewports: ViewportView[] }
  | { type: 'sheetInfo'; owner: string; info: SheetInfo }
  | { type: 'textTwins'; seq: number; tiles: Tile[] }
  | { type: 'correctedCells'; correction: number; cells: { cell: number; tiles: Tile[] }[] }
  /** Cells' object snaps, packed in doubles (§5.24), and what drawing them took. */
  | { type: 'snaps'; cells: { cell: number; snaps: PackedSnaps }[]; ms: number }
  /** One for each cell, in the order asked; one for an edit layer. */
  | { type: 'space'; seq: number; contents: readonly SpaceContent[]; error: string | null }
  /**
   * After a command, an undo or a redo (§5.33): the edit layer of each layout it changed (its tiles, drawn over the
   * layout's cells and rasters, and its snaps), the cells it changed drawn again without what the edit layer stands for
   * (§5.37), what the history holds now, and what the edit took.
   */
  | {
      type: 'edited';
      layers: { owner: string; tiles: Tile[]; snaps: PackedSnaps }[];
      cells: { cell: number; tiles: Tile[]; snaps: PackedSnaps }[];
      /** Every cell that the edit changed, for who shows the drawing in space: the plan may show a raster where it has none of them. Null: any of them, as a block's definition changed. */
      touched: number[] | null;
      /** The type names of entities a transform has no rules for, left as they were (§5.37, M5b). */
      refused: string[];
      /** What the kernel tools said (§5.37, M5c): message keys for the command line, in order. */
      said: string[];
      history: EditHistoryState;
      /** How many steps an undo can go back (`EditHistory.depth`): the page's undo ledger tells a real step from a refused edit by it (#850). */
      depth: number;
      unsaved: boolean;
      ms: number;
    }
  /** The grips asked for by `seq` (§5.38). */
  | { type: 'grips'; seq: number; grips: GripPoint[] }
  /** The panel's rows (§5.38) and what goes with them (`PropertiesAnswer`). */
  | ({ type: 'properties'; seq: number } & PropertiesAnswer)
  /** An entity's style as changes, and its type; null and none when it is gone (§5.54). */
  | { type: 'styleOf'; seq: number; name: string | null; changes: PropertyChange[] }
  /** The entities a quick select found (§5.38). */
  | { type: 'quickSelected'; seq: number; entities: SelectedEntity[] }
  /** The drawing's groups after a command, an undo or a redo changed them (§5.41). */
  | { type: 'groups'; groups: GroupInfo[] }
  /** The LINK mode the drawing stores after a command, an undo or a redo changed it; null when it stores none (§5.42). */
  | { type: 'linkMode'; linked: boolean | null }
  /** What changed in the survey points since the last time; `reading` while there are more to come (surveying PRD D4). */
  | { type: 'points'; put: PointRow[]; removed: readonly string[]; reading: PointReading | null; failed: boolean }
  | { type: 'pointsFound'; seq: number; points: PointRow[] }
  /** The answer to `reportPdf`: the file, or why there is none. */
  | { type: 'reportPdfWritten'; seq: number; pdf: Blob | null; failed: string | null }
  /** The answer to `countDoubts`. */
  | { type: 'doubtsCounted'; owner: string; count: number }
  /** A height per place asked for, in drawing units; null where no survey point with a height stands. */
  | { type: 'heightsFound'; seq: number; heights: (number | null)[] }
  | ImportPointsViewResponse
  | JobSwitchViewResponse
  | SurveyCodesViewResponse
  | FitViewResponse
  | AnnotationResponse
  | AnnotateResponse
  | PlotResponse
  | ImageExportResponse
  /** The layout tabs changed (annotation PRD D9): a sheet was made, copied, renamed, moved or deleted, by a command, an undo or a redo. */
  | { type: 'layouts'; tabs: LayoutTab[] }
  /** A sheet kept as a template (D24), for the page to put in the style library. */
  | { type: 'sheetTemplate'; template: SheetTemplate }
  | ParcelsViewResponse
  /** The answer to an `addLayer`: why the name was refused, or null when the layer was added. */
  | { type: 'layerAdded'; seq: number; refused: 'empty' | 'invalid' | 'duplicate' | null }
  /** A copy or cut done (D29): the payload is in IndexedDB; this is only its metadata. `skipped` are the shapes left out (D32). */
  | { type: 'shapesCopied'; seq: number; id: string; count: number; skipped: SkippedShapes[]; extents: ClipboardExtents | null; crs: string; cut: boolean; seen: 'space' | 'side' | null }
  /**
   * A paste or duplicate done, after its `edited`: the pasted shapes (which become the selection), and what was left out.
   * `refused` is 'crs' when the copy came from a drawing in another CRS (D34; both are named), 'empty' with nothing on the
   * clipboard; nothing was pasted then. `crsUnknown` when either CRS is empty (a warning).
   */
  | {
      type: 'shapesPasted';
      seq: number;
      handles: SelectedEntity[];
      count: number;
      skipped: SkippedShapes[];
      refused: 'crs' | 'empty' | null;
      sourceCrs: string;
      targetCrs: string;
      crsUnknown: boolean;
    }
  /** The head's layers as they stand after a command, an undo, a redo or another tab's save put or removed the layer table. */
  | { type: 'layers'; layers: LayerState[] }
  /**
   * The dash patterns again, after a command, an undo, a redo or another tab's save put or removed a linetype (a paste
   * brings the ones the drawing lacks, #761 D31): the cells drawn from then on index this table.
   */
  | { type: 'linetypes'; linetypes: Float32Array }
  /** The linked vertices asked for by `seq`, as points of the drawing (§5.42). */
  | { type: 'linkMarks'; seq: number; points: [number, number][] }
  | { type: 'commentOf'; seq: number; text: string }
  /** What the session hides after HIDEOBJECTS, ISOLATEOBJECTS or UNISOLATEOBJECTS (§5.41). */
  | { type: 'hidden'; state: HiddenState }
  /** A command that could do nothing, by its message's key: the command line says why (§5.41). */
  | { type: 'said'; message: string }
  /** The next save (§5.36), or null when nothing waits or a save is on its way; `unsaved` is whether edits wait at all. */
  | { type: 'save'; batch: SaveBatch | null; unsaved: boolean; /** What the drawing holds then. */ stated: StatedContent | null; /** The parts it changed, which the tab must hold, and the boards among them that it deletes. */ parts: string[]; gone: string[]; handles: HandleState }
  /** What the drawing holds at this version, which the server does not know yet: said without a save (multi-board PRD D27). */
  | { type: 'state'; version: number; stated: StatedContent }
  /** A command waits: it changes parts that another tab holds. The page asks for them and answers with `borrowed`. */
  | { type: 'borrow'; parts: string[] }
  /** A command made these boards: they are this tab's. */
  | { type: 'made'; parts: string[] }
  /** The command that borrowed a part is done, or was given up. */
  | { type: 'commandDone' }
  /** Another tab's save is missing, and those after it can't be shown: the drawing has to be opened again. */
  | { type: 'behind' }
  /** Another tab changed what this tab changed too, and one of the two is lost: as a save that is refused for its version. */
  | { type: 'conflict' }
  /**
   * A layout's rasters after a save's redraw (§5.36), by `cellKey`: those stored anew, which the page fetches again, and
   * those removed, whose cells it draws instead; `error` when the redraw stopped early.
   */
  | { type: 'rasters'; owner: string; stored: string[]; removed: string[]; error: string | null }
  /** A save went through that measured these cells again (annotation PRD D32): each has this box now, null for none. */
  | { type: 'cellBoxes'; cells: { cell: string; box: [number, number, number, number] | null }[] }
  /**
   * `fatal` when the drawing could not be opened; otherwise a batch failed, and the page asks again. `throttled` when the
   * server answered 429: the page waits, and does not count it as a failure. `command` when it was a command the user gave: the
   * page says it stopped, and asks nothing again. `save` when the worker could not make the save: the edits wait, and the page says so.
   */
  | { type: 'failed'; message: string; fatal: boolean; throttled: boolean; command?: true; save?: true }
  /**
   * The drawing has no content yet: it was made with New. The page imports the new-drawing template into it at `version`
   * and opens it again.
   */
  | { type: 'empty'; version: number; kind: DrawingKind }
  /** An export's progress: layout cells read so far, of all (§5.43). */
  | { type: 'exportProgress'; done: number; total: number }
  /** The export is done: its file as a Blob when the worker had no file to write to. */
  | { type: 'exported'; bytes: number; blob: Blob | null; notes: number }
  /** The export stopped: `cancelled` when the user did it, else with the reason. */
  | { type: 'exportFailed'; message: string; cancelled: boolean }
  /** How many of the drawing's cells a conversion's copy holds, and that it is whole, at which version, or why it isn't. */
  | { type: 'storing'; done: number; total: number }
  | { type: 'stored'; version: number; error: string | null }
  // Styles PRD D29, D31: the drawing's scale, the print-size symbols' instances, the stale copies.
  | StylesResponse
  // Annotation PRD D17, D26: where the pictures and PDF underlays of a cell or an edit layer lie (the page draws them).
  | PicturesResponse
  // Styles PRD D37: the drawing's coordinate systems and the active one; D45: how an import into the drawing was placed.
  | UcsStateResponse
  | UcsAckResponse
  | AnimationStateResponse
  | AnimationFrameResponse
  | AnimationAckResponse
  | ImportPlacedResponse;
