/// <reference lib="webworker" />
import {
  addEntitiesCommand,
  pcbDraftLayer,
  appIdCommand,
  arrangeLabels,
  BlockRecord,
  COMMENT_APP,
  STYLE_APP,
  buildClipboardPayload,
  CLIPBOARD_VERSION,
  shapeRemapper,
  skipUnsupported,
  translation,
  type ClipboardPayload,
  type ClipboardShape,
  isCollected,
  shapeInSpace,
  sideViewOf,
  type SideView,
  stripOfDrawing,
  type HeadTargets,
  type SkippedShapes,
  type BlockDefinition,
  type Similarity,
  convertEntity,
  currentLayer,
  EditHistory,
  entityRecordHandles,
  editGroupCommand,
  eraseCommand,
  dropMembers,
  firstGroupCommand,
  groupCommand,
  groupDictionary,
  CODES_RECORD,
  JOBS_RECORD,
  groupsOf,
  HandleSeed,
  headWithSeed,
  Dimension,
  isSurveyPoint,
  pointSourceOf,
  readKeyValues,
  SURVEY_APP,
  type PointSource,
  layerAddCommand,
  leaveSurvey,
  LINK_RECORD,
  linkModeCommand,
  linkModeOf,
  linkModeRecord,
  newEntitiesCommand,
  numberParts,
  ownersOf,
  PartEncoder,
  PartialDocument,
  Point,
  hasDrawOrder,
  referenceKey,
  reorderCommand,
  reorderSorters,
  replaceCommand,
  storedClassName,
  transformEntity,
  TransformRefused,
  ungroupCommand,
  uniqueGroupName,
  Viewport,
  SheetViewports,
  withSheetViewports,
  recordsFromContent,
  isEmptyContent,
  exportDrawing,
  type ExportOptions,
  transformDraft,
  type CadDocument,
  type Draft,
  type CadRecords,
  type Command,
  type Layer,
  type ContentHead,
  Entity,
  Hatch,
  Line,
  LwPolyline,
  Polyline3D,
  Insert,
  type Operation,
  type RecordObject,
  type IndexedPoint,
} from '@mintplayer/mercator-cad';
import { buffersOfSpace, drawPiece } from '@mintplayer/mercator-drawing3d';
import {
  ByteCache,
  cacheFileName,
  CellSceneBuilder,
  DrawContext,
  EditSaves,
  GlyphAtlas,
  RasterDrawer,
  RasterEncoder,
  cellKey,
  gzipText,
  EntityMeasurer,
  layerStatesOf,
  joinedChange,
  layoutTabsOf,
  namedViewsOf,
  opfsDirectory,
  planRasters,
  pointSymbolOf,
  premultiply,
  rasterMargin,
  readCellRecords,
  readCellText,
  redrawRasters,
  staleRasters,
  viewportViewOf,
  type CellNode,
  type CellRecords,
  type KeyedCellRecords,
  type LayoutTab,
  type RasterCell,
  type RasterImages,
  type RemoteSave,
  type SavedChange,
  type SaveBatch,
  type SaveOp,
  type Tile,
  type ViewportView,
  buildScene,
} from '@mintplayer/mercator-render';
import { distance, GEOMETRY_TOLERANCE, pcbUseOf, type Vec2 } from '@mintplayer/mercator-core';
import {
  becomesSurveyPoint,
  commentOf,
  detach,
  hatchFromDraft,
  updateAssociative,
  annotationKind,
  applyShapeChanges,
  applyStyle,
  borderlessCount,
  borderRows,
  boundaryHandles,
  cellChainAt,
  kindRows,
  shapeKindOf,
  shapeRows,
  styleOf,
  connectVertices,
  copyPlan,
  currentProperties,
  inCurrentStyle,
  cornerHeights,
  detachMoved,
  detachRaised,
  detachShared,
  detachVertices,
  entityGrips,
  EntityGeometry,
  findGrip,
  gripCorner,
  followNodes,
  generalChanges,
  GRIP_OBJECT_LIMIT,
  gripEdit,
  HiddenObjects,
  keepLinks,
  linkedVertices,
  isPointEntity,
  labelShows,
  linkNew,
  linksOf,
  matchesQuery,
  relinkCopies,
  nodeAt,
  orderPlaces,
  packSnaps,
  pointNode,
  pointToSurveyPoint,
  runKernel,
  setLinks,
  SURVEY_ROWS,
  syncLinks,
  vertexSlots,
  previewOutlines,
  primitiveDrafts,
  type Primitive,
  wholePlan,
  type KernelOp,
  type CornerHeight,
  type NodeId,
  type NodeMove,
  type SnappedPlace,
  placedEntity,
  sameHeight,
  withCornerHeights,
  type KernelOutcome,
  type Modification,
  type NodeOp,
  type OrderMode,
  type OrganiseChange,
  type PackedSnaps,
  type Placed,
  type PropertyChange,
  type PropertyRow,
  type PropertyTables,
  unitsPerMetreOf,
  type SelectedEntity,
  PATTERNS_RECORD,
  type PatternPlan,
  isCarriedPicture,
  isPcbDesign,
  picturesOf,
  MODIFY_COMMANDS,
} from '@mintplayer/mercator-snap';
import { IMPORT_RASTERS } from '../import/import.protocol';
// Styles PRD D5, D23, D46, M3, M14: a style drawing's requests, and the starter served from the browser's file system.
import { settleLineTypeScale, sheetLineTypeFactor, styleDrawingData } from '@mintplayer/mercator-snap';
import { localCell, localIndex } from './local-source';
import { runStyleOp, type StylePart } from './style-ops';
import { isPcbKind, type DrawingKind } from './style-protocol';
import { appIdHandlesOf, styleLayersOf } from './style-worker';
import { readClipboard, writeClipboard, type StoredClipboard } from './clipboard-store';
import { boundaryChange, remapCopies } from './associative-change';
import { editLayerFor, isMercatorAppId, layerModeEdit, ownersOnLayer } from './layer-mode-edit';
import { crsRefusal, crsUnknown, extentsOf, hexKey, mergeSkipped, pasteDelta } from './clipboard-paste';
import { SCHEMATIC } from './drawing-parts';
import type { DrawingIndex, GripPoint, OpenedLayout, PropertyCorner, ViewBatchStats, ViewRequest, ViewResponse } from './view.protocol';
import { VIEW_CACHE_DIRECTORY } from './view.protocol';
// Styles PRD D21, D25, D27, D29, D31: the styles work lives in ./styles; this file calls it at a few places.
import { scaleChange } from './styles/scale-change';
import { styledChange } from './styles/styled-change';
import { modelPrintScaleOf, printScaleOfOwner } from './styles/print-scale';
import { retargetPrintSize } from './styles/retarget';
import { joined, type StylesHost, type StylesState } from './styles/styles-host';
import { initStyles, notePrepared, noteStyles, postCopies, scanInstances } from './styles/styles-notes';
import { drawingUnitChange } from './styles/drawing-unit-change';
import { symbolModify } from './styles/symbol-ops';
import { patternsFor } from './styles/styles-apply';
import { planeCopies, updateStyles } from './styles/update-styles';
// Surveying PRD D1, D3, D7: the survey points.
import { DrawingPoints, surveyEntities } from './points/drawing-points';
import { pointRow, postPoints } from './points/point-rows';
import { changeCodes, drawCodes, keptCodes, planCodes } from './points/draw-codes';
import { checkPoints, importPoints } from './points/import-points';
import { checkJobSwitch, keptJobs, switchJob, type JobSwitchHost } from './points/job-switch';
import { writeStoredDrawing } from '../import/stored-drawing';
import { heightsAt } from './crs/heights-at';
import { fitCandidates, pasteInfo } from './fit/fit-worker';
import { placeSpecial, specialPaste, specialShape, type SpecialPaste } from './fit/paste-special-worker';
import { renumberPoints } from './points/renumber-points';
import { divideParcel, readParcels } from './parcels/parcels-worker';
import type { PointLabelNames } from './points/point-label-names';
import { pointLabelStyle, surveySetup } from './points/survey-setup';
// Styles PRD D37, D39, D45: the coordinate systems, TEXT and MTEXT, and import into the open drawing have files of their own.
import { readImport } from '../import/import-store';
import { handleImportInto } from './worker/import-into-worker';
import { textEntities } from './worker/text-ops';
import { handleUcs, noteUcs, openUcs, type UcsWorkerHost } from './worker/ucs-worker';
import { EditParts, PartNeeded } from './worker/edit-parts';
import { nextSave, takeRemote, type RecordOperation } from './worker/remote-save';
import { historyStep, WorkTogether } from './worker/work-together';
import { designInRecords, designState, type DesignState } from './worker/pcb-design-records';
// D17, S9 (image and icon export PRD, M7): the animation's clips, keys and frame (./worker/animation-worker.ts).
import { handleAnimation, heldClips, keyedCommand, keyedEditOf, noteAnimation, openAnimation, posedShapes, refreshAnimation, type AnimationHost, type HeldShape } from './worker/animation-worker';
import { appIdPairsOf, payloadHeads } from './worker/payload-heads';
import { redefined, replacedDefinitions } from './worker/definition-change';
// Annotation PRD D2, M2, M3, M6: fonts, the atlas in pages, and the blocks, attributes and text styles have files of their own.
import { fetchFont, openDrawingFonts, textOptions, type DrawingFonts } from './fonts/drawing-fonts';
import { reportPdf } from '@mintplayer/mercator-survey/pdf';
import { fillText } from '../fill-text';
import { accountUserFonts } from './files/user-fonts';
import { postCellPictures, postEditPictures } from './worker/pictures';
import { AtlasPoster } from './fonts/atlas-pages';
import { setEntitiesWithFonts } from './fonts/raster-fonts';
import { isSheetChange, oneStep, pastePictures, sheetModify } from './worker/sheet-modify';
import { paperMmPerUnitOf, sheetScene } from './worker/sheet-scene';
import { annotationFacts, annotationModify, answerAnnotation, isAnnotationChange } from './worker/annotation-modify';
import { caseModify } from './worker/case-modify';
import { answerPcbOutputs, isPcbOutputQuery } from './worker/pcb-fab';
import { isAnnotateChange } from './worker/annotations';
import { pcbModify } from './worker/pcb-modify';
import { partModel } from './worker/pcb-simulation';
import { numberCopies } from './worker/part-copies';
import { pcbFollowersInCommand } from './worker/pcb-followers';
import { nameInstruments } from './worker/pcb-instrument-edits';
import { settleOnSheet } from './worker/sheet-grid';
import { boardsWaiting } from './worker/document-links';
import { ContentStatement } from './worker/stated-content';
import { linkModify } from './worker/reference-links';
import { annotateChange, answerAnnotateQuery, dimensionEditModify, followInCommand, noteCellRecords, noteFollowOperations, postAnnotateSnapshot, releaseInCommand, transformPictures, viewFollowersInCommand } from './worker/annotations/worker-glue';
import type { TransformedDimension } from './worker/annotations/transform-pictures';
import type { RelaidCell } from './annotate/annotation.protocol';
import { isPlotRequest } from './plot/plot-types';
import { PlotWorker } from './worker/plot/plot-worker';
import { isImageExportRequest } from './images/image-export-types';
import { jobsOfDrawing } from './worker/plot/image-export-run';
import { ImageExportWorker } from './worker/plot/image-export-worker';
import type { PlotHost } from './worker/plot/plot-source';

// The viewer's worker (D33, PRD §5.17, S17): see view.protocol.ts.

/** A batch draws up to R primitives (§5.16): the nearest tiles show before the rest has loaded. */
const BATCH_PRIMITIVES = 65_536;
/** Rasters fetched at once. */
const RASTERS_AT_ONCE = 8;
/** Block cells fetched at once while opening. */
const FETCHES_AT_ONCE = 6;
/** Cells whose snaps are drawn and sent together (§5.24): the nearest show before the rest. */
const SNAP_CELLS_AT_ONCE = 8;

const post = (message: ViewResponse, transfer: Transferable[] = []): void => postMessage(message, transfer);

/** An operation that changes a record: the header operation (styles PRD D37) has none. */

const isLayout = (record: BlockRecord): boolean => /^\*(model|paper)_space/i.test(record.name);

/** A server name's node: `owner:level:ix:iy`. */
const nodeOf = (name: string) => {
  const [, level, ix, iy] = name.split(':').map(Number);
  return { level, ix, iy };
};

export interface Opened {
  key: string;
  generation: string;
  /**
   * The layouts' cells, each layout's from its `firstCell` (§5.23), with the box of their entities as the index states it:
   * a plane's boundary entities are looked for in the cells whose box meets the plane's (§5.55, M-e).
   */
  cells: { name: string; version: number; primitives: number; owner: string; box: [number, number, number, number] | null }[];
  /** The layouts' rasters, by `owner/cellKey`. */
  rasters: Map<string, { name: string; version: number; type: string }>;
  /** The head's records: a layout's viewports are read against them (§5.23). */
  head: CadRecords;
  builder: CellSceneBuilder;
  atlas: GlyphAtlas;
  /** The drawing's fonts (annotation PRD D2), and the cells whose tiles hold texts: those are drawn again when a font arrives. */
  fonts: DrawingFonts;
  textCells: Set<number>;
  /** The facts the page last heard (blocks, text styles), as a signature, so a change that leaves them posts nothing. */
  factsSent: string;
  /** The layout tabs the page was last told (annotation PRD D9): a sheet made, renamed, moved or deleted sends them again. */
  tabsSent: string;
  /** How many replaced fonts the page was told of. */
  replacedSent: number;
  cache: ByteCache | null;
  /** The session's commands (D12), and the handles new objects take, from the header's HANDSEED (§5.33). */
  history: EditHistory;
  /** What the last Connect changed, for the double-click that does it again with both (leftovers PRD D40); null when it changed nothing. */
  connected: Command | null;
  seed: HandleSeed;
  /** What is not saved yet, and the cells' numbers a save states (§5.36); the head's own members, as stored. */
  saves: EditSaves;
  contentHead: ContentHead;
  /** The layouts' block records, by handle. */
  layoutOwners: string[];
  /** Those that are paper: not model space, and no layout a board stands in (multi-board PRD D2). */
  sheetOwners: ReadonlySet<string>;
  /** Each cell's content version, by its server name: the index's, moved by the saves since (§5.36). */
  cellVersions: Map<string, number>;
  /** The same as the drawing was opened, for what a save since then left of a cell. */
  readonly openedVersions: ReadonlyMap<string, number>;
  /** The redraws after the saves, one after another: what the saves since the last one changed, and whether one waits to start. */
  redraws: Promise<void>;
  undrawn: SavedChange | null;
  redrawWaits: boolean;
  /** The boxes of the cells the save on its way measured again (annotation PRD D32): the page hears of them when it goes through. */
  tightened: { cell: string; box: [number, number, number, number] | null }[];
  /** The layouts' cells' numbers in `cells`, by server name. */
  cellNumbers: Map<string, number>;
  /** The cells whose tiles the page was given, by number. An edit draws those again; the others are drawn when they are wanted. */
  drawnCells: Set<number>;
  /** The records of the drawn cells the running edit read, by name: it draws them again, and reads each once for both. */
  editCells: Map<string, { version: number; records: CellRecords }>;
  /**
   * The cells, by number, of the loaded entities a modify command changed (§5.37), by handle: a command, an undo or a
   * redo that changes one draws its cell again.
   */
  changedCells: Map<string, number>;
  /** The edits, one after another: a modify command fetches its cells, and what comes after it waits. */
  edits: Promise<void>;
  /** The head's records of the groups and their dictionaries, by handle, as the commands leave them (§5.41). */
  groupRecords: Map<string, RecordObject>;
  /** What the session hides: a view state, not saved (§5.41). */
  hidden: HiddenObjects;
  /** The root (named object) dictionary's handle, which holds the MERCATOR XRecord, and the APPID table's (§5.42). */
  rootHandle: string;
  appIdsHandle: string;
  /** The head's records of the link mode: the XRecord MERCATOR, the APPID table and the application id, by handle. */
  linkRecords: Map<string, RecordObject>;
  /** The layer table's handle, and the head's records of it and of the layers, by handle, as the commands leave them. */
  layersHandle: string;
  layerRecords: Map<string, RecordObject>;
  /** The linetype and text style tables' handles, and the head's records of them and of their entries, as the commands leave them (a paste adds entries). */
  lineTypesHandle: string;
  textStylesHandle: string;
  styleRecords: Map<string, RecordObject>;
  /** The drawing's CRS as the index states it, empty when it has none (the shape clipboard compares it, D34). */
  crs: string;
  /** Styles PRD D29, D31: the drawing's scale, the tables style commands change, the print-size symbols' instances. */
  styles: StylesState;
  /** A PCB design's nets, components, boards and implementations, as the records have them (multi-board PRD D40). */
  design: DesignState;
  /** Which parts of the drawing this tab edits, beside other tabs (multi-board PRD §8.2). */
  parts: EditParts;
  /** What the server is told of what the drawing holds (multi-board PRD D27). */
  statement: ContentStatement;
  /** The survey points, read when something first needs them (surveying PRD D3). */
  points: DrawingPoints;
  /** Whether the page shows them, and so wants to know each change (surveying PRD D4). */
  watchingPoints: boolean;
  /** Styles PRD D23: the drawing's name (the group of its items) and kind. */
  name: string;
  kind: DrawingKind;
}

/** The switch of a job's corrections moves what shares the points' nodes as a grip does (docs/mercator_field_scans_PRD.md D34). */
const jobSwitchHost = (view: Opened): JobSwitchHost => ({
  ...stylesHost(view),
  moveNodes: (owner, moved, moves, along) => moveSharedNodes(view, owner, moved, moves, along),
});

/** What the styles code of ./styles calls of this file. */
const stylesHost = (view: Opened): StylesHost => ({
  view,
  recorded: (command) => recorded(view, command),
  prepare: (command) => {
    view.parts.ahead.push(command);
    view.builder.apply(command.operations);
    // The tables as they now are, for what the same command still adds.
    noteLinks(view, command.operations.filter((operation): operation is RecordOperation => operation.op !== 'header'));
    notePrepared(view, command.operations);
  },
  associated: (owner, command) => withAssociates(view, owner, command),
  applyEdit: (operations, owners, started, refused, said) => applyEdit(view, operations, owners, started, refused, said),
  readShapes: (entities, track) => readShapes(view, entities, track),
  placeNew: (owner, document, entities, operations) => placeNew(view, owner, document, entities, operations),
  measure: (document, entity) => {
    const { primitives, box } = measurerOf(document).measure(entity);
    return { primitives, box };
  },
  cellRecords: (name) => cellRecordsOf(view, name),
  cellText: (name) => cellTextOf(view, name),
  post,
  relayout: () => relayout(view),
  freshDocument: (owner, handles) => freshDocument(view, owner, handles),
  placeLoaded: (owners, handles) => placeLoaded(view, owners, handles),
  pasteInto: (payload, owner, name) => pastePayload(view, payload, -1, owner, name, [0, 0]),
  payloadBlocks: (payload, name, redefine) => {
    const { document } = view.builder.entities([]);
    const { command } = payloadHeads(view, payload, name, document, document.blockRecords.entries(), false, redefine);
    // As a paste does: the rows go into the document at once, so what the same command still does finds them.
    if (command.operations.length > 0) {
      view.parts.ahead.push(command);
      view.builder.apply(command.operations);
    }
    return command;
  },
});

let current: Opened | null = null;
/** The open drawing's dealings with the other tabs that edit it. */
let together: WorkTogether | null = null;
let wantCells: number[] = [];
let wantRasters: string[] = [];
const cellsInFlight = new Set<number>();
const rastersInFlight = new Set<string>();
let pumping = false;
const atlasPoster = new AtlasPoster();

/** The OPFS directory the open drawing is served from instead of the server (styles PRD D46), or null. */
let localDirectory: string | null = null;

/** A request the server refused, with its status: a 429 is waited out, not counted as a failure (§5.19). */
class HttpStatusError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Without the viewer's cache nothing is kept, the browser's HTTP cache included: the lab's cold open (§5.17). */
async function fetchBytes(cache: ByteCache | null, name: string, url: string, accept: string): Promise<{ bytes: ArrayBuffer; cached: boolean }> {
  if (localDirectory !== null && url.includes('/cells/')) return { bytes: await localCell(localDirectory, decodeURIComponent(url.slice(url.lastIndexOf('/') + 1))), cached: false };
  const kept = cache === null ? null : await cache.get(name);
  if (kept !== null) return { bytes: kept, cached: true };
  const response = await fetch(url, { headers: { Accept: accept }, cache: cache === null ? 'no-store' : 'default' });
  if (!response.ok) throw new HttpStatusError(`${url} answered ${response.status}.`, response.status);
  const bytes = await response.arrayBuffer();
  // Kept on the side: a cache that fails to write only costs the next open a fetch.
  if (cache !== null) cache.put(name, bytes).catch(() => undefined);
  return { bytes, cached: false };
}

/** A cache name: the drawing, its generation and the item, at its version, which the cache drops older ones by (§5.45). */
const cacheName = (key: string, generation: string, item: string, version: number): string =>
  cacheFileName(`${key}~${generation}~${item.replace(/[:/]/g, '_')}`, version);

/** A cell's survey points in the cache (surveying PRD D3). Another way to write them is another name: `points1` is the first. */
const pointsName = (view: Opened, cell: string, version: number): string => cacheName(view.key, view.generation, `points2:${cell}`, version);

async function inBatches<T>(items: readonly T[], size: number, each: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(each));
}

async function open(key: string, useCache: boolean, local?: string): Promise<void> {
  let at = performance.now();
  const cacheStarted = at;
  // Styles PRD D46: a drawing served from a kept import (the starter) is never cached, and its cells come from there.
  localDirectory = local ?? null;
  const directory = useCache && local === undefined ? await opfsDirectory(VIEW_CACHE_DIRECTORY) : null;
  const cache = directory === null ? null : await ByteCache.open(directory);
  const cacheMs = performance.now() - cacheStarted;

  at = performance.now();
  const url = `/api/mercator/drawings/${encodeURIComponent(key)}`;
  let index: DrawingIndex | null = null;
  let indexBytes = 0;
  // A save between the head and the rest leaves the answer incomplete: it says so, and a second read is whole.
  for (let attempt = 0; attempt < 3 && (index === null || !index.complete); attempt++) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`The drawing answered ${response.status}.`);
    const text = await response.text();
    indexBytes = text.length;
    index = JSON.parse(text) as DrawingIndex;
  }
  if (index === null || !index.complete) throw new Error('The drawing kept changing while it was read.');
  if (local !== undefined) index = await localIndex(local, index);
  const indexMs = performance.now() - at;
  // A drawing made with New has no content yet: the page imports the new-drawing template into it and opens it again.
  if (isEmptyContent(index)) {
    post({ type: 'empty', version: index.version, kind: index.kind ?? 'Drawing' });
    return;
  }

  at = performance.now();
  const head = recordsFromContent(index);
  const storedHandles = new Set(head.records.keys());
  const document = PartialDocument.open(head).document;
  const model = document.modelSpace();
  if (model === null) throw new Error('The drawing has no model space.');
  const modelOwner = model.handle.toString(16).toUpperCase();
  const layouts = new Set(document.blockRecords.entries().filter(isLayout).map((r) => r.handle.toString(16).toUpperCase()));
  const tabs = tabsOf(document, modelOwner);
  const modelViews = namedViewsOf(document);
  const paperViews = namedViewsOf(document, 'paper');
  const context = new DrawContext(document);
  const linetypes = context.linetypes.data.slice();
  // In the head's order, as the cells' primitives and the rasters' layer images carry them (§5.21).
  const layers = layerStatesOf(context);
  const headMs = performance.now() - at;

  // Another generation's cells and rasters are no use any more.
  const generation = index.generation;
  if (cache !== null) await cache.removeWhere((name) => name.startsWith(`${key}~`) && !name.startsWith(`${key}~${generation}~`));

  const opened: OpenedLayout[] = tabs.map((tab) => ({ ...tab, firstCell: 0, cells: [], rasters: [], views: tab.owner === modelOwner ? modelViews : tab.model ? [] : paperViews }));
  const byOwner = new Map(opened.map((layout) => [layout.owner, layout]));
  const layoutCells = new Map<string, DrawingIndex['cells']>();
  const blocks: DrawingIndex['cells'] = [];
  for (const cell of index.cells) {
    const cellOwner = cell.cell.split(':')[0];
    if (byOwner.has(cellOwner)) {
      if (!layoutCells.has(cellOwner)) layoutCells.set(cellOwner, []);
      layoutCells.get(cellOwner)!.push(cell);
    } else if (cellOwner === 'pack' || !layouts.has(cellOwner)) blocks.push(cell);
  }
  // One list, each layout's cells from its first: the page names a cell by its number in it.
  const cells: Opened['cells'] = [];
  for (const layout of opened) {
    layout.firstCell = cells.length;
    for (const cell of layoutCells.get(layout.owner) ?? []) {
      cells.push({ name: cell.cell, version: cell.version, primitives: cell.primitives, owner: layout.owner, box: cell.box });
      layout.cells.push({ node: nodeOf(cell.cell), primitives: cell.primitives, box: cell.box });
    }
  }
  // A raster older than its cells is not shown, nor taken as stored: its cells draw instead, and the next redraw of its
  // layout draws it again (§5.36).
  const stale = new Map<string, Set<string>>();
  for (const layout of opened) {
    const ownRasters = index.rasters.filter((raster) => raster.raster.split(':')[0] === layout.owner);
    const ownCells = (layoutCells.get(layout.owner) ?? []).map((cell) => ({ node: nodeOf(cell.cell), primitives: cell.primitives, box: cell.box, version: cell.version }));
    stale.set(layout.owner, staleRasters(ownCells, ownRasters.map((raster) => ({ node: nodeOf(raster.raster), version: raster.version }))));
  }
  const rasters: Opened['rasters'] = new Map();
  for (const raster of index.rasters) {
    const layout = byOwner.get(raster.raster.split(':')[0]);
    if (layout === undefined) continue;
    const key = cellKey(nodeOf(raster.raster));
    if (stale.get(layout.owner)!.has(key)) continue;
    layout.rasters.push(key);
    rasters.set(`${layout.owner}/${key}`, { name: raster.raster, version: raster.version, type: raster.type });
  }

  // The blocks' records, parsed once: every batch loads them.
  at = performance.now();
  const blockRecords: CellRecords = [];
  let done = 0;
  await inBatches(blocks, FETCHES_AT_ONCE, async (cell) => {
    const { bytes } = await fetchBytes(
      cache,
      cacheName(key, generation, cell.cell, cell.version),
      `${url}/cells/${generation}/${encodeURIComponent(cell.cell)}`,
      'application/gzip',
    );
    // One at a time: a large block's records would pass the arguments' limit as a spread.
    for (const record of await readCellRecords(bytes)) blockRecords.push(record);
    post({ type: 'progress', label: 'blocks', done: ++done, total: blocks.length });
  });
  const blockMs = performance.now() - at;

  const atlas = new GlyphAtlas();
  // Annotation PRD D2: a font is fetched when a text first asks for it, never before.
  const fonts = openDrawingFonts(await accountUserFonts().list().catch(() => []));
  const rootHandle =document.rootDictionary === null ? '' : document.rootDictionary.handle.toString(16).toUpperCase();
  const appIdsHandle = document.appIds.handle.toString(16).toUpperCase();
  const layersHandle = document.layers.handle.toString(16).toUpperCase();
  const lineTypesHandle = document.lineTypes.handle.toString(16).toUpperCase();
  const textStylesHandle = document.textStyles.handle.toString(16).toUpperCase();
  const opening: Opened = {
    key,
    generation,
    cells,
    rasters,
    head,
    // Every layer, the hidden ones too: the page's layer state hides them on the GPU, and shows them again (§5.21).
    // Styles PRD D31: the INSERTs of print-size symbols are GPU instances, not tile geometry.
    builder: new CellSceneBuilder(head, blockRecords, { glyphs: atlas, text: fonts.engine, layers: 'all', instanceSymbols: true }),
    atlas,
    fonts,
    textCells: new Set(),
    factsSent: '',
    tabsSent: JSON.stringify(tabs),
    replacedSent: 0,
    cache,
    history: new EditHistory(),
    connected: null,
    seed: new HandleSeed(document.header.handleSeed),
    saves: new EditSaves(
      { version: index.version, cells: index.cells.map((c) => ({ cell: c.cell, entities: c.entities, primitives: c.primitives, box: c.box })) },
      document.header.handleSeed,
      head.records,
    ),
    // A design of before its nets and boards were records (multi-board PRD D40) is saved in the form opening it made.
    contentHead: head.document === index.head.document ? index.head : { ...index.head, schema: head.schema, document: head.document },
    layoutOwners: opened.map((layout) => layout.owner),
    sheetOwners: sheetOwnersOf(opened),
    cellVersions: new Map(index.cells.map((cell) => [cell.cell, cell.version])),
    openedVersions: new Map(index.cells.map((cell) => [cell.cell, cell.version])),
    redraws: Promise.resolve(),
    undrawn: null,
    redrawWaits: false,
    tightened: [],
    cellNumbers: new Map(cells.map((cell, number) => [cell.name, number])),
    drawnCells: new Set(),
    editCells: new Map(),
    changedCells: new Map(),
    edits: Promise.resolve(),
    groupRecords: new Map([...head.records].filter(([, record]) => record.$t === 'Group' || record.$t === 'CadDictionary')),
    hidden: new HiddenObjects(),
    rootHandle,
    appIdsHandle,
    linkRecords: new Map([...head.records].filter(([handle, record]) => handle === appIdsHandle || isKeptRecord(record) || isMercatorAppId(record))),
    layersHandle,
    layerRecords: new Map([...head.records].filter(([handle, record]) => handle === layersHandle || record.$t === 'Layer')),
    lineTypesHandle,
    textStylesHandle,
    styleRecords: new Map([...head.records].filter(([handle, record]) => handle === lineTypesHandle || handle === textStylesHandle || record.$t === 'LineType' || record.$t === 'TextStyle')),
    crs: index.crs ?? '',
    styles: initStyles(head, document, rootHandle),
    design: designState(head, storedHandles),
    parts: new EditParts(),
    statement: new ContentStatement(index.design),
    points: new DrawingPoints({
      appIds: () => opening.styles.appIds,
      cells: () => [...opening.cellVersions].filter(([cell]) => opening.layoutOwners.includes(cell.split(':')[0])),
      text: (cell) => cellTextOf(opening, cell),
      kept: async (cell, version) => {
        const bytes = await opening.cache?.get(pointsName(opening, cell, version));
        return bytes === null || bytes === undefined ? null : readCellText(bytes).catch(() => null);
      },
      keep: (cell, version, survey) => {
        const { cache } = opening;
        if (cache !== null) void gzipText(survey).then((bytes) => cache.put(pointsName(opening, cell, version), bytes)).catch(() => undefined);
      },
    }),
    watchingPoints: false,
    name: index.name,
    kind: index.kind ?? 'Drawing',
  };
  opening.points.progress = () => {
    if (opening.watchingPoints) postPoints(opening, post);
  };
  current = opening;
  together?.stop();
  together = new WorkTogether({ styles: stylesHost(opening), applyRemote: (save) => applyRemote(opening, save), post, failed: commandFailed });
  const hiddenObjects = current.hidden;
  // S9: an open clip's animated shapes are drawn by its frame, so their rest poses stay out of the cells (`animationHost.hide`).
  current.builder.hidden = (handle) => hiddenObjects.isHidden(handle) || animationHidden.has(handle);
  // Styles PRD D37: the UCS table and the header's active system, posted after the page's `opened` (below) has reset what it holds.
  const ucsTable = document.ucss.handle.toString(16).toUpperCase();
  atlasPoster.reset();
  fonts.onArrived(() => scheduleRelayout(opening));
  post(
    {
      type: 'opened',
      name: index.name,
      // A drawing without a CRS reads as Lambert 72, every new drawing's default (D6).
      crs: index.crs || 'EPSG:31370',
      generation,
      layouts: opened,
      linetypes,
      layers,
      pointSymbol: pointSymbolOf(document.header.pointDisplayMode),
      capPx: atlas.capPx,
      groups: groupsOf(current.groupRecords),
      linkMode: storedLinkMode(current),
      kind: current.kind,
      parted: isPcbDesign(document),
      boardsWaiting: boardsWaiting(index.links ?? []),
      version: index.version,
      handles: opening.seed.state,
      stats: {
        indexMs: Math.round(indexMs),
        indexBytes,
        headMs: Math.round(headMs),
        blockCells: blocks.length,
        blockMs: Math.round(blockMs),
        cacheMs: Math.round(cacheMs),
        cacheBytes: cache?.bytes ?? 0,
      },
    },
    [linetypes.buffer],
  );
  // Styles PRD D29: the drawing's scale, for the status bar and the renderer's print sizes.
  post({ type: 'scale', scale: current.styles.scale });
  post({ type: 'drawingUnit', insUnits: current.styles.insUnits });
  post({ type: 'surveyCodes', codes: keptCodes(current) });
  post({ type: 'surveyJobs', jobs: keptJobs(current) });
  postCopies(current, post);
  openUcs(head, ucsTable, { post });
  animationHidden = new Set();
  openAnimation(head, { post });
  postFacts(current);
  postExternalReferences(document);
  scheduleAnnotateSnapshot(current);
}

let snapshotTimer: ReturnType<typeof setTimeout> | undefined;

/** The page's dimension, leader, label and table commands read a snapshot of the drawing (annotation PRD D4): sent again after the edits settle. */
function scheduleAnnotateSnapshot(view: Opened): void {
  clearTimeout(snapshotTimer);
  snapshotTimer = setTimeout(() => {
    if (current !== view) return;
    view.edits = view.edits.then(() => postAnnotateSnapshot(stylesHost(view))).catch(() => undefined);
  }, 500);
}

async function loadRaster(view: Opened, key: string): Promise<void> {
  const raster = view.rasters.get(key);
  if (raster === undefined) return;
  rastersInFlight.add(key);
  try {
    const started = performance.now();
    const fetchImage = (image: 'colour' | 'layer', prefix: string) =>
      fetchBytes(
        view.cache,
        cacheName(view.key, view.generation, `${prefix}${raster.name}`, raster.version),
        `/api/mercator/drawings/${encodeURIComponent(view.key)}/rasters/${view.generation}/${encodeURIComponent(raster.name)}/${image}`,
        raster.type,
      );
    const [colour, layer] = await Promise.all([fetchImage('colour', 'r_'), fetchImage('layer', 'l_')]);
    // The colours premultiplied, as the renderer blends, and as drawn; the layer ids byte for byte (§5.21).
    const [image, layerImage] = await Promise.all([
      createImageBitmap(new Blob([colour.bytes], { type: raster.type }), { premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none' }),
      createImageBitmap(new Blob([layer.bytes], { type: raster.type }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }),
    ]);
    post(
      { type: 'raster', key, image, layer: layerImage, cached: colour.cached && layer.cached, ms: Math.round(performance.now() - started) },
      [image, layerImage],
    );
  } finally {
    rastersInFlight.delete(key);
  }
}

/** The glyphs a scene drew first, before its tiles: they name their cells in the atlas. */
/** A report as a PDF (docs/mercator_field_notes_PRD.md D52), in Liberation Sans, as a plot's texts are when the drawing names no font. */
async function writeReportPdf({ seq, report, pageOf }: Extract<ViewRequest, { type: 'reportPdf' }>): Promise<Extract<ViewResponse, { type: 'reportPdfWritten' }>> {
  try {
    const [regular, bold] = await Promise.all([fetchFont('liberation/LiberationSans-Regular.ttf'), fetchFont('liberation/LiberationSans-Bold.ttf')]);
    const pdf = await reportPdf(report, { regular, bold }, { pageOf: (page, pages) => fillText(pageOf, page, pages), creationDate: new Date() });
    return { type: 'reportPdfWritten', seq, pdf, failed: null };
  } catch (error) {
    return { type: 'reportPdfWritten', seq, pdf: null, failed: error instanceof Error ? error.message : String(error) };
  }
}

function postAtlas(view: Opened): void {
  // Annotation PRD D2: each page whose version moved, and nothing else.
  const update = atlasPoster.update(view.atlas);
  if (update === null) return;
  post({ type: 'atlas', ...update }, update.pages.map((page) => page.pixels.buffer as ArrayBuffer));
  postReplaced(view);
}

/** Whether a cell drawn now holds texts: only those are drawn again when a font arrives. */
function noteTextCell(view: Opened, cell: number, tiles: readonly Tile[]): void {
  if (tiles.some((tile) => tile.glyphs.length > 0)) view.textCells.add(cell);
  else view.textCells.delete(cell);
}

/** The fonts that stand in for others, when the list grew since the page was told. */
function postReplaced(view: Opened): void {
  const replaced = view.fonts.replaced();
  if (replaced.length === view.replacedSent) return;
  view.replacedSent = replaced.length;
  post({ type: 'fonts', replaced: [...replaced] });
}

/** The tabs (§5.23), model space first: a drawing without a model layout (an R12 DXF) still has model space's. */
function tabsOf(document: CadDocument, modelOwner: string): LayoutTab[] {
  const tabs = layoutTabsOf(document.layouts(), document.blockRecords.entries(), document.header.pcb);
  if (tabs[0]?.owner !== modelOwner && !tabs.some((tab) => tab.owner === modelOwner)) tabs.unshift({ name: 'Model', owner: modelOwner, model: true, board: null });
  return tabs;
}

const sheetOwnersOf = (tabs: readonly LayoutTab[]): Set<string> => new Set(tabs.filter((tab) => !tab.model).map((tab) => tab.owner));

/**
 * The layout tabs as the document has them now (annotation PRD D9): after a command, an undo or a redo that made, renamed, moved or
 * deleted a sheet, the page is told, with the layouts' owners the worker draws edit layers for. A new paper block has no stored cells.
 */
function postLayouts(view: Opened): void {
  const tabs = tabsOf(view.builder.entities([]).document, view.layoutOwners[0]);
  const signature = JSON.stringify(tabs);
  if (signature === view.tabsSent) return;
  view.tabsSent = signature;
  view.layoutOwners = tabs.map((tab) => tab.owner);
  view.sheetOwners = sheetOwnersOf(tabs);
  post({ type: 'layouts', tabs });
}

/**
 * Annotation PRD D21: a file that refers to other files keeps its references as they were, and does not show them (they come with
 * sharing). Once on opening, the page says how many there are.
 */
function postExternalReferences(document: CadDocument): void {
  // BlockTypeFlags.XRef (4) and XRefOverlay (8); the dependents (16) are what those bring in.
  const count = document.blockRecords.entries().filter((block) => (block.blockFlags & 12) !== 0).length;
  if (count > 0) post({ type: 'said', message: `xrefsNotShown:${count}` });
}

/** What the page's dialogs and commands know of the drawing: posted when it changed. */
function postFacts(view: Opened): void {
  const facts = annotationFacts(view);
  const signature = JSON.stringify(facts);
  if (signature === view.factsSent) return;
  view.factsSent = signature;
  post({ type: 'annotationFacts', facts });
}

let relayoutTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * A font arrived (D2): after a short wait for the fonts that come together, the cells whose texts were laid out with a
 * stand-in are drawn again, and nothing else. The page swaps their tiles in place, so the view neither flashes nor moves.
 */
function scheduleRelayout(view: Opened): void {
  clearTimeout(relayoutTimer);
  relayoutTimer = setTimeout(() => {
    if (current !== view) return;
    view.edits = view.edits.then(() => relayout(view)).catch(commandFailed);
  }, 120);
}

async function relayout(view: Opened): Promise<void> {
  // Annotation PRD D2: the snap boxes of texts were measured with the old letters (or style); measure them again.
  snapGeometry = null;
  const cells = [...view.textCells].filter((cell) => view.drawnCells.has(cell));
  const redrawn: RelaidCell[] = cells.length === 0 ? [] : await redrawCells(view, cells);
  const layers = view.layoutOwners.map((owner) => {
    const { tiles } = view.builder.buildEdits(owner);
    return { owner, tiles };
  });
  postAtlas(view);
  const transfer = new Set<ArrayBuffer>();
  for (const item of [...layers, ...redrawn]) for (const tile of item.tiles) for (const buffer of buffersOf(tile)) transfer.add(buffer);
  for (const item of redrawn) for (const buffer of buffersOfSnaps(item.snaps)) transfer.add(buffer);
  post({ type: 'relaid', cells: redrawn, layers }, [...transfer]);
}

/**
 * A cell as it was when the drawing was opened. Null for one the server has no more because a save left it empty: that one
 * missing cell kept all the others from being drawn (3D views PRD F47).
 */
async function openedCell(view: Opened, cell: { readonly name: string; readonly version: number }): Promise<Awaited<ReturnType<typeof fetchBytes>> | null> {
  const url = `/api/mercator/drawings/${encodeURIComponent(view.key)}/cells/${view.generation}/${encodeURIComponent(cell.name)}`;
  try {
    return await fetchBytes(view.cache, cacheName(view.key, view.generation, cell.name, cell.version), url, 'application/gzip');
  } catch (error) {
    if (error instanceof HttpStatusError && error.status === 404 && mayBeGone(view, cell.name)) return null;
    throw error;
  }
}

async function loadCells(view: Opened, batch: number[]): Promise<void> {
  for (const cell of batch) cellsInFlight.add(cell);
  try {
    const stats: ViewBatchStats = { cells: batch.length, primitives: 0, cached: 0, fetchMs: 0, parseMs: 0, sceneMs: 0, openMs: 0, blocksMs: 0, cellsMs: 0, drawMs: 0 };
    let at = performance.now();
    const bodies = await Promise.all(
      batch.map((index) => {
        const cell = view.cells[index];
        stats.primitives += cell.primitives;
        return openedCell(view, cell);
      }),
    );
    stats.cached = bodies.filter((b) => b?.cached).length;
    stats.fetchMs = performance.now() - at;
    at = performance.now();
    const records = await Promise.all(bodies.map((b) => (b === null ? [] : readCellRecords(b.bytes))));
    // What each cell's dimensions follow (annotation PRD D6): the edit then scans only the cells that need it.
    records.forEach((cellRecords, i) => noteCellRecords(view, batch[i], cellRecords));
    stats.parseMs = performance.now() - at;
    at = performance.now();
    const keyed = records.map((cellRecords, i) => ({ key: view.cells[batch[i]].name, records: cellRecords }));
    const scenes = view.builder.build(keyed);
    stats.sceneMs = performance.now() - at;
    postAtlas(view);
    const transfer = new Set<ArrayBuffer>();
    for (const scene of scenes) for (const tile of scene.tiles) for (const buffer of buffersOf(tile)) transfer.add(buffer);
    Object.assign(stats, view.builder.timings);
    for (const key of ['fetchMs', 'parseMs', 'sceneMs', 'openMs', 'blocksMs', 'cellsMs', 'drawMs'] as const) stats[key] = Math.round(stats[key]);
    for (const cell of batch) view.drawnCells.add(cell);
    batch.forEach((cell, i) => noteTextCell(view, cell, scenes[i].tiles));
    post({ type: 'cells', cells: batch.map((cell, i) => ({ cell, tiles: scenes[i].tiles })), stats }, [...transfer]);
    // Styles PRD D31: the INSERTs of print-size symbols in these cells are not in the tiles; they go to the GPU as instances.
    const placed = view.builder.entities(keyed);
    scanInstances(view, placed.entities.flat().map(([, entity]) => entity), post);
    // Annotation PRD D17, D26: the pictures of these cells go to the page, which owns their files and draws them.
    postCellPictures(view, batch, placed.document, placed.entities, post);
  } finally {
    for (const cell of batch) cellsInFlight.delete(cell);
  }
}

/**
 * A layout's viewports that show model space (§5.23): all of its cells are read into a document of their own, so each
 * viewport stands at its place in its paper space and knows its ID. A layout is a few cells (1 to 4 on the kept DWG).
 */
async function viewportsOf(view: Opened, owner: string): Promise<ViewportView[]> {
  const records = await Promise.all(view.saves.cellsOf(owner).map(({ cell }) => cellRecordsOf(view, cell)));
  const partial = PartialDocument.open(savedHead(view).head);
  for (const cellRecords of records) partial.load(cellRecords);
  const viewports: ViewportView[] = [];
  for (const cellRecords of records) {
    for (const [handle] of cellRecords) {
      const entity = partial.object(handle);
      const shown = entity instanceof Viewport ? viewportViewOf(entity) : null;
      if (shown !== null) viewports.push(shown);
    }
  }
  return viewports;
}

/**
 * A document of its own for a plan to change (annotation PRD D9, D17; the plans' `*_NEEDS`): the head with this session's edits, the
 * blocks' records, and the cells named (the whole of a layout `owner` when given, and the cell of each handle). The plan edits it, and
 * its command, not the document, goes on.
 */
async function freshDocument(view: Opened, owner: string | readonly string[] | null, handles: readonly string[]): Promise<CadDocument> {
  const spaces = owner === null ? [] : typeof owner === 'string' ? [owner] : owner;
  const saved = savedHead(view);
  const partial = PartialDocument.open(saved.head);
  partial.load(saved.blocks);
  const names = new Set<string>(spaces.flatMap((space) => view.saves.cellsOf(space).map(({ cell }) => cell)));
  for (const handle of handles) {
    const cell = view.saves.cellOf(handle);
    if (typeof cell === 'string') names.add(cell);
  }
  // The edit layer stands for the records it holds (annotation PRD D24): a cell's older copy of one is left out, and the unsaved ones
  // of these layouts are loaded from the edit layer itself, so that a sheet with shapes not saved yet is read whole.
  const owners = new Set<string>(spaces);
  for (const name of names) owners.add(name.split(':')[0]);
  for (const name of names) {
    try {
      partial.load((await editedCellOf(view, name)).filter(([handle]) => !view.builder.isEdited(handle)));
    } catch (error) {
      // A cell the server doesn't have yet holds unsaved records only.
      if (!(error instanceof HttpStatusError && error.status === 404)) throw error;
    }
  }
  const everything = view.builder.currentRecords().head.records;
  const unsaved: [string, RecordObject][] = [];
  for (const [handle, record] of everything) {
    if (saved.head.records.has(handle) || !view.builder.isEdited(handle)) continue;
    const cell = view.saves.cellOf(handle);
    if (typeof cell === 'string' && owners.has(cell.split(':')[0])) unsaved.push([handle, record]);
  }
  if (unsaved.length > 0) partial.load(unsaved);
  return partial.document;
}

/** The snaps' geometry, every layer drawn (§5.24): one per document the builder opens. */
let snapGeometry: { document: unknown; geometry: EntityGeometry } | null = null;

function geometryOf(document: CadDocument): EntityGeometry {
  if (snapGeometry === null || snapGeometry.document !== document) snapGeometry = { document, geometry: new EntityGeometry(new DrawContext(document, textOptions()), 'all') };
  return snapGeometry.geometry;
}

/**
 * A drawing tool's command, an undo or a redo (D12, §5.33): its operations go into the builder's edit layer, and each
 * layout it changed gets its edit layer's tiles and snaps again.
 */
async function edit(view: Opened, request: Extract<ViewRequest, { type: 'draw' | 'undo' | 'redo' }>): Promise<void> {
  const started = performance.now();
  let command: Command | null;
  let operations: readonly Operation[] = [];
  const said: string[] = [];
  if (request.type === 'draw') {
    const surveyed = request.drafts.some((draft) => draft.kind === 'point' && draft.survey !== undefined);
    // The next number is the whole drawing's to give (surveying PRD D5).
    if (surveyed) await view.points.read();
    const { document } = view.builder.entities([]);
    const owner = document.blockRecords.entries().find((record) => record.handle.toString(16).toUpperCase() === request.owner);
    if (owner === undefined) throw new Error(`The drawing has no block record ${request.owner}.`);
    // The user's current style (#761 §4.4): its layer, colour, linetype and lineweight, else the header's current layer.
    const tables: PropertyTables = { layer: (layer) => document.layers.get(layer), lineType: (lineType) => document.lineTypes.get(lineType) };
    const current = request.current ?? [];
    // Styles PRD D43: new shapes go on Edit layers only; the first Edit layer takes them when the chosen one is not, and none
    // refuses, before anything is added to the drawing.
    const layer = editLayerFor(inCurrentStyle([], current, tables, currentLayer(document)), new DrawContext(document).layers);
    if (layer === undefined) {
      post({ type: 'said', message: 'noEditLayer' });
      return;
    }
    const setup = surveyed ? surveySetup(stylesHost(view), request.name, request.pointLabels) : null;
    // D28, D29 of the leftovers PRD: the corners' heights, as the command was given them.
    const make = (draft: Draft): Entity => {
      const { entity, flat } = placedEntity(draft, request.corners ?? []);
      if (flat) said.push('heightFirstCorner');
      return entity;
    };
    const drawn = setup === null ? { entities: request.drafts.map(make), taken: false } : surveyEntities(request.drafts, setup, view.points.index, make);
    if (drawn.taken) said.push('pointNumberTaken');
    // Styles PRD D39: TEXT's and MTEXT's entities, in the current text style, join the drafts.
    const entities = [...drawn.entities, ...textEntities(document, request.texts ?? [], request.scale)];
    // Linked mode (§5.42): a vertex at a snapped point shares a node; the entities there change in the same command.
    const linked = await linkNewEntities(view, request.owner, entities, request.links ?? []);
    inCurrentStyle(entities, current, tables, layer);
    // Print spaces round: a line on a sheet with a print-size line style gets the linetype scale that draws it at the sheet's size.
    if (view.sheetOwners.has(request.owner)) {
      const sheetPrint = await printScaleOfOwner(stylesHost(view), request.owner);
      for (const entity of entities) settleLineTypeScale(entity, sheetLineTypeFactor(sheetPrint, modelPrintScaleOf(view)));
    }
    // PCB PRD §5.4 L6: a pin, a pad and the pin 1 marker go on the layer of their PCB role, whatever the current layer is. The entities of
    // the drafts come first and in their order (a survey's do not, and it has no PCB drafts), so a draft's entity is the one at its place.
    const byLayer = new Map<Layer | null, Entity[]>();
    entities.forEach((entity, place) => {
      const own = surveyed || place >= request.drafts.length ? null : pcbDraftLayer(document, request.drafts[place]);
      const key = own ?? layer;
      byLayer.set(key, [...(byLayer.get(key) ?? []), entity]);
    });
    command = [...byLayer].reduce<Command | null>((all, [own, group]) => {
      const made = addEntitiesCommand(request.name, group, owner, own, view.seed);
      return all === null ? made : joined(all, made);
    }, null)!;
    placeNew(view, request.owner, document, entities, command.operations);
    if (setup !== null) command = joined(setup.command, command);
    if (linked.length > 0) command = withReplaced(command, replaceCommand(request.name, linked));
    // The first link of a drawing registers its application id (§5.42): in the same command, so undo takes it back.
    if (linked.length > 0 || entities.some((entity) => linksOf(entity).size > 0)) command = withAppId(view, command);
    // PCB PRD §5.5 C4: a wire drawn onto another's middle gets its junction in the same command.
    command = await pcbFollowersInCommand(stylesHost(view), request.owner, command);
    command = recorded(view, command);
    operations = command.operations;
  } else {
    const step = historyStep(view, request.type);
    command = step?.command ?? null;
    operations = step?.operations ?? [];
  }
  await applyEdit(view, operations, command === null ? [] : ownersOf(command), started, [], said);
}

/**
 * The selected entities with their records as they stand, from the cell their snaps came from or the edit layer. With
 * `track` (a command that changes them) a record loaded from a cell is noted for the save, measured as the import measured
 * it, and its cell is drawn again afterwards; a copy only reads.
 *
 * Who knows a shape by its handle alone says no cell: the enclosure's window turns a board's copy over that nobody has touched since
 * the drawing was opened. A command looks up where such a shape is, or it would find nothing, change nothing and say nothing.
 */
async function readShapes(view: Opened, entities: readonly SelectedEntity[], track: boolean): Promise<{ entity: Entity; records: [string, RecordObject][] }[]> {
  if (track) {
    const unknown = entities.filter(({ handle, cell }) => cell === null && view.saves.cellOf(handle) === undefined && view.builder.record(handle) === undefined);
    if (unknown.length > 0) await placeLoaded(view, view.layoutOwners, unknown.map(({ handle }) => handle));
  }
  const found = await inCells(view, entities, ({ handle, cell }, name, records) => {
    const entity = view.builder.entityRecords(handle, records);
    if (entity === null || !track || name === null) return entity;
    noteLoaded(view, handle, entity, name);
    if (cell !== null) view.changedCells.set(handle, cell);
    return entity;
  });
  return found.filter((entity) => entity !== null);
}

/**
 * Records a plan read from the cells (`freshDocument`) and changes or removes, which the session had not touched yet: each entity is noted
 * for the save with the cell it is in, measured, as a selected one is (`readShapes`), with the records that travel with it, and its cell is
 * drawn again without its old copy. The save took such a record for the head's: a view of a sheet changed after the drawing was opened was
 * saved in the head beside its cell, and the drawing no longer opened ("Record 27F is loaded twice", annotation PRD D38). Only the cells of
 * `owners` are read, and only until every handle is found.
 */
async function placeLoaded(view: Opened, owners: readonly string[], handles: readonly string[]): Promise<void> {
  const wanted = new Set(handles.filter((handle) => view.saves.cellOf(handle) === undefined));
  for (const owner of owners) {
    for (const { cell } of view.saves.cellsOf(owner)) {
      if (wanted.size === 0) return;
      let records: CellRecords;
      try {
        records = await editedCellOf(view, cell);
      } catch (error) {
        // A cell the server doesn't have yet holds records this session placed, which are known already.
        if (error instanceof HttpStatusError && error.status === 404) continue;
        throw error;
      }
      const keyed = { key: cell, records };
      for (const [handle] of records) {
        if (!wanted.has(handle)) continue;
        const found = view.builder.entityRecords(handle, keyed);
        if (found === null) view.saves.loaded(handle, { cell, entity: false, primitives: 0, box: null });
        else {
          noteLoaded(view, handle, found, cell);
          for (const [key] of found.records) wanted.delete(key);
          const index = view.cellNumbers.get(cell);
          if (index !== undefined) view.changedCells.set(handle, index);
        }
        wanted.delete(handle);
      }
    }
  }
}

/** An entity's records are its cell's: a change is saved there, measured as the import measured it. */
function noteLoaded(view: Opened, handle: string, { entity, records }: { entity: Entity; records: [string, RecordObject][] }, cell: string): void {
  const { document } = view.builder.entities([]);
  const { box, primitives } = measurerOf(document).measure(entity);
  for (const [key] of records) {
    view.saves.loaded(key, key === handle ? { cell, entity: true, primitives, box } : { cell, entity: false, primitives: 0, box: null, with: handle });
  }
}

/**
 * What `each` makes of the entities, in their order, with the cell each lies in: its name, and its records where the server has
 * it. The entities are gone through cell by cell, so each cell is read once, and only the cells that the edit will draw again
 * are held: thousands lie in a few.
 */
async function inCells<T>(
  view: Opened,
  entities: readonly SelectedEntity[],
  each: (entity: SelectedEntity, cell: string | null, records: KeyedCellRecords | null) => T,
): Promise<T[]> {
  const groups = new Map<string | null, number[]>();
  entities.forEach(({ handle, cell }, i) => {
    // A new entity's cell, or a saved one's, is the saves' to know; the edit layer holds its records.
    const name = (cell !== null ? view.cells[cell]?.name : view.saves.cellOf(handle)) ?? null;
    const group = groups.get(name);
    if (group === undefined) groups.set(name, [i]);
    else group.push(i);
  });
  const made: T[] = new Array<T>(entities.length);
  for (const [name, places] of groups) {
    const records = name !== null && view.cellVersions.has(name) ? { key: name, records: await editedCellOf(view, name) } : null;
    for (const place of places) made[place] = each(entities[place], name, records);
  }
  return made;
}

/** The modify commands a PCB drawing refuses, by the id the page names its request with (PCB PRD F7). */
const PCB_REFUSED_MODIFY: ReadonlySet<string> = new Set(MODIFY_COMMANDS.filter((command) => pcbUseOf(command) === 'refuse').map((command) => command.id));

/**
 * A modify command (§5.37): each selected entity's records as they stand, from the cell its snaps came from or the edit
 * layer, go into the command. A record loaded from a cell is saved back to it, measured as the import measured it. The
 * cells whose entities it changed are drawn again without them.
 */
async function modify(view: Opened, request: Extract<ViewRequest, { type: 'modify' }>): Promise<void> {
  const started = performance.now();
  // PCB PRD F7: the page greys out what a PCB drawing refuses, and runs none of it; the worker refuses it as well.
  if (isPcbKind(view.kind) && PCB_REFUSED_MODIFY.has(request.name)) {
    await applyEdit(view, [], [], started, [], ['pcbRefused']);
    return;
  }
  // Styles PRD D27, D28: Insert symbol, Hotspot, Snap point and a point's symbol, with copy on use in the same command.
  if (request.change.kind === 'symbol') {
    await symbolModify(stylesHost(view), { name: request.name, owner: request.owner, entities: request.entities, op: request.change.op, uses: request.styles, scale: modelPrintScaleOf(view), current: request.current, pointLabels: request.pointLabels });
    return;
  }
  // PCB PRD §5.5: a design's own changes, a component's copy, a placed gate, ANNOTATE, an excluded check (./worker/pcb-modify.ts).
  if (request.change.kind === 'pcb') {
    await pcbModify(stylesHost(view), request, request.change);
    return;
  }
  // PCB PRD §5.8 J5, J7: a drawing's references to other documents (./worker/reference-links.ts).
  if (request.change.kind === 'link') {
    await linkModify(stylesHost(view), request, request.change);
    return;
  }
  // Multi-board PRD D20: the numbers of an enclosure's case (./worker/case-modify.ts).
  if (request.change.kind === 'case') {
    await caseModify(stylesHost(view), request.name, request.change.settings);
    return;
  }
  // Surveying PRD D5: each point gets a number of its own.
  if (request.change.kind === 'renumber') {
    await renumberPoints(stylesHost(view), request, request.change);
    return;
  }
  // Surveying PRD D23: the parcel becomes a closed shape for every part.
  if (request.change.kind === 'divide') {
    await divideParcel(stylesHost(view), request, request.change);
    return;
  }
  // Annotation PRD D17, M2, M6: blocks, attributes and text styles (./worker/annotation-modify.ts).
  if (isAnnotationChange(request.change)) {
    await annotationModify(stylesHost(view), request, request.change);
    return;
  }
  // Annotation PRD D4 to D8, D23: dimensions, leaders, labels, tables (./worker/annotations/worker-glue.ts); each op is one command.
  if (isAnnotateChange(request.change)) {
    await annotateChange(stylesHost(view), request, request.change);
    return;
  }
  // Annotation PRD D5, D28: a grip or a panel row of dimensions builds their blocks again.
  if ((request.change.kind === 'grip' || request.change.kind === 'properties') && (await dimensionEditModify(stylesHost(view), request))) return;
  // Annotation PRD D9, D10, D26: sheets, views, pictures and PDF underlays (./worker/sheet-modify.ts).
  if (isSheetChange(request.change)) {
    await sheetModify(stylesHost(view), request, request.change);
    return;
  }
  const connect = request.change.kind === 'kernel' && request.change.op.op === 'connect' ? request.change.op : null;
  if (connect?.again === true) {
    // The first click of this double-click connected the first object alone. Only that very step is taken back, never another one:
    // when it changed nothing, both together would change nothing either, and the user has read why (leftovers PRD D40).
    if (view.connected === null || view.history.last !== view.connected) {
      await applyEdit(view, [], [], started, [], []);
      return;
    }
    await edit(view, { type: 'undo' });
  }
  if (connect !== null) view.connected = null;
  const found = await readShapes(view, request.entities, true);
  // D17 (M7): in the Animate mode, a move, a turn, a scale, a grip or a colour at the current time becomes a key of the open clip and the shapes stay
  // as drawn. The shapes are posed first, so the edit works on what the user sees; `keyedCommand` below turns the result into the keys.
  const animate = request.animate;
  const keyedEdit = animate === undefined ? null : keyedEditOf(request.change);
  const animationCopies = { detached: (records: readonly (readonly [string, RecordObject])[]) => view.builder.detached(records)[0] as Entity };
  const rests = keyedEdit === null || animate === undefined ? null : posedShapes(found, animate, { clips: heldClips() }, { ...animationCopies, encode: (entity, place) => new PartEncoder().entity(entity, place) });
  // Styles PRD D21: a linetype the drawing lacks is added in the same command as the change that sets it.
  const styled = await styledChange(stylesHost(view), request.name, request.change, request.styles);
  const change = styled.change;
  // DETACHALL with nothing selected (D11): every linked entity of the drawing, from every cell.
  if (change.kind === 'node' && change.op.op === 'detachAll' && change.op.drawing === true) found.push(...(await linkedEntities(view)));
  const refused: string[] = [];
  const said: string[] = [];
  let command: Command | null = null;
  // An array's copies are a transform's, under new handles (§5.40); its path is the first entity, and not copied.
  const plan = change.kind === 'kernel' ? copyPlan(change.op, change.op.op === 'arrayPath' && found.length > 0 ? [view.builder.detached(found[0].records)[0] as Entity] : []) : null;
  if (change.kind === 'erase') {
    if (found.length > 0) command = await releaseInCommand(stylesHost(view), request.owner, eraseCommand(request.name, found.map((f) => f.records)));
  } else if (change.kind === 'stripRemove') {
    // 3D views PRD D45: the points and the picture of a strip, in every cell. What the user drew stays, on their layers too.
    const strip = stripOfDrawing(view.builder.entities([]).document);
    const cells = view.saves.cellsOf(request.owner).map(({ cell }) => cell);
    const collected = strip === null ? [] : await collectEntities(view, cells, [request.owner], (entity) => isCollected(entity, strip.layers), new Set());
    if (collected.length === 0) said.push('stripNone');
    else command = eraseCommand(request.name, collected.map(({ records }) => records));
  } else if (change.kind === 'kernel' && plan === null) {
    command = await kernelCommand(view, request.name, request.owner, found, change.op, refused, said);
    // Split's shared node (D8) may be the drawing's first link, which registers its application id (§5.42).
    if (command !== null && change.op.op === 'split' && change.op.link === true) command = withAppId(view, command);
  } else if (change.kind === 'labels') {
    command = labelCommand(view, request.name, found, said);
  } else if (change.kind === 'node') {
    command = nodeCommand(view, request.name, found, change.op, said);
    // The first link of a drawing registers its application id (§5.42).
    if (command !== null && change.op.op === 'linkVertices') command = withAppId(view, command);
  } else if (change.kind === 'grip' || change.kind === 'corners' || change.kind === 'properties' || change.kind === 'match' || change.kind === 'style') {
    command = await changeEntities(view, request.name, found, change, { refused, said }, request.owner, request.pointLabels, styled.patterns);
    // A comment, or a plane's fill, is MERCATOR xdata, which both file formats drop unless its application id is registered
    // (styles PRD D42, D34): the first one registers it in the same command.
    if (command !== null && change.kind === 'properties' && change.changes.some((c) => c.key === 'comment')) command = withAppId(view, command, COMMENT_APP);
    else if (command !== null && (change.kind === 'style' || change.kind === 'match' || (change.kind === 'properties' && change.changes.some((c) => ['fill', 'pattern', 'shading', 'backgroundColor', 'paperHeight'].includes(c.key))))) command = withAppId(view, command, STYLE_APP);
  } else {
    // A transform (M5b), or an array (M5e: one copy of the entities under each matrix, the array path's own path left
    // out): each entity's records copied out of the document and changed; a type without rules is left as it was, and
    // the command line names it.
    const matrices = plan !== null ? plan.matrices : change.kind === 'transform' ? [change.matrix] : [];
    const copy = plan !== null || (change.kind === 'transform' && change.copy);
    const changed: { records: [string, RecordObject][]; entity: Entity }[] = [];
    for (const matrix of matrices) {
      for (const { records } of found.slice(plan?.skip ?? 0)) {
        const handles = copy ? new Map(records.map(([key]) => [key, view.seed.take()])) : undefined;
        const entity = view.builder.detached(records, handles)[0] as Entity;
        try {
          // A fit onto points can stretch (surveying PRD D21): the matrix is then no similarity, and arcs stay arcs.
          if (change.kind === 'transform' && change.affine === true) convertEntity(entity, ([x, y]) => [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]]);
          else transformEntity(entity, matrix);
          changed.push({ records, entity });
        } catch (error) {
          if (!(error instanceof TransformRefused)) throw error;
          refused.push(error.typeName);
        }
      }
    }
    // Followups PRD D32: a part, a wire or a label that moved on a schematic sheet lands on its grid, where it can be wired.
    await settleOnSheet(stylesHost(view), request.owner, changed, copy);
    // Nodes (§5.42): a copy has none; a move frees what it shares with geometry it leaves, and the rest goes along.
    if (copy) {
      changed.forEach((c) => detachVertices(c.entity, null));
      changed.forEach((c) => leaveSurvey(c.entity));
    }
    // Styles PRD D35: a copied plane names the copies of its boundary, or is not associative.
    if (copy) remapCopies(changed.map((c) => ({ old: c.records[0][0], entity: c.entity })));
    else await nodesAfterMove(view, request.owner, changed.map((c) => c.entity), said);
    // Annotation PRD D4, D6, D28: a dimension has its picture built again from its new points, a copy in a block of its own, and a copy
    // follows the copy of its shape. A dimension moved without its shapes follows nothing from now on.
    const pictures = await transformPictures(
      stylesHost(view),
      request.owner,
      request.name,
      changed.flatMap((c) => (c.entity instanceof Dimension ? [{ before: view.builder.detached(c.records)[0] as Entity, entity: c.entity, fresh: copy } satisfies TransformedDimension] : [])),
      copy ? changed.map((c) => ({ old: c.records[0][0], entity: c.entity })) : null,
      new Set(changed.map((c) => c.records[0][0])),
    );
    if (changed.length > 0 && copy) {
      const copies = changed.map((c) => c.entity);
      const numbered = await numberCopies(stylesHost(view), request.name, copies, false);
      command = newEntitiesCommand(request.name, copies);
      const { document } = view.builder.entities([]);
      for (const owner of new Set(copies.map((copy) => handleKeyOf(copy.owner)))) {
        const own = copies.filter((copy) => handleKeyOf(copy.owner) === owner);
        const handles = new Set(own.flatMap((copy) => entityRecordHandles(copy)));
        placeNew(view, owner, document, own, command.operations.filter((operation) => handles.has(operation.handle ?? '')));
      }
      if (pictures !== null) command = joined(pictures, command);
      if (numbered !== null) command = joined(command, numbered);
    } else if (changed.length > 0) {
      command = replaceCommand(request.name, changed);
      if (pictures !== null) command = joined(pictures, command);
    }
  }
  if (rests !== null && keyedEdit !== null && animate !== undefined && command !== null) command = keyedCommand(request.name, command, rests, keyedEdit, animate, said, animationCopies);
  if (command === null) {
    styled.revert();
    await applyEdit(view, [], [], started, refused, said);
    return;
  }
  // Styles PRD D35: the planes that name what it changed follow, in the same command.
  command = await withAssociates(view, request.owner, styled.join(command));
  command = recorded(view, command);
  if (connect !== null) view.connected = command;
  await applyEdit(view, command.operations, ownersOf(command), started, refused, said);
}

/**
 * Styles PRD D7, D33: a plane made by PLANE, the associative HATCH of a boundary the page found among the drawing's curves,
 * in the current fill style, on the current layer when that is an Edit layer. The boundary entities it names are stubs with
 * their handles: the file formats write the handle, which is all a named entity needs there.
 */
async function addPlane(view: Opened, request: Extract<ViewRequest, { type: 'plane' }>): Promise<void> {
  const started = performance.now();
  const { document } = view.builder.entities([]);
  const owner = document.blockRecords.entries().find((record) => record.handle.toString(16).toUpperCase() === request.owner);
  if (owner === undefined) throw new Error(`The drawing has no block record ${request.owner}.`);
  const stub = (id: string): Entity => {
    const line = new Line();
    line.handle = parseInt(id, 16);
    return line;
  };
  // The current fill can be a style drawing's pattern, which comes along in the same command (styles PRD D34).
  const styled = await styledChange(stylesHost(view), request.name, { kind: 'properties' as const, changes: [{ key: 'pattern', value: request.fill.pattern }] }, request.styles);
  const pattern = styled.change.changes[0].value as string;
  const hatch = hatchFromDraft(request.draft, { ...request.fill, pattern }, stub, request.printScale, { pattern: patternsFor(view, styled.patterns) });
  const tables: PropertyTables = { layer: (layer) => document.layers.get(layer), lineType: (lineType) => document.lineTypes.get(lineType) };
  const layer = editLayerFor(inCurrentStyle([hatch], request.current ?? [], tables, currentLayer(document)), new DrawContext(document).layers);
  if (layer === undefined) {
    styled.revert();
    post({ type: 'said', message: 'noEditLayer' });
    return;
  }
  let command = addEntitiesCommand(request.name, [hatch], owner, layer, view.seed);
  placeNew(view, request.owner, document, [hatch], command.operations);
  command = styled.join(command);
  // The plane's fill marks (printScale, background) are MERCATOR_STYLE xdata: register its application id with it.
  command = withAppId(view, command, STYLE_APP);
  command = recorded(view, command);
  await applyEdit(view, command.operations, ownersOf(command), started);
}

/**
 * Styles PRD D35: the associative planes that name what `command` changed follow it, in the same command (one undo step).
 * The planes of the command itself are taken as it leaves them; the others are found in the cells whose box meets the
 * changed entities, and in the owner's edit layer. A plane whose boundary no longer closes around its seed, or that lost
 * a boundary entity, becomes non-associative where it stands; one moved without its boundary does too.
 */
async function withAssociates(view: Opened, owner: string, command: Command): Promise<Command> {
  // `parts` are the records of a 3D polyline's corners as that state of the command has them (D32 of the leftovers PRD).
  const decode = (handle: string, record: RecordObject, parts: readonly (readonly [string, RecordObject])[] = []): Entity | null => {
    const object = view.builder.detached([[handle, record], ...parts.filter(([key]) => key !== handle)])[0];
    return object instanceof Entity ? object : null;
  };
  // PCB PRD §5.5 C4: the wires stay on what they ended on, and the junctions follow; first, so the planes and dimensions see them.
  command = await pcbFollowersInCommand(stylesHost(view), owner, command);
  const change = boundaryChange(command, decode);
  // Annotation PRD D6, D28: the dimensions that follow the changed shapes move in the same command.
  command = await followInCommand(stylesHost(view), owner, command, change.changed, change.removed);
  // Sheets round: a view whose scale or turn changed gets its north arrow and scale bar made again in this command.
  command = await viewFollowersInCommand(stylesHost(view), owner, command);
  const inCommand = new Map<string, { records: [string, RecordObject][]; entity: Hatch }>();
  for (const operation of command.operations) {
    if (operation.op !== 'put' || operation.record.$t !== 'Hatch') continue;
    const entity = decode(operation.handle, operation.record);
    if (entity instanceof Hatch && entity.isAssociative) inCommand.set(operation.handle, { records: [[operation.handle, operation.record]], entity });
  }
  if (change.changed.size === 0 && change.removed.size === 0 && inCommand.size === 0) return command;
  const names = new Set([...change.changed.keys(), ...change.removed]);
  const { document } = view.builder.entities([]);
  const measure = (entity: Entity) => measurerOf(document).measure(entity).box;
  const cellsMeeting = (boxes: readonly (readonly number[])[]): string[] =>
    view.cells.filter((cell) => cell.owner === owner && cell.box !== null && view.cellVersions.has(cell.name) && boxes.some((box) => boxesMeet(cell.box!, box))).map((cell) => cell.name);
  const searched = change.before.map(measure).filter((box): box is NonNullable<typeof box> => box !== null);
  const found = names.size === 0 || searched.length === 0 ? [] : await collectEntities(view, cellsMeeting(searched), [owner], (entity) => entity instanceof Hatch && entity.isAssociative && boundaryHandles(entity).some((handle) => names.has(handle)), new Set(inCommand.keys()));
  const planes = [...inCommand.values(), ...found.map((f) => ({ records: f.records, entity: f.entity as Hatch }))];
  if (planes.length === 0) return command;
  // A plane in the command that moved without any of its boundary is on its own now.
  const alone = planes.filter((plane) => inCommand.has(handleKeyOf(plane.entity)) && !boundaryHandles(plane.entity).some((handle) => names.has(handle) || inCommand.has(handle)));
  for (const plane of alone) detach(plane.entity);
  // The boundary entities that stayed, for the planes' regeneration: from the cells their planes' boxes meet.
  const needed = new Set(planes.flatMap((plane) => boundaryHandles(plane.entity)).filter((handle) => !change.changed.has(handle)));
  const boxes = planes.map((plane) => measure(plane.entity)).filter((box): box is NonNullable<typeof box> => box !== null);
  const still = new Map<string, Entity>();
  if (needed.size > 0) {
    for (const record of await collectEntities(view, cellsMeeting(boxes), [owner], (entity) => needed.has(handleKeyOf(entity)), new Set())) still.set(handleKeyOf(record.entity), record.entity);
  }
  const { regenerated, detached } = updateAssociative(
    planes.map((plane) => plane.entity).filter((hatch) => !alone.some((a) => a.entity === hatch)),
    { changed: change.changed, removed: change.removed },
    (handle) => still.get(handle) ?? null,
  );
  const touched = new Set<Hatch>([...regenerated, ...detached, ...alone.map((a) => a.entity)]);
  const replaced = planes.filter((plane) => touched.has(plane.entity) && typeof plane.records[0]?.[1]['$k'] === 'number');
  return replaced.length === 0 ? command : withReplaced(command, replaceCommand(command.name, replaced));
}

/**
 * Records an edit command in the history (§5.45): entities it removes (an erase, a kernel tool's) also leave the groups
 * that hold them, in the same command, so one undo restores both.
 */
function recorded(view: Opened, given: Command): Command {
  const command = designInRecords(view, given);
  const net = new Map<string, boolean>();
  for (const operation of command.operations) if (operation.op !== 'header') net.set(operation.handle, operation.op === 'remove');
  const removed = new Set([...net].filter(([, gone]) => gone).map(([handle]) => handle));
  const dropped = removed.size === 0 ? null : dropMembers(view.groupRecords, removed);
  const whole = dropped === null || dropped.operations.length === 0 ? command : withReplaced(command, { name: command.name, ...dropped });
  if (whole !== command) for (const operation of dropped!.operations) view.saves.loaded(operation.handle ?? '', HEAD_PLACE);
  view.parts.record(view, whole);
  return whole;
}

/**
 * A kernel tool's command (§5.37, M5c): S8's kernel runs on detached copies of the entities, and what it made replaces
 * each (the first piece keeps the entity's handle and place, even as another type) or is added (new handles from the
 * seed, placed as new entities are). One command: the operations in order, the inverses in reverse. Null when it changed
 * nothing; what it could not do goes to `refused` and `said`.
 */
async function kernelCommand(
  view: Opened,
  name: string,
  owner: string,
  found: readonly { entity: Entity; records: [string, RecordObject][] }[],
  op: KernelOp,
  refused: string[],
  said: string[],
): Promise<Command | null> {
  const copies = found.map(({ records }) => ({ records, entity: view.builder.detached(records)[0] as Entity }));
  if (copies.length === 0) return null;
  // A block's entities as copies under new handles, for the insert EXPLODE takes apart.
  // A dimension of the block is kept as it was drawn: its picture is built again against that, not against the dimension EXPLODE moved (D28).
  const pristine = new Map<Entity, Entity>();
  const contents = (insert: Insert): Entity[] =>
    (insert.block?.entities ?? []).map((source) => {
      const records = new PartEncoder().entity(source, 0);
      const made = view.builder.detached(records, new Map(records.map(([key]) => [key, view.seed.take()])))[0] as Entity;
      if (made instanceof Dimension) pristine.set(made, view.builder.detached(records)[0] as Entity);
      return made;
    });
  // Line tools PRD SC8, D28: a POINT that Connect moves takes its node along. A line's end that a tool moves leaves its
  // node, and the lines that share it stay (D18, as in Pythagoras). Read before the kernel, which may change the copy in place.
  const before = new Map(op.op === 'connect' ? copies.map((c) => [c.entity, pointPlace(c.entity)] as const) : []);
  const outcome: KernelOutcome = runKernel(copies.map((c) => c.entity), op, contents);
  refused.push(...outcome.refused);
  said.push(...outcome.said);
  if (op.op === 'stretch') {
    const stretched = outcome.replaced.flatMap(({ original, pieces }) => pieces.map((entity) => ({ records: copies.find((c) => c.entity === original)!.records, entity })));
    await settleOnSheet(stylesHost(view), owner, stretched, false);
  }
  const moves: { node: NodeId; from: Vec2; to: Vec2 }[] = [];
  for (const { original, pieces } of outcome.replaced) {
    const was = before.get(original);
    const now = pieces.length === 1 ? pointPlace(pieces[0]) : null;
    if (was && now && distance(was.at, now.at) > GEOMETRY_TOLERANCE) moves.push({ node: was.node, from: was.at, to: now.at });
  }
  // A rebuilt entity keeps the links of the vertices that stayed at their point (§5.42); the rest are free.
  for (const { original, pieces } of outcome.replaced) {
    for (const piece of pieces) {
      keepLinks(original, piece, GEOMETRY_TOLERANCE);
      detachMoved(piece, GEOMETRY_TOLERANCE);
    }
  }
  // D8, SC28: Split in linked mode gives the two ends at each cut one new node, as Pythagoras' invisible point is.
  if (op.op === 'split' && op.link === true) {
    for (const junction of outcome.junctions ?? []) shareNode(outcome.replaced.flatMap((r) => r.pieces), junction, newJunction(view)());
  }

  const commands: Command[] = [];
  // The lines that share a carried node follow it, in the same command (§5.42, as a linked grip's do).
  if (moves.length > 0) {
    const neighbours = new Map<string, { records: [string, RecordObject][]; entity: Entity }>();
    const moved = outcome.replaced.filter((r) => r.pieces.length === 1).map((r) => ({ records: copies.find((c) => c.entity === r.original)!.records, entity: r.pieces[0] }));
    await moveSharedNodes(view, owner, moved, moves, neighbours);
    if (neighbours.size > 0) commands.push(replaceCommand(name, [...neighbours.values()]));
  }
  // Annotation PRD D4, D6: a stretched dimension has its picture built again from its new points (it keeps its block).
  const stretched: TransformedDimension[] = outcome.replaced.flatMap(({ original, pieces }) => {
    const records = copies.find((c) => c.entity === original)?.records;
    return !(original instanceof Insert) && pieces.length > 0 && pieces[0] instanceof Dimension && records !== undefined ? [{ before: view.builder.detached(records)[0] as Entity, entity: pieces[0], fresh: false } satisfies TransformedDimension] : [];
  });
  // An EXPLODEd block's dimensions are new ones: each gets a block of its own.
  // The pieces are in `replaced` (the insert's), not in `added`; `pristine` holds each as it was drawn, before the insert's similarity.
  for (const { original, pieces } of outcome.replaced) {
    if (!(original instanceof Insert)) continue;
    for (const piece of pieces) if (piece instanceof Dimension) stretched.push({ before: pristine.get(piece) ?? piece, entity: piece, fresh: true });
  }
  if (stretched.length > 0) {
    const pictures = await transformPictures(stylesHost(view), owner, name, stretched, null, new Set(found.map((f) => f.records[0][0])));
    if (pictures !== null) commands.push(pictures);
  }
  const added: Entity[] = [...outcome.added];
  for (const { original, pieces } of outcome.replaced) {
    const { records } = copies.find((c) => c.entity === original)!;
    if (pieces.length === 0) {
      commands.push(eraseCommand(name, [records]));
      continue;
    }
    pieces[0].handle = original.handle;
    numberParts(pieces[0], view.seed);
    commands.push(replaceCommand(name, [{ records, entity: pieces[0] }]));
    added.push(...pieces.slice(1));
  }
  if (added.length > 0) {
    for (const entity of added) {
      entity.handle = view.seed.take();
      numberParts(entity, view.seed);
    }
    const adding = newEntitiesCommand(name, added);
    commands.push(adding);
    const { document } = view.builder.entities([]);
    for (const owner of new Set(added.map((entity) => handleKeyOf(entity.owner)))) {
      const own = added.filter((entity) => handleKeyOf(entity.owner) === owner);
      const handles = new Set(own.flatMap((entity) => entityRecordHandles(entity)));
      placeNew(view, owner, document, own, adding.operations.filter((operation) => handles.has(operation.handle ?? '')));
    }
  }
  if (commands.length === 0) return null;
  return {
    name,
    operations: commands.flatMap((c) => c.operations),
    inverses: commands.slice().reverse().flatMap((c) => c.inverses),
  };
}

/** A POINT's own node, which the lines on it name, and where it is (line tools PRD SC8); null for what is no POINT. */
function pointPlace(entity: Entity): { readonly node: NodeId; readonly at: Vec2 } | null {
  const slot = isPointEntity(entity) ? vertexSlots(entity)[0] : undefined;
  return slot === undefined ? null : { node: pointNode(entity), at: [slot.at[0], slot.at[1]] };
}

/** Gives the free vertices of the pieces at `at` one node (D8): Split's two new ends, in linked mode. */
function shareNode(pieces: readonly Entity[], at: Vec2, node: NodeId): boolean {
  let shared = false;
  for (const piece of pieces) {
    if (isPointEntity(piece)) continue;
    const links = linksOf(piece);
    let any = false;
    for (const slot of vertexSlots(piece)) {
      if (links.has(slot.index) || distance(slot.at, at) > GEOMETRY_TOLERANCE) continue;
      links.set(slot.index, { node, at: [slot.at[0], slot.at[1]] });
      any = true;
    }
    if (any) {
      setLinks(piece, links);
      shared = true;
    }
  }
  return shared;
}

/**
 * A selected entity as it stands now (§5.38): its records from the edit layer where a command put one, or else from its
 * cell, which `loaded` keeps for the request so a selection in one cell reads it once. Null when it is gone.
 */
async function liveEntity(view: Opened, { handle, cell }: SelectedEntity, loaded: Map<string, Promise<CellRecords>>): Promise<{ entity: Entity; records: [string, RecordObject][] } | null> {
  const name = cell !== null ? view.cells[cell]?.name : view.saves.cellOf(handle);
  if (typeof name !== 'string' || !view.cellVersions.has(name)) return view.builder.entityRecords(handle, null);
  let records = loaded.get(name);
  if (records === undefined) {
    records = cellRecordsOf(view, name);
    loaded.set(name, records);
  }
  return view.builder.entityRecords(handle, { key: name, records: await records });
}

/** ARRANGELABELS (surveying PRD D7): the survey points among the selection whose labels find a better place, as one command. */
function labelCommand(view: Opened, name: string, found: readonly Records[], said: string[]): Command | null {
  const points = found.flatMap(({ records }) => {
    const entity = view.builder.detached(records)[0] as Entity;
    return isSurveyPoint(entity) ? [{ records, entity }] : [];
  });
  const moved = new Set(arrangeLabels(points.map((point) => point.entity), labelShows));
  if (moved.size === 0) {
    said.push(points.length === 0 ? 'labelsNoPoints' : 'labelsInPlace');
    return null;
  }
  return replaceCommand(name, points.filter((point) => moved.has(point.entity)));
}

/**
 * A grip edit, the panel's rows or match properties (§5.38): each entity's records copied out of the document and changed
 * (with `copy`, a stretched copy under new handles), then put in place of the old ones as one command. An entity the
 * change does nothing to (a grip it has no rule for, rows it refuses, every one) is left as it was, and the command line
 * names its type. A corner that gets another height can turn a flat polyline into a 3D one (docs/mercator_leftovers_PRD.md D7),
 * in its place and under its handle.
 */
async function changeEntities(
  view: Opened,
  name: string,
  found: readonly { entity: Entity; records: [string, RecordObject][] }[],
  change: Extract<Modification, { kind: 'grip' | 'corners' | 'properties' | 'match' | 'style' }>,
  { refused, said }: { refused: string[]; said: string[] },
  owner: string,
  pointLabels: PointLabelNames,
  patterns: readonly PatternPlan[] = [],
): Promise<Command | null> {
  // Surveying PRD D1: a POINT that gets a number becomes a survey point, whose labels have layers of their own.
  const changesOf = (entity: Entity): readonly PropertyChange[] =>
    change.kind === 'properties' ? change.changes : change.kind === 'style' ? (change.changes[shapeKindOf(entity)] ?? []) : [];
  const survey = found.some((f) => becomesSurveyPoint(f.entity, changesOf(f.entity))) ? surveySetup(stylesHost(view), name, pointLabels) : null;
  const { document } = view.builder.entities([]);
  // The sheet's document knows its paper unit; only a view's rows need it, so only a view's change reads it.
  const sheetDocument = found.some((f) => f.entity instanceof Viewport) ? ((await stylesHost(view).freshDocument?.(owner, [])) as CadDocument | undefined) : undefined;
  const tables: PropertyTables = {
    layer: (layer) => document.layers.get(layer),
    lineType: (lineType) => document.lineTypes.get(lineType),
    pattern: patternsFor(view, patterns),
    labels: survey?.style ?? pointLabelStyle(view),
    // Annotation PRD D1, D2: the style row chooses among the drawing's styles, and a height on paper is set at its scale.
    textStyle: (style) => document.textStyles.get(style),
    printScale: view.styles.scale,
    unitsPerMetre: unitsPerMetreOf(view.styles.insUnits),
    // Annotation PRD D9: a view's scale row sets its height on the paper in the sheet's own unit.
    paperMmPerUnit: sheetDocument === undefined ? 1 : paperMmPerUnitOf(sheetDocument, owner),
  };
  // Print spaces round: a hatch takes the print scale of the layout it is in, and a line on a sheet with a print-size line style its linetype scale.
  const printScale = await printScaleOfOwner(stylesHost(view), owner);
  const onSheet = view.sheetOwners.has(owner);
  const lineFactor = sheetLineTypeFactor(printScale, modelPrintScaleOf(view));
  let matched: PropertyChange[] = [];
  if (change.kind === 'match') {
    const source = await liveEntity(view, change.source, new Map());
    if (source === null) return null;
    matched = generalChanges(source.entity);
  }
  const copy = change.kind === 'grip' && change.copy;
  // The Properties panel's Border (§5.55, M-e; #811): the selected planes' boundary entities take it.
  const border = change.kind === 'style' ? (change.changes.border ?? []) : [];
  const borders = new Set(border.length === 0 ? [] : found.flatMap((f) => boundaryHandles(f.entity)));
  const changed: { records: [string, RecordObject][]; entity: Entity }[] = [];
  // The entities a moved node dragged along (§5.42), by handle: they join the command beside the selection's.
  const neighbours = new Map<string, { records: [string, RecordObject][]; entity: Entity }>();
  // Each selected entity as a copy to change, and whether a rule changed it; the nodes the grips moved.
  const items: { records: [string, RecordObject][]; entity: Entity; done: boolean }[] = [];
  const moves: (NodeMove & { from: Vec2 })[] = [];
  // Corners with another height, in the entity itself or in the 3D polyline that takes its place; null when it has one height.
  const raised = (entity: Entity, heights: readonly CornerHeight[]): Entity | null => {
    const result = withCornerHeights(entity, new Map(heights.map(({ index, height }) => [index, height])));
    if (result === null && !said.includes('heightFlat')) said.push('heightFlat');
    return result;
  };
  for (const { entity: live, records } of found) {
    const handles = copy ? new Map(records.map(([key]) => [key, view.seed.take()])) : undefined;
    let entity = view.builder.detached(records, handles)[0] as Entity;
    if (survey !== null && entity instanceof Point && becomesSurveyPoint(entity, changesOf(entity))) entity = pointToSurveyPoint(entity, survey.block, {}, survey.style);
    let done = false;
    const heightsBefore = cornerHeights(entity);
    const place = !copy && isPointEntity(entity) ? vertexSlots(entity)[0] : undefined;
    if (change.kind === 'grip') {
      for (const move of change.grips) {
        const grip = move.handle === records[0][0] ? findGrip(live, move.at) : null;
        // Alt detaches the vertex: it moves alone, and `detachMoved` below frees its link (§5.42).
        const node = grip === null || copy || move.detach === true ? null : nodeAt(entity, move.at, GEOMETRY_TOLERANCE);
        if (grip !== null && gripEdit(entity, grip, move.to)) {
          done = true;
          const corner = move.height === undefined ? null : gripCorner(entity, grip);
          const was = corner === null ? null : heightsBefore[corner];
          const higher = corner === null ? null : raised(entity, [{ index: corner, height: move.height! }]);
          if (higher !== null) entity = higher;
          if (node !== null) moves.push({ node, from: move.at, to: move.to, ...(higher === null ? {} : { height: { was, now: move.height! } }) });
        }
      }
      if (done && copy) {
        detachVertices(entity, null);
        leaveSurvey(entity);
      }
    } else if (change.kind === 'corners') {
      // The Properties window's list of corners (docs/mercator_leftovers_PRD.md D30): a typed height frees the corner's link,
      // as a typed X or Y does.
      const higher = raised(entity, change.heights);
      if (higher !== null) {
        entity = higher;
        done = true;
        detachRaised(entity, heightsBefore);
      }
    } else if (change.kind === 'style') {
      // A tab of the Properties panel (#811 D2): each entity takes its own kind's changes, and a selected plane's
      // boundary entity the Border's too.
      done = applyStyle(entity, change.changes, tables, borders.has(records[0][0]), printScale);
    } else {
      const changes = change.kind === 'properties' ? change.changes : matched;
      // #811 D8: a hatch's fill keys (Paste style, Apply current properties, the panel) go through its fill.
      done = applyShapeChanges(entity, changes, tables, printScale);
    }
    if (done && (change.kind === 'style' || change.kind === 'properties' || change.kind === 'match')) {
      detachMoved(entity, GEOMETRY_TOLERANCE);
      if (entity instanceof Line) detachRaised(entity, heightsBefore);
      // A point that was corrected is the node its lines name (docs/mercator_leftovers_PRD.md D28): they go along, in the plan
      // and in height.
      const now = place === undefined ? undefined : vertexSlots(entity)[0];
      if (place !== undefined && now !== undefined && (distance(place.at, now.at) > GEOMETRY_TOLERANCE || !sameHeight(place.height, now.height))) {
        moves.push({ node: pointNode(entity), from: place.at, to: now.at, height: { was: place.height, now: now.height } });
      }
    }
    if (done && onSheet) settleLineTypeScale(entity, lineFactor, lineFactor);
    items.push({ records, entity, done });
  }
  // The boundary entities not selected take the Border alone, in the same command; one it does not change stays out of
  // it, and unnamed: the user did not select it.
  if (borders.size > 0) {
    const selected = new Set(found.map((f) => f.records[0][0]));
    for (const boundary of await boundaryEntities(view, found.map((f) => f.entity), selected)) {
      if (applyStyle(boundary.entity, { border }, tables, true, printScale)) items.push({ ...boundary, done: true });
    }
  }
  // A linked vertex's grip moves its node (§5.42): every vertex that names it moves, in this command: the selected
  // entities' too, whether they hold a hot grip or not, and the unselected ones the node reaches.
  if (!copy && moves.length > 0) {
    const movedAlong = await moveSharedNodes(view, owner, items, moves, neighbours);
    for (const item of items) {
      const now = movedAlong.get(item.entity);
      if (now === undefined) continue;
      item.entity = now;
      item.done = true;
    }
  }
  for (const item of items) {
    if (change.kind === 'grip' && !copy && item.done) detachMoved(item.entity, GEOMETRY_TOLERANCE);
    if (item.done) changed.push({ records: item.records, entity: item.entity });
    else refused.push(item.entity.objectName());
  }
  if (changed.length === 0) return null;
  changed.push(...neighbours.values());
  await settleOnSheet(stylesHost(view), owner, changed, copy);
  // The corners of a polyline that is 3D from now on are objects of their own.
  for (const { entity } of changed) numberParts(entity, view.seed);
  if (!copy) return survey === null ? replaceCommand(name, changed) : joined(survey.command, replaceCommand(name, changed));
  const copies = changed.map((c) => c.entity);
  const numbered = await numberCopies(stylesHost(view), name, copies, false);
  const command = newEntitiesCommand(name, copies);
  for (const owner of new Set(copies.map((c) => handleKeyOf(c.owner)))) {
    const own = copies.filter((c) => handleKeyOf(c.owner) === owner);
    const keys = new Set(own.flatMap((c) => entityRecordHandles(c)));
    placeNew(view, owner, document, own, command.operations.filter((operation) => keys.has(operation.handle ?? '')));
  }
  return numbered === null ? command : joined(command, numbered);
}

/** The grips of the selected entities (§5.38), none for a selection past AutoCAD's limit of 100. */
async function answerGrips(view: Opened, request: Extract<ViewRequest, { type: 'grips' }>): Promise<void> {
  const grips: GripPoint[] = [];
  if (request.entities.length <= GRIP_OBJECT_LIMIT) {
    const loaded = new Map<string, Promise<CellRecords>>();
    for (const selected of request.entities) {
      const found = await liveEntity(view, selected, loaded);
      if (found === null) continue;
      const heights = cornerHeights(found.entity);
      for (const grip of entityGrips(found.entity)) {
        const corner = gripCorner(found.entity, grip);
        grips.push({ ...grip, handle: selected.handle, ...(corner === null ? {} : { height: heights[corner] ?? null }) });
      }
    }
  }
  post({ type: 'grips', seq: request.seq, grips });
}

/**
 * The properties panel's rows for the selected entities, or the drawing's current ones with none (§5.38). Since #811
 * (docs/mercator_style_editor_PRD.md D10) also what the Style dialog's answer had: each kind's rows when the selection
 * holds more than one, the planes' Border (their boundary entities' rows, M-e) and the drawing's `$PDMODE` (§5.18).
 */
async function answerProperties(view: Opened, request: Extract<ViewRequest, { type: 'properties' }>): Promise<void> {
  const { document } = view.builder.entities([]);
  const loaded = new Map<string, Promise<CellRecords>>();
  const entities: Entity[] = [];
  for (const selected of request.entities) {
    const found = await liveEntity(view, selected, loaded);
    if (found !== null) entities.push(found.entity);
  }
  const planes = entities.filter((entity) => shapeKindOf(entity) === 'plane');
  const boundary = planes.length === 0 ? [] : await boundaryEntities(view, planes, new Set());
  const kinds = new Set(entities.map(shapeKindOf));
  // The points of a style drawing mark places in a style: they have no number or height.
  const own = (rows: PropertyRow[]): PropertyRow[] => (view.kind === 'Drawing' ? rows : rows.filter((row) => !SURVEY_ROWS.has(row.key)));
  const groups = kindRows(entities);
  if (groups?.point !== undefined) groups.point = { ...groups.point, rows: own([...groups.point.rows]) };
  post({
    type: 'properties',
    seq: request.seq,
    rows: entities.length === 0 ? currentProperties(document.header, request.current) : own(shapeRows(entities)),
    selected: entities.length,
    layers: document.layers.entries().map((layer) => layer.name),
    linetypes: document.lineTypes.entries().map((lineType) => lineType.name),
    kinds: groups,
    kind: kinds.size === 1 ? [...kinds][0] : null,
    planes: planes.length,
    border: borderRows(boundary.map((b) => b.entity)),
    borderless: borderlessCount(planes),
    pointMode: document.header.pointDisplayMode,
    corners: cornersOf(entities),
    pointSource: pointSourceOfSelection(entities),
    simulation: document.header.pcb !== null && isPcbDesign(document) ? partModel(document, document.header.pcb, entities) : null,
  });
}

/** The job and record the one selected surveyed point was made from (docs/mercator_field_notes_PRD.md D42, D51); null for anything else. */
function pointSourceOfSelection(entities: readonly Entity[]): PointSource | null {
  const [entity] = entities;
  return entities.length === 1 && isSurveyPoint(entity) ? pointSourceOf(readKeyValues(entity, SURVEY_APP)) : null;
}

/**
 * The Properties window's list of corners (docs/mercator_leftovers_PRD.md D30): one selected polyline, flat or 3D, gives each
 * corner's place, height (null for none) and whether a point is linked to it. Null for anything else.
 */
function cornersOf(entities: readonly Entity[]): PropertyCorner[] | null {
  const [entity] = entities;
  if (entities.length !== 1 || !(entity instanceof LwPolyline || entity instanceof Polyline3D)) return null;
  const links = linksOf(entity);
  return vertexSlots(entity).map((slot) => ({ x: slot.at[0], y: slot.at[1], height: slot.height, linked: links.has(slot.index) }));
}

/** What "copy style" copies from one entity (§5.54): its style as changes, with its type to name it by. */
async function answerStyleOf(view: Opened, request: Extract<ViewRequest, { type: 'styleOf' }>): Promise<void> {
  const found = await liveEntity(view, request.entity, new Map());
  post({
    type: 'styleOf',
    seq: request.seq,
    name: found === null ? null : found.entity.objectName(),
    changes: found === null ? [] : styleOf(found.entity),
  });
}

/**
 * Quick select (§5.38): the entities of the cells the page draws as vectors, and of the layout's edit layer, that answer
 * the query, leaving out those on a layer the page hides.
 */
async function answerQuickSelect(view: Opened, request: Extract<ViewRequest, { type: 'quickSelect' }>): Promise<void> {
  const cells = request.cells.filter((cell) => cell >= 0 && cell < view.cells.length);
  const keyed = await Promise.all(cells.map(async (cell) => ({ key: view.cells[cell].name, records: await cellRecordsOf(view, view.cells[cell].name) })));
  const { entities, document } = view.builder.entities(keyed);
  const hidden = new Set(request.hidden);
  const matches = new Map<string, number | null>();
  // A board item's Net is asked by its name (followups PRD D7, #884).
  const nets = new Map((document.header.pcb?.nets ?? []).map((net) => [net.id, net.name] as const));
  const take = (handle: string, entity: Entity, cell: number | null) => {
    if (!hidden.has(entity.layer?.name ?? '0') && matchesQuery(entity, request.query, nets)) matches.set(handle, cell);
  };
  entities.forEach((own, i) => own.forEach(([handle, entity]) => take(handle, entity, cells[i])));
  // An entity a command changed is the edit layer's now, whichever cell it began in.
  for (const [handle, entity] of view.builder.editEntities(request.owner).entities) take(handle, entity, null);
  post({ type: 'quickSelected', seq: request.seq, entities: [...matches].map(([handle, cell]) => ({ handle, cell })) });
}

/**
 * An organising command (§5.41): draw order and groups are commands of the history, saved as any; hide and isolate are a
 * state of the session, which draws the cells it holds again without what is hidden.
 */
async function organise(view: Opened, request: Extract<ViewRequest, { type: 'organise' }>): Promise<void> {
  const started = performance.now();
  const change = request.change;
  if (change.kind === 'hide' || change.kind === 'isolate' || change.kind === 'unisolate') {
    if (change.kind === 'hide') view.hidden.hide(request.entities.map((entity) => entity.handle));
    else if (change.kind === 'isolate') view.hidden.isolate(request.entities.map((entity) => entity.handle), view.seed.upcoming);
    else view.hidden.unisolate();
    post({ type: 'hidden', state: view.hidden.state() });
    await postEdited(view, [request.owner], started, request.cells);
    return;
  }
  if (change.kind === 'order') {
    const found = await takeRecords(view, request.entities);
    if (change.reference !== undefined) await takeRecords(view, [change.reference]);
    await reorder(view, request, found, change.mode, change.reference, started);
    return;
  }
  if (change.kind === 'textToFront') {
    const wanted = new Set(change.annotations);
    const candidates = new Map<string, number | null>();
    for (const cell of request.cells) {
      const name = view.cells[cell]?.name;
      if (name === undefined || !view.cellVersions.has(name)) continue;
      for (const [handle, record] of await cellRecordsOf(view, name)) {
        const kind = annotationKind(String(record.$t));
        if (kind !== null && wanted.has(kind) && typeof record['$k'] === 'number' && referenceKey(record['owner']) === request.owner) candidates.set(handle, cell);
      }
    }
    // What the session put since is in the edit layer.
    for (const { handle } of view.builder.placesOf(request.owner, null)) {
      const entity = view.builder.entity(handle);
      const kind = entity === null ? null : annotationKind(storedClassName(entity));
      if (kind !== null && wanted.has(kind)) candidates.set(handle, null);
    }
    const found = await takeRecords(view, [...candidates].map(([handle, cell]) => ({ handle, cell })));
    if (found.length === 0) {
      post({ type: 'said', message: 'nothingToOrder' });
      return;
    }
    await reorder(view, request, found, 'front', undefined, started);
    return;
  }
  await groups(view, request, change, started);
}

/** A selected entity's records, taken as a modify command takes them (§5.37), with the cell they came from. */
async function takeRecords(view: Opened, entities: readonly SelectedEntity[]): Promise<{ entity: Entity; records: [string, RecordObject][]; cell: number | null }[]> {
  const found = await inCells(view, entities, ({ handle, cell }, name, records) => {
    const entity = view.builder.entityRecords(handle, records);
    if (entity === null) return null;
    if (name !== null) {
      noteLoaded(view, handle, entity, name);
      if (cell !== null) view.changedCells.set(handle, cell);
    }
    return { ...entity, cell };
  });
  return found.filter((entity) => entity !== null);
}

/**
 * Gives entities new places in their block (§5.41), among the entities of the cells they come from, the reference's, the
 * ones the page draws and the edit layer. The places are numbers the block shares, so a cell's entities are put in the
 * edit layer at their new place and saved there.
 */
async function reorder(
  view: Opened,
  request: Extract<ViewRequest, { type: 'organise' }>,
  found: { entity: Entity; records: [string, RecordObject][]; cell: number | null }[],
  mode: OrderMode,
  reference: SelectedEntity | undefined,
  started: number,
): Promise<void> {
  const cells = new Set<number>(request.cells);
  for (const { cell } of found) if (cell !== null) cells.add(cell);
  if (reference?.cell !== undefined && reference.cell !== null) cells.add(reference.cell);
  const siblings = new Map<string, number>();
  for (const cell of cells) {
    const name = view.cells[cell]?.name;
    if (name === undefined || !view.cellVersions.has(name)) continue;
    for (const { handle, place } of view.builder.placesOf(request.owner, await cellRecordsOf(view, name))) siblings.set(handle, place);
  }
  for (const { handle, place } of view.builder.placesOf(request.owner, null)) siblings.set(handle, place);
  const moving = found.map(({ records }) => records[0][0]);
  const places = orderPlaces(
    [...siblings].map(([handle, place]): Placed => ({ handle, place })),
    moving,
    mode,
    reference?.handle,
  );
  if (places === null) {
    post({ type: 'said', message: 'orderImpossible' });
    return;
  }
  // A block with a SORTENTSTABLE draws by sort handle first: the moved entities get a sorter too (D13 follow-up, groups.ts).
  let sorters: ReturnType<typeof reorderSorters> | undefined;
  if (hasDrawOrder(view.builder.currentRecords().head.records, request.owner)) {
    const ref = reference === undefined ? null : ((await takeRecords(view, [reference]))[0] ?? null);
    sorters = reorderSorters(
      found.map(({ records }) => ({ handle: records[0][0], record: records[0][1] })),
      mode,
      ref === null ? null : { handle: ref.records[0][0], record: ref.records[0][1] },
      mode === 'front' ? view.seed.take() : 0,
    );
  }
  const command = reorderCommand(
    request.name,
    found.map(({ records }) => ({
      handle: records[0][0],
      record: records[0][1],
      place: places.get(records[0][0]) ?? Number(records[0][1]['$k']),
      sorter: sorters?.get(records[0][0]),
    })),
  );
  view.parts.record(view, command);
  await applyEdit(view, command.operations, ownersOf(command), started);
}

/** Where a record of the head is saved. */
const HEAD_PLACE = { cell: null, entity: false, primitives: 0, box: null } as const;

/** GROUP, UNGROUP and GROUPEDIT (§5.41): the group's record and the group dictionary's, both of the head. */
async function groups(view: Opened, request: Extract<ViewRequest, { type: 'organise' }>, change: Extract<OrganiseChange, { kind: 'group' | 'ungroup' | 'groupEdit' }>, started: number): Promise<void> {
  const existing = groupDictionary(view.groupRecords);
  // A drawing without ACAD_GROUP gets it with its first group (§5.45), under the root dictionary.
  const root = view.groupRecords.get(view.rootHandle);
  if (existing === null && (change.kind !== 'group' || root === undefined)) {
    post({ type: 'said', message: 'noGroupDictionary' });
    return;
  }
  const none: [string, RecordObject] = ['', { $t: 'CadDictionary' }];
  const dictionary: [string, RecordObject] = existing ?? none;
  const known = groupsOf(view.groupRecords);
  const member = (found: { entity: Entity; records: [string, RecordObject][] }) => ({ handle: found.records[0][0], className: storedClassName(found.entity) });
  const taken = (name: string) => known.some((group) => group.name.toUpperCase() === name.toUpperCase());
  let command: Command;
  if (change.kind === 'group') {
    const found = await takeRecords(view, request.entities);
    if (found.length === 0) return;
    if (change.name !== '' && taken(change.name)) {
      post({ type: 'said', message: 'groupExists' });
      return;
    }
    const made = {
      name: change.name === '' ? uniqueGroupName(known.map((group) => group.name)) : change.name,
      description: change.description,
      selectable: change.selectable,
      members: found.map(member),
    };
    if (dictionary[0] === '') {
      const dictionaryHandle = view.seed.take();
      const handle = view.seed.take();
      view.saves.placed(dictionaryHandle.toString(16).toUpperCase(), HEAD_PLACE);
      view.saves.placed(handle.toString(16).toUpperCase(), HEAD_PLACE);
      view.saves.loaded(view.rootHandle, HEAD_PLACE);
      command = firstGroupCommand(request.name, [view.rootHandle, root!], dictionaryHandle, handle, made);
    } else {
      const handle = view.seed.take();
      view.saves.placed(handle.toString(16).toUpperCase(), HEAD_PLACE);
      view.saves.loaded(dictionary[0], HEAD_PLACE);
      command = groupCommand(request.name, dictionary, handle, made);
    }
  } else {
    const handles = request.entities.map((entity) => entity.handle);
    const containing = known.filter((group) => group.members.some((handle) => handles.includes(handle)));
    if (containing.length === 0) {
      post({ type: 'said', message: 'noGroup' });
      return;
    }
    view.saves.loaded(dictionary[0], HEAD_PLACE);
    if (change.kind === 'ungroup') {
      for (const group of containing) view.saves.loaded(group.handle, HEAD_PLACE);
      command = ungroupCommand(request.name, dictionary, containing.map((group) => [group.handle, view.groupRecords.get(group.handle)!] as const));
    } else {
      // The group all the entities picked belong to, else the first of those any belongs to.
      const group = containing.find((candidate) => handles.every((handle) => candidate.members.includes(handle))) ?? containing[0];
      if (change.name !== undefined && change.name !== group.name && taken(change.name)) {
        post({ type: 'said', message: 'groupExists' });
        return;
      }
      view.saves.loaded(group.handle, HEAD_PLACE);
      const added = change.add === undefined ? [] : (await takeRecords(view, change.add)).map(member);
      command = editGroupCommand(request.name, dictionary, [group.handle, view.groupRecords.get(group.handle)!], {
        ...(added.length > 0 ? { add: added } : {}),
        ...(change.remove === undefined ? {} : { remove: change.remove.map((entity) => entity.handle) }),
        ...(change.name === undefined ? {} : { name: change.name }),
        ...(change.description === undefined ? {} : { description: change.description }),
        ...(change.selectable === undefined ? {} : { selectable: change.selectable }),
      });
    }
  }
  view.parts.record(view, command);
  await applyEdit(view, command.operations, [], started);
}

/** The head's group records after operations (a command, an undo, a redo), and the page told when the groups changed. */
function noteGroups(view: Opened, operations: readonly RecordOperation[]): void {
  let changed = false;
  for (const operation of operations) {
    if (operation.op === 'put') {
      if (operation.record.$t !== 'Group' && operation.record.$t !== 'CadDictionary') continue;
      view.groupRecords.set(operation.handle, operation.record);
      changed = true;
    } else if (view.groupRecords.delete(operation.handle)) {
      changed = true;
    }
  }
  if (changed) post({ type: 'groups', groups: groupsOf(view.groupRecords) });
}

// Nodes (D11, §5.42). The library's functions work on entities; these find the entities a node reaches, in the cells
// that can hold them and in the edit layer, and put what changed into the command.

interface Records {
  records: [string, RecordObject][];
  entity: Entity;
}

/**
 * The entities of an owner with a vertex at one of the points, as copies to change: found without an index, in the cells
 * of the owner's tree that can hold such an entity (`cellChainAt`) and the edit layer. `exclude` are handles to skip.
 */
async function entitiesAt(view: Opened, owner: string, points: readonly Vec2[], exclude: ReadonlySet<string>): Promise<Records[]> {
  const names = new Set<string>();
  for (const point of points) for (const name of cellChainAt(owner, point)) if (view.cellVersions.has(name)) names.add(name);
  const near = (entity: Entity) => vertexSlots(entity).some((slot) => points.some((point) => distance(point, slot.at) <= GEOMETRY_TOLERANCE));
  return collectEntities(view, [...names], [owner], near, exclude);
}

/** Cells read and held together while a search goes through many: memory follows the batch, not the drawing (D33). */
const SEARCH_CELLS_AT_ONCE = 8;

/** Whether two boxes meet, edges and a tolerance included. */
const boxesMeet = (a: readonly number[], b: readonly number[]): boolean =>
  a[0] <= b[2] + GEOMETRY_TOLERANCE && b[0] <= a[2] + GEOMETRY_TOLERANCE && a[1] <= b[3] + GEOMETRY_TOLERANCE && b[1] <= a[3] + GEOMETRY_TOLERANCE;

/**
 * The planes' borders (§5.55, M-e; #753 D10): the boundary entities of each associative hatch among `planes`, as copies to
 * change, but those in `exclude`. A boundary entity meets its plane, so it is looked for in the edit layers of the planes'
 * owners and in the cells of their trees whose box meets a plane's, a batch at a time (`collectEntities`). One that is
 * gone (erased) is left out.
 */
async function boundaryEntities(view: Opened, planes: readonly Entity[], exclude: ReadonlySet<string>): Promise<Records[]> {
  const handles = new Set<string>();
  const names = new Set<string>();
  const owners = new Set<string>();
  const { document } = view.builder.entities([]);
  for (const plane of planes) {
    const own = boundaryHandles(plane);
    if (own.length === 0) continue;
    for (const handle of own) handles.add(handle);
    const owner = handleKeyOf(plane.owner);
    owners.add(owner);
    const { box } = measurerOf(document).measure(plane);
    if (box === null) continue;
    for (const cell of view.cells) {
      if (cell.owner === owner && cell.box !== null && view.cellVersions.has(cell.name) && boxesMeet(cell.box, box)) names.add(cell.name);
    }
  }
  if (handles.size === 0) return [];
  return collectEntities(view, [...names], [...owners], (entity) => handles.has(handleKeyOf(entity)), exclude);
}

/**
 * The entities the cells named and the owners' edit layers hold that `accept` takes, as copies to change. Cells are read
 * a batch at a time, so a search over a drawing of any size holds a few cells. Each entity is saved to the cell it came
 * from, as a selected entity is (see `modify`).
 */
async function collectEntities(
  view: Opened,
  names: readonly string[],
  owners: readonly string[],
  accept: (entity: Entity) => boolean,
  exclude: ReadonlySet<string>,
): Promise<Records[]> {
  const seen = new Set(exclude);
  const found: Records[] = [];
  const take = (handle: string, entity: Entity, cell: { key: string; records: CellRecords } | null, document: CadDocument | null) => {
    if (seen.has(handle) || !accept(entity)) return;
    seen.add(handle);
    const own = view.builder.entityRecords(handle, cell);
    if (own === null) return;
    if (cell !== null && document !== null) {
      const { box, primitives } = measurerOf(document).measure(own.entity);
      for (const [key] of own.records) view.saves.loaded(key, key === handle ? { cell: cell.key, entity: true, primitives, box } : { cell: cell.key, entity: false, primitives: 0, box: null, with: handle });
      const number = view.cells.findIndex((c) => c.name === cell.key);
      if (number >= 0) view.changedCells.set(handle, number);
    }
    found.push({ records: own.records, entity: view.builder.detached(own.records)[0] as Entity });
  };
  for (let from = 0; from < names.length; from += SEARCH_CELLS_AT_ONCE) {
    const keyed = await Promise.all(names.slice(from, from + SEARCH_CELLS_AT_ONCE).map(async (key) => ({ key, records: await cellRecordsOf(view, key) })));
    const { document, entities } = view.builder.entities(keyed);
    keyed.forEach((cell, i) => entities[i].forEach(([handle, entity]) => take(handle, entity, cell, document)));
  }
  for (const owner of owners) for (const [handle, entity] of view.builder.editEntities(owner).entities) take(handle, entity, null, null);
  return found;
}

/** Every entity of the drawing with a link, in all the layouts' cells and edit layers: what DETACHALL frees with nothing selected (D11). */
function linkedEntities(view: Opened): Promise<Records[]> {
  return collectEntities(view, view.cells.map((cell) => cell.name).filter((name) => view.cellVersions.has(name)), view.layoutOwners, (entity) => linksOf(entity).size > 0, new Set());
}

/** A new junction's id: `J` and a handle from the seed, so ids never collide (§5.42). */
const newJunction = (view: Opened) => (): string => `J${view.seed.take().toString(16).toUpperCase()}`;

/** The command with another one's operations after its own, and the inverses the other way round. */
const withReplaced = (command: Command, other: Command): Command => ({
  name: command.name,
  operations: [...command.operations, ...other.operations],
  inverses: [...other.inverses, ...command.inverses],
});

/** What the drawing as a whole keeps of Mercator's, in its own dictionary: the link mode, the codes of its surveys, the patterns of its planes. */
const isKeptRecord = (record: RecordObject): boolean =>
  record.$t === 'XRecord' && (record['name'] === LINK_RECORD || record['name'] === CODES_RECORD || record['name'] === PATTERNS_RECORD || record['name'] === JOBS_RECORD);

/** The head's records that hold the link mode and the application id: the root dictionary's, and the ones the mode adds. */
const modeRecordsOf = (view: Opened): Map<string, RecordObject> => new Map([...view.groupRecords, ...view.linkRecords]);

/** The mode the drawing stores (§5.42), null when it stores none. */
const storedLinkMode = (view: Opened): boolean | null => linkModeOf(modeRecordsOf(view), view.rootHandle);

/**
 * The command with the application id MERCATOR registered in the head's APPID table, when it is not yet (§5.42): the
 * first link a drawing gets makes it, in the same command, so undo takes both back and a DWG from Mercator is valid.
 */
function withAppId(view: Opened, command: Command, app: string = LINK_RECORD): Command {
  const table = view.linkRecords.get(view.appIdsHandle);
  if (table === undefined || appIdCommand(command.name, [view.appIdsHandle, table], 0, app) === null) return command;
  const handle = view.seed.take();
  const registered = appIdCommand(command.name, [view.appIdsHandle, table], handle, app)!;
  view.saves.loaded(view.appIdsHandle, HEAD_PLACE);
  view.saves.placed(handle.toString(16).toUpperCase(), HEAD_PLACE);
  return withReplaced(command, registered);
}

/** The LINK toggle (§5.42): the mode is a record of the head, set by an undoable, saved command as M8's groups are. */
async function setLinkMode(view: Opened, request: Extract<ViewRequest, { type: 'linkMode' }>): Promise<void> {
  const started = performance.now();
  const root = view.groupRecords.get(view.rootHandle);
  if (root === undefined) {
    post({ type: 'said', message: 'noLinkRecord' });
    return;
  }
  const existing = linkModeRecord(modeRecordsOf(view), view.rootHandle);
  const handle = existing === null ? view.seed.take() : 0;
  view.saves.loaded(view.rootHandle, HEAD_PLACE);
  if (existing === null) view.saves.placed(handle.toString(16).toUpperCase(), HEAD_PLACE);
  else view.saves.loaded(existing[0], HEAD_PLACE);
  const command = linkModeCommand(request.name, [view.rootHandle, root], existing, handle, request.linked);
  view.parts.record(view, command);
  await applyEdit(view, command.operations, [], started);
}

/**
 * A layer added to the drawing: the command puts the layer and the layer table with its entry, so undo takes both back.
 * Answers the page's `seq`, with the refusal a name earns or null.
 */
async function addLayer(view: Opened, request: Extract<ViewRequest, { type: 'addLayer' }>): Promise<void> {
  const started = performance.now();
  const table = view.layerRecords.get(view.layersHandle);
  const layers = [...view.layerRecords].filter(([, record]) => record.$t === 'Layer');
  const template = layers.find(([, record]) => record['name'] === '0') ?? layers[0];
  if (table === undefined || template === undefined) {
    post({ type: 'layerAdded', seq: request.seq, refused: 'invalid' });
    return;
  }
  const trial = layerAddCommand(request.command, request.name, [view.layersHandle, table], template[1], 0);
  if ('refused' in trial) {
    post({ type: 'layerAdded', seq: request.seq, refused: trial.refused });
    return;
  }
  const handle = view.seed.take();
  const command = layerAddCommand(request.command, request.name, [view.layersHandle, table], template[1], handle) as Command;
  view.saves.loaded(view.layersHandle, HEAD_PLACE);
  view.saves.placed(handle.toString(16).toUpperCase(), HEAD_PLACE);
  view.parts.record(view, command);
  await applyEdit(view, command.operations, [], started);
  post({ type: 'layerAdded', seq: request.seq, refused: null });
}

/** Styles PRD D37: what the coordinate systems borrow of the worker: handles, the saves' head bookkeeping, and a command run. */
function ucsHost(view: Opened): UcsWorkerHost {
  return {
    take: () => view.seed.take(),
    loaded: (handle) => view.saves.loaded(handle, HEAD_PLACE),
    placed: (handle) => view.saves.placed(handle, HEAD_PLACE),
    run: async (command) => {
      const started = performance.now();
      view.parts.record(view, command);
      await applyEdit(view, command.operations, [], started);
    },
    post: (response) => post(response),
  };
}

/** S9: the rest poses of the shapes an open clip frames, which the builder leaves out of the cells and the edit layer. */
let animationHidden: ReadonlySet<string> = new Set();

/** D17, S9: what the animation borrows of the worker: reading the shapes, drawing a frame, hiding rest poses, and running a command. */
function animationHost(view: Opened): AnimationHost {
  const owner = view.layoutOwners[0];
  // The shapes as the cells and the edit layer hold them, the hidden ones too (the rest poses are what the Timeline edits).
  const readAll = async (accept: (entity: Entity) => boolean): Promise<HeldShape[]> => {
    const shown = animationHidden;
    animationHidden = new Set();
    try {
      const found: HeldShape[] = [];
      const names = view.cells.filter((cell) => cell.owner === owner).map((cell) => cell.name);
      for (let from = 0; from < names.length; from += SEARCH_CELLS_AT_ONCE) {
        const keyed = await Promise.all(names.slice(from, from + SEARCH_CELLS_AT_ONCE).map(async (key) => ({ key, records: await editedCellOf(view, key) })));
        const { entities } = view.builder.entities(keyed);
        keyed.forEach((cell, i) =>
          entities[i].forEach(([handle, entity]) => {
            if (!accept(entity)) return;
            const own = view.builder.entityRecords(handle, cell);
            if (own !== null) found.push({ handle, cell: view.cellNumbers.get(cell.key) ?? null, records: own.records, entity: own.entity });
          }),
        );
      }
      for (const [handle, entity] of view.builder.editEntities(owner).entities) {
        if (!accept(entity)) continue;
        const own = view.builder.entityRecords(handle, null);
        if (own !== null) found.push({ handle, cell: null, records: own.records, entity: own.entity });
      }
      return found;
    } finally {
      animationHidden = shown;
    }
  };
  return {
    owner,
    scan: readAll,
    take: (shapes) => readShapes(view, shapes, true),
    detached: (records) => view.builder.detached(records)[0] as Entity,
    layers: () => {
      const document = view.builder.entities([]).document;
      return document.layers.entries().map((layer) => {
        const handle = layer.handle.toString(16).toUpperCase();
        return { layer, handle, record: view.layerRecords.get(handle) ?? { $t: 'Layer' } };
      });
    },
    loaded: (handle) => view.saves.loaded(handle, HEAD_PLACE),
    tiles: (entities) => {
      const { document } = view.builder.entities([]);
      const scene = buildScene(document, { glyphs: view.atlas, text: view.fonts.engine, layers: 'all', instanceSymbols: true }, entities);
      postAtlas(view);
      return scene.tiles;
    },
    snaps: (entities) => {
      const { document, entities: edits } = view.builder.editEntities(owner);
      return packSnaps(geometryOf(document), [...edits, ...entities.map((entity): [string, Entity] => [handleKeyOf(entity), entity])]);
    },
    hide: async (next, changed, cellOf) => {
      animationHidden = next;
      const cells = new Set<number>();
      for (const handle of changed) {
        const cell = cellOf(handle);
        if (cell !== null && view.drawnCells.has(cell)) cells.add(cell);
      }
      await postEdited(view, [owner], performance.now(), [...cells]);
    },
    run: async (command) => {
      const started = performance.now();
      view.parts.record(view, command);
      await applyEdit(view, command.operations, [], started);
    },
    post: (response, transfer) => post(response, transfer),
  };
}

/** Styles PRD D45: an import's paste goes through the shape clipboard's, placed by a matrix. */
function importHost(view: Opened): Parameters<typeof handleImportInto>[1] {
  return {
    read: readImport,
    paste: (payload, request, matrix) => pastePayload(view, payload, request.seq, request.owner, request.name, [0, 0], [], matrix),
    post: (response) => post(response),
  };
}

/**
 * A style drawing's request (styles PRD D5, D23, M3, M14; style-ops.ts decides what it means): the items' data are the head's
 * layers and every shape of the cells and the edit layers, which a style drawing keeps few of. A change is one command,
 * whose head records and new entities are noted for the save as `addLayer` and `draw` note theirs.
 */
async function styles(view: Opened, request: Extract<ViewRequest, { type: 'styles' }>): Promise<void> {
  const started = performance.now();
  const appIds = (): Map<string, string> => appIdHandlesOf(view.linkRecords.get(view.appIdsHandle));
  const { document } = view.builder.entities([]);
  const modelOwner = view.layoutOwners[0];
  const result = await runStyleOp(
    {
      name: view.name,
      drawing: async () => {
        const entities: Entity[] = [];
        const seen = new Set<string>();
        const names = view.cells.map((cell) => cell.name).filter((name) => view.cellVersions.has(name));
        for (let from = 0; from < names.length; from += SEARCH_CELLS_AT_ONCE) {
          const keyed = await Promise.all(names.slice(from, from + SEARCH_CELLS_AT_ONCE).map(async (key) => ({ key, records: await cellRecordsOf(view, key) })));
          for (const cell of view.builder.entities(keyed).entities) {
            for (const [handle, entity] of cell) if (!seen.has(handle) && seen.add(handle)) entities.push(entity);
          }
        }
        for (const owner of view.layoutOwners) for (const [handle, entity] of view.builder.editEntities(owner).entities) if (!seen.has(handle) && seen.add(handle)) entities.push(entity);
        return styleDrawingData(view.key, view.name, String(view.cellVersions.size), styleLayersOf(view.layerRecords, appIds()), entities);
      },
      host: () => {
        const table = view.layerRecords.get(view.layersHandle);
        const template = [...view.layerRecords.values()].find((record) => record.$t === 'Layer' && record['name'] === '0') ?? [...view.layerRecords.values()].find((record) => record.$t === 'Layer');
        const appIdTable = view.linkRecords.get(view.appIdsHandle);
        if (table === undefined || template === undefined) return null;
        return {
          layersTable: [view.layersHandle, table],
          template,
          appIdTable: appIdTable === undefined ? undefined : [view.appIdsHandle, appIdTable],
          appIds: appIds(),
          take: () => view.seed.take(),
        };
      },
      modelSpace: () => document.blockRecords.entries().find((record) => record.handle.toString(16).toUpperCase() === modelOwner) ?? null,
      layerRecord: (handle) => view.layerRecords.get(handle),
      appIds,
      commit: async (name, parts: readonly StylePart[]) => {
        const operations = parts.flatMap((part) => part.operations);
        const command: Command = { name, operations, inverses: [...parts].reverse().flatMap((part) => part.inverses) };
        for (const part of parts) {
          // The head's records the part changed were loaded; the layer and the application id it made are new (as `addLayer`).
          for (const operation of part.operations.slice(0, part.headOperations)) {
            if (operation.op !== 'put') continue;
            const known = operation.handle === view.layersHandle || operation.handle === view.appIdsHandle || view.layerRecords.has(operation.handle);
            if (known) view.saves.loaded(operation.handle, HEAD_PLACE);
            else view.saves.placed(operation.handle, HEAD_PLACE);
          }
          if (part.entities.length > 0) placeNew(view, modelOwner, document, part.entities, part.operations.slice(part.headOperations));
        }
        view.parts.record(view, command);
        await applyEdit(view, operations, parts.some((part) => part.entities.length > 0) ? [modelOwner] : [], started);
      },
    },
    request.op,
  );
  post({ type: 'styles', seq: request.seq, result });
}

/** Styles PRD D43: a layer's state, set as one undoable, saved command of the head. */
async function setLayerMode(view: Opened, request: Extract<ViewRequest, { type: 'layerMode' }>): Promise<void> {
  const started = performance.now();
  const found = [...view.layerRecords].find(([, record]) => record.$t === 'Layer' && record['name'] === request.layer);
  if (found === undefined) return;
  const table = view.linkRecords.get(view.appIdsHandle);
  const edit = layerModeEdit(request.name, found, request.mode, { table: table === undefined ? undefined : [view.appIdsHandle, table], records: view.linkRecords }, () => view.seed.take());
  if (edit === null) return;
  view.saves.loaded(found[0], HEAD_PLACE);
  if (edit.registered !== null) {
    view.saves.loaded(view.appIdsHandle, HEAD_PLACE);
    view.saves.placed(edit.registered, HEAD_PLACE);
  }
  view.parts.record(view, edit.command);
  // Followups PRD D26 (#889): the owners with entities on the layer have their edit layers and snaps built again, so the page's copy
  // follows the layer's new state rather than the one it was built in.
  const owners = ownersOnLayer([...view.layoutOwners, ...view.cells.map((cell) => cell.owner)], request.layer, (owner) => view.builder.editEntities(owner).entities.map(([, entity]) => entity));
  await applyEdit(view, edit.command.operations, owners, started);
}

/**
 * The head's linetype and text style records after operations (a command, an undo, a redo, another tab's save). When a
 * linetype came or went, the page gets the dash patterns again: the cells drawn from now on index the new table.
 */
function noteTables(view: Opened, operations: readonly RecordOperation[]): void {
  let lineTypes = false;
  for (const operation of operations) {
    if (operation.op === 'remove') {
      if (view.styleRecords.get(operation.handle)?.$t === 'LineType') lineTypes = true;
      view.styleRecords.delete(operation.handle);
      continue;
    }
    const type = operation.record.$t;
    if (operation.handle === view.lineTypesHandle || operation.handle === view.textStylesHandle || type === 'LineType' || type === 'TextStyle') {
      view.styleRecords.set(operation.handle, operation.record);
      if (type === 'LineType') lineTypes = true;
    }
  }
  if (!lineTypes) return;
  const linetypes = new DrawContext(view.builder.entities([]).document).linetypes.data.slice();
  post({ type: 'linetypes', linetypes }, [linetypes.buffer]);
}

// The shape clipboard (docs/mercator_shortcuts_PRD.md §4.6, D29-D34): the copy writes its payload to IndexedDB from here,
// so tens of MB never cross the worker boundary; the paste decodes it as COPY does, into one command.

/** The head rows a copy can name, by handle: layers, linetypes, text styles, dimension styles, and the blocks by name. */
function headRecordsOf(view: Opened): Map<string, RecordObject> {
  const heads = new Map<string, RecordObject>();
  for (const [handle, record] of view.head.records) if (record.$t === 'DimensionStyle') heads.set(handle, record);
  for (const [handle, record] of view.layerRecords) if (record.$t === 'Layer') heads.set(handle, record);
  for (const [handle, record] of view.styleRecords) if (record.$t === 'LineType' || record.$t === 'TextStyle') heads.set(handle, record);
  for (const block of view.builder.entities([]).document.blockRecords.entries()) heads.set(hexKey(block.handle), { $t: 'BlockRecord', name: block.name });
  // S7: the shapes' extended data refers to the APPID table's records, which another drawing does not have.
  for (const [name, handle] of appIdPairsOf(view)) heads.set(handle, { $t: 'AppId', name });
  return heads;
}

/** The entities' records as a clipboard payload, without the ones a paste cannot write (D32); the shapes' entities go with it for the cut. */
async function copiedPayload(
  view: Opened,
  entities: readonly SelectedEntity[],
  track: boolean,
  base: readonly [number, number] | null,
  id: string,
): Promise<{ payload: StoredClipboard; skipped: SkippedShapes[]; kept: { entity: Entity; records: [string, RecordObject][] }[] }> {
  const everything = await readShapes(view, entities, track);
  // Pictures and pages travel apart from the records (their definitions live outside them): `payload.pictures`.
  const carried = everything.filter((f) => isCarriedPicture(f.entity));
  const found = everything.filter((f) => !isCarriedPicture(f.entity));
  const pictures = picturesOf(carried.map((f) => f.entity));
  const heads = headRecordsOf(view);
  const source = { drawingKey: view.key, crs: view.crs };
  const { document } = view.builder.entities([]);
  // Styles PRD D45: a block the shapes insert travels with its definition.
  const definitionOf = (blockHandle: string): BlockDefinition | undefined => {
    const block = document.blockRecords.entries().find((record) => hexKey(record.handle) === blockHandle);
    if (block === undefined) return undefined;
    const entities: ClipboardShape[] = [];
    for (const inner of block.entities) {
      const read = view.builder.definitionRecords(hexKey(inner.handle));
      if (read !== null) entities.push(read.records);
    }
    return { base: [block.blockEntity.basePoint.x, block.blockEntity.basePoint.y], entities };
  };
  const whole = buildClipboardPayload(id, source, null, found.map((f) => f.records), heads, definitionOf);
  const { shapes, places, skipped } = skipUnsupported(whole, document.blockRecords.entries().map((block) => block.name));
  // By place: the payload's records are copies (a reactor outside the shape leaves), so a cut erased nothing when it
  // looked for its own records among them.
  const kept = places.map((place) => found[place]);
  const measurer = measurerOf(document);
  const extents = extentsOf(kept.map((f) => measurer.measure(f.entity).box));
  const payload = skipped.length === 0 ? whole : buildClipboardPayload(id, source, null, shapes, heads, definitionOf);
  // The print scale of the space they stand in: a paste into another space sizes the print-size ones for it (print spaces round).
  const from = referenceKey(found[0]?.records[0][1]['owner']);
  const printScale = from === undefined ? undefined : await printScaleOfOwner(stylesHost(view), from);
  return { payload: { ...payload, ...(printScale === undefined ? {} : { printScale }), extents, base, count: payload.count + pictures.length, ...(pictures.length === 0 ? {} : { pictures }) }, skipped, kept: [...kept, ...carried] };
}

/** A command the user gave stopped on an error: the page says so, where an answer would have been. */
function commandFailed(error: unknown): void {
  if (error instanceof PartNeeded) {
    post({ type: 'said', message: `partBusy:${error.parts.join(' ')}` });
    return;
  }
  post({ type: 'failed', message: error instanceof Error ? error.message : String(error), fatal: false, throttled: false, command: true });
}

/** COPY and CUT of the shape clipboard: the payload goes to IndexedDB, the page gets the metadata; a cut erases in one command. */
async function copyShapes(view: Opened, request: Extract<ViewRequest, { type: 'copyShapes' }>): Promise<void> {
  const started = performance.now();
  const cut = request.cut === true;
  const { payload, skipped, kept } = request.seen !== undefined ? await seenPayload(view, request.entities, request.id, request.seen) : await copiedPayload(view, request.entities, cut, request.base ?? null, request.id);
  if (payload.count > 0) await writeClipboard(payload);
  if (cut && kept.length > 0) {
    const command = recorded(view, eraseCommand(request.name, kept.map((f) => f.records)));
    await applyEdit(view, command.operations, ownersOf(command), started);
  }
  post({ type: 'shapesCopied', seq: request.seq, id: payload.id, count: payload.count, skipped, extents: payload.extents, crs: view.crs, cut, seen: request.seen === undefined ? null : request.seen === 'space' ? 'space' : 'side' });
}

/**
 * What is drawn on a section as 3D polylines at their place in the project (3D views PRD D46), in its coordinate system: nothing in a drawing
 * that is no section. Or shapes of a plan as they look from the side.
 */
async function seenPayload(view: Opened, entities: readonly SelectedEntity[], id: string, seen: 'space' | SideView): ReturnType<typeof copiedPayload> {
  const { document } = view.builder.entities([]);
  const plane = seen === 'space' ? stripOfDrawing(document)?.plane : undefined;
  const looked = (entity: Entity): Entity[] | null => {
    if (seen !== 'space') return sideViewOf(entity, seen);
    const placed = shapeInSpace(plane!, entity);
    return placed === null ? null : [placed];
  };
  const skipped = new Map<string, number>();
  const shapes: ClipboardShape[] = [];
  const kept: { entity: Entity; records: [string, RecordObject][] }[] = [];
  for (const { records } of seen === 'space' && plane === undefined ? [] : await readShapes(view, entities, false)) {
    const entity = view.builder.detached(records)[0] as Entity;
    const shown = looked(entity);
    if (shown === null) {
      const type = records[0][1].$t;
      skipped.set(type, (skipped.get(type) ?? 0) + 1);
      continue;
    }
    // Only its records are wanted: they never go in this drawing.
    for (const placed of shown) {
      const { operations } = addEntitiesCommand('stripCopy', [placed], document.modelSpace()!, entity.layer, view.seed);
      const own = operations.flatMap((operation): [string, RecordObject][] => (operation.op === 'put' ? [[operation.handle, operation.record]] : []));
      shapes.push(own);
      kept.push({ entity: placed, records: own });
    }
  }
  const payload = buildClipboardPayload(id, { drawingKey: view.key, crs: plane?.crs ?? '' }, null, shapes, headRecordsOf(view));
  const measurer = measurerOf(document);
  const extents = extentsOf(kept.map(({ entity }) => measurer.measure(entity).box));
  return { payload: { ...payload, extents, base: null }, skipped: [...skipped].map(([typeName, n]) => ({ typeName, n })), kept };
}

/** The page's paste, from IndexedDB. */
async function pasteShapes(view: Opened, request: Extract<ViewRequest, { type: 'pasteShapes' }>): Promise<void> {
  const stored = await readClipboard();
  if (stored === null || stored.count === 0) {
    post({ type: 'shapesPasted', seq: request.seq, handles: [], count: 0, skipped: [], refused: 'empty', sourceCrs: '', targetCrs: view.crs, crsUnknown: false });
    return;
  }
  const mark = view.history.last;
  const delta = pasteDelta(request.mode, request.offset);
  await pastePayload(view, stored, request.seq, request.owner, request.name, delta);
  // The pictures and pages of the copy, in the same undo step as the shapes (the files were copied by the page when this is another drawing).
  if (stored.pictures !== undefined && stored.pictures.length > 0) {
    const files = new Map(stored.pictures.map((p) => [p.file.id, { id: request.files?.[p.file.id] ?? (stored.source.drawingKey === view.key ? p.file.id : '') }] as const).filter(([, file]) => file.id !== ''));
    await pastePictures(stylesHost(view), { name: request.name, owner: request.owner }, stored.pictures, files, delta);
    oneStep(stylesHost(view), mark);
  }
}

/**
 * Paste special (surveying PRD D31): the clipboard under a plan. With the axes as they are, the plan is one matrix, which is a
 * paste's placement; with them exchanged, each shape goes through the exchange (`fit/paste-special-worker.ts`). Its preview is the
 * same paste, not recorded: what follows the cursor is what the click puts down.
 */
async function pasteSpecialShapes(view: Opened, request: Extract<ViewRequest, { type: 'pasteSpecial' | 'pastePreview' }>): Promise<void> {
  const stored = await readClipboard();
  if (stored === null || stored.count === 0) {
    post({ type: 'shapesPasted', seq: request.seq, handles: [], count: 0, skipped: [], refused: 'empty', sourceCrs: '', targetCrs: view.crs, crsUnknown: false });
    return;
  }
  const { plan } = request;
  const special = specialPaste(stored.shapes, plan, stored.base);
  const preview = request.type === 'pastePreview';
  await pastePayload(view, stored, request.seq, request.owner, preview ? 'preview' : request.name, [0, 0], [], special === null ? wholePlan(plan) : null, special, preview ? 'preview' : 'special', plan.at !== undefined);
}

/** DUPLICATE: copy and paste in one command, the clipboard left alone. */
async function duplicateShapes(view: Opened, request: Extract<ViewRequest, { type: 'duplicateShapes' }>): Promise<void> {
  const { payload, skipped } = await copiedPayload(view, request.entities, false, null, 'duplicate');
  await pastePayload(view, payload, request.seq, request.owner, request.name, [request.offset[0], request.offset[1]], skipped);
}

/**
 * Writes a payload into the layout `owner` as one command, one undo step (D30): the linetypes, text styles and layers the
 * drawing lacks, the shapes with their head references mapped by name (D31) under new handles, their links kept among
 * themselves (D33), and the MERCATOR application id when a link survived. The source drawing keeps its handles.
 */
async function pastePayload(
  view: Opened,
  payload: ClipboardPayload,
  seq: number,
  owner: string,
  name: string,
  [dx, dy]: readonly [number, number],
  copySkipped: readonly SkippedShapes[] = [],
  // Styles PRD D45: an import into the drawing places its shapes by a matrix (the CRS transformed, or the active system), and
  // is no paste from another drawing, so the CRS refusal does not apply.
  placement: Similarity | null = null,
  // Surveying PRD D31: paste special with exchanged axes, shape by shape; its `placement` stays null then.
  special: SpecialPaste | null = null,
  // Paste special is a paste from the clipboard, not an import: another coordinate system still refuses it. A preview records
  // nothing, and answers with the outlines.
  purpose: 'paste' | 'special' | 'preview' = 'paste',
  // Put down at a point: their old coordinates don't matter, so there is nothing to warn of.
  atPoint = false,
): Promise<void> {
  const started = performance.now();
  // A sheet's own paste (`pasteInto`, seq -1: a template's paper, a copied sheet) answers nothing. The sheet's command says what it
  // made, a template's paper has no coordinate system to warn of, and its shapes are on the new sheet, not on the one on screen
  // (annotation PRD, found by hand 2026-12-15: they were selected there, and "no coordinate system" was said).
  const answer = (handles: SelectedEntity[], skipped: SkippedShapes[], refused: 'crs' | 'empty' | null): void => {
    if (seq < 0) return;
    post({
      type: 'shapesPasted',
      seq,
      handles,
      count: handles.length,
      skipped,
      refused,
      sourceCrs: payload.source.crs,
      targetCrs: view.crs,
      crsUnknown: !atPoint && crsUnknown(payload.source.crs, view.crs),
    });
  };
  // A payload of another format (a copy kept from before an update) is not read: the clipboard is as good as empty.
  if (payload.version !== CLIPBOARD_VERSION) {
    answer([], [], 'empty');
    return;
  }
  if ((placement === null || purpose !== 'paste') && crsRefusal(payload.source.crs, view.crs) !== null) {
    answer([], [], 'crs');
    return;
  }
  const { document } = view.builder.entities([]);
  const ownerRecord = document.blockRecords.entries().find((record) => hexKey(record.handle) === owner);
  if (ownerRecord === undefined) throw new Error(`The drawing has no block record ${owner}.`);
  const blocks = document.blockRecords.entries();
  const { shapes, skipped } = skipUnsupported(payload, blocks.map((block) => block.name));
  const same = payload.source.drawingKey === view.key;
  const heads = payloadHeads(view, payload, name, document, blocks, same);
  const targets = heads.targets;
  let command = heads.command;
  // The decoding below resolves its references against the document, so the new rows go in first.
  if (command.operations.length > 0) view.builder.apply(command.operations);

  const targetPrintScale = await printScaleOfOwner(stylesHost(view), owner);
  const handles = new Map<string, number>();
  for (const shape of shapes) for (const [key] of shape) handles.set(key, view.seed.take());
  const copies: Entity[] = [];
  const refused: string[] = [];
  const moved = dx !== 0 || dy !== 0;
  let linked = false;
  let added: Command | null = null;
  let outlines: Draft[] = [];
  const pasted = new Map<Entity, { old: string; was: Entity | null }>();
  // From another drawing, the shapes take their new handles as their references are led here: the two drawings' handles are
  // never looked up side by side.
  const remap = same ? null : shapeRemapper(payload.heads, targets as HeadTargets, (key) => hexKey(handles.get(key)!));
  try {
    for (const shape of shapes) {
      let entity = (remap === null ? view.builder.detached(shape, handles) : view.builder.detached(remap(shape)))[0] as Entity;
      entity.owner = ownerRecord;
      // Print spaces round: a print-size symbol, hatch or line takes the print scale of the space it lands in (before any move).
      if (payload.printScale !== undefined) retargetPrintSize(entity, payload.printScale, targetPrintScale, modelPrintScaleOf(view));
      // Annotation PRD D6, D28: a pasted dimension is made a picture of its own, from the dimension as it was.
      const was = entity instanceof Dimension ? ((remap === null ? view.builder.detached(shape, handles) : view.builder.detached(remap(shape)))[0] as Entity) : null;
      try {
        if (special !== null) {
          // D31: seen from the front or the side; what has no height, or no rule, is left out and counted.
          const shown = specialShape(special, entity);
          if ('left' in shown) {
            refused.push(shown.left);
            continue;
          }
          entity = shown.entity;
          entity.owner = ownerRecord;
        } else if (placement !== null) {
          // A placement matrix (an import, D45) or a plain move.
          transformEntity(entity, placement);
        } else if (moved) transformEntity(entity, translation(dx, dy));
        copies.push(entity);
        pasted.set(entity, { old: shape[0]?.[0] ?? '', was });
      } catch (error) {
        if (!(error instanceof TransformRefused)) throw error;
        refused.push(error.typeName);
      }
    }
    // At a point, the shapes hang by their corner, which is that of their outlines as they are now.
    const drawn = special?.plan.at === undefined ? [] : outlinesOf(document, copies);
    const move = special === null ? null : placeSpecial(special, copies, previewOutlines(drawn, 0).flat());
    if (purpose === 'preview') outlines = move === null ? drawn : simplified(drawn.map((draft) => transformDraft(draft, move)));
    else if (copies.length > 0) {
      // A sheet's own paste (seq -1) is a copy of a whole sheet, which stays as it was drawn.
      if (seq >= 0) await settleOnSheet(stylesHost(view), owner, copies.map((entity) => ({ records: [], entity })), true);
      const entityHandles = new Map(shapes.filter((shape) => shape[0] !== undefined).map((shape) => [parseInt(shape[0][0], 16), handles.get(shape[0][0])!] as const));
      linked = relinkCopies(copies, entityHandles, [dx, dy], newJunction(view));
      copies.forEach(leaveSurvey);
      const pictures = await transformPictures(
        stylesHost(view),
        owner,
        name,
        copies.flatMap((copy) => {
          const was = pasted.get(copy)?.was;
          return copy instanceof Dimension && was !== null && was !== undefined ? [{ before: was, entity: copy, fresh: true } satisfies TransformedDimension] : [];
        }),
        copies.map((copy) => ({ old: pasted.get(copy)?.old ?? '', entity: copy })),
      );
      const numbered = await numberCopies(stylesHost(view), name, copies, !same);
      added = newEntitiesCommand(name, copies);
      placeNew(view, owner, document, copies, added.operations);
      if (pictures !== null) added = joined(pictures, added);
      if (numbered !== null) added = joined(added, numbered);
      // What is pasted onto a wire gets its junction, and the boards their parts, in this step and not in the next one.
      if (seq >= 0 && view.sheetOwners.has(owner)) added = await pcbFollowersInCommand(stylesHost(view), owner, added);
      else added = await nameInstruments(stylesHost(view), added);
    }
  } catch (error) {
    // The drawing is left as it was, without the rows put above.
    if (command.operations.length > 0) view.builder.apply(command.inverses);
    throw error;
  }
  const left = mergeSkipped(copySkipped, skipped, countByType(refused));
  if (added === null) {
    if (command.operations.length > 0) view.builder.apply(command.inverses);
    if (purpose === 'preview') post({ type: 'pastePreview', seq, count: copies.length, drafts: outlines, skipped: left });
    else answer([], left, null);
    return;
  }
  command = withReplaced(command, added);
  if (linked) command = withAppId(view, command);
  command = recorded(view, command);
  await applyEdit(view, command.operations, ownersOf(command), started, [], []);
  answer(
    copies.map((copy) => ({ handle: hexKey(copy.handle), cell: null })),
    left,
    null,
  );
}

/** Above this many outlines a preview is the box round them: it is drawn again at each move of the cursor. */
const PREVIEW_OUTLINES = 20_000;

/** The outlines of entities that are in no cell, as their snaps draw them. */
function outlinesOf(document: CadDocument, entities: readonly Entity[]): Draft[] {
  const geometry = new EntityGeometry(new DrawContext(document, textOptions()), 'all');
  const primitives: Primitive[] = [];
  for (const entity of entities) for (const { sub } of geometry.items(entity)) geometry.primitives(entity, sub, primitives);
  return primitiveDrafts(primitives);
}

/** Outlines as a preview draws them: a great many become the box round them. */
function simplified(drafts: Draft[]): Draft[] {
  if (drafts.length <= PREVIEW_OUTLINES) return drafts;
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const outline of previewOutlines(drafts, 0)) {
    for (const [x, y] of outline) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return [{ kind: 'polyline', vertices: [[minX, minY, 0], [maxX, minY, 0], [maxX, maxY, 0], [minX, maxY, 0]], closed: true }];
}

/** How many of each type name, in the order first met. */
function countByType(typeNames: readonly string[]): SkippedShapes[] {
  const counts = new Map<string, number>();
  for (const typeName of typeNames) counts.set(typeName, (counts.get(typeName) ?? 0) + 1);
  return [...counts].map(([typeName, n]) => ({ typeName, n }));
}

/** The head's layer records after operations; the page gets the layers again when the table was put or removed. */
function noteLayers(view: Opened, operations: readonly RecordOperation[]): void {
  let changed = false;
  for (const operation of operations) {
    if (operation.op === 'put') {
      if (operation.handle === view.layersHandle || operation.record.$t === 'Layer') view.layerRecords.set(operation.handle, operation.record);
    } else {
      view.layerRecords.delete(operation.handle);
    }
    // Styles PRD D43: a layer's state is in its record, so a put of the layer (a mode change, its undo, another tab's) tells the page too.
    if (operation.handle === view.layersHandle || (operation.op === 'put' && operation.record.$t === 'Layer')) changed = true;
  }
  if (changed) post({ type: 'layers', layers: layerStatesOf(new DrawContext(view.builder.entities([]).document)) });
}

/** The head's link records and codes after operations (a command, an undo, a redo), and the page told when they changed. */
function noteLinks(view: Opened, operations: readonly RecordOperation[]): void {
  let changed = false;
  for (const operation of operations) {
    if (operation.op === 'put') {
      const record = operation.record;
      if (isKeptRecord(record)) {
        view.linkRecords.set(operation.handle, record);
        changed = true;
      } else if (operation.handle === view.appIdsHandle || isMercatorAppId(record)) {
        view.linkRecords.set(operation.handle, record);
      } else if (operation.handle === view.rootHandle) {
        changed = true;
      }
    } else if (view.linkRecords.get(operation.handle)?.$t === 'XRecord') {
      view.linkRecords.delete(operation.handle);
      changed = true;
    } else {
      view.linkRecords.delete(operation.handle);
    }
  }
  if (!changed) return;
  post({ type: 'linkMode', linked: storedLinkMode(view) });
  post({ type: 'surveyCodes', codes: keptCodes(view) });
  post({ type: 'surveyJobs', jobs: keptJobs(view) });
}

/**
 * The linked vertices of the cells the page holds and of the layout's edit layer (§5.42), for the overlay's marks while a
 * command or grips are active.
 */
async function answerLinkMarks(view: Opened, request: Extract<ViewRequest, { type: 'linkMarks' }>): Promise<void> {
  const points: Vec2[] = [];
  const names = request.cells.filter((cell) => cell >= 0 && cell < view.cells.length).map((cell) => view.cells[cell].name).filter((name) => view.cellVersions.has(name));
  const keyed = await Promise.all(names.map(async (key) => ({ key, records: await cellRecordsOf(view, key) })));
  const { entities } = view.builder.entities(keyed);
  // An entity the edit layer holds stands for its cell's: the layer's version is the one that counts.
  const edited = [...view.builder.editEntities(request.owner).entities];
  const own = new Set(edited.map(([handle]) => handle));
  const cells = entities.flatMap((list) => list.filter(([handle]) => !own.has(handle)).map(([, entity]) => entity));
  points.push(...linkedVertices([...cells, ...edited.map(([, entity]) => entity)]));
  post({ type: 'linkMarks', seq: request.seq, points: points.map((point): [number, number] => [point[0], point[1]]) });
}

/** Styles PRD D42: the comment of the shape under the pointer, for the hover tooltip (empty text when it has none). */
async function answerComment(view: Opened, request: Extract<ViewRequest, { type: 'commentOf' }>): Promise<void> {
  const [shape] = await readShapes(view, [request.entity], false);
  post({ type: 'commentOf', seq: request.seq, text: shape === undefined ? '' : commentOf(shape.entity) });
}

/** Linked mode (§5.42): the entities a new entity's vertices at the snapped points now share a node with. */
async function linkNewEntities(view: Opened, owner: string, entities: readonly Entity[], links: readonly SnappedPlace[]): Promise<Records[]> {
  if (links.length === 0) return [];
  const near = await entitiesAt(
    view,
    owner,
    links.map(([x, y]): Vec2 => [x, y]),
    new Set(),
  );
  const changed = linkNew(entities, near.map((n) => n.entity), links, GEOMETRY_TOLERANCE, newJunction(view));
  return near.filter((n) => changed.has(n.entity));
}

/**
 * After a move (§5.42): a selected vertex whose node geometry that stays shares is freed (and the command line says so);
 * the nodes that went along with the selection are written at their new point.
 */
async function nodesAfterMove(view: Opened, owner: string, moved: readonly Entity[], said: string[]): Promise<void> {
  const points = moved.flatMap((entity) => [...linksOf(entity).values()].map((link) => link.at));
  if (points.length > 0) {
    const others = await entitiesAt(view, owner, points, new Set(moved.map((entity) => handleKeyOf(entity))));
    if (detachShared(moved, others.map((o) => o.entity)) > 0) said.push('nodesDetachedShared');
  }
  moved.forEach(syncLinks);
}

/**
 * Linked vertices' grips moved their nodes (§5.42), or a point was corrected: every entity that names one moves too, as part of
 * the command. The selected entities are members like the others: a selected neighbour without a hot grip moves its vertex as
 * well, or it would show as stale. The neighbours outside the selection join `dragged`. Returns the entities that moved a vertex,
 * each with what it is now (`followNodes`).
 */
async function moveSharedNodes(
  view: Opened,
  owner: string,
  selected: readonly { records: [string, RecordObject][]; entity: Entity }[],
  moves: readonly (NodeMove & { from: Vec2 })[],
  dragged: Map<string, Records>,
): Promise<Map<Entity, Entity>> {
  const skip = new Set([...selected.map((s) => s.records[0][0]), ...dragged.keys()]);
  const fresh = await entitiesAt(view, owner, moves.map((m) => m.from), skip);
  const neighbours = [...dragged.values(), ...fresh];
  const changed = followNodes([...selected.map((s) => s.entity), ...neighbours.map((n) => n.entity)], moves);
  for (const item of neighbours) {
    const entity = changed.get(item.entity);
    if (entity !== undefined) dragged.set(item.records[0][0], { ...item, entity });
  }
  return changed;
}

/**
 * DETACH, CONNECT and DETACHALL (§5.42): the selection's links changed, as one command; no vertex moves. Null, and a
 * message, when nothing changed.
 */
function nodeCommand(view: Opened, name: string, found: readonly Records[], op: NodeOp, said: string[]): Command | null {
  const copies = found.map(({ records }) => ({ records, entity: view.builder.detached(records)[0] as Entity }));
  let changed: ReadonlySet<Entity>;
  if (op.op === 'linkVertices') {
    changed = connectVertices(copies.map((c) => c.entity), op.tolerance, newJunction(view)).changed;
  } else {
    const freed = new Set<Entity>();
    for (const { entity } of copies) if (detachVertices(entity, op.op === 'detach' ? op.points : null) > 0) freed.add(entity);
    changed = freed;
  }
  const pairs = copies.filter((c) => changed.has(c.entity));
  if (pairs.length === 0) {
    said.push(op.op === 'linkVertices' ? 'nodesNothingToConnect' : 'nodesNothingToDetach');
    return null;
  }
  return replaceCommand(name, pairs);
}

const handleKeyOf = (object: { handle: number } | null): string =>(object === null ? '' : object.handle.toString(16).toUpperCase());

/** Operations a command, an undo or a redo applied: into the edit layer and the saves, then drawn again (§5.33, §5.37). */
async function applyEdit(
  view: Opened,
  operations: readonly Operation[],
  owners: readonly string[],
  started: number,
  refused: readonly string[] = [],
  said: readonly string[] = [],
): Promise<void> {
  // A symbol's block or a linetype that is replaced looks different everywhere it is used (library update PRD S4).
  const replaced = replacedDefinitions(view, operations);
  const held = replaced === null ? null : view.builder.hold();
  view.builder.apply(operations);
  // Annotation PRD D6: what each cell's dimensions follow, kept up with every command, undo and redo.
  noteFollowOperations(view, operations, (handle) => {
    const cell = view.saves.cellOf(handle);
    return typeof cell === 'string' ? (view.cellNumbers.get(cell) ?? null) : null;
  });
  // Styles PRD D37: a header operation has no record; the record notes below never see it, and the stored head follows it.
  const recordOps = operations.filter((operation): operation is RecordOperation => operation.op !== 'header');
  noteUcs(operations, { post });
  noteAnimation(operations, { post });
  noteGroups(view, recordOps);
  noteLinks(view, recordOps);
  noteTables(view, recordOps);
  noteLayers(view, recordOps);
  noteStyles(view, operations, post);
  const pointsChanged = view.points.index.note(recordOps) && view.watchingPoints;
  // Each entity put is measured again: a transform, or its undo, moved it, and the save redraws the rasters over the
  // box it had and the new one (M5b). A new entity's or an erase's undo's box is the one its place has.
  let measurer: EntityMeasurer | null = null;
  for (const operation of recordOps) {
    if (operation.op !== 'put' || view.saves.cellOf(operation.handle) === undefined) continue;
    const entity = view.builder.entity(operation.handle);
    if (entity === null) continue;
    measurer ??= measurerOf(view.builder.entities([]).document);
    view.saves.reshaped(operation.handle, measurer.measure(entity).box);
  }
  view.saves.note(operations, view.seed.value);
  const cells = new Set<number>();
  const touched = new Set<number>();
  for (const operation of recordOps) {
    const cell = view.changedCells.get(operation.handle);
    if (cell === undefined) continue;
    touched.add(cell);
    if (view.drawnCells.has(cell)) cells.add(cell);
  }
  const users = replaced === null || held === null ? null : await redefined(view, replaced, held, null, (name) => cellTextOf(view, name), FETCHES_AT_ONCE);
  await postEdited(view, [...new Set([...owners, ...(users?.owners ?? [])])], started, [...new Set([...cells, ...(users?.cells ?? [])])], refused, said, users !== null, users === null ? [...touched] : null);
  // S9: an open clip's frame follows the edit (its shapes, its rest poses left out, its rows).
  await refreshAnimation(animationHost(view));
  // After `edited`, which tells the page that edits wait: the list sent before it showed "Checked" done while the page still
  // said "saved", for as long as the cells took to draw, and a reload then lost the change without asking (annotation PRD D46).
  if (pointsChanged) postPoints(view, post);
}

/**
 * Each changed layout's edit layer again (its tiles and snaps), and each changed cell (§5.37), with the history and
 * whether edits wait (§5.33, §5.36). With `instances` the page also gets the print-size symbols among them again: a
 * command replaced a definition, and a symbol may have another shape now, or have become one, or none.
 */
async function postEdited(
  view: Opened,
  owners: readonly string[],
  started: number,
  cells: readonly number[] = [],
  refused: readonly string[] = [],
  said: readonly string[] = [],
  instances = false,
  touched: number[] | null = [...cells],
): Promise<void> {
  const redrawn = await redrawCells(view, cells, instances);
  const layers = owners.map((owner) => {
    const { tiles } = view.builder.buildEdits(owner);
    const { document, entities } = view.builder.editEntities(owner);
    if (instances) scanInstances(view, entities.map(([, entity]) => entity), post);
    postEditPictures(view, owner, document, entities, post);
    return { owner, tiles, snaps: packSnaps(geometryOf(document), entities) };
  });
  postAtlas(view);
  postFacts(view);
  // Before the edit layers: a sheet that is new has its tab by then.
  postLayouts(view);
  const transfer = new Set<ArrayBuffer>();
  for (const item of [...layers, ...redrawn]) {
    for (const tile of item.tiles) for (const buffer of buffersOf(tile)) transfer.add(buffer);
    for (const buffer of buffersOfSnaps(item.snaps)) transfer.add(buffer);
  }
  post(
    { type: 'edited', layers, cells: redrawn, touched, refused: [...refused], said: [...said], history: view.history.names, depth: view.history.depth, unsaved: view.saves.unsaved, ms: Math.round(performance.now() - started) },
    [...transfer],
  );
}

/**
 * Cells drawn again after an edit (§5.37), by number: their tiles and snaps, without the records the edit layer stands
 * for. Their records are the server's now, which the builder reads only for the entities it holds.
 */
async function redrawCells(view: Opened, cells: readonly number[], instances = false): Promise<{ cell: number; tiles: Tile[]; snaps: PackedSnaps }[]> {
  if (cells.length === 0) return [];
  const keyed = await Promise.all(cells.map(async (cell) => ({ key: view.cells[cell].name, records: await editedCellOf(view, view.cells[cell].name) })));
  const scenes = view.builder.build(keyed);
  const { document, entities } = view.builder.entities(keyed);
  if (instances) scanInstances(view, entities.flat().map(([, entity]) => entity), post);
  postCellPictures(view, cells, document, entities, post);
  const geometry = geometryOf(document);
  cells.forEach((cell, i) => noteTextCell(view, cell, scenes[i].tiles));
  return cells.map((cell, i) => ({ cell, tiles: scenes[i].tiles, snaps: packSnaps(geometry, entities[i]) }));
}

/**
 * Where a command's new entities are saved (§5.36): each one's cell, placed by its box as the import's tree would, with
 * what it draws; the records that travel with it go to its cell. The measure is the import's (`EntityMeasurer`), and so is
 * the division over cells when there are many.
 */
function placeNew(view: Opened, owner: string, document: CadDocument, entities: readonly Entity[], operations: readonly Operation[]): void {
  const measurer = measurerOf(document);
  const byHandle = new Map(entities.map((entity) => [entity.handle.toString(16).toUpperCase(), entity]));
  const added: { handle: string; with: string[]; primitives: number; box: [number, number, number, number] | null; bytes: number }[] = [];
  for (const operation of operations) {
    if (operation.op === 'header') continue;
    const bytes = operation.op === 'put' ? JSON.stringify(operation.record).length : 0;
    const entity = byHandle.get(operation.handle);
    if (entity !== undefined) {
      const { box, primitives } = measurer.measure(entity);
      added.push({ handle: operation.handle, with: [], primitives, box, bytes });
      continue;
    }
    const last = added.at(-1);
    if (last === undefined) throw new Error(`The record ${operation.handle} comes before its entity.`);
    last.with.push(operation.handle);
    last.bytes += bytes;
  }
  const cells = view.saves.cellsFor(owner, added);
  added.forEach(({ handle, with: others, primitives, box }, i) => {
    view.saves.placed(handle, { cell: cells[i], entity: true, primitives, box });
    for (const other of others) view.saves.placed(other, { cell: cells[i], entity: false, primitives: 0, box: null, with: handle });
  });
}

/** What entities are measured with for a save: one per document the builder opens, and it opens another when a block is redefined. */
let measurerOfDocument: { document: unknown; measurer: EntityMeasurer } | null = null;

function measurerOf(document: CadDocument): EntityMeasurer {
  if (measurerOfDocument === null || measurerOfDocument.document !== document) measurerOfDocument = { document, measurer: new EntityMeasurer(new DrawContext(document, textOptions())) };
  return measurerOfDocument.measurer;
}

/** The next save's batch (§5.36): the head goes with it when the session took new handles. */
async function takeSave(view: Opened): Promise<void> {
  const { batch, parts, gone } = nextSave(view);
  // Asked for while a save is on its way, there is no batch, and that save's boxes still wait for its answer.
  if (batch !== null) view.tightened = [...(await tightenCells(view, batch)), ...batch.cells.filter(({ entities }) => entities === 0).map(({ cell }) => ({ cell, box: null }))];
  // PCB PRD §5.8 J2, multi-board PRD D27: what the drawing holds goes with each save, so the server knows it without reading the content (D32).
  if (batch !== null) view.statement.changed([...batch.cells.map(({ cell }) => cell), ...batch.ops.flatMap((op) => (op.op === 'head' || op.cell === null ? [] : [op.cell]))]);
  const stated = batch === null ? null : await view.statement.with(stylesHost(view));
  post({ type: 'save', batch, unsaved: view.saves.unsaved, stated, parts, gone, handles: view.seed.state });
}

/** The tab that has the schematic says once what a design holds, when the server does not know. With edits under way their save does. */
async function stateContent(view: Opened): Promise<void> {
  if (view.kind !== 'PcbDesign' || !view.parts.holds(SCHEMATIC) || view.saves.unsaved) return;
  const stated = await view.statement.missing(stylesHost(view));
  if (stated !== null) post({ type: 'state', version: view.saves.version, stated });
}

/**
 * The cells a save takes an entity out of, or moves one in, that came near a side of the cell's box (`EditSaves.loose`):
 * each is measured as the save leaves it, its records as the server has them with the save's operations on them, and that
 * box goes with the save. So a cell's box shrinks to what is left in it, and zoom extents fits the drawing, also when it is
 * opened again (annotation PRD D32; found by the owner, 2026-12-15: a shape erased far away kept the extents for good). A
 * cell that cannot be read or measured keeps the box the save gave it, which still holds everything in it.
 */
async function tightenCells(view: Opened, batch: SaveBatch): Promise<{ cell: string; box: [number, number, number, number] | null }[]> {
  const loose = new Set(view.saves.loose);
  if (loose.size === 0) return [];
  const changes = new Map<string, Exclude<SaveOp, { op: 'head' }>[]>();
  for (const op of batch.ops) {
    if (op.op === 'head' || op.cell === null || !loose.has(op.cell)) continue;
    const list = changes.get(op.cell);
    if (list === undefined) changes.set(op.cell, [op]);
    else list.push(op);
  }
  const tightened: { cell: string; box: [number, number, number, number] | null }[] = [];
  await inBatches([...loose], FETCHES_AT_ONCE, async (cell) => {
    try {
      const after = new Map<string, RecordObject>(await readCellRecords(await cellBytesOf(view, cell)));
      for (const op of changes.get(cell) ?? []) {
        if (op.op === 'upsert') after.set(op.handle, op.value as RecordObject);
        else after.delete(op.handle);
      }
      const box = measuredBox(view, [...after], await sheetViewportsOf(view, cell, after, batch));
      view.saves.tightened(cell, box);
      tightened.push({ cell, box });
    } catch {
      // Not read, or not measured: the box stays as the save gave it.
    }
  });
  return tightened;
}

/**
 * A sheet's viewports by their places, the order `Viewport.id()` counts them in: 1 is the paper's own, which is not measured. Null
 * for a cell that holds no viewport. The sheet's other cells (a cell holds 4,096 entities) are read for theirs, with the save's
 * operations on them, only when it has them.
 */
async function sheetViewportsOf(view: Opened, cell: string, after: ReadonlyMap<string, RecordObject>, batch: SaveBatch): Promise<SheetViewports | null> {
  const found = new SheetViewports();
  found.noteAll(after);
  if (found.size === 0) return null;
  const owner = cell.slice(0, cell.indexOf(':') + 1);
  for (const other of view.cellNumbers.keys()) {
    if (other === cell || !other.startsWith(owner)) continue;
    const records = new Map<string, RecordObject>(await readCellRecords(await cellBytesOf(view, other)));
    for (const op of batch.ops) {
      if (op.op === 'head' || op.cell !== other) continue;
      if (op.op === 'upsert') records.set(op.handle, op.value as RecordObject);
      else records.delete(op.handle);
    }
    found.noteAll(records);
  }
  return found;
}

/**
 * The box of the entities among records, measured as a save measures a new entity's (`measurerOf`); null when none has one.
 * The records are measured detached, outside their block's list: a sheet's viewports are put in it meanwhile (`viewports`), or
 * every id is 0, the paper's own viewport counts, and a sheet in landscape gets a box as high as its paper stood upright, which
 * zoom extents then fits (annotation PRD D45).
 */
function measuredBox(view: Opened, records: readonly (readonly [string, RecordObject])[], viewports: SheetViewports | null = null): [number, number, number, number] | null {
  if (records.length === 0) return null;
  const measurer = measurerOf(view.builder.entities([]).document);
  // Together, so that an INSERT finds its attributes and a polyline its corners among them.
  const objects = view.builder.detached(records);
  return withSheetViewports(objects, viewports, () => {
    let box: [number, number, number, number] | null = null;
    for (const object of objects) {
      if (!(object instanceof Entity)) continue;
      const measured = measurer.measure(object).box;
      if (measured === null) continue;
      box = box === null
        ? [measured[0], measured[1], measured[2], measured[3]]
        : [Math.min(box[0], measured[0]), Math.min(box[1], measured[1]), Math.max(box[2], measured[2]), Math.max(box[3], measured[3])];
    }
    return box;
  });
}

/**
 * Another tab's save, from the live channel (§5.36): its records and its header go into the edit layer outside the history, its
 * numbers and version into the saves, its handle seed into this tab's.
 */
async function applyRemote(view: Opened, save: RemoteSave): Promise<void> {
  const started = performance.now();
  const { operations: all, collides } = takeRemote(view, save);
  if (collides) post({ type: 'conflict' });
  const operations = all.filter((operation): operation is RecordOperation => operation.op !== 'header');
  const replaced = replacedDefinitions(view, operations);
  const held = replaced === null ? null : view.builder.hold();
  view.builder.apply(all);
  noteUcs(all, { post });
  noteAnimation(all, { post });
  // Its group and link records too (§5.45), as an edit's are: the page's groups follow another tab's GROUP, UNGROUP and
  // erase, and its link mode another tab's LINKMODE.
  noteGroups(view, operations);
  noteLinks(view, operations);
  noteTables(view, operations);
  noteLayers(view, operations);
  // Its blocks, application ids and scale: the next command here adds to the tables as they are now. And its print-size symbols. Its
  // header too (a PCB design's nets and parts are in it): this tab's next save sends the head whole (multi-board PRD F27).
  noteStyles(view, all, post);
  let measurer: EntityMeasurer | null = null;
  view.saves.remote(save, (handle) => {
    const entity = view.builder.entity(handle);
    if (entity === null) return null;
    measurer ??= measurerOf(view.builder.entities([]).document);
    return measurer.measure(entity);
  });
  for (const op of save.ops) if (op.op !== 'head' && op.cell !== null) view.cellVersions.set(op.cell, save.version);
  for (const cell of save.cells) view.cellVersions.set(cell.cell, save.version);
  view.statement.changed([...save.cells.map(({ cell }) => cell), ...save.ops.flatMap((op) => (op.op === 'head' || op.cell === null ? [] : [op.cell]))], true);
  // The points it changed are known by its records, so its cells need no second read.
  if (view.points.index.note(operations) && view.watchingPoints) postPoints(view, post);
  for (const op of save.ops) if (op.op !== 'head' && op.cell !== null) view.points.index.saved(op.cell, save.version);
  for (const cell of save.cells) view.points.index.saved(cell.cell, save.version);
  // A removal names no owner: with one, every layout's edit layer is drawn again (a drawing has a few).
  const owners = operations.some((op) => op.op === 'remove') ? view.layoutOwners : ownersOf({ name: '', operations, inverses: [] });
  // The cells it changed that this tab drew (§5.37): drawn again without the records the edit layer now stands for.
  const cells = new Set<number>();
  for (const op of save.ops) {
    if (op.op === 'head' || op.cell === null) continue;
    const cell = view.cellNumbers.get(op.cell);
    if (cell !== undefined && view.drawnCells.has(cell)) cells.add(cell);
  }
  // A definition it replaced: the save names the cells that look different, so no other cell is read.
  const named = new Set(save.cells.map(({ cell }) => cell));
  const users = replaced === null || held === null ? null : await redefined(view, replaced, held, named, (name) => cellTextOf(view, name), FETCHES_AT_ONCE);
  await postEdited(view, [...new Set([...owners, ...(users?.owners ?? [])])], started, [...new Set([...cells, ...(users?.cells ?? [])])], [], [], users !== null);
}

/**
 * The head and the blocks' records a document of saved cells opens with: the session's edits in them, and the layouts'
 * entities left to their cells.
 */
function savedHead(view: Opened): { head: CadRecords; blocks: CellRecords } {
  const layouts = new Set(view.layoutOwners);
  return view.builder.currentRecords((handle) => {
    const cell = view.saves.cellOf(handle);
    return typeof cell === 'string' && layouts.has(cell.split(':')[0]);
  });
}

/**
 * A save went through (§5.36): its cells take its version, and the rasters over it are drawn again, after any before. A
 * large edit goes in many saves, and its rasters are drawn once, after the last: drawing them in between held up the next
 * save by 6 s each time, for a raster that save made stale, and a layer the edit removes is gone here while the cells on the
 * server still name it (surveying PRD S2). Until then this tab draws the edits themselves, over the older rasters.
 */
function savedChange(view: Opened, version: number, token: string | null): void {
  const change = view.saves.saved(version);
  if (change === null) return;
  view.parts.saved(view.saves.waits);
  // The cells it measured again (annotation PRD D32): the worker picks a selection's cells by these boxes, and the page
  // fits zoom extents to them.
  if (view.tightened.length > 0) {
    for (const { cell, box } of view.tightened) {
      const number = view.cellNumbers.get(cell);
      if (number !== undefined) view.cells[number].box = box === null ? null : [box[0], box[1], box[2], box[3]];
    }
    post({ type: 'cellBoxes', cells: view.tightened });
    view.tightened = [];
  }
  for (const cell of change.cells) view.cellVersions.set(cell, change.version);
  for (const cell of change.cells) view.points.index.saved(cell, change.version);
  view.undrawn = joinedChange(view.undrawn, change);
  if (view.redrawWaits || view.saves.unsaved) return;
  view.redrawWaits = true;
  view.redraws = view.redraws
    .then(() => {
      const waiting = view.undrawn;
      view.undrawn = null;
      view.redrawWaits = false;
      return waiting === null ? undefined : redrawAfter(view, waiting, token);
    })
    .catch((failure: unknown) => post({ type: 'rasters', owner: '', stored: [], removed: [], error: failure instanceof Error ? failure.message : String(failure) }));
}

/** A cell as the server has it now: its cache name carries its version, so a saved cell is fetched again. */
async function cellBytesOf(view: Opened, name: string): Promise<ArrayBuffer> {
  const { bytes } = await fetchBytes(
    view.cache,
    cacheName(view.key, view.generation, name, view.cellVersions.get(name) ?? 0),
    `/api/mercator/drawings/${encodeURIComponent(view.key)}/cells/${view.generation}/${encodeURIComponent(name)}`,
    'application/gzip',
  );
  return bytes;
}

/** Whether the server may not have a cell: one of this session, or one a save since the opening can have left empty. */
const mayBeGone = (view: Opened, name: string): boolean => {
  const version = view.cellVersions.get(name);
  return version === undefined || version !== view.openedVersions.get(name);
};

/**
 * A cell's records as the server has them now. None for one it does not have because a save left it empty, or has not brought it yet: a new board
 * undone and done again has its cells back before they are saved (multi-board PRD D2). What is in it then is the edit layer's.
 */
const cellRecordsOf = async (view: Opened, name: string): Promise<CellRecords> => {
  let records: CellRecords;
  try {
    records = await readCellRecords(await cellBytesOf(view, name));
  } catch (error) {
    if (error instanceof HttpStatusError && error.status === 404 && mayBeGone(view, name)) return [];
    throw error;
  }
  const number = view.cellNumbers.get(name);
  if (number !== undefined) noteCellRecords(view, number, records);
  return records;
};

/** A cell's records for an edit, which keeps those of a drawn cell until it ends: it draws that cell again. */
async function editedCellOf(view: Opened, name: string): Promise<CellRecords> {
  const version = view.cellVersions.get(name) ?? 0;
  const held = view.editCells.get(name);
  if (held?.version === version) return held.records;
  const records = await cellRecordsOf(view, name);
  const cell = view.cellNumbers.get(name);
  if (cell !== undefined && view.drawnCells.has(cell)) view.editCells.set(name, { version, records });
  return records;
}

/**
 * The pictures and pages of every cell, a few cells at a time, for the image manager's counts over the whole drawing: the cells the view
 * asked for tell theirs as they load, a scan of the others costs a read of each, so it is made only when the manager opens.
 */
async function scanPictures(view: Opened): Promise<void> {
  const all = view.cells.map((_, index) => index);
  for (let from = 0; from < all.length; from += 16) {
    if (current !== view) return;
    const cells = all.slice(from, from + 16);
    const keyed = await Promise.all(cells.map(async (cell) => ({ key: view.cells[cell].name, records: await editedCellOf(view, view.cells[cell].name) })));
    const { document, entities } = view.builder.entities(keyed);
    postCellPictures(view, cells, document, entities, post);
  }
}

/** A cell's text, for the survey points; empty for a cell that is gone, as everything in it was erased. */
async function cellTextOf(view: Opened, name: string): Promise<string> {
  try {
    return await readCellText(await cellBytesOf(view, name));
  } catch (error) {
    if (error instanceof HttpStatusError && error.status === 404) return '';
    throw error;
  }
}

/**
 * Draws the rasters over a save again (D33, §5.36), layout by layout: the plan of its cells after the save, the rasters
 * it had, and the boxes of what the save added or removed (`redrawRasters`). A raster drawn from the vectors loads the
 * head, the blocks and its cells, shared by those of one batch as the import's are; a composed one takes its clean children
 * as stored. Each is uploaded at the save's version, and the page told what changed. A failure stops the layout's redraw: what it did not
 * store stays as it was, the open's rule keeps a raster older than its cells from showing, and the next save's redraw takes
 * the change again.
 */
async function redrawAfter(view: Opened, change: SavedChange, token: string | null): Promise<void> {
  if (change.boxes.length === 0) return;
  const owners = view.layoutOwners.filter((owner) => change.cells.some((cell) => cell.startsWith(`${owner}:`)));
  if (owners.length === 0) return;
  const limits = { t: IMPORT_RASTERS.t, r: IMPORT_RASTERS.r, b: IMPORT_RASTERS.b, margin: rasterMargin() };
  const url = `/api/mercator/drawings/${encodeURIComponent(view.key)}/rasters/${view.generation}`;
  const headers: Record<string, string> = token === null ? {} : { 'X-XSRF-TOKEN': token };
  const drawer = new RasterDrawer({}, view.fonts.engine);
  const encoder = new RasterEncoder();
  try {
    for (const owner of owners) {
      const numbers = view.saves.cellsOf(owner);
      const cells: RasterCell[] = numbers.map((n) => ({ node: nodeOf(n.cell), primitives: n.primitives, box: n.box }));
      const plan = planRasters(cells, limits);
      const prefix = `${owner}/`;
      const before = new Set([...view.rasters.keys()].filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length)));
      const nameOf = (node: CellNode) => `${owner}:${node.level}:${node.ix}:${node.iy}`;
      const stored: string[] = [];
      const removed: string[] = [];
      let error: string | null = null;
      try {
        await redrawRasters(plan, before, change.boxes, limits, {
          open: async (opened) => {
            const { head, blocks } = savedHead(view);
            const partial = PartialDocument.open(head);
            partial.load(blocks);
            for (const records of await Promise.all(opened.map((i) => cellRecordsOf(view, numbers[i].cell)))) partial.load(records);
            const record = partial.document.blockRecords.entries().find((r) => r.handle === parseInt(owner, 16));
            if (!(record instanceof BlockRecord)) throw new Error(`The layout ${owner} is not in the head.`);
            // Annotation PRD D2: a stored raster is drawn with the real fonts, so the entities wait for them.
            await setEntitiesWithFonts(drawer, view.fonts, partial.document, record.entities);
            return (node) => drawer.draw(node.node);
          },
          load: async (node) => {
            const raster = view.rasters.get(prefix + cellKey(node.node));
            if (raster === undefined) return null;
            try {
              const image = async (image: 'colour' | 'layer', short: string) => {
                const { bytes } = await fetchBytes(
                  view.cache,
                  cacheName(view.key, view.generation, `${short}${raster.name}`, raster.version),
                  `${url}/${encodeURIComponent(raster.name)}/${image}`,
                  raster.type,
                );
                return encoder.decode(new Blob([bytes], { type: raster.type }));
              };
              const [colour, layer] = await Promise.all([image('colour', 'r_'), image('layer', 'l_')]);
              // As drawn: the colours premultiplied, the layer ids byte for byte.
              return { colour: premultiply(colour), layer: new Uint8Array(layer.buffer, layer.byteOffset, layer.length) } satisfies RasterImages;
            } catch {
              return null;
            }
          },
          store: async (node, images) => {
            const key = cellKey(node.node);
            const name = nameOf(node.node);
            const encoded = await encoder.encode(images);
            const type = encoded.colour.type;
            const query = `version=${change.version}&count=${node.count}&colourBytes=${encoded.colour.size}`;
            const response = await fetch(`${url}/${encodeURIComponent(name)}?${query}`, {
              method: 'PUT',
              headers: { 'Content-Type': type, ...headers },
              body: new Blob([encoded.colour, encoded.layer], { type }),
            });
            if (!response.ok) {
              // Not stored: the server's raster is older than its cells now, so it is not shown.
              view.rasters.delete(prefix + key);
              removed.push(key);
              throw new HttpStatusError(`The raster ${name} answered ${response.status}.`, response.status);
            }
            view.rasters.set(prefix + key, { name, version: change.version, type });
            stored.push(key);
          },
          remove: async (node) => {
            const key = cellKey(node);
            const name = nameOf(node);
            const response = await fetch(`${url}/${encodeURIComponent(name)}?version=${change.version}`, { method: 'DELETE', headers });
            view.rasters.delete(prefix + key);
            removed.push(key);
            if (!response.ok) throw new HttpStatusError(`The raster ${name} answered ${response.status}.`, response.status);
          },
        });
      } catch (failure) {
        error = failure instanceof Error ? failure.message : String(failure);
        view.undrawn = joinedChange(view.undrawn, change);
      }
      post({ type: 'rasters', owner, stored, removed, error });
    }
  } finally {
    drawer.dispose();
  }
}

/**
 * The object snaps of cells (§5.24), a few at a time: their records from the cache, loaded into the builder's document
 * as a batch's are, and drawn through `EntityGeometry` into packs of doubles.
 */
async function loadSnaps(view: Opened, cells: number[]): Promise<void> {
  for (let i = 0; i < cells.length; i += SNAP_CELLS_AT_ONCE) {
    const batch = cells.slice(i, i + SNAP_CELLS_AT_ONCE);
    const started = performance.now();
    const bodies = await Promise.all(batch.map((index) => openedCell(view, view.cells[index])));
    const records = await Promise.all(bodies.map((body) => (body === null ? [] : readCellRecords(body.bytes))));
    const { document, entities } = view.builder.entities(records.map((cellRecords, j) => ({ key: view.cells[batch[j]].name, records: cellRecords })));
    const geometry = geometryOf(document);
    const packed = entities.map((list, j) => ({ cell: batch[j], snaps: packSnaps(geometry, list) }));
    const transfer = packed.flatMap(({ snaps }) => buffersOfSnaps(snaps));
    post({ type: 'snaps', cells: packed, ms: Math.round(performance.now() - started) }, transfer);
  }
}

/** Cells, or a layout's edit layer, in space (3D views PRD D24). A print-size symbol is drawn as it is: only the plan has instances for it. */
async function answerSpace(view: Opened, request: Extract<ViewRequest, { type: 'space' | 'spaceEdits' }>): Promise<void> {
  const { seq } = request;
  try {
    let pieces: { document: CadDocument; entities: [string, Entity][][] };
    if (request.type === 'spaceEdits') {
      const { document, entities } = view.builder.editEntities(request.owner);
      pieces = { document, entities: [entities] };
    } else {
      const names = request.cells.map((cell) => view.cells[cell].name);
      pieces = view.builder.entities(await Promise.all(names.map(async (key) => ({ key, records: await editedCellOf(view, key) }))));
    }
    const context = new DrawContext(pieces.document, { text: view.fonts.engine });
    const contents = pieces.entities.map((entities) => drawPiece(entities.map(([, entity]) => entity), context));
    post({ type: 'space', seq, contents, error: null }, contents.flatMap(buffersOfSpace));
  } catch (error) {
    post({ type: 'space', seq, contents: [], error: error instanceof Error ? error.message : String(error) });
  }
}

function buffersOfSnaps(snaps: PackedSnaps): ArrayBuffer[] {
  return [snaps.itemEntity, snaps.boxes, snaps.starts, snaps.data].map((array) => array.buffer as ArrayBuffer);
}

function buffersOf(tile: Tile): ArrayBuffer[] {
  const buffers: ArrayBuffer[] = [];
  for (const value of Object.values(tile)) if (ArrayBuffer.isView(value)) buffers.push(value.buffer as ArrayBuffer);
  return buffers;
}

// Fetches what the page wants, rasters first (a few at once), then cells in batches, until the page wants no more.
async function pump(): Promise<void> {
  if (pumping) return;
  pumping = true;
  try {
    while (current !== null && (wantRasters.length > 0 || wantCells.length > 0)) {
      const view = current;
      if (wantRasters.length > 0) {
        const batch = wantRasters.splice(0, RASTERS_AT_ONCE);
        await Promise.all(batch.map((key) => loadRaster(view, key)));
        continue;
      }
      const batch: number[] = [];
      let primitives = 0;
      while (wantCells.length > 0) {
        const next = view.cells[wantCells[0]].primitives;
        if (batch.length > 0 && primitives + next > BATCH_PRIMITIVES) break;
        batch.push(wantCells.shift()!);
        primitives += next;
      }
      await loadCells(view, batch);
    }
  } catch (error) {
    // What was still wanted goes too: the page's retry sends its whole list again.
    wantCells = [];
    wantRasters = [];
    post({
      type: 'failed',
      message: error instanceof Error ? error.message : String(error),
      fatal: false,
      throttled: error instanceof HttpStatusError && error.status === 429,
    });
  } finally {
    pumping = false;
  }
}

let exporting: AbortController | null = null;

/** The saved drawing, for a conversion's worker to read (surveying PRD D26): the page saved first, so nothing is missing from it. */
async function storeDrawing(view: Opened, directory: string): Promise<void> {
  const { head, blocks } = savedHead(view);
  const { version } = view.saves;
  const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(directory, { create: true });
  await writeStoredDrawing(
    folder,
    {
      head: { ...headWithSeed(head, view.seed.value), records: head.records },
      blocks,
      cells: view.layoutOwners.flatMap((owner) => view.saves.cellsOf(owner).map(({ cell, entities }) => ({ name: cell, entities }))),
      bytes: (name) => cellBytesOf(view, name),
    },
    (done, total) => post({ type: 'storing', done, total }),
  );
  post({ type: 'stored', version, error: null });
}

/**
 * What a plot reads of the open drawing (annotation PRD M7): the saved head and blocks with this session's edits, each layout's saved cells
 * minus the records the session edited, and the session's edited and new records of a layout as its last "cell" (the screen is what is plotted).
 */
function plotHost(view: Opened): PlotHost {
  return {
    key: view.key,
    drawingScale: () => (view.styles.scale > 0 ? view.styles.scale : 500),
    head: () => savedHead(view),
    layouts: () => {
      const layouts = new Map<string, string[]>();
      for (const owner of view.layoutOwners) layouts.set(owner, view.saves.cellsOf(owner).map(({ cell }) => cell));
      return layouts;
    },
    // The box of a saved cell, so that a view on a sheet reads only the cells it shows.
    cellBox: (name) => view.saves.cellsOf(name.split(':')[0]).find((numbers) => numbers.cell === name)?.box ?? null,
    cell: async (name) => {
      try {
        return (await editedCellOf(view, name)).filter(([handle]) => !view.builder.isEdited(handle));
      } catch (error) {
        // A cell the server does not have yet holds unsaved records only.
        if (error instanceof HttpStatusError && error.status === 404) return [];
        throw error;
      }
    },
    unsaved: (owner) => {
      const saved = savedHead(view).head.records;
      const records: CellRecords = [];
      for (const [handle, record] of view.builder.currentRecords().head.records) {
        if (saved.has(handle) || !view.builder.isEdited(handle)) continue;
        const cell = view.saves.cellOf(handle);
        if (typeof cell === 'string' && cell.split(':')[0] === owner) records.push([handle, record]);
      }
      return records;
    },
  };
}

const plotWorker = new PlotWorker();
/** The image export (#850 M8) answers beside the plot: its own messages, over the same drawing. */
const imageExportWorker = new ImageExportWorker();

/**
 * Exports the saved drawing (§5.43): the head, the block cells and each layout's cells, through the library's writers.
 * Unsaved edits are not in it. With a file handle the parts go to the file as they are written; without one they are
 * kept as the parts of a Blob, which holds the file in memory.
 */
async function exportFile(view: Opened, options: ExportOptions, handle: FileSystemFileHandle | null): Promise<void> {
  if (exporting !== null) throw new Error('An export is already running.');
  const controller = (exporting = new AbortController());
  // The cells the server has now, those the session's saves made among them.
  const layouts = new Map<string, string[]>();
  for (const owner of view.layoutOwners) {
    const names = view.saves.cellsOf(owner).map(({ cell }) => cell);
    if (names.length > 0) layouts.set(owner, names);
  }
  const writable = handle === null ? null : await handle.createWritable();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  try {
    const result = await exportDrawing(
      {
        ...savedHead(view),
        layouts,
        handleSeed: view.seed.value,
        cell: (name) => cellRecordsOf(view, name),
      },
      options,
      {
        write: async (chunk) => {
          if (writable !== null) await writable.write(chunk.slice());
          else parts.push(chunk.slice());
        },
      },
      { signal: controller.signal, progress: (done, total) => post({ type: 'exportProgress', done, total }) },
    );
    if (writable !== null) await writable.close();
    post({ type: 'exported', bytes: result.bytes, blob: writable === null ? new Blob(parts) : null, notes: result.notifications.length });
  } catch (error) {
    // A stopped export leaves no half file: abort() drops what the writer held.
    if (writable !== null) await writable.abort().catch(() => undefined);
    const cancelled = error instanceof Error && error.name === 'AbortError';
    post({ type: 'exportFailed', message: error instanceof Error ? error.message : String(error), cancelled });
  } finally {
    exporting = null;
  }
}

addEventListener('message', async ({ data }: MessageEvent<ViewRequest>) => {
  if (isPlotRequest(data)) {
    plotWorker.handle(data, () => (current === null ? null : plotHost(current)), post);
    return;
  }
  if (isImageExportRequest(data)) {
    imageExportWorker.handle(data, () => (current === null ? null : jobsOfDrawing(plotHost(current))), post);
    return;
  }
  if (data.type === 'exportCancel') {
    exporting?.abort();
    return;
  }
  if (data.type === 'export') {
    if (current === null) return;
    try {
      await exportFile(current, data.options, data.handle);
    } catch (error) {
      post({ type: 'exportFailed', message: error instanceof Error ? error.message : String(error), cancelled: false });
    }
    return;
  }
  if (data.type === 'store') {
    if (current === null) return;
    try {
      await storeDrawing(current, data.directory);
    } catch (error) {
      post({ type: 'stored', version: 0, error: error instanceof Error ? error.message : String(error) });
    }
    return;
  }
  if (data.type === 'open') {
    try {
      await open(data.key, data.cache, data.local);
    } catch (error) {
      post({ type: 'failed', message: error instanceof Error ? error.message : String(error), fatal: true, throttled: false });
    }
    return;
  }
  if (data.type === 'snaps') {
    if (current === null) return;
    const view = current;
    try {
      await loadSnaps(view, data.cells.filter((cell) => cell >= 0 && cell < view.cells.length));
    } catch (error) {
      // The page asks again for what did not come.
      post({ type: 'failed', message: error instanceof Error ? error.message : String(error), fatal: false, throttled: error instanceof HttpStatusError && error.status === 429 });
    }
    return;
  }
  if (data.type === 'space' || data.type === 'spaceEdits') {
    if (current !== null) await answerSpace(current, data);
    return;
  }
  if (data.type === 'readPoints') {
    // Ahead of the first point, and beside the edits: an edit that needs them waits for this read, and reports a failure itself.
    current?.points.read().catch(() => undefined);
    return;
  }
  if (data.type === 'watchPoints') {
    if (current === null) return;
    const view = current;
    view.watchingPoints = data.on;
    if (!data.on) return;
    // What is known at once, then each batch of cells as it is read, then the last one.
    const told = (failed: boolean): void => {
      if (view.watchingPoints) postPoints(view, post, failed);
    };
    const reading = view.points.read();
    told(false);
    reading.then(() => told(false), () => told(true));
    return;
  }
  if (data.type === 'checkJobSwitch') {
    if (current === null) return;
    const view = current;
    // After the edits that came before it, as a check of an import.
    view.edits
      .then(() => checkJobSwitch(stylesHost(view), data))
      .catch((error: unknown) => {
        post({ type: 'jobSwitchChecked', seq: data.seq, check: null });
        post({ type: 'failed', message: error instanceof Error ? error.message : String(error), fatal: false, throttled: false });
      });
    return;
  }
  if (data.type === 'checkPoints') {
    if (current === null) return;
    const view = current;
    // After the edits that came before it, as a search for a number.
    view.edits
      .then(() => checkPoints(stylesHost(view), data))
      .catch((error: unknown) => {
        post({ type: 'pointsChecked', seq: data.seq, conflicts: null });
        post({ type: 'failed', message: error instanceof Error ? error.message : String(error), fatal: false, throttled: false });
      });
    return;
  }
  if (data.type === 'planCodes') {
    if (current === null) return;
    const view = current;
    view.edits
      .then(() => planCodes(stylesHost(view), data))
      .catch((error: unknown) => {
        post({ type: 'codesPlanned', seq: data.seq, done: null, add: [], remove: [], byHand: [] });
        post({ type: 'failed', message: error instanceof Error ? error.message : String(error), fatal: false, throttled: false });
      });
    return;
  }
  if (data.type === 'fitCandidates' || data.type === 'pasteInfo') {
    if (current === null) return;
    const view = current;
    // After the edits that came before it, and a read of the drawing's points (surveying PRD D21, D31).
    view.edits
      .then(() => (data.type === 'fitCandidates' ? fitCandidates(stylesHost(view), data) : pasteInfo(stylesHost(view), data)))
      .catch((error: unknown) => {
        post(data.type === 'fitCandidates' ? { type: 'fitCandidates', seq: data.seq, candidates: { pairs: [], ambiguous: [], points: 0 } } : { type: 'pasteInfo', seq: data.seq, info: null });
        post({ type: 'failed', message: error instanceof Error ? error.message : String(error), fatal: false, throttled: false });
      });
    return;
  }
  if (data.type === 'readParcels') {
    if (current === null) return;
    const view = current;
    // After the edits that came before it: a parcel just divided is read as it now is.
    view.edits
      .then(() => readParcels(stylesHost(view), data))
      .catch((error: unknown) => {
        post({ type: 'parcelsRead', seq: data.seq, parcels: null, leftOut: { open: 0, circles: 0, other: 0 } });
        post({ type: 'failed', message: error instanceof Error ? error.message : String(error), fatal: false, throttled: false });
      });
    return;
  }
  if (data.type === 'scanPictures') {
    if (current === null) return;
    const view = current;
    view.edits.then(() => scanPictures(view)).catch(() => undefined);
    return;
  }
  if (data.type === 'heightsAt') {
    if (current === null) return;
    const view = current;
    view.edits
      .then(() => view.points.read())
      .then(() => post({ type: 'heightsFound', seq: data.seq, heights: heightsAt(view.points.index.all(), data.owner, data.places) }))
      // A measured distance stands without it: the ground's is then at sea level, and says so.
      .catch(() => post({ type: 'heightsFound', seq: data.seq, heights: data.places.map(() => null) }));
    return;
  }
  if (data.type === 'findPoints' || data.type === 'sourcePoints') {
    if (current === null) return;
    const view = current;
    const found = (): readonly IndexedPoint[] =>
      data.type === 'findPoints' ? view.points.index.byNumber(data.number) : view.points.index.all().filter((point) => point.source?.source === data.source);
    // After the edits that came before it: a point drawn just now has its number.
    view.edits
      .then(() => view.points.read())
      .then(() => post({ type: 'pointsFound', seq: data.seq, points: found().map((point) => pointRow(view, point)) }))
      .catch((error: unknown) => {
        post({ type: 'pointsFound', seq: data.seq, points: [] });
        commandFailed(error);
      });
    return;
  }
  if (data.type === 'reportPdf') {
    void writeReportPdf(data).then((written) => post(written));
    return;
  }
  if (data.type === 'countDoubts') {
    if (current === null) return;
    const view = current;
    // A failed read says nothing: the notice is only a help, and the points window reports the failure itself.
    view.edits
      .then(() => view.points.read())
      .then(() => post({ type: 'doubtsCounted', owner: data.owner, count: view.points.index.all().filter((point) => point.owner === data.owner && (point.doubts?.length ?? 0) > 0).length }))
      .catch(() => undefined);
    return;
  }
  if (data.type === 'drawingScale' || data.type === 'drawingUnit' || data.type === 'updateStyles' || data.type === 'planeCopies') {
    if (current === null) return;
    const view = current;
    const turns = together!;
    view.edits = view.edits
      .then(() => turns.command(() => (data.type === 'drawingScale' ? scaleChange(stylesHost(view), data) : data.type === 'drawingUnit' ? drawingUnitChange(stylesHost(view), data) : data.type === 'updateStyles' ? updateStyles(stylesHost(view), data) : planeCopies(stylesHost(view), data))))
      .catch(commandFailed)
      .finally(() => view.editCells.clear());
    return;
  }
  if (data.type === 'draw' || data.type === 'undo' || data.type === 'redo' || data.type === 'modify' || data.type === 'organise' || data.type === 'linkMode' || data.type === 'addLayer' || data.type === 'copyShapes' || data.type === 'pasteShapes' || data.type === 'pasteSpecial' || data.type === 'pastePreview' || data.type === 'duplicateShapes' || data.type === 'ucs' || data.type === 'importInto' || data.type === 'importPoints' || data.type === 'switchJob' || data.type === 'drawCodes' || data.type === 'changeCodes' || data.type === 'layerMode' || data.type === 'plane' || data.type === 'animation') {
    if (current === null) return;
    const view = current;
    const turns = together!;
    // In the order they came: a modify command awaits its cells, and an undo after it undoes it.
    const run = (): Promise<void> | void =>
        data.type === 'copyShapes'
            ? copyShapes(view, data)
            : data.type === 'pasteShapes'
              ? pasteShapes(view, data)
              : data.type === 'pasteSpecial' || data.type === 'pastePreview'
                ? pasteSpecialShapes(view, data)
              : data.type === 'duplicateShapes'
                ? duplicateShapes(view, data)
          : data.type === 'modify'
            ? modify(view, data)
            : data.type === 'organise'
              ? organise(view, data)
              : data.type === 'linkMode'
                ? setLinkMode(view, data)
                : data.type === 'addLayer'
                  ? addLayer(view, data)
                  : data.type === 'ucs'
                    ? handleUcs(data, ucsHost(view))
                    : data.type === 'animation'
                      ? handleAnimation(data, animationHost(view))
                    : data.type === 'importInto'
                      ? handleImportInto(data, importHost(view))
                      : data.type === 'importPoints'
                        ? importPoints(stylesHost(view), data)
                      : data.type === 'switchJob'
                        ? switchJob(jobSwitchHost(view), data)
                  : data.type === 'drawCodes'
                    ? drawCodes(stylesHost(view), data)
                  : data.type === 'changeCodes'
                    ? changeCodes(stylesHost(view), data)
                  : data.type === 'layerMode'
                    ? setLayerMode(view, data)
                    : data.type === 'plane'
                      ? addPlane(view, data)
                      : edit(view, data);
    view.edits = view.edits
      .then(() => turns.command(async () => run()))
      .then(() => (data.type === 'undo' || data.type === 'redo' ? turns.followAfterUndo() : turns.follow()))
      .catch(commandFailed)
      .finally(() => view.editCells.clear());
    // What the dimension commands know (the dimension made last, the styles): told again a little after the edits, not after each.
    if (data.type !== 'draw') scheduleAnnotateSnapshot(view);
    return;
  }
  if (data.type === 'rasterStored') {
    if (current === null) return;
    // Another tab drew this raster (§5.45): one held at an older version is fetched anew, under its new name in the cache
    // (which drops the old version when it stores it), and one new to this tab, for one of the drawing's layouts, is
    // taken up as an opened drawing's is. One held at this version is left.
    const owner = data.name.split(':')[0];
    const key = cellKey(nodeOf(data.name));
    const held = current.rasters.get(`${owner}/${key}`);
    if (held === undefined ? !current.layoutOwners.includes(owner) : held.version >= data.version) return;
    current.rasters.set(`${owner}/${key}`, { name: data.name, version: data.version, type: data.imageType });
    post({ type: 'rasters', owner, stored: [key], removed: [], error: null });
    return;
  }
  if (
    data.type === 'grips' ||
    data.type === 'properties' ||
    data.type === 'quickSelect' ||
    data.type === 'linkMarks' ||
    data.type === 'commentOf' ||
    data.type === 'styleOf' ||
    data.type === 'annotation' ||
    data.type === 'annotate' ||
    // Styles PRD D5, D23, M14: a style drawing's request.
    data.type === 'styles'
  ) {
    if (current === null) return;
    const view = current;
    const turns = together!;
    // After the edits that came before it: it answers for the entities as they stand then (§5.38).
    view.edits = view.edits
      .then(() =>
        data.type === 'grips'
          ? answerGrips(view, data)
          : data.type === 'properties'
            ? answerProperties(view, data)
            : data.type === 'linkMarks'
              ? answerLinkMarks(view, data)
              : data.type === 'commentOf'
                ? answerComment(view, data)
                : data.type === 'styleOf'
                  ? answerStyleOf(view, data)
                  : data.type === 'styles'
                    ? turns.command(() => styles(view, data))
                    : data.type === 'annotation'
                      ? isPcbOutputQuery(data.query)
                        ? answerPcbOutputs(stylesHost(view), data, data.query)
                        : answerAnnotation(stylesHost(view), data)
                      : data.type === 'annotate'
                        ? answerAnnotateQuery(stylesHost(view), data)
                        : answerQuickSelect(view, data),
      )
      .catch((error: unknown) => error instanceof PartNeeded ? commandFailed(error) : post({ type: 'failed', message: error instanceof Error ? error.message : String(error), fatal: false, throttled: false }));
    return;
  }
  if (data.type === 'remote' || data.type === 'parts') {
    if (together === null) return;
    const turns = together;
    if (data.type === 'remote') turns.receive(data.save);
    turns.queue(() => (data.type === 'remote' ? turns.drain() : turns.change(data)));
    const view = current;
    if (data.type === 'parts' && view !== null) turns.queue(() => stateContent(view));
    return;
  }
  if (data.type === 'borrowed') {
    together?.borrowed(data);
    return;
  }
  if (data.type === 'save' || data.type === 'saved' || data.type === 'saveFailed') {
    if (current === null) return;
    const view = current;
    const turns = together!;
    // After the edits that came before it: a save takes what they noted.
    turns.queue(async () => {
      try {
        if (data.type === 'saved') {
          savedChange(view, data.version, data.token);
          // Another tab's save that built on this one may have come first.
          await turns.drain();
        } else if (data.type === 'saveFailed') {
          view.saves.failed();
          view.statement.failed();
          view.tightened = [];
        } else await takeSave(view);
      } catch (error) {
        post({ type: 'failed', message: error instanceof Error ? error.message : String(error), fatal: false, throttled: false, ...(data.type === 'save' ? { save: true as const } : {}) });
      }
    });
    return;
  }
  if (data.type === 'viewports') {
    if (current === null) return;
    try {
      post({ type: 'viewports', owner: data.owner, viewports: await viewportsOf(current, data.owner) });
    } catch (error) {
      // The page asks again, with its next list.
      post({ type: 'failed', message: error instanceof Error ? error.message : String(error), fatal: false, throttled: error instanceof HttpStatusError && error.status === 429 });
    }
    return;
  }
  // Annotation PRD D9, D2 (M5): a sheet's paper and views, a view edited by hand, the vector texts of large letters (./worker/sheet-scene.ts).
  if (data.type === 'sheetInfo' || data.type === 'viewEdit' || data.type === 'textTwins' || data.type === 'correctedCells') {
    if (current === null) return;
    const view = current;
    const turns = together!;
    // After the edits that came before it: the sheet is read as they left it.
    view.edits = view.edits
      .then(() => turns.command(() => sheetScene(stylesHost(view), data)))
      .catch((error: unknown) => error instanceof PartNeeded ? commandFailed(error) : post({ type: 'failed', message: error instanceof Error ? error.message : String(error), fatal: false, throttled: false }));
    return;
  }
  // The page's list replaces the last one: what it no longer wants is not fetched.
  wantCells = data.cells.filter((cell) => !cellsInFlight.has(cell) && current !== null && cell < current.cells.length);
  wantRasters = data.rasters.filter((key) => !rastersInFlight.has(key));
  void pump();
});
