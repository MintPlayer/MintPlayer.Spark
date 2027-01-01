import { afterNextRender, ApplicationRef, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, Injector, input, output, signal, TemplateRef, untracked, viewChild, viewChildren } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { provideAttributeRenderers } from '@mintplayer/ng-spark/renderers';
import { ColorIndexRendererComponent } from './color-index-renderer.component';
import { TrueColorRendererComponent } from './true-color-renderer.component';
import {
  GpuTimer,
  Renderer,
  attachViewGestures,
  attachZoomWindow,
  boxInView,
  extentOfCells,
  fitView,
  joinedBox,
  layerAcceptsShapes,
  planView,
  pointSizeInPixels,
  rasterMargin,
  tileBytes,
  UploadQueue,
  LOUPE_SIZE,
  LOUPE_ZOOM,
  cssAt,
  cssMapper,
  loupeBox,
  viewportPass,
  mainViewport,
  BACKGROUND,
  SHEET_SURROUND,
  TEXT_TWIN_SET,
  viewWorldBox,
  worldAt,
  worldToDevice,
  type FrameStats,
  type LayerState,
  type NamedView,
  type PickedPoint,
  type PressKind,
  type RasterCell,
  type Tile,
  type TiledPass,
  type TiledView,
  type TiledViewFrame,
  type ZoomWindowRectangle,
  type View,
  type ViewIndex,
  type ViewportView,
} from '@mintplayer/mercator-render';
import {
  angleFromBearing,
  approximate,
  bearingFromAngle,
  bd72GridLoaded,
  CommandRegistry,
  coordinateRows,
  crsKnown,
  crsName,
  crsOfPoints,
  drawingUnitOf,
  formatAngle,
  formatDrawingArea,
  formatDrawingLength,
  insUnitsOf,
  BOARD_DECIMALS,
  BOARD_UNITS,
  isBoardUnit,
  LENGTH_UNITS,
  lengthScaleOf,
  parseDrawingArea,
  parseDrawingLength,
  measureReadout,
  parseBearing,
  pasteOffset,
  pcbUseOf,
  secondCoordinates,
  secondCrsChoices,
  type CoordinateRow,
  type LengthUnit,
  type MeasureKind,
  type PcbSpace,
  type ReadoutAngleUnit,
  type ReadoutRow,
  type Segment,
  type Ucs,
  type Vec2,
  WORLD_UCS,
} from '@mintplayer/mercator-core';
import { label } from '@mintplayer/keymap';
import { mirrorAcross, PcbLayerRole, pointLabelHeight, type Draft, type ExportOptions, type GroupInfo, type PointSource, type Similarity } from '@mintplayer/mercator-cad';
import {
  ACQUIRE_MS,
  acquiredAt,
  Acquisition,
  CommandSession,
  gridPoints,
  GRIP_OBJECT_LIMIT,
  gripCommand,
  movePartsCommand,
  partAt,
  type BoardPart,
  type PlaceAnswer,
  type PlaceChoice,
  guideSnapKind,
  type HeightBox,
  type HeightChoice,
  HiddenObjects,
  isOrganiseChange,
  layerFilter,
  type PlacedCorner,
  type PlaceHeight,
  type PlaneDraft,
  type PanelField,
  type PointPanel,
  MeasureTool,
  previewOutlines,
  primitiveDrafts,
  QUICK_SELECT_DIALOG,
  PARCELS_DIALOG,
  PCB_PAD_DIALOG,
  PCB_PLACE_DIALOG,
  PCB_WAITING_DIALOG,
  PCB_ERC,
  BOARD_GRID,
  PCB_BOARD_EXPORT,
  PCB_BOM,
  PCB_FAB,
  PCB_FREEZE,
  PCB_OPEN_INSTRUMENT,
  PCB_SIMULATE,
  PCB_KICAD_EXPORT,
  PIN_GRID,
  gridStep,
  type InputSettings,
  PCB_SAVE_LIBRARY,
  PCB_TRAY_DIALOG,
  type TrayRequest,
  PCB_ARRANGE_DIALOG,
  type ArrangeRequest,
  PCB_OUTLINE_SOURCE_DIALOG,
  LINK_REFERENCE_DIALOG,
  LINK_ANCHORS_DIALOG,
  LINKS_WINDOW,
  PCB_UPDATE,
  PCB_PIN_DIALOG,
  PCB_BOARD_SETUP_DIALOG,
  PCB_DRC,
  nearestOnTrack,
  onPad,
  PCB_ROUTE_DIALOG,
  PCB_RULES_DIALOG,
  PCB_ZONE_DIALOG,
  PCB_AUTOROUTE_DIALOG,
  type AutorouteForm,
  type AutorouteSettings,
  PCB_QUERY_DIALOG,
  PCB_SILK_IMAGE_DIALOG,
  STRIP_POINTS_DIALOG,
  PCB_STACKUP_DIALOG,
  PCB_VARIANTS_DIALOG,
  PCB_SEND_DIALOG,
  PCB_BOARD_DIALOG,
  PCB_SPLIT_DIALOG,
  PCB_PANEL_DIALOG,
  PCB_TAKE_LAYOUT_DIALOG,
  PCB_FOOTPRINT_DIALOG,
  PCB_SIMULATION_DIALOG,
  boardFormCommand,
  sendToBoardCommand,
  type BoardFormRequest,
  type BoardsChange,
  type SendAnswer,
  type SplitAnswer,
  PCB_LENGTHS_DIALOG,
  PCB_BODY3D_DIALOG,
  PCB_BELOW,
  PCB_BOARD3D,
  PCB_CONNECTIONS,
  type PcbQuery,
  type SilkImagePixels,
  RENUMBER_DIALOG,
  FIT_DIALOG,
  IDENTITY,
  NO_CHANGE,
  type PasteShape,
  planOf,
  type FitDialogData,
  type PasteSpecialAnswer,
  selectionModeOf,
  SelectionSet,
  selectionOfGroups,
  SAME_HEIGHT,
  SNAP_GLYPHS,
  SnapCellSet,
  type SnappedPlace,
  type CommandOp,
  type InverseOp,
  type CommandRequest,
  type ShownDrafts,
  type InPlaceEdit,
  type CommandRun,
  type DraftEnd,
  type HotGrip,
  type MeasureContext,
  type Modification,
  type OrganiseChange,
  type PropertyChange,
  isPoint,
  type PropertyRow,
  type QuickSelectRequest,
  type RenumberChoice,
  type SelectedEntity,
  type KindRows,
  type ShapeKind,
  type SnapKind,
  type PlanFinding,
  type TypedNumberRow,
  typedNumbersChange,
  printScaleOf,
  unitsPerMetreOf,
  type AnnotationSpace,
  type BoardStack,
  type SheetViewFacts,
} from '@mintplayer/mercator-snap';
import type { AnnotContext, ShapeGeometry } from '@mintplayer/mercator-annotate';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonGroupComponent } from '@mintplayer/ng-bootstrap/button-group';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCardBodyComponent, BsCardComponent } from '@mintplayer/ng-bootstrap/card';
import { BsDropdownDirective, BsDropdownItemComponent, BsDropdownMenuComponent } from '@mintplayer/ng-bootstrap/dropdown';
import { BsContextMenuDirective } from '@mintplayer/ng-bootstrap/context-menu';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { SparkSessionNotifications } from '@mintplayer/ng-spark/client-operations';
import { SparkFileTaskCancelled, SparkFileTaskDialogService, SparkUploadSessionsService } from '@mintplayer/ng-spark/files';
import { SparkPriorityNavItemDirective, sparkPriorityNavItems } from '@mintplayer/ng-spark/grid';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { SPARK_AUTH_STATE } from '@mintplayer/ng-spark';
import { SparkClientCustomActions } from '@mintplayer/ng-spark/client-objects';
import { NotificationKind, type CustomActionDefinition } from '@mintplayer/ng-spark/models';
import { ResolveTranslationPipe, TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { shapeName } from './shape-names';
import { shapeActions, type PatternOption, type StyleCopyContext } from './shape-object';
import { describeSparkError, SparkLanguageService, SparkLiveService, SparkService } from '@mintplayer/ng-spark/services';
import { drawingIdOf, withAttributeValues } from '../library/library-nodes';
import { PointCloudsService } from '../clouds/point-clouds.service';
import { DrawingImportService } from '../import/drawing-import.service';
import { DrawingUploadService } from '../import/drawing-upload.service';
import { mainPointerIsFinger } from '../finger';
import { menuHeight } from '../menu-height';
import { openReportDialog } from '../import/report-file';
import { CommandHelpComponent } from './command-help.component';
import { CommandStripFlash } from './command-strip-flash';
import { holdsTypedLine, TypeAhead } from './type-ahead';
import { CommandLineComponent, keepsKeys, typesItself, type CommandSuggestion } from './command-line.component';
import { CommandPaletteComponent, type PaletteEntry } from './command-palette.component';
import { ShapeClipboardService } from './shape-clipboard.service';
// Styles PRD D5, D23, D46, M3, M14: a style drawing's host, its Add layer dialog, and the starter served from the browser.
import { StarterService } from './starter.service';
import { StyleDrawingHost } from './style-drawing-host';
import { StyleLayerDialogComponent } from './style-layer-dialog.component';
import { isStarterKey } from './local-source';
import { isPcbKind, STYLE_DRAWING_COMMANDS, type DrawingKind } from './style-protocol';
import type { ClipboardPasteMode } from './view.protocol';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { AID_KINDS, AID_TOGGLES, LINK_TOGGLE, inputSettings, loadAids, saveAids, type AidToggle, type DraftingAids } from './drafting-aids';
import { DraftingTogglesComponent } from './drafting-toggles.component';
import { DynamicInputComponent } from './dynamic-input.component';
import { HeightChoiceComponent } from './height-choice.component';
import { changesDrawing } from './changes-drawing';
import { DrawingEditSession, xsrfToken, type SaveStatus } from './drawing-edit-session';
import { placeOf, type DrawingPlace } from '../projects/drawing-places';
import { boardOfPart, partOfBoard, partsOfDesign, SCHEMATIC, WHOLE } from './drawing-parts';
import { downloadFile } from './images/image-export-delivery';
import { ImageExportController } from './images/image-export.controller';
import type { ImageExportResponse } from './images/image-export-types';
import { attachPointPick } from './images/pick-point';
import { ImageSetupStore } from './images/image-setup.store';
import { EXPORT_EXTENSIONS, ExportDialogComponent } from './export-dialog.component';
import { attachBoxPick, visibleBoxOf } from './plot/pick-box';
import { PlotController } from './plot/plot-controller';
import { PlotDialogComponent } from './plot/plot-dialog.component';
import type { PlotResponse } from './plot/plot-types';
import { AxisIndicatorComponent } from './axis-indicator.component';
import { ImportDialogComponent, type ImportChoice } from './import-dialog.component';
import { TextEditorComponent, type EditorCanvas, type TextEditorTarget } from './text-editor.component';
import { UcsController } from './ucs-controller';
import { ANIMATION_SET, AnimationController } from './animation/animation-controller';
import type { AnimationFrameResponse } from './animation/animation.protocol';
import { UcsPanelComponent } from './ucs-panel.component';
import { loadHeightModel } from './points/height-model';
import { headOf, isDrawingFile, latin1 } from '../import/file-kind';
import { isPartKind, pcbDesignTemplate, pcbPartTemplate } from '../import/pcb-part-template';
import { loadLambertGrid } from './crs/lambert-grid';
import { axesOverlay, arrowRotations, gridPath as ucsGridPath, isTurned, readoutPoint, windowPolygon } from './ucs-view';
import type { ImportIntoRequest, ImportIntoResponse, ImportPlacedResponse } from '../import/import-into.protocol';
import { pointLabelNames, type PointLabelNames } from './points/point-label-names';
import type { PointRow } from './points/point-rows';
import { freePart } from './points/free-part';
import { PointsHost, typedPointNumber } from './points/points-host';
import { ImportPointsDialogComponent } from './points/import-points-dialog.component';
import { JobCorrectionsDialogComponent, type JobCorrectionsPage } from './points/job-corrections-dialog.component';
import { ImportPointsHost, type PointsImported } from './points/import-points-host';
import { JobCorrectionsHost } from './points/job-corrections-host';
import { FieldSources } from './points/field-sources';
import type { PointFieldOf } from './points/field-view';
import { jobReport } from './points/job-report';
import { lambert72 } from './points/job-points';
import { openSurveyJob } from './points/survey-file';
import { ReportPdfHost } from './points/report-pdf-host';
import type { JobCorrection, JobPoints } from '@mintplayer/mercator-formats';
import { placementFor } from './points/points-file';
import { plannedPaths, plannedTransform } from './points/planned-lines';
import { FitDialogComponent } from './fit/fit-dialog.component';
import { FitHost } from './fit/fit-host';
import { PasteSpecialDialogComponent } from './fit/paste-special-dialog.component';
import { RenumberDialogComponent } from './points/renumber-dialog.component';
import { cssColor } from './plot/pen-table-model';
import { CommandReviewComponent, type CommandReview } from './command-review.component';
import { PcbOutlineHintComponent } from './pcb/pcb-outline-hint.component';
import { PcbPadDialogComponent } from './pcb/pcb-pad-dialog.component';
import { PcbLibraryDialogComponent } from './pcb/pcb-library-dialog.component';
import { PcbLibrarySync } from './pcb/pcb-library-sync';
import { PcbOutputs } from './pcb/pcb-outputs';
import { DocumentLinks, hasConflict, linkIdOf, type LinkSourceRow } from './links/document-links';
import { EnclosureDialogComponent } from './links/enclosure-dialog.component';
import { DESIGN_VIEWS, designsBeside, Enclosures, enclosuresOf, type EnclosureLines } from './links/enclosures';
import { LinkOutputAskComponent } from './links/link-output-ask.component';
import { recordsOfDrawing } from '../import/drawing-records';
import { readerOf } from './assembly/assembly-model';
import type { EnclosureSource } from './assembly/enclosure3d-panel.component';
import { CameraStudio } from './cameras/camera-studio';
import { SceneCameras } from './cameras/scene-cameras';
import type { AssemblyTreeSource } from './assembly/assembly-tree-panel.component';
import type { AssemblyLine } from './assembly/assembly-tree';
import type { Board3DSource } from './pcb/pcb-board3d-panel.component';
import type { Item3D } from '@mintplayer/mercator-pcb';
import { LeaveAskComponent } from './leave-ask.component';
import { LinkSourceDialogComponent } from './links/link-source-dialog.component';
import { PcbBoardExportDialogComponent } from './pcb/pcb-board-export-dialog.component';
import { PcbBomDialogComponent } from './pcb/pcb-bom-dialog.component';
import { PcbFabDialogComponent } from './pcb/pcb-fab-dialog.component';
import { boardTodo, type BoardTodoAction } from './pcb/board-todo';
import type { PartsHost } from './pcb/pcb-parts-panel.component';
import type { PcbExclusionAction, PcbRepairAction } from './pcb/pcb-checks-panel.component';
import type { RepairFacts } from './pcb/pcb-checks-state';
import { PcbMakerPage } from './pcb/pcb-maker-page';
import { PcbMakerQuestionComponent } from './pcb/pcb-maker-question.component';
import { PcbMakersService } from './pcb/pcb-makers.service';
import type { Board3DFacts, PcbAdvancedAnswer, PcbBoardChecked, PcbBoardState, PcbBoardView, PcbImageFacts, PcbDesignParts, PcbMarker, PcbNetAbout, PcbPartModel, PcbPickFacts, PcbRulesFacts } from './annotate/annotation.protocol';
import { PcbPinDialogComponent } from './pcb/pcb-pin-dialog.component';
import { PcbBoardSetupDialogComponent } from './pcb/pcb-board-setup-dialog.component';
import { CurrentLayer } from './pcb/current-layer';
import { DesignBoards } from './pcb/design-boards';
import { PcbBoardOverlay, pcbFillSets } from './pcb/pcb-board-overlay';
import { copperOf, dimmedLayers, layerOfSide, layerOfTool, layerTitle, layersOfBoard, toolOnLayer, type LayerSpace } from './pcb/pcb-layers';
import { PcbRulesDialogComponent } from './pcb/pcb-rules-dialog.component';
import { PcbStackupDialogComponent } from './pcb/pcb-stackup-dialog.component';
import { PcbBody3dDialogComponent, type Body3DFacts } from './pcb/pcb-body3d-dialog.component';
import { PcbLengthsDialogComponent } from './pcb/pcb-lengths-dialog.component';
import { PcbVariantsDialogComponent } from './pcb/pcb-variants-dialog.component';
import { PcbBoardFormDialogComponent } from './pcb/pcb-board-form-dialog.component';
import { designMenu, PcbBoardsPage, type PartOnSheet } from './pcb/pcb-boards-page';
import { PcbFootprintDialogComponent } from './pcb/pcb-footprint-dialog.component';
import { PcbSimulationDialogComponent } from './pcb/pcb-simulation-dialog.component';
import { PcbSendDialogComponent } from './pcb/pcb-send-dialog.component';
import { PcbPanelDialogComponent } from './pcb/pcb-panel-dialog.component';
import { PcbSplitDialogComponent } from './pcb/pcb-split-dialog.component';
import { PcbTakeLayoutDialogComponent } from './pcb/pcb-take-layout-dialog.component';
import { PcbZoneDialogComponent } from './pcb/pcb-zone-dialog.component';
import { PcbAutorouteDialogComponent } from './pcb/pcb-autoroute-dialog.component';
import { AutorouteSettingsKept } from './pcb/autoroute-settings';
import { autorouteBeside } from './pcb/autoroute-workers';
import { findLinesBeside } from './worker/find-lines';
import { ParcelsDialogComponent } from './parcels/parcels-dialog.component';
import { ParcelsHost } from './parcels/parcels-host';
import { ConvertCrsDialogComponent, type StoreDrawing } from './crs/convert-crs-dialog.component';
import { fill } from './crs/crs-texts';
import { GroundDistances, type GroundDistance } from './crs/ground-distance';
import { SetCrsDialogComponent } from './crs/set-crs-dialog.component';
import { SurveyCodesHost } from './points/survey-codes-host';
import type { CodesDrawn } from './points/survey-codes.protocol';
import { CodeLibrariesService } from '../codes/code-libraries.service';
import { isCodeFile } from '../codes/code-library-import.service';
import type { TextOp } from './worker/text-ops';
import type { UcsRefusal } from './worker/ucs-protocol';
import { LayersPanelComponent, type LayerChange } from './layers-panel.component';
import { planeFillOf, planeSourcesNear } from './plane-host';
import { PropertiesPanelComponent, type CornerEdit, type PanelEdit } from './properties-panel.component';
import { QuickSelectComponent } from './quick-select.component';
import { CommentDialogComponent } from './comment-dialog.component';
import { SnapshotsDialogComponent } from './snapshots-dialog.component';
import { Router, RouterLink } from '@angular/router';
import { KeymapService } from '../keymap/keymap.service';
import { DisplayPreferencesService } from '../preferences/display-preferences.service';
import { TOOL_ICONS } from '../editor/tool-icons';
import type { PointerTool, ToolState } from '../editor/tool-modes';
import { wrongDrawing } from '../editor/tool-commands';
import { ToolSetService } from '../editor/tool-set.service';
import { ToolFinderService } from './tool-finder.service';
import { findTools, toolPlaces, toolSearch } from './tool-search';
import { commandOfGesture, commandOfKey, commandOfTyped, isNativeClipboardKey, panToggled } from './keymap-dispatch';
import type { Drawing3DSource } from './space/drawing3d-panel.component';
import { inMillimetres } from './space/drawing-in-space';
import { WorkerSpace } from './space/worker-space';
import { startViewWorker } from './view-worker';
import { AID_COMMANDS, CAMERA_HERE, CASE3D, DRAWING3D, KEEP_VIEW, keyOf, NUMBERING_COMMAND_IDS, READING_COMMAND_IDS, SECTION_3D, VIEWER_COMMANDS, type ViewerCommand } from './viewer-commands';
import { printedHeight } from './text-defaults';
// Annotation PRD D2, M2, M3, M6: fonts, blocks, attributes and text styles live in ./fonts and ./annotate; this file calls them at a few places.
import { AtlasMirror } from './fonts/atlas-pages';
import { AnnotationHost } from './annotate/annotation-host';
import { AttributeDefinitionDialogComponent } from './annotate/attribute-definition-dialog.component';
import { AttributeTableDialogComponent } from './annotate/attribute-table-dialog.component';
import { AttributeValuesDialogComponent } from './annotate/attribute-values-dialog.component';
import { TextStylesDialogComponent } from './annotate/text-styles-dialog.component';
// Annotation PRD D4 to D8, D12, D23 (M4, M10, M11, M14): dimensions, leaders, labels, tables, the typed numbers and the check of a plan.
import { AnnotateViewer } from './dimensions/annotate-viewer';
import { BoundaryLabelsDialogComponent } from './dimensions/boundary-labels-dialog.component';
import { CoordinateTableDialogComponent } from './dimensions/coordinate-table-dialog.component';
import { CoordinatesCsvDialogComponent } from './dimensions/coordinates-csv-dialog.component';
import { DimOverridesDialogComponent } from './dimensions/dim-overrides-dialog.component';
import { DimStylesDialogComponent } from './dimensions/dim-styles-dialog.component';
import { LeaderStyleDialogComponent } from './dimensions/leader-style-dialog.component';
import { LegendDialogComponent } from './dimensions/legend-dialog.component';
import { PlotCheckDialogComponent } from './dimensions/plot-check-dialog.component';
import { geometryOfPrimitives } from './dimensions/shape-geometry';
import type { TypedNumbersAction } from './dimensions/typed-numbers-panel.component';
import { ANNOTATE_COMMAND_IDS, ANNOTATE_FORMS, LEGEND_COMMAND_IDS } from './dimensions/annotate-commands';
import { SheetDialogsComponent } from './annotate/sheet-dialogs.component';
// Annotation PRD D17, D26, M8, M9: pictures and PDF underlays in the drawing, their forms and their notices.
import { DrawingFilesService } from './files/drawing-files.service';
import { keepJob, newestOfSource, newSourceId, sourceOfJob } from './files/keep-job';
import { readClipboard } from './clipboard-store';
import { copyFilesForPaste } from './pictures/paste-files';
import { FileDialogsComponent } from './pictures/file-dialogs.component';
import { isPhone, PictureLayer, textureBudget } from './pictures/picture-layer';
import { PictureNotesComponent } from './pictures/picture-notes.component';
import { PictureSnapCellSet } from './pictures/picture-snaps';
import { TitleBlockDialogComponent } from './annotate/title-block-dialog.component';
import { addsWithoutShapes } from './annotate/annotation-kinds';
import { sheetChangeWithoutShapes } from './worker/sheet-modify';
import { editorFontChoices } from './annotate/editor-fonts';
// Styles PRD M1, M4, M5: using styles in drawings lives in ./styles; this file calls it at a few places.
import { DrawingScaleComponent } from './styles/drawing-scale.component';
import { fillText } from '../fill-text';
import { StyleLibraryService } from './styles/style-library.service';
import { SheetTemplateService } from './sheets/templates/sheet-template.service';
import { StylesDialogsComponent } from './styles/styles-dialogs.component';
import { StylesPage } from './styles/styles-page';
import { SketchPaneDirective, SketchView, stageSize, stageStyle, type ShownSketch, type SketchElements } from './sketch-view';
import { LightModel, lightEditKey } from './sheets/light-model';
import { lightLayers, lightTiles } from './sheets/light-tiles';
import { SheetOverlayComponent } from './sheets/sheet-overlay.component';
import type { CircuitProblem, ProblemAction } from './simulation/circuit-problems';
import { SimulationDesk } from './simulation/simulation-desk';
import { SimulationOverlayComponent } from './simulation/simulation-overlay.component';
import { instrumentAt, InstrumentTaps, SimulationSheets } from './simulation/simulation-sheets';
import type { SimulationRequest, SimulationResponse } from './simulation/simulation.protocol';
import { FramesOverlayComponent } from './frames/frames-overlay.component';
import { HistoryLedger } from './frames/history-ledger';
import { PageFrames } from './frames/page-frames';
import { SheetViews } from './sheets/sheet-views';
import { mmPerUnitOf } from './sheets/sheet-info';
import type { LayoutTab } from '@mintplayer/mercator-render';
import type { EditHistoryState, GripPoint, OpenedLayout, PropertyCorner, ViewBatchStats, ViewOpenStats, ViewRequest, ViewResponse } from './view.protocol';

/** A layout's edit layer's tile set (§5.33), by its block record's handle. */
const editLayerKey = (owner: string): string => `edits:${owner}`;

export { VIEWER_COMMANDS, type ViewerCommand } from './viewer-commands';

/** The pointer rests this long on a wire, a pin or a track before its net lights up, in ms, and it may be this many pixels beside it (multi-board PRD D45). */
const NET_REST = 120;
const NET_REACH = 5;

/** How long after the last edit the board's ratsnest and fills are asked for again, in ms (PCB PRD §5.6 B6: debounced). */
const BOARD_VIEW_DELAY = 150;

/** How long after the last edit the design is checked again, in ms (multi-board PRD D50, §8.7: the checks follow the changes). */
const CHECK_DELAY = 800;
/** How long after an edit a design's circuit is read again, in ms (simulation PRD D14). */
const CIRCUIT_AFTER = 250;

/**
 * What an empty PCB drawing shows of model space, in millimetres: a Eurocard's room for a board, and a few centimetres for a part. Any
 * other empty drawing spans about a metre, on which a board drawn by hand is a speck (docs/mercator_command_ui_PRD.md M1).
 */
const EMPTY_VIEW: Partial<Record<DrawingKind, readonly number[]>> = {
  PcbDesign: [-10, -10, 170, 110],
  PcbSymbol: [-25, -20, 25, 20],
  PcbFootprint: [-15, -12, 15, 12],
};
/** The least a whole board shows, in millimetres: one resistor on a board without an edge is no reason to fill the screen with it. */
const LEAST_BOARD = [30, 20] as const;

/** The height a command's question over the drawing takes at the top (docs/mercator_command_ui_PRD.md D45), in CSS pixels. */
const REVIEW_BAR = 120;
/** A box [x1, y1, x2, y2], grown about its middle to a least width and height. */
function atLeast([x1, y1, x2, y2]: readonly number[], [width, height]: readonly [number, number]): number[] {
  const dx = Math.max(0, width - (x2 - x1)) / 2;
  const dy = Math.max(0, height - (y2 - y1)) / 2;
  return [x1 - dx, y1 - dy, x2 + dx, y2 + dy];
}

/** The view's scale limits, the gestures' as well: units per device pixel. */
const MIN_PIXEL = 2 ** -20;
const MAX_PIXEL = 2 ** 32;

/** What the tool windows' Zoom in and Zoom out do to the scale (§5.50). */
const ZOOM_STEP = 2;

/** How far from a grip's centre, in CSS pixels, a click or the cursor still takes it (§5.38); a node's too (§5.53). */
const GRIP_HIT = 7;

/**
 * Past this many nodes in view, none is drawn and none is grabbed (§5.53): at that density a dot covers no single node.
 * Zooming in brings them back.
 */
const NODE_MARK_LIMIT = 2000;

/**
 * Past this many selected shapes, the selection is drawn on its own canvas, not an overlay element per outline (styles
 * PRD S7): an element each cost the page about 1 KB of heap and 9 µs per outline, and an imported survey of 177,151 shapes
 * took it past 9 GB. It looks the same either way.
 */
const SELECTION_ELEMENT_LIMIT = 2000;

/** The selection's colour, the overlay's `.selected` (the component's styles). */
const SELECTED_COLOUR = '#6ea8fe';

/** A lasso keeps a point of its path when it lies at least this many CSS pixels from the last kept one (lasso PRD D16). */
const LASSO_STEP = 2;

/** How high a survey point's labels are, in CSS pixels, when the view goes to it (surveying PRD D4). */
const READABLE_LABEL = 12;
/** The part of what is free, from its middle, where a point is in sight: nearer to the edge the view goes to it. */
const IN_SIGHT = 0.9;
/** Points with the same number that stand within this of each other, in drawing units, are one place. */
const SAME_PLACE = 1e-4;
const entityOf = ({ handle, cell }: PointRow): SelectedEntity => ({ handle, cell });

/** A finger polygon's first vertex is a close target this many CSS pixels wide, and a tap within it closes the polygon (lasso PRD D19). */
const LASSO_CLOSE = 24;

/** The check and the cross are this many CSS pixels square, and stand this far from the polygon's last vertex (lasso PRD D19). */
const LASSO_BUTTON = 44;
const LASSO_GAP = 28;

/** The controls keep out of the canvas's right-hand column and bottom band, where the command line's Enter is (lasso PRD D19, §5.53). */
const LASSO_CLEAR_RIGHT = 72;
const LASSO_CLEAR_BOTTOM = 120;

/** The absolute area a loop encloses by the shoelace formula; 0 for a loop that is a point or a line (lasso PRD D17). */
function lassoArea(loop: readonly Vec2[]): number {
  let twice = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    twice += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(twice) / 2 < 1e-9 ? 0 : Math.abs(twice) / 2;
}

/** The lines the command line keeps. */
const COMMAND_LINES = 50;

/** What a viewer did, for the lab's measurement (§5.17). */
export interface ViewerMetrics {
  /** From the open to the worker's index, and what opening took. */
  openedMs: number | null;
  open: ViewOpenStats | null;
  /** From the open to the first frame that lacked nothing. */
  firstCompleteMs: number | null;
  batches: ViewBatchStats[];
  /** `ms` from the worker's fetch to its decode; `uploadMs` on the page, into a texture. */
  rasters: { loaded: number; cached: number; ms: number[]; uploadMs: number[] };
  /** The batches that failed, and why; each was asked for again. */
  failures: string[];
  /** Each frame's uploads of the cells that arrived, in milliseconds on the page, for the frames that had any. */
  uploadMs: number[];
  /** The cells' snaps that came while a measuring tool was armed (§5.24), and what drawing each batch took the worker. */
  snaps: { cells: number; ms: number[] };
  /** What each command, undo and redo took the worker, its edit layers redrawn (§5.33), in milliseconds. */
  edits: number[];
}

/** The object snaps' aperture, AutoCAD's APERTURE default, in CSS pixels (§5.24). */
const SNAP_APERTURE = 10;

/** The panel at the cursor (point-on-shape PRD D18, D20): its offset from the point, its size until it is first shown, and the strip kept clear at the bottom (the ↵ button). */
const PANEL_OFFSET = 18;
const PANEL_WIDTH = 190;
const PANEL_HEIGHT = 150;
const PANEL_BOTTOM_CLEAR = 56;
/** The divisions the command line suggests at a point prompt (D16: `/n`, n from 2 to 19, any of which can be typed). */
const DIVISIONS: readonly number[] = [2, 3, 4, 5, 6, 8, 10];
/** A touch preview lasts 3 s; a tap within 22 px of its marker (a 44 px target) is the click (D13, D20). */
const TAP_PREVIEW_MS = 3000;
const TAP_PREVIEW_RADIUS = 22;

/**
 * The commands that change a view or a mode and say nothing on the strip: running them by a key or a gesture must not
 * open the hidden strip (D11) for a toggle.
 */
const QUIET_COMMANDS: ReadonlySet<string> = new Set([
  'pan',
  'select',
  'selectAll',
  'toggleGroups',
  'toggleProperties',
  'palette',
  'commandLine',
  'repeat',
  'saveNow',
  'openLibrary',
  'zoomExtents',
  'zoomIn',
  'zoomOut',
  'undo',
  'redo',
  ...Object.values(AID_COMMANDS),
]);

const MEASURE_KINDS: readonly MeasureKind[] = ['distance', 'area', 'angle', 'point'];

const MEASURE_LABELS: Readonly<Record<MeasureKind, string>> = {
  distance: 'app.measureDistance',
  area: 'app.measureArea',
  angle: 'app.measureAngle',
  point: 'app.measurePoint',
};

const MEASURE_HINTS: Readonly<Record<MeasureKind, string>> = {
  distance: 'app.measureHintDistance',
  area: 'app.measureHintArea',
  angle: 'app.measureHintAngle',
  point: 'app.measureHintPoint',
};

const SNAP_LABELS: Readonly<Record<SnapKind, string>> = {
  endpoint: 'app.snapEndpoint',
  midpoint: 'app.snapMidpoint',
  center: 'app.snapCenter',
  node: 'app.snapNode',
  quadrant: 'app.snapQuadrant',
  intersection: 'app.snapIntersection',
  insertion: 'app.snapInsertion',
  perpendicular: 'app.snapPerpendicular',
  tangent: 'app.snapTangent',
  nearest: 'app.snapNearest',
  extension: 'app.snapExtension',
  parallel: 'app.snapParallel',
  division: 'app.snapDivision',
};

/** A readout row's name: a translation key, or the symbol itself. */
const READOUT_NAMES: Readonly<Record<ReadoutRow['label'], { name: string; translate: boolean }>> = {
  distance: { name: 'app.measureDistance', translate: true },
  dx: { name: 'ΔX', translate: false },
  dy: { name: 'ΔY', translate: false },
  bearing: { name: 'app.bearing', translate: true },
  area: { name: 'app.measureArea', translate: true },
  perimeter: { name: 'app.perimeter', translate: true },
  angle: { name: 'app.measureAngle', translate: true },
  x: { name: 'X', translate: false },
  y: { name: 'Y', translate: false },
};

const ANGLE_UNITS: readonly { unit: ReadoutAngleUnit; label: string }[] = [
  { unit: 'gon', label: 'gon' },
  { unit: 'deg', label: 'deg' },
  { unit: 'dms', label: 'DMS' },
];

/** The cursor's coordinates (§5.25): in the drawing's CRS (or paper space), and in the second CRS when one is chosen. */
interface CursorCoordinates {
  own: CoordinateRow[];
  second: { rows: CoordinateRow[]; approximate: boolean } | null;
}

/** What the overlay draws over the canvas while measuring, in CSS pixels: the rubber band, the points, the marker. */
interface MeasureOverlay {
  band: string;
  closed: boolean;
  points: [number, number][];
  marker: { x: number; y: number; d: string; kind: SnapKind } | null;
  /** What a command shows before it is kept (command UI PRD D45), as SVG points: `color` for copper, `wire` for a connection to make. */
  shown: { points: string; color: string | null; wire: boolean; found?: ShownDrafts['found'] }[];
  /** A drafting command's preview (§5.34): its outlines as SVG points, and its lone points. */
  preview: string[];
  dots: [number, number][];
  /** The curve an object prompt would pick (§5.35), as SVG points. */
  highlight: string[];
  /** The selection (§5.37): its outlines as SVG points, and its lone points. */
  selected: string[];
  selectedDots: [number, number][];
  /** The linked vertices (§5.42): a small filled circle each, while a command or grips are active. */
  linkDots: [number, number][];
  /** Annotation PRD D23: a typed number that differs from the measured length and nobody settled, marked where its text stands. Never plotted. */
  typedMarks: [number, number][];
  /** PCB PRD §5.5 C9: the active sheet's wire ends that touch nothing, in CSS pixels. Never plotted. */
  danglingMarks: [number, number][];
  /** The selection's grips (§5.38), in CSS pixels: cold (blue), under the cursor (green) or hot (red). */
  grips: { x: number; y: number; state: 'cold' | 'hover' | 'hot' }[];
  /** The window a click on nothing opened, to the cursor: a crossing when it runs right to left. */
  window: { x: number; y: number; width: number; height: number; crossing: boolean } | null;
  /** The lasso a mouse drags (lasso PRD D18), as SVG points in CSS pixels, drawn closed; a crossing when it began leftward. */
  lasso: {
    points: string;
    crossing: boolean;
    /** A finger's open polygon (D4, D19): its first vertex, the close target, in CSS pixels. Null for a mouse's lasso. */
    first: readonly [number, number] | null;
    /** Where the check and the cross stand, in CSS pixels, and whether the check closes (three vertices). Null for a mouse's lasso. */
    controls: { x: number; y: number; closable: boolean } | null;
  } | null;
  /** The dotted tracking, polar and ortho lines (§5.39) as SVG points, the acquired points' `+`, and the tooltip. */
  guides: string[];
  acquired: [number, number][];
  tip: { x: number; y: number; text: string } | null;
  /** The panel's legs (point-on-shape PRD D19): each leg's SVG points and its label, "A 12.345", at its middle. */
  legs: { points: string; label: { x: number; y: number; text: string }; id: 'a' | 'b' }[];
  /** The held point's own, filled marker (D19), in CSS pixels. */
  held: { x: number; y: number } | null;
  /** A tap's preview marker (D13, D20): red, pulsing, in CSS pixels. */
  tapMarker: { x: number; y: number } | null;
}

/** An overlay that draws nothing, which each overlay starts from. */
const EMPTY_OVERLAY: MeasureOverlay = {
  band: '',
  closed: false,
  points: [],
  marker: null,
  shown: [],
  preview: [],
  dots: [],
  highlight: [],
  selected: [],
  selectedDots: [],
  linkDots: [],
  typedMarks: [],
  danglingMarks: [],
  grips: [],
  window: null,
  lasso: null,
  guides: [],
  acquired: [],
  tip: null,
  legs: [],
  held: null,
  tapMarker: null,
};

/** Failed batches in a row a view retries before it gives up: 0.5 to 16 s apart. */
const MAX_RETRIES = 6;
/** The commands that ask where a paste goes, with its shapes at the cursor. */
const PASTE_POINT_IDS: ReadonlySet<string> = new Set(['pasteAtPoint', 'pasteSpecial']);

/** A sketch's frame as it was planned (§5.56, D86). */
interface SketchFrame {
  sketch: ShownSketch;
  /** Its own layout's tiles. */
  own: TiledViewFrame;
  /** Model space through each of a paper layout's viewports on screen (§5.23). */
  passes: { viewport: ViewportView; pass: TiledPass; frame: TiledViewFrame }[];
}

/** The commands that hold something of the sketch they began in before they are answered: the hot grip, the selection to copy. */
const BOUND_COMMANDS: ReadonlySet<string> = new Set(['grip', 'clipboardCopyBase']);

/** The worker's requests that never leave an edit of this tab's to save: what the frames ask for, and the saves' own (D65). */
const NEVER_EDITS: ReadonlySet<ViewRequest['type']> = new Set(['open', 'want', 'viewports', 'sheetInfo', 'textTwins', 'correctedCells', 'snaps', 'space', 'spaceEdits', 'save', 'saved', 'saveFailed', 'remote', 'parts', 'borrowed', 'rasterStored']);

/** What is said of the parts of a drawing that another tab edits. */
const PART_TEXTS = {
  editElsewhere: { whole: 'app.editElsewhere', schematic: 'app.editElsewhereSchematic', board: 'app.editElsewhereBoard' },
  handOverAsked: { whole: 'app.handOverAsked', schematic: 'app.handOverAskedSchematic', board: 'app.handOverAskedBoard' },
  partBusy: { whole: 'app.editElsewhere', schematic: 'app.partBusySchematic', board: 'app.partBusyBoard' },
} as const;

const noStats = (): FrameStats => ({ tiles: 0, drawCalls: 0, instances: 0, cpuMs: 0, impostorsDrawn: 0, impostorsRendered: 0 });

function addStats(sum: FrameStats, stats: FrameStats): void {
  for (const key of Object.keys(sum) as (keyof FrameStats)[]) sum[key] += stats[key];
}

/**
 * A drawing's layouts, drawn by tiles (D33, PRD §5.17, S17): each view draws the nodes of one level, from their rasters
 * or from the vectors of the cells that reach them, and the page holds what it shows within its budgets. Wheel, drag and
 * pinch move the view; a double click, or the button, shows the whole layout. A paper layout shows model space through
 * its viewports (§5.23).
 *
 * Several of its layouts can stand side by side (§5.56), each a `SketchView` in a pane: the viewer is the session they
 * share. One of them is active: the commands, the selection, the overlays and the renderer's canvas are in its pane.
 */
@Component({
  selector: 'app-drawing-viewer',
  imports: [
    AttributeDefinitionDialogComponent,
    BoundaryLabelsDialogComponent,
    CoordinateTableDialogComponent,
    CoordinatesCsvDialogComponent,
    DimOverridesDialogComponent,
    DimStylesDialogComponent,
    LeaderStyleDialogComponent,
    LegendDialogComponent,
    PlotCheckDialogComponent,
    SheetDialogsComponent,
    FileDialogsComponent,
    PictureNotesComponent,
    SheetOverlayComponent,
    SimulationOverlayComponent,
    FramesOverlayComponent,
    AttributeTableDialogComponent,
    AttributeValuesDialogComponent,
    TextStylesDialogComponent,
    TitleBlockDialogComponent,
    BsAlertComponent,
    BsButtonGroupComponent,
    BsButtonTypeDirective,
    BsCardBodyComponent,
    BsCardComponent,
    BsDropdownDirective,
    BsDropdownItemComponent,
    BsDropdownMenuComponent,
    BsContextMenuDirective,
    BsFormComponent,
    BsFormControlDirective,
    CommandHelpComponent,
    CommandLineComponent,
    CommandPaletteComponent,
    DraftingTogglesComponent,
    DrawingScaleComponent,
    DynamicInputComponent,
    HeightChoiceComponent,
    AxisIndicatorComponent,
    ExportDialogComponent,
    PlotDialogComponent,
    ImportDialogComponent,
    ImportPointsDialogComponent,
    JobCorrectionsDialogComponent,
    LayersPanelComponent,
    FitDialogComponent,
    PasteSpecialDialogComponent,
    TextEditorComponent,
    UcsPanelComponent,
    NgTemplateOutlet,
    PropertiesPanelComponent,
    QuickSelectComponent,
    PcbOutlineHintComponent,
    EnclosureDialogComponent,
    RouterLink,
    CommandReviewComponent,
    PcbPadDialogComponent,
    PcbLibraryDialogComponent,
    PcbPinDialogComponent,
    PcbBoardSetupDialogComponent,
    PcbMakerQuestionComponent,
    PcbRulesDialogComponent,
    PcbStackupDialogComponent,
    PcbBody3dDialogComponent,
    PcbLengthsDialogComponent,
    PcbVariantsDialogComponent,
    PcbBoardFormDialogComponent,
    PcbFootprintDialogComponent,
    PcbSimulationDialogComponent,
    PcbSendDialogComponent,
    PcbPanelDialogComponent,
    PcbSplitDialogComponent,
    PcbTakeLayoutDialogComponent,
    PcbFabDialogComponent,
    PcbBomDialogComponent,
    PcbBoardExportDialogComponent,
    LinkSourceDialogComponent,
    LeaveAskComponent,
    LinkOutputAskComponent,
    PcbZoneDialogComponent,
    PcbAutorouteDialogComponent,
    RenumberDialogComponent,
    ParcelsDialogComponent,
    ConvertCrsDialogComponent,
    SetCrsDialogComponent,
    CommentDialogComponent,
    SketchPaneDirective,
    SnapshotsDialogComponent,
    SparkIconComponent,
    SparkPriorityNavItemDirective,
    StyleLayerDialogComponent,
    StylesDialogsComponent,
    ResolveTranslationPipe,
    TranslateKeyPipe,
  ],
  templateUrl: './drawing-viewer.component.html',
  styleUrls: ['./drawing-viewer.component.scss', './drawing-viewer-marks.scss', './drawing-viewer-overlays.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    DrawingEditSession,
    // The drawing's image zones and named exports (#850 D4), for the frames on Model and the export.
    ImageSetupStore,
    // The colour's renderers (#753 D14) for the properties sidebar, the Fill and the Border alike (§5.55, D77), here and
    // not in provideSpark: they and the colour picker stay in the editor's chunk.
    provideAttributeRenderers([
      {
        name: 'mercatorColorIndex',
        editComponent: ColorIndexRendererComponent,
      },
      {
        name: 'mercatorTrueColor',
        editComponent: TrueColorRendererComponent,
      },
    ]),
  ],
  host: { '[class.bars-outside]': 'barsOutside()' },
})
export class DrawingViewerComponent implements PartsHost {
  readonly key = input.required<string>();
  /**
   * Whether the page shows the viewer's bars (`topBar`, `statusBar`) and its sketches (`sketchPane`) itself: the editor
   * docks them in panes of their own (§5.51, §5.56). The lab's viewers show one sketch, with the bars over it.
   */
  readonly barsOutside = input(false);
  /** A sketch's pane (§5.56): its context is the sketch, one of `sketches`. */
  readonly sketchPane = viewChild<TemplateRef<unknown>>('sketchPane');
  /** The sketches that have a pane of their own, by their layouts' owners: the page's, which docks them. */
  readonly openSketches = input<ReadonlySet<string>>(new Set());
  /** A layout's button was pressed, or its item in "Side by side" (D81): the page that docks the sketches shows it. */
  readonly layoutAsked = output<{ owner: string; beside: boolean; keepTool?: boolean }>();
  /** The start of the bar over the drawing: its name and its saves. */
  readonly nameBar = viewChild<TemplateRef<unknown>>('nameBar');
  private readonly barButtons = viewChildren(SparkPriorityNavItemDirective);
  /** The bar's buttons and menus of the drawing, in order, each with its importance on a narrow screen (command UI PRD D64). */
  readonly barItems = sparkPriorityNavItems(this.barButtons);
  /** The bar's input group: the command line's toggle, the palette and the shortcuts (the re-group, D12). */
  readonly inputBar = viewChild<TemplateRef<unknown>>('inputBar');
  /** The layouts' buttons (§5.54): a toolbar of the editor's dock. */
  readonly layoutsBar = viewChild<TemplateRef<unknown>>('layoutsBar');
  /** The drafting aids (§5.54): a toolbar of the editor's dock. */
  readonly aidsBar = viewChild<TemplateRef<unknown>>('aidsBar');
  /** The status bar under the drawing: the CRS and the coordinates (§5.54). */
  readonly statusBar = viewChild<TemplateRef<unknown>>('statusBar');
  /** The messages about the drawing: who edits it, a conflict, libraries that changed. The editor shows them over its dock. */
  readonly messages = viewChild<TemplateRef<unknown>>('messages');
  /** The pane of the active sketch, where the messages belong. */
  readonly activePane = signal<HTMLElement | null>(null);
  /** Whether the worker keeps what it fetches (§5.17); the lab turns it off for a cold open. */
  readonly cache = input(true);
  /** Whether this page edits: the lab's viewers only look, and take no lease (§5.36). */
  readonly editable = input(true);
  /** The lease, the live channel and the saves (D4, §5.36). */
  protected readonly editSession = inject(DrawingEditSession);
  private readonly live = inject(SparkLiveService);
  /** The image zones and named exports, kept in the database beside the drawing (#850 D4). */
  protected readonly imageSetup = inject(ImageSetupStore);

  protected readonly colors = Color;
  protected readonly state = signal<'opening' | 'ready' | 'failed'>('opening');
  protected readonly progress = signal<{ done: number; total: number } | null>(null);
  protected readonly error = signal('');
  readonly name = signal('');
  /** The drawing's layers as the session has them (§5.21): the panel changes them, the GPU applies them. */
  readonly layers = signal<readonly LayerState[]>([]);
  protected readonly layersOpen = signal(false);
  /** The Export dialog (§5.43), the running export's progress, and the last one's failure. */
  protected readonly exportOpen = signal(false);
  protected readonly exportProgress = signal<{ done: number; total: number } | null>(null);
  protected readonly exportError = signal<string | null>(null);
  protected readonly exportUnsaved = computed(() => this.editSession.save() !== 'saved');
  private exportName = '';
  protected readonly plotOpen = signal(false);
  protected readonly plotMode = signal<'plot' | 'images'>('plot');
  /** The check of the plan was asked from the plot dialog (annotation PRD D12): its window goes back to the plot when it closes. */
  protected readonly plotCheckFromPlot = signal(false);
  /** Annotation PRD M7, M13: the plot dialog's state; its requests go to the worker, its answers come back through `receive`. */
  protected readonly plot = new PlotController({
    post: (request) => this.send(request),
    drawingKey: () => this.key(),
    drawingName: () => this.name(),
    openSheet: () => {
      const tab = this.layouts()[this.activeLayout()];
      return tab === undefined || tab.model ? null : tab.name;
    },
    board: () => {
      const tab = this.layouts()[this.activeLayout()];
      const model = this.model.layout?.owner;
      const inView = tab !== undefined && tab.board !== null;
      const owner = inView ? tab.owner : model;
      const board = this.pcbBoards.all().find((one) => one.owner === owner);
      return board === undefined ? null : { name: board.name, inView, ...(owner === model ? {} : { owner }) };
    },
  });

  /** Image export (#850 M8): the plot dialog's second mode. Its requests go to the worker, its answers come back through `receive`. */
  protected readonly imageExport = new ImageExportController({
    post: (request, transfer) => this.send(request, transfer),
    pictures: (asks, signal) => this.studio.pictures(asks, this.imageSetup.cameras(), signal, this.imageSetup.views()),
    store: this.imageSetup,
    drawingKey: () => this.key(),
    newName: (n) => `${this.lang.t('app.imgNewName')} ${n}`,
    pickHotspot: () => this.pickImageHotspot(),
  });

  /** The cameras in the drawing's 3D windows (docs/mercator_3d_views_PRD.md D6, D7), and what makes their pictures for the exports. */
  readonly cameras = new SceneCameras({
    store: this.imageSetup,
    editable: () => this.holdsLease(),
    openExports: () => {
      this.plotMode.set('images');
      this.openPlot();
    },
  });
  private readonly studio = new CameraStudio(readerOf(this.live, inject(DrawingFilesService)), {
    drawingKey: () => this.key(),
    wish: () => {
      const key = this.key();
      const active = this.boards.active();
      const alone = { enclosures: [], designs: [{ key, id: linkIdOf(key), name: this.name() }], others: [key], implementations: active === null ? {} : { [key]: active.implementation } };
      const open = { key, edits: this.edits(), read: async () => (await this.annotation.ask({ kind: 'wholeDrawing' })).records };
      return { ...(this.treeWish() ?? alone), open, lit: {} };
    },
    drawings: async ({ drawing, hidden }) => {
      const space = this.space();
      if (space === null) throw new Error('The drawing that this camera shows is not open.');
      return [{ space, look: { place: inMillimetres(this.unitInMm(), drawing?.stretch ?? 1), layers: this.layers(), hidden: new Set(hidden.flatMap(({ layers = [] }) => layers)) } }];
    },
  });

  /** Saves what waits, then opens the snapshots: a snapshot is taken of the stored drawing (§5.44). A save that does not get through keeps the drawing as it is. */
  protected async openSnapshots(): Promise<void> {
    if (await this.editSession.whenSaved()) this.snapshotsOpen.set(true);
  }

  /** The question before the drawing is left with edits that could not be saved (command UI PRD D65), and what its answer goes to; null when none stands. */
  protected readonly leaveAsk = signal<{ readonly answer: (leave: boolean) => void } | null>(null);

  /**
   * Another page of the app was asked for, or another drawing: the edits are saved first, for the page that comes next may read them
   * (a design and its enclosure), and they were lost with this one before. When they cannot be, the user says whether to go.
   */
  async mayLeave(): Promise<boolean> {
    // A worker still at work on something else has not told of an edit that waits.
    if ((await this.editSession.whenSaved()) || this.editSession.save() === 'saved') return true;
    this.answerLeave(false);
    return new Promise((answer) => this.leaveAsk.set({ answer }));
  }

  protected answerLeave(leave: boolean): void {
    const ask = this.leaveAsk();
    this.leaveAsk.set(null);
    ask?.answer(leave);
  }

  /** Once: both the live channel's message and the dialog's answer land here. */
  protected reopenDrawing(): void {
    if (this.reopening) return;
    this.reopening = true;
    this.snapshotsOpen.set(false);
    this.reopen.emit();
  }
  /** The snapshots dialog (D35, §5.44). */
  protected readonly snapshotsOpen = signal(false);
  /** A snapshot was restored, here or in another tab: the host opens the drawing again (it is a new generation). */
  readonly reopen = output<void>();
  /**
   * Styles PRD D54: whether the host shows an ordinary drawing's layers in a window of its own (the editor does). The
   * Layers command then asks for it (`layersRequested`); a style drawing, and a host without one (the lab), keep the side
   * panel.
   */
  readonly layersWindow = input(false);
  readonly layersRequested = output<void>();
  /** The Points command asks the host for the points window (surveying PRD D4). */
  readonly pointsRequested = output<void>();
  private reopening = false;
  /** The layouts, model space first (§5.23). */
  readonly layouts = signal<readonly OpenedLayout[]>([]);
  /**
   * The layouts as the tabs show them, each with its place in `layouts`. A PCB design's follow the work (docs/mercator_command_ui_PRD.md D46): the
   * schematic's sheets, then the boards of the implementation in view (multi-board PRD D42), then their 3D view, which is no layout.
   */
  protected readonly layoutTabs = computed(() => {
    const tabs = this.layouts().map((layout, index) => ({ layout, index }));
    if (!this.isDesign() || this.boards.all().length === 0) return tabs;
    const shown = new Set(this.boards.beside().map(({ owner }) => owner));
    return [...tabs.filter(({ layout }) => !layout.model), ...tabs.filter(({ layout }) => shown.has(layout.owner))];
  });
  /** The boards of a PCB design, and the one the page is about (multi-board PRD D2). */
  readonly boards = new DesignBoards({ layouts: computed(() => this.layouts()), activeOwner: computed(() => this.activeOwner()), text: (key) => this.lang.t(key) });
  /** Whether the schematic and the boards are parts that tabs edit apart (multi-board PRD §8.2). */
  private readonly parted = signal(false);
  protected readonly parts = computed(() => (this.parted() ? partsOfDesign(this.boards.all()) : [WHOLE]));
  /** The part in view: its board, or the schematic. */
  private readonly partInView = computed(() => this.partOf(this.layouts()[this.activeLayout()]));
  /** The part another tab edits, for the bar over the drawing. */
  protected readonly elsewhereText = computed(() => this.partText('editElsewhere', this.partInView()));
  protected readonly handOverText = computed(() => this.partText('handOverAsked', this.editSession.handOverAsked() ?? WHOLE));
  protected readonly board3dCommand = PCB_BOARD3D;
  protected readonly case3dCommand = CASE3D;
  protected readonly drawing3dCommand = DRAWING3D;
  /** Model space's sketch, there before the drawing opens: its pane shows the drawing opening. */
  private readonly model = new SketchView('model', (sketch, elements) => this.paneShown(sketch, elements));
  /** The layouts as their panes show them (§5.56), in the order of `layouts`. */
  readonly sketches = signal<readonly SketchView[]>([this.model]);
  /** The active sketch, by its index in `layouts` and `sketches`. */
  readonly activeLayout = signal(0);
  readonly activeSketch = computed<SketchView>(() => this.sketches()[this.activeLayout()] ?? this.model);
  /** The active sketch's layout, by its owner; null until the drawing has opened. */
  readonly activeOwner = computed<string | null>(() => this.layouts()[this.activeLayout()]?.owner ?? null);
  /** The open layout's named views (§5.22, §5.23), for the Views menu. */
  readonly namedViews = computed<readonly NamedView[]>(() => this.layouts()[this.activeLayout()]?.views ?? []);
  protected readonly windowArmed = signal(false);
  /**
   * A pick the page asks for itself, not a command of the worker's (#850 M11): the plot's window, an image zone, a cursor's hot spot.
   * Its prompt shows on the command line as a command's does, and its tool, not the zoom window, is the one shown pressed. Without
   * it the user saw only the zoom window's button lit and no word of what to click.
   */
  protected readonly pagePick = signal<{ readonly tool: string; readonly prompt: string } | null>(null);
  /** The zoom window while it is dragged, in CSS pixels: drawn over the canvas. */
  protected readonly windowRectangle = signal<ZoomWindowRectangle | null>(null);
  protected readonly measureKinds = MEASURE_KINDS;
  protected readonly measureLabels = MEASURE_LABELS;
  /** The saves' status (§5.36), as the bar says it. */
  protected readonly saveLabels: Record<SaveStatus, string> = {
    saved: 'app.saveSaved',
    unsaved: 'app.saveUnsaved',
    saving: 'app.saveSaving',
    failed: 'app.saveFailed',
    conflict: 'app.saveConflict',
  };
  protected readonly measureHints = MEASURE_HINTS;
  protected readonly snapLabels = SNAP_LABELS;
  /** What each snap mode's button of the once-menu does, as its tooltip. */
  protected readonly snapTitles = Object.fromEntries(Object.entries(SNAP_LABELS).map(([kind, key]) => [kind, `${key}Title`])) as Readonly<Record<SnapKind, string>>;
  protected readonly angleUnits = ANGLE_UNITS;
  /** The armed measuring tool (§5.24), or null. */
  readonly measureKind = signal<MeasureKind | null>(null);
  /** The status bar's drafting toggles and their settings (§5.39), kept in the browser. */
  protected readonly aids = signal<DraftingAids>(loadAids());
  /**
   * LINK (D11, §5.42): the mode the drawing stores, null when it stores none; then the user's default applies, which the
   * server keeps (`MercatorUserSettings`, linked when absent).
   */
  private readonly storedLink = signal<boolean | null>(null);
  protected readonly linkedByDefault = signal(true);
  protected readonly linkMode = computed(() => this.storedLink() ?? this.linkedByDefault());
  private readonly http = inject(HttpClient);
  /** The linked vertices the overlay marks (§5.42), asked of the worker while they are wanted (`linkMarksWanted`). */
  private linkMarks: Vec2[] = [];
  /** Those the last frame drew, in view and no more than `NODE_MARK_LIMIT`: what a press grabs (§5.53). */
  private nodeDots: Vec2[] = [];
  private linkMarkSeq = 0;
  /** The cells the marks were asked for: another set asks again. */
  private linkMarkKey = '';
  /** Whether object snaps run (F3, OSNAP). */
  readonly snapping = signal(this.aids().osnap);
  /** Dynamic input at the cursor (DYN): where it is and what the cursor says. */
  protected readonly dyn = signal<{
    x: number;
    y: number;
    flipX: boolean;
    flipY: boolean;
    polar: boolean;
    relative: boolean;
    distance: string;
    angle: string;
    /** The panel at the cursor (point-on-shape PRD D11), or null: dynamic input alone. */
    panel: PointPanel | null;
    /** Whether dynamic input's own fields show (DYN on, no point held). */
    showDyn: boolean;
    /** The Z box (docs/mercator_leftovers_PRD.md D29), where the point that is asked for has a height; null without it. */
    height: HeightBox | null;
  } | null>(null);
  /** The heights to choose from at a click where shapes lie above each other (docs/mercator_leftovers_PRD.md D28), beside the click. */
  protected readonly heightMenu = signal<{ x: number; y: number; choice: HeightChoice } | null>(null);
  /** A touch tap's preview (D13, D20): the snapped point it stands on, until `until` (performance.now()). */
  private tapPreview: { world: Vec2; until: number } | null = null;
  private tapPreviewTimer: ReturnType<typeof setTimeout> | undefined;
  /** Shift + right click: the one-off snap menu, at the click. */
  protected readonly snapMenu = signal<{ x: number; y: number } | null>(null);
  protected readonly onceKinds = AID_KINDS;
  /** The points object-snap tracking holds (§5.39), acquired by resting on a snap. */
  private readonly acquisition = new Acquisition();
  private acquireTimer: ReturnType<typeof setTimeout> | undefined;
  /** Whether a pick of a group's member selects the whole group (Ctrl+Shift+A, PICKSTYLE 1, §5.41). */
  readonly groupSelection = signal(true);
  /** The pointer's tool the user chose (§5.53): Select or Pan, armed while no other tool runs. */
  private readonly pointerTool = signal<PointerTool>('select');
  /** The tool Pan's key goes back to (lasso PRD D12): Select or Lasso, whichever was armed before Pan. */
  private pointerBeforePan: 'select' | 'lasso' = 'select';
  /** The touch toggles (§5.53): a tap and a rectangle add, or take out, as Shift and the Remove toggle; null: they replace. */
  protected readonly touchSelect = signal<'add' | 'remove' | null>(null);
  /** The toolbar's menus scroll past the viewport's height (§5.53). */
  protected readonly menuHeight = menuHeight();
  /** Where a mouse's window started (§5.53), in the drawing, while it is dragged; null otherwise. */
  private dragFrom: Vec2 | null = null;
  /** A mouse's lasso path (lasso PRD D16), in the drawing, while it is dragged; null otherwise. */
  private lassoPath: Vec2[] | null = null;
  /** The last kept point of the path, in CSS pixels, and whether the lasso crosses (D6: it began leftward). */
  private lassoLast: readonly [number, number] = [0, 0];
  private lassoCrossing = false;
  /** Escape ended the lasso (D17): the rest of its press does nothing. */
  private lassoCancelled = false;
  /** Whether a press grabbed a grip or a node and its move runs (§5.53). */
  private grabbing = false;
  /** Whether anything is hidden or isolated (§5.41): the toolbar then offers to show it all again. */
  readonly hiding = signal(false);
  /** The drawing's groups, as the worker states them (§5.41). */
  private groups: GroupInfo[] = [];
  /** What an undo and a redo would do next (D12, §5.33): the commands' names, or null. */
  readonly history = signal<EditHistoryState>({ undo: null, redo: null });
  /** The drawing's edits, and the image zones, cameras and exports kept beside it: one Ctrl+Z, and one button, for both (#850 D10). */
  protected readonly canUndo = computed(() => this.history().undo !== null || this.imageSetup.canUndo());
  protected readonly canRedo = computed(() => this.history().redo !== null || this.imageSetup.canRedo());
  /** The toolbar's Draw menu (D30, §5.34). */
  protected readonly drawCommands = VIEWER_COMMANDS.filter((command) => command.group === 'draw');
  protected readonly modifyCommands = VIEWER_COMMANDS.filter((command) => command.group === 'modify');
  /**
   * The selection (§5.37): picked, windowed and crossed while the tab holds the lease, drawn highlighted, and taken by
   * the next modify command (noun-verb, D30) or gathered at a command's "Select objects".
   */
  private readonly selection = new SelectionSet();
  /**
   * The properties panel (§5.38), since #811 the one place to edit a shape (docs/mercator_style_editor_PRD.md D1): open
   * or not, its rows, how many entities they are of, each kind's rows with several kinds (D2), the selection's one kind,
   * its planes' Border (D3), and the names it offers.
   */
  protected readonly propertiesOpen = signal(false);
  protected readonly propertyRows = signal<readonly PropertyRow[]>([]);
  protected readonly propertySelected = signal(0);
  protected readonly propertyKinds = signal<KindRows | undefined>(undefined);
  protected readonly propertyKind = signal<ShapeKind | null>(null);
  protected readonly propertyPlanes = signal(0);
  protected readonly propertyBorder = signal<readonly PropertyRow[]>([]);
  protected readonly propertyBorderless = signal(0);
  /** The corners of the one selected polyline (leftovers PRD D30); null for any other selection. */
  protected readonly propertyCorners = signal<readonly PropertyCorner[] | null>(null);
  /** Simulation PRD D35: the model of the selected parts of a design. */
  protected readonly propertyModel = signal<PcbPartModel | null>(null);
  /** Simulation PRD D36: the name of the one instrument selected. */
  protected readonly propertyInstrument = signal<string | null>(null);
  /** What the surveyor noted on the one selected point (docs/mercator_field_notes_PRD.md D51); null for any other selection. */
  protected readonly propertyField = signal<PointFieldOf | null>(null);
  private fieldSeq = 0;
  protected readonly propertyPointMode = signal(0);
  protected readonly propertyLayers = signal<readonly string[]>([]);
  /** Styles PRD D43: the layers that take no new shapes; the Layer pickers mark them. */
  protected readonly closedLayers = computed(() => new Set(this.layers().filter((layer) => layer.mode !== 'edit').map((layer) => layer.name)));
  /**
   * A style copied with Ctrl+Shift+double click or the shape's menu (§5.54): its changes and the type it came from. It
   * lives as long as the page, as a clipboard does, and Ctrl+double click pastes it.
   */
  protected readonly copiedStyle = signal<{ readonly name: string; readonly changes: readonly PropertyChange[] } | null>(null);
  /** The shape the menu was opened on: what Copy style copies (§5.54). */
  private menuEntity: SelectedEntity | null = null;
  /** The commands for a design's shape the menu is on: a part, a wire or a board connection symbol (multi-board PRD D8, D44). */
  protected readonly menuDesign = signal<readonly string[]>([]);
  private readonly clientCustomActions = inject(SparkClientCustomActions);
  private readonly authState = inject(SPARK_AUTH_STATE, { optional: true });
  /**
   * The shape menu's client custom actions this caller may run, Copy style and Paste style (§5.55, D75): asked when the
   * viewer opens and again when the caller signs in or out. While it loads or fails, the menu has its own items only.
   */
  protected readonly shapeMenuActions = signal<readonly CustomActionDefinition[]>([]);
  /** The commands the shape menu offers on one dimension, and on one leader (annotation PRD D4, D5, D29). */
  protected readonly dimensionMenu: readonly string[] = ['dimText', 'dimFlip', 'dimApplyStyle', 'dimOverride', 'dimReassociate', 'dimDissociate'];
  protected readonly leaderMenu: readonly string[] = ['leaderText', 'multileaderEdit'];
  /** What the shape the menu is on is, when it is an annotation (annotation PRD D4, D29): its own entries show. */
  protected readonly menuAnnotation = signal<'dimension' | 'leader' | null>(null);
  /** The menu's dimension shows a typed number: "take the typed number away" is offered (D23). */
  protected readonly menuTyped = signal(false);
  private shapeMenuActionsSeq = 0;
  /** The last press's pointer: a finger's long press opens no browser menu (§5.54). */
  private lastPointerType = '';
  /** What had the focus when that pointer went down. */
  private focusAtPress: Element | null = null;
  /** When Shift+F10 or the menu key last opened the menu: the browser's `contextmenu` after it is not a second one. */
  private menuKeyAt = -Infinity;
  /** While the viewer itself dispatches the menu's `contextmenu`, for a finger's hold. */
  private menuDispatching = false;
  /** The form the running command shows (QSELECT, §5.38), by its name, or null. */
  protected readonly dialog = signal<string | null>(null);
  /** What the open form is about, as its command gave it. */
  protected readonly dialogData = signal<unknown>(undefined);
  /**
   * A form's data while it is the open one, else nothing. Every form is in the page and its computeds run whenever their inputs change: with
   * the open form's data a closed one read another form's (the dimension styles form threw on every later form, found by hand 2026-12-15).
   */
  protected dataFor(name: string): unknown {
    return this.dialog() === name ? this.dialogData() : undefined;
  }
  /** Annotation PRD M2, M3, M6: what the worker says of blocks, text styles and fonts, and the questions of their dialogs. */
  protected readonly annotation = new AnnotationHost({
    send: (request) => this.send(request),
    scale: () => this.stylesPage.scale(),
    drawingName: () => this.name(),
    coordinateSystem: () => this.crs() || null,
    // Annotation PRD D9, M5: the number is the sheet's place among the sheets (1 is first), its name the tab's.
    sheet: () => {
      const paper = this.layouts().filter((tab) => !tab.model);
      const index = paper.findIndex((tab) => tab.owner === this.activeOwner());
      return { number: index < 0 ? null : index + 1, name: index < 0 ? null : paper[index].name, count: paper.length };
    },
    // A block's definition has no editor yet, so an INSERT or an ATTDEF always goes in the layout.
    blockOwner: () => null,
    now: () => new Date(),
    board: () => this.boards.active()?.id,
  });
  /**
   * Annotation PRD D4 to D8, D12, D23 (M4, M10, M11, M14): what the worker says of dimensions, leaders, labels and tables, the rows
   * of the typed numbers' panel and the marks on the screen, and the check of a boundary plan (./dimensions/annotate-viewer.ts).
   */
  readonly annotate: AnnotateViewer = new AnnotateViewer({
    send: (request) => this.send(request),
    shapes: { shape: (id) => this.shapeGeometry(id) },
    textStyles: this.annotation.textStyles,
    blocks: this.annotation.blocks,
    currentTextStyle: this.annotation.currentTextStyle,
    views: () => this.viewsOfSheet(),
    marksChanged: () => this.scheduleMeasure(),
    notice: (key) => this.log(this.lang.t(`app.${key}`)),
  });
  /** The builder's context the open form draws its sample with (dimension styles, overrides, leader style). */
  protected readonly annotContext = signal<AnnotContext | null>(null);
  protected readonly dimStylesDialog = 'dimStyles';
  protected readonly dimOverridesDialog = 'dimOverrides';
  protected readonly leaderStyleDialog = 'leaderStyle';
  protected readonly boundaryLabelsDialog = 'boundaryLabels';
  protected readonly coordinateTableDialog = 'coordinateTable';
  protected readonly coordinatesCsvDialog = 'coordinatesCsv';
  protected readonly legendDialog = 'legend';
  /** The window of the check before plotting (D12): what it found, and whether the form shows. */
  protected readonly plotCheck = signal<{ readonly findings: readonly PlanFinding[]; readonly present: readonly string[] } | null>(null);
  /** The Typed numbers command asks the host for its window, as the Points command asks for the points' (D23). */
  readonly typedNumbersRequested = output<void>();
  /** The Timeline command asks the host for its window (D17, M7). */
  readonly timelineRequested = output<void>();
  /** PCB PRD §5.5 C7: ERC ran; the page that docks the windows opens the Checks window. */
  readonly checksRequested = output<void>();
  /** Command UI PRD D44: PLACE ran without a part; the page that docks the windows opens the Parts window. */
  readonly partsRequested = output<void>();
  /** §5.6 B2: FREEZE ran; the page that docks the windows opens the Board window. */
  readonly boardRequested = output<void>();
  /** §5.8 J7: the Links command, or the question before an output, asks the page that docks the windows for the Links window. */
  readonly linksRequested = output<void>();
  /**
   * What the checks found (C7): the design's own markers, and each board's DRC apart, so that a check of one board replaces only what was found on it
   * (multi-board PRD §8.7). Null before the first.
   */
  private readonly checks = signal<{ readonly design: readonly PcbMarker[]; readonly boards: readonly PcbBoardChecked[] } | null>(null);
  /** The markers of the last checks, the design's first; null before the first. */
  readonly pcbMarkers = computed(() => {
    const checks = this.checks();
    return checks === null ? null : [...checks.design, ...checks.boards.flatMap(({ markers }) => markers ?? [])];
  });
  /** The worker is checking the design. */
  readonly pcbChecking = computed(() => this.checksRunning() > 0);
  private readonly checksRunning = signal(0);
  /** The checks run one at a time: the next waits for this one. */
  private checkRun: Promise<unknown> = Promise.resolve();
  /** What the edits since the last check touched (§8.7): some boards, or everything; null: nothing. */
  private checkDue: Set<number> | 'all' | null = null;
  private checkTimer: ReturnType<typeof setTimeout> | null = null;
  /** The open drawing is checked (a design, or a footprint's drawing, #896). */
  private checkable = false;
  /** The design's edits (`pcbEdits`) the last check knew of. */
  private readonly pcbCheckedAt = signal(0);
  /** Command UI PRD D45: what the board still needs, for the Board window. */
  readonly boardTodo = computed(() => {
    const board = this.pcbBoard();
    return board === null ? [] : boardTodo({ board, view: this.pcbOverlay.viewOf(this.boards.active()?.owner), markers: this.pcbMarkers(), changedSince: this.pcbCheckedAt() !== this.pcbEdits() });
  });
  /** §5.6 B2: the board's state for the Board window and the banner; null for a drawing that is no design. */
  readonly pcbBoard = signal<PcbBoardState | null>(null);
  /** §5.10 T7: BOARD3D ran; the page that docks the windows opens the 3D window. */
  readonly board3dRequested = output<void>();
  /** Multi-board PRD D20: the enclosure's own 3D window is asked for. */
  readonly case3dRequested = output<void>();
  /** 3D views PRD D24: an ordinary drawing's own 3D window is asked for. */
  readonly drawing3dRequested = output<void>();
  /** Multi-board PRD D17: CONNECTIONS ran; the page that docks the windows opens the Connections window. */
  readonly connectionsRequested = output<void>();
  /** Simulation PRD D9, D36: the Simulation window is asked for, or an instrument's, by its handle. */
  readonly simulationRequested = output<void>();
  readonly instrumentRequested = output<string>();
  /** §5.10 T7: counts a design's edits (and its opening), so the 3D window draws the board again after each. */
  readonly pcbEdits = signal(0);
  /** Every edit of a drawing of any kind, for what shows more of it than its sketch. */
  readonly edits = signal(0);
  /** The fonts of the text editor: the shipped ones, then the typefaces the drawing's text styles name. */
  protected readonly editorFonts = computed(() => editorFontChoices(this.annotation.facts().textStyles));
  /** The sheets kept as templates in this session (annotation PRD D24); the style library keeps them from there. */
  /** The user's sheet templates live in their style drawings (annotation PRD D24). */
  private readonly sheetTemplates = inject(SheetTemplateService);
  /** The sheets in tab order (the model tab is not one), for the forms of the sheet commands. */
  protected readonly sheetNames = computed(() => this.layouts().filter((tab) => !tab.model).map((tab) => tab.name));
  protected readonly activeSheet = computed(() => {
    const tab = this.layouts()[this.activeLayout()];
    return tab === undefined || tab.model ? null : tab.name;
  });
  protected readonly attributeDefinitionDialog = 'attributeDefinition';
  protected readonly attributeValuesDialog = 'attributeValues';
  protected readonly attributeTableDialog = 'attributeTable';
  protected readonly titleBlockDialog = 'titleBlockTexts';
  protected readonly textStylesDialog = 'textStyles';
  protected readonly fitDialog = FIT_DIALOG;
  /** Paste special's window (surveying PRD D31): a page command's form, not a command session's. */
  protected readonly pasteSpecialOpen = signal(false);
  protected readonly quickSelectDialog = QUICK_SELECT_DIALOG;
  protected readonly renumberDialog = RENUMBER_DIALOG;
  protected readonly pcbPinDialog = PCB_PIN_DIALOG;
  protected readonly pcbBoardSetupDialog = PCB_BOARD_SETUP_DIALOG;
  /** §5.6 B1: the stack BOARDSETUP's form opens with; null while the worker reads it. */
  protected readonly pcbStack = signal<BoardStack | null>(null);
  protected readonly pcbZoneDialog = PCB_ZONE_DIALOG;
  /** AUTOROUTE's settings form while it is open, what was chosen in it, and the router itself, in workers (docs/mercator_pcb_quality_PRD.md Q-D30, Q-D31). */
  protected readonly autorouteForm = computed(() => (this.dialog() === PCB_AUTOROUTE_DIALOG ? (this.dialogData() as AutorouteForm) : null));
  private readonly autorouteSettings = new AutorouteSettingsKept();
  private readonly autoroute = autorouteBeside();
  private readonly findLines = findLinesBeside();
  protected readonly pcbRulesDialog = PCB_RULES_DIALOG;
  /** §5.6 B6, B7: the rules, nets and copper layers RULES and ZONE open with; null while the worker reads them. */
  protected readonly pcbRules = signal<PcbRulesFacts | null>(null);
  /** What STACKUP's, VARIANTS' and the Lengths window's forms open with (§5.9); null while the worker reads it. */
  protected readonly pcbAdvancedFacts = signal<PcbAdvancedAnswer>(null);
  protected readonly pcbStackupDialog = PCB_STACKUP_DIALOG;
  /** §5.10 T6: BODY3D's form, and the footprint's body it opens with; null while the worker reads it. */
  protected readonly pcbBody3dDialog = PCB_BODY3D_DIALOG;
  protected readonly pcbBody3d = signal<Body3DFacts | null>(null);
  protected readonly pcbVariantsDialog = PCB_VARIANTS_DIALOG;
  protected readonly pcbSendDialog = PCB_SEND_DIALOG;
  protected readonly pcbBoardDialog = PCB_BOARD_DIALOG;
  protected readonly pcbSplitDialog = PCB_SPLIT_DIALOG;
  protected readonly pcbPanelDialog = PCB_PANEL_DIALOG;
  protected readonly pcbTakeLayoutDialog = PCB_TAKE_LAYOUT_DIALOG;
  protected readonly pcbFootprintDialog = PCB_FOOTPRINT_DIALOG;
  protected readonly pcbSimulationDialog = PCB_SIMULATION_DIALOG;
  protected readonly pcbLengthsDialog = PCB_LENGTHS_DIALOG;
  /** §5.6 B3, B4, B6: the fills, the ratsnest and the cross-probe, drawn over the panes. */
  protected readonly pcbOverlay = new PcbBoardOverlay(() => this.pcbBoards.marks());
  protected readonly pcbPadDialog = PCB_PAD_DIALOG;
  /** Command UI PRD D44: PLACE waits for a part, which the Parts window gives. */
  readonly placingPart = computed(() => this.dialog() === PCB_PLACE_DIALOG);
  /** PCB PRD D26: on the board PLACE places footprints. */
  readonly partsOnBoard = computed(() => !this.inPaper());
  protected readonly parcelsDialog = PARCELS_DIALOG;
  /** Whether shapes are selected: a command then takes those instead of asking. */
  protected readonly hasSelection = signal(false);
  /** Styles PRD D42: the comment under a resting mouse pointer, in CSS pixels from the canvas's corner. */
  protected readonly commentTip = signal<{ x: number; y: number; text: string } | null>(null);
  private commentTipTimer = 0;
  private commentSeq = 0;
  private commentAsked: { seq: number; x: number; y: number } | null = null;
  /** Styles PRD D42: the Comment dialog of the shape menu. */
  protected readonly commentOpen = signal(false);
  /** The selection's grips from the worker (§5.38), those a Shift-click collected, and those the running mode holds hot. */
  private grips: GripPoint[] = [];
  private pendingHot: GripPoint[] = [];
  private activeHot: GripPoint[] = [];
  /** The handles the grips and rows were asked for: another set asks again. */
  private selectionKey = '';
  /** The answers wanted: the newest grips and rows, and the quick selects waiting. */
  private gripSeq = 0;
  private propertySeq = 0;
  private copySeq = 0;
  private quickSeq = 0;
  private readonly quickSelects = new Map<number, (found: SelectedEntity[]) => void>();
  private clipSeq = 0;
  /** The shape clipboard (D29): what Paste can paste, and the browser's copy, cut and paste events. */
  protected readonly clipboard = inject(ShapeClipboardService);
  private readonly drawingFiles = inject(DrawingFilesService);
  /** The field data of the drawing's sources, read once each while the drawing is open (D44). */
  private readonly fieldSources = new FieldSources(this.drawingFiles, () => this.key());
  /** How many entities the last Select All took, to say a copy of them is of what is drawn (D34). */
  private selectedAll = 0;
  private layerSeq = 0;
  /** Where the running command was last given a pick: a double click repeats it (styles PRD D7). */
  private lastToolPick: Vec2 | null = null;
  /** Styles PRD D43: the layers whose state this tab, which only views, changed for its session. */
  private readonly sessionModes = new Set<string>();
  private readonly layerAdds = new Map<number, (refused: 'empty' | 'invalid' | 'duplicate' | null) => void>();
  /** The running drafting command's id, or null. */
  readonly drafting = signal<string | null>(null);
  /**
   * What the tool windows show (§5.50): whether the drawing is open, whether this tab edits it (the lease, §5.36), and
   * the tool that runs, a drafting command, a measuring tool or the zoom window, by its command's id.
   */
  readonly toolState = computed(() => {
    const kind = this.measureKind();
    const measuring = kind === null ? null : `measure${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
    const editing = this.editable() && this.editSession.lease() === 'editing';
    const active = this.drafting() ?? measuring ?? (this.windowArmed() ? (this.pagePick()?.tool ?? 'zoomWindow') : null);
    return {
      ready: this.state() === 'ready',
      editing,
      active,
      // The pressed modes, apart from `active` (lasso PRD D12, F3): the armed pointer tool is derived here, from the same
      // inputs as `pointerArmed`, which reads it back.
      pointer: active !== null ? null : editing ? this.pointerTool() : 'pan',
      groups: this.groupSelection(),
      touchSelect: this.touchSelect(),
      // Styles PRD D30: the size toggle shows pressed once it is not "as each item says".
      sizeMode: this.stylesPage.sizeMode(),
      // PCB PRD F7: a PCB drawing greys out the commands it refuses.
      pcb: isPcbKind(this.styles.kind()),
      below: this.boardBelow(),
    } satisfies ToolState;
  });
  /**
   * The pointer's tool that is armed (§5.53): none while another tool runs; Pan in a tab that only looks, or when the
   * user chose it; otherwise the chosen Select or Lasso (lasso PRD D10).
   */
  protected readonly pointerArmed = computed<PointerTool | null>(() => this.toolState().pointer);
  /** Whether a pick or a press selects: Select or Lasso is armed. A Lasso click picks as Select's does (lasso PRD D3). */
  private selectingArmed(): boolean {
    const armed = this.pointerArmed();
    return armed === 'select' || armed === 'lasso';
  }
  /** Whether the page holds the snaps of every cell the last frame drew as vectors: what a click selects from (§5.37). */
  protected readonly snapsReady = signal(false);
  /** Whether a finger is the main pointer: then the bar has no button for the keyboard shortcuts. */
  protected readonly finger = mainPointerIsFinger();
  /** The command line (§5.34): its prompt, translated with its options, and its lines. */
  protected readonly commandPrompt = signal<string | null>(null);
  /** The running command's options as the strip suggests them (§5.54): typed by their aliases. */
  protected readonly commandOptions = signal<readonly CommandSuggestion[]>([]);
  /** Whether the user opened the strip, with the toolbar's button or by typing: it stays when a command ends (§5.54). */
  protected readonly commandOpened = signal(false);
  /**
   * Whether the strip shows (§5.54): hidden by default; shown while the user wants it and while a command prompts. The
   * lab, which has no toolbar to show it from, always shows it.
   */
  protected readonly commandShown = computed(
    () => !this.barsOutside() || this.commandOpened() || (this.commandPrompt() !== null && this.review() === null) || this.pagePick() !== null || this.commandFlash.open(),
  );
  /** The running command's question over the drawing (command UI PRD D45), which has its answers as buttons; and its last message. */
  protected readonly review = signal<CommandReview | null>(null);
  protected readonly reviewNote = signal<string | null>(null);
  /** A message opens the hidden strip briefly, without focus (D11); not "opened by the user", so it never outlasts a command. */
  protected readonly commandFlash = new CommandStripFlash();
  /** Counts the toolbar button's requests for the field's focus. */
  protected readonly commandFocus = signal(0);
  /** The strip's help (§5.54), behind its (i). */
  protected readonly commandHelpOpen = signal(false);
  /** The tools as the search knows them (docs/mercator_command_ui_PRD.md D16), built again for another language, other texts or other aliases. */
  private readonly toolSearch = computed(() => toolSearch(VIEWER_COMMANDS, (key) => this.lang.texts(key), this.lang.language(), (command) => this.keymap().of(command.id).aliases));
  /** Where each tool's button stands, in the windows as the user has them. The lab has no windows. */
  private readonly toolPlaces = computed(() => (this.barsOutside() ? toolPlaces(this.toolSets.tree(), (key) => this.lang.t(key)) : null));
  private readonly toolSets = inject(ToolSetService);
  /** Why a command is of no use in this drawing, or null. */
  private readonly elsewhere = (command: ViewerCommand): string | null => wrongDrawing(command, this.styles.isStyleDrawing(), this.styles.kind());
  private findTools(text: string, limit: number): ViewerCommand[] {
    return findTools(this.toolSearch(), text, (command) => this.elsewhere(command) !== null, limit);
  }
  /** The strip's suggestions while no command runs: the tool search's, as the palette's, the best 8. */
  protected readonly suggestCommands = (text: string): CommandSuggestion[] =>
    this.findTools(text, 8).map((command) => ({
      value: command.id,
      label: this.commandName(command),
      hint: this.keymap().of(command.id).aliases[0] ?? '',
    }));
  /** Whether the prompt takes a typed point or value, in which a space may belong (§5.34): Space is no Enter then. */
  protected readonly typingValue = signal(false);
  readonly commandLines = signal<readonly string[]>([]);
  /** The end and direction of the last thing drawn, kept across commands (§5.35). */
  private readonly lastDrawn: { end: DraftEnd | null } = { end: null };
  protected readonly paletteOpen = signal(false);
  /** The palette's matches: each with its icon, its key, and where its button stands or why it is of no use here. */
  protected readonly paletteSearch = (query: string): PaletteEntry[] =>
    this.findTools(query, 20).map((command) => {
      const elsewhere = this.elsewhere(command);
      return {
        id: command.id,
        name: this.commandName(command),
        aliases: this.keymap().of(command.id).aliases,
        key: this.keyHint(command.id),
        icon: TOOL_ICONS[command.id] === undefined ? undefined : `tool-${command.id}`,
        place: elsewhere === null ? this.toolPlaces()?.get(command.id) : this.lang.t(elsewhere),
      };
    });
  private readonly registry = new CommandRegistry(VIEWER_COMMANDS);
  /** The last command run: Enter on an empty command line runs it again. */
  private lastCommand: string | null = null;
  private readonly keymapService = inject(KeymapService);
  private readonly displayPreferences = inject(DisplayPreferencesService);
  private readonly router = inject(Router);
  /** The effective keys, aliases and gestures of the user (PRD §4): the one place every key comes from. */
  protected readonly keymap = this.keymapService.keymap;
  /** The keymap's settings as a stamp on the canvas (preset:changes), which a test waits on after it saves new ones. */
  protected readonly keymapStamp = computed(() => `${this.keymapService.settings().preset}:${this.keymapService.settings().changes.length}`);
  /** The shape a double click is on while its gesture's command runs; the commands that take a shape take this one. */
  private gestureShape: SelectedEntity | null = null;
  /** The selection as it was before a click sequence began: a gesture puts it back (D28). */
  private selectionBefore: SelectedEntity[] | null = null;
  /** Whether the running command says nothing on the strip. */
  private runQuietly = false;
  /** The style taken from a shape as the user's current properties (§4.4), and which answers of 'styleOf' are for it. */
  private currentStyle: { readonly name: string; readonly changes: readonly PropertyChange[] } | null = null;
  private readonly styleOfPurpose = new Map<number, 'current'>();

  /** The text of a command's first key, or its first gesture, as the user's keymap has it now (D22); empty when it has none. */
  protected keyHint(command: string): string {
    const own = this.keymap().of(command);
    const binding = own.keys[0] !== undefined ? { kind: 'key' as const, value: own.keys[0] } : own.gestures[0] !== undefined ? { kind: 'gesture' as const, value: own.gestures[0] } : null;
    return binding === null ? '' : label(binding, this.keymapService.platform, this.lang.language());
  }

  /** A tooltip's suffix for a command: " (Ctrl+Shift+A)", or nothing. */
  protected keyTip(command: string): string {
    const hint = this.keyHint(command);
    return hint === '' ? '' : ` (${hint})`;
  }

  private readonly paletteKey = computed(() => this.keyHint('palette'));

  /** The key each status-bar toggle shows. */
  protected readonly aidKeys = computed<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(Object.entries(AID_COMMANDS).map(([id, command]) => [id, this.keyHint(command)])),
  );

  /** The editor's menu item "Keyboard shortcuts…": the settings page by router navigation, back to this drawing; the language and the fragment stay. */
  protected openShortcuts(): void {
    const here = this.router.parseUrl(this.router.url);
    const lang = here.queryParams['lang'];
    void this.router.navigate(['/account/shortcuts'], {
      queryParams: { returnUrl: this.router.url, ...(lang === undefined ? {} : { lang }) },
      fragment: here.fragment ?? undefined,
    });
  }

  /** My drawings (Ctrl+O): by router navigation, keeping the language and the fragment. */
  private openLibrary(): void {
    const here = this.router.parseUrl(this.router.url);
    const lang = here.queryParams['lang'];
    void this.router.navigate(['/query/my-drawings'], { queryParams: lang === undefined ? {} : { lang }, fragment: here.fragment ?? undefined });
  }
  /**
   * A PCB drawing is typed and shown in mm and degrees, whatever units the user surveys in (PCB PRD D10, §5.4 L6): a pin typed at
   * 2.54 is 2.54 mm. P3 adds mil and the board's own display unit.
   */
  protected readonly pcb = computed(() => isPcbKind(this.styles.kind()));
  /**
   * The drawing is of a thing, not of a place: a PCB drawing, or a design's enclosure (command UI PRD D56). It is typed and shown in mm and degrees
   * and has no coordinate system, whatever the user surveys in: a hole of 4 is 4 mm, not 4 m.
   */
  protected readonly ofThing = computed(() => this.pcb() || this.enclosures.designs().length > 0);
  /** The unit angles are typed and shown in: the user's, kept in their settings (line tools PRD D24), or degrees in the drawing of a thing. */
  readonly angleUnit = computed(() => (this.ofThing() ? ('deg' as const) : this.displayPreferences.angleUnit()));
  /**
   * The unit lengths and coordinates are typed and shown in (D21, D22): the user's, or in the drawing of a thing mm, and in a design the
   * design's own (mm, mil or in; PCB PRD D10, §5.6 B9).
   */
  readonly lengthUnit = computed(() => {
    if (!this.ofThing()) return this.displayPreferences.lengthUnit();
    const unit = this.styles.kind() === 'PcbDesign' ? this.pcbBoard()?.displayUnit : undefined;
    return isBoardUnit(unit) ? unit : 'mm';
  });
  protected readonly lengthUnits = LENGTH_UNITS;
  protected readonly boardUnits = BOARD_UNITS;
  /** The drawing's own unit, from its header (D23). */
  protected readonly drawingUnit = computed(() => drawingUnitOf(this.stylesPage.insUnits()));
  protected readonly drawingUnitLabel = computed(() => {
    const unit = this.drawingUnit();
    return unit.unit ?? '?';
  });
  /** What converts a typed or shown length to or from drawing units. */
  readonly lengthScale = computed(() => {
    const scale = lengthScaleOf(this.lengthUnit(), this.stylesPage.insUnits());
    // The drawing of a thing shows a micrometre or finer (§5.6 B9), where a survey shows a millimetre.
    return this.ofThing() ? { ...scale, decimals: BOARD_DECIMALS[scale.unit] } : scale;
  });
  protected readonly angleUnitLabel = computed(() => ANGLE_UNITS.find((unit) => unit.unit === this.angleUnit())?.label ?? '');
  /** The live result, each value with its unit. */
  readonly readout = signal<readonly (ReadoutRow & { name: string; translate: boolean })[]>([]);
  protected readonly overlay = signal<MeasureOverlay | null>(null);
  /** What the session's layer state hides, as the snaps test it (§5.21). */
  private readonly hiddenLayers = computed(() => layerFilter(this.layers(), 'pick'));
  // Styles PRD D43: a Snap layer's shapes snap but are not picked, so the snaps and the picks filter differently.
  private readonly snapHiddenLayers = computed(() => layerFilter(this.layers(), 'snap'));
  /** The drawing's CRS, an EPSG code (§5.25). */
  readonly crs = signal('');
  protected readonly crsName = computed(() => crsName(this.crs()));
  protected readonly crsKnown = computed(() => crsKnown(this.crs()));
  /** The windows that set the drawing's system, and convert it to the other (surveying PRD D25). */
  protected readonly setCrsOpen = signal(false);
  protected readonly convertCrsOpen = signal(false);
  /** The system whose area model space's shapes lie in, by its cells; null for none, undefined without shapes. */
  protected readonly liesIn = computed(() => {
    const k = this.lengthScale().metresPerDrawingUnit;
    const centres = (this.layouts()[0]?.cells ?? []).flatMap(({ box }): Vec2[] => (box === null ? [] : [[((box[0] + box[2]) / 2) * k, ((box[1] + box[3]) / 2) * k]]));
    return centres.length === 0 ? undefined : crsOfPoints(centres);
  });
  /** The distance on the ground beside a measured one (surveying PRD D28). */
  protected readonly ground = new GroundDistances({
    crs: () => this.crs(),
    metresPerUnit: () => this.lengthScale().metresPerDrawingUnit,
    owner: () => (this.inPaper() ? null : this.activeOwner()),
    send: (request) => this.send(request),
  });
  /** Saves what waits, for a window that opens the drawing again or reads it from the server. */
  protected readonly savedFirst = (): Promise<boolean> => this.editSession.whenSaved();
  private storing: { resolve(version: number): void; reject(error: Error): void; progress(done: number, total: number): void } | null = null;
  /** The worker writes the saved drawing where a conversion reads it, and answers its version (D26). */
  protected readonly storeDrawing: StoreDrawing = (directory, progress) =>
    new Promise((resolve, reject) => {
      this.storing = { resolve, reject, progress };
      this.send({ type: 'store', directory });
    });
  /** The second CRSs the drawing's offers, and the one shown, or null for none. */
  protected readonly secondChoices = computed(() => secondCrsChoices(this.crs()).map((code) => ({ code, name: crsName(code) })));
  readonly secondCrs = signal<string | null>(null);
  protected readonly secondName = computed(() => {
    const code = this.secondCrs();
    return code === null ? null : crsName(code);
  });
  /** Whether a paper layout is open: its coordinates are paper space's, without a CRS. */
  protected readonly inPaper = computed(() => this.layouts()[this.activeLayout()]?.model === false);
  /** Whether the open drawing is a PCB design: its model space is the board, and its sheets are the schematic. */
  protected readonly isDesign = computed(() => this.styles.kind() === 'PcbDesign');
  /** The part of the drawing a layout shows. */
  private partOf(layout: LayoutTab | undefined): string {
    if (!this.parted()) return WHOLE;
    return layout === undefined || layout.board === null ? SCHEMATIC : partOfBoard(layout.board.id);
  }

  /** Whether another tab edits what a layout shows: its button has a lock. */
  protected isElsewhere(layout: LayoutTab): boolean {
    return this.editSession.elsewhere().has(this.partOf(layout));
  }

  /** What is said of a part: the whole drawing, the design's schematic, or one of its boards by its name. */
  private partText(key: 'editElsewhere' | 'handOverAsked' | 'partBusy', part: string): string {
    this.lang.language();
    const board = this.boards.byId(boardOfPart(part));
    if (board !== null) return this.lang.t(PART_TEXTS[key].board).replace('{0}', this.boards.nameOf(board));
    return this.lang.t(part === SCHEMATIC ? PART_TEXTS[key].schematic : PART_TEXTS[key].whole);
  }

  /** Model space's name: "Model", or "PCB layout" in a design, whose board it is (docs/mercator_command_ui_PRD.md D5). Only the name shown differs. */
  readonly modelName = computed(() => {
    this.lang.language();
    return this.lang.t(this.isDesign() ? 'app.pcbLayoutTab' : this.enclosures.designs().length > 0 ? 'app.enclosureTab' : 'app.modelSpace');
  });

  /** A layout's name as its tab has it: a board's own (multi-board PRD D2), model space's, or the sheet's. */
  layoutName({ name, model, board }: LayoutTab): string {
    this.lang.language();
    return board !== null ? this.boards.nameOf(board) : model ? this.modelName() : name;
  }
  /**
   * What a design's board says while it has no outline and nothing else runs (command UI PRD D7): `empty` in the middle of it, `parts` at its top
   * once footprints stand there, or `open` when what is drawn does not close (D37), or `second` when an outline lies beside the edge (multi-board
   * PRD F1); null when there is nothing to say, or the user can't draw one.
   */
  protected readonly outlineHint = computed<'empty' | 'parts' | 'open' | 'second' | null>(() => {
    const view = this.pcbOverlay.viewOf(this.activeOwner());
    if (view === null || !this.isDesign() || this.inPaper() || this.drafting() !== null || !this.editSession.editing) return null;
    if (view.outlined) return view.beside ? 'second' : null;
    if (view.openEnds.length > 0) return 'open';
    return view.parts.length > 0 ? 'parts' : 'empty';
  });
  /** The loose end the hint's button showed last: the next press shows the next one. */
  private shownEnd = -1;
  // Styles PRD D37, D38: the coordinate systems; D39: the in-place text editor; D45: import into the open drawing.
  protected readonly ucs = new UcsController(
    (request) => this.send(request),
    (message) => this.log(this.lang.t(keyOf('message', message))),
    () => this.editSession.editing,
  );
  protected readonly ucsOpen = signal(false);
  /** D17, S9 (image and icon export PRD, M7): the clips, the time and the Animate mode, which the editor's Timeline window shows. */
  readonly animation = new AnimationController(
    (request) => this.send(request),
    (message) => this.log(this.lang.t(keyOf('message', message))),
    () => this.editSession.editing,
    () => this.lang.t('app.animationCommand', 'Animation'),
  );
  /** Whether the renderer holds the open clip's frame (its tile set), which the model's frame draws over its cells. */
  private animationFrameShown = false;
  protected readonly renameUcs = (handle: string, name: string): Promise<UcsRefusal | null> => this.ucs.rename(handle, name);
  protected readonly axisRotations = signal({ x: 0, y: 0 });
  protected readonly textTarget = signal<TextEditorTarget | null>(null);
  protected readonly editorView = signal<View | null>(null);
  protected readonly editorCanvas = signal<EditorCanvas | null>(null);
  protected readonly importOpen = signal(false);
  protected readonly importRunning = signal(false);
  protected readonly importMessage = signal<string | null>(null);
  /** The drawing that was dropped, for the Import dialog. */
  protected readonly importFile = signal<File | null>(null);
  protected readonly importPointsOpen = signal(false);
  /** The corrections of a job kept with the drawing (docs/mercator_field_scans_PRD.md D33, D35). */
  protected readonly jobCorrectionsOpen = signal(false);
  protected readonly importPointsFiles = signal<readonly File[] | null>(null);
  /** The sketch a file is held over. */
  protected readonly fileOver = signal<SketchView | null>(null);
  /** The name the readout shows with its coordinates: the active system's, none in the World system. */
  protected readonly readoutName = computed(() => this.ucs.active().name);
  /** Answers the in-place editor: the text written, or null for Escape. Set while the editor is open. */
  private textAnswer: ((value: string | null) => void) | null = null;
  private textProbe: { seq: number } | null = null;
  private textProbeSeq = 1_000_000;
  private importWorker: Worker | undefined;
  private importSeq = 0;
  private importPending: { seq: number; error: number | null } | null = null;
  private readonly fileTasks = inject(SparkFileTaskDialogService);
  private readonly uploadSessions = inject(SparkUploadSessionsService);
  private readonly notifications = inject(SparkSessionNotifications);
  private readonly lang = inject(SparkLanguageService);
  /** Styles PRD D21, D25, D27, D29–D31: the renderer's sizing and symbols, the picker, the size toggle, update from library. */
  protected readonly stylesPage = new StylesPage(
    {
      renderer: () => this.renderer,
      send: (message) => this.send(message),
      redraw: () => this.schedule(),
      selected: () => this.selection.handles,
      mayEdit: () => {
        if (this.editSession.editing) return true;
        this.log(this.elsewhereText());
        return false;
      },
      say: (key, ...fills) => this.log(fillText(this.lang.t(key), ...fills)),
      translate: (key) => this.lang.t(key),
      drawing: () => this.key(),
      modify: (name, entities, change) => this.modify(name, entities, change),
      printScale: () => this.printScaleHere(),
    },
    inject(StyleLibraryService),
  );
  private readonly injector = inject(Injector);
  private readonly application = inject(ApplicationRef);
  private readonly imports = inject(DrawingImportService);
  private readonly newDrawings = inject(DrawingUploadService);
  private readonly starters = inject(StarterService);
  private readonly spark = inject(SparkService);
  /** PCB PRD §5.5 C9: a design's components and the user's library, both ways; `pcbDesign` is whether the drawing is a design. */
  private pcbDesign = false;
  /** C9: the wire ends of a design's sheet that touch nothing, drawn red; asked again on each edit and when the sheet changes. */
  private readonly pcbDangling = signal<{ owner: string; ends: readonly (readonly [number, number])[]; offGrid: readonly (readonly [number, number])[] } | null>(null);
  private readonly danglingFollowsSheet = effect(() => {
    const owner = this.activeOwner();
    untracked(() => void this.refreshDangling(owner));
  });
  readonly pcbLibrary = new PcbLibrarySync({
    annotation: this.annotation,
    spark: this.spark,
    imports: this.imports,
    modify: (name, entities, change) => this.modify(name, entities, change),
    editing: () => this.editSession.editing,
    say: (key, ...values) => this.log(this.clipText(key, ...values)),
  });
  /** PCB PRD §5.7 F4-F6: FAB, BOM and BOARDEXPORT. */
  readonly pcbOutputs = new PcbOutputs({
    annotation: this.annotation,
    modify: (name, entities, change) => this.modify(name, entities, change),
    editing: () => this.editSession.editing,
    say: (key, ...values) => this.log(this.clipText(key, ...values)),
    drawingName: () => this.name(),
    boards: () => this.boards.beside().map((board) => ({ id: board.id, name: this.boards.nameOf(board) })),
    board: () => this.boards.active()?.id,
    panel: () => this.pcbBoards.storedPanel(),
    connections: () => this.pcbBoard()?.wiring.connections ?? [],
    text: (key) => this.lang.t(key),
    language: () => this.lang.language(),
    download: (file, name) => downloadFile(file, name),
  });
  /** A design's boards (docs/mercator_multi_board_PRD.md D2, D7, D8, D42, D43): the Board window's rows, the colours on the sheets, the forms. */
  readonly pcbBoards = new PcbBoardsPage({
    annotation: this.annotation,
    boards: this.boards,
    state: this.pcbBoard,
    sheet: computed(() => {
      const layout = this.layouts()[this.activeLayout()];
      return this.isDesign() && layout !== undefined && !layout.model && layout.board === null ? layout.name : null;
    }),
    text: (key) => this.lang.t(key),
    say: (key, ...values) => this.log(this.clipText(key, ...values)),
    answer: (value) => this.answerDialog(value),
    editing: () => this.editSession.editing,
    modify: (name, entities, change) => this.modify(name, entities, change),
    light: (parts) => void this.lightParts(parts),
    lightNet: (net) => this.lightNet(net === null ? null : { owner: '', net }),
    show: (owner) => this.showLayout(owner),
  });
  /** Who makes the boards (docs/mercator_pcb_capabilities_PRD.md C-D1): the Board window's card, the question, and the boards that follow. */
  readonly pcbMaker = new PcbMakerPage({
    makers: inject(PcbMakersService),
    state: this.pcbBoard,
    board: computed(() => this.boards.active()?.id ?? null),
    drawing: computed(() => this.key()),
    editing: computed(() => this.editSession.lease() === 'editing'),
    nameOf: (id) => {
      const board = this.boards.byId(id);
      return board === null ? '' : this.boards.nameOf(board);
    },
    say: (key, ...values) => this.log(this.clipText(key, ...values)),
    modify: (name, entities, change) => this.modify(name, entities, change),
    check: () => void this.runErc(true),
  });
  private readonly makerFollows = effect(() => this.pcbMaker.follow());
  /** What the maker of a board can do: what the Checks window offers goes by it. */
  readonly repairFacts = (board: number | null): RepairFacts => {
    const maker = this.pcbBoard()?.boards.find(({ id }) => id === board)?.maker;
    return { plates: maker?.platesHoles ?? false, unknown: maker?.id === '' };
  };
  /** PCB PRD §5.8 J5–J7 (D22): the drawing's links to other documents, kept up to date while the drawing is open. */
  readonly links = new DocumentLinks({
    annotation: this.annotation,
    live: this.live,
    modify: (name, entities, change) => this.modify(name, entities, change),
    editing: () => this.editSession.editing,
    say: (key, ...values) => this.log(this.clipText(key, ...values)),
    drawingKey: () => this.key(),
    unitsPerMetre: () => unitsPerMetreOf(this.stylesPage.insUnits()),
    answerDialog: (answer) => this.answerDialog(answer),
    openEnclosure: (key) => this.openEnclosure(key),
    text: (key) => this.lang.t(key),
    boardName: (id) => {
      const board = this.boards.byId(id);
      return board === null || this.boards.all().length < 2 ? '' : this.boards.nameOf(board);
    },
  });
  /** Command UI PRD D55-D58: a design's enclosures, and the designs a drawing is the enclosure of. */
  readonly enclosures = new Enclosures({
    annotation: this.annotation,
    live: this.live,
    modify: (name, entities, change) => this.modify(name, entities, change),
    editing: () => this.editSession.editing,
    say: (key, ...values) => this.log(this.clipText(key, ...values)),
    recordsOf: async (key) => (await recordsOfDrawing(key)).records,
    drawingKey: () => this.key(),
    isDesign: () => this.pcbDesign,
  });
  /** What the Assembly window asks of this drawing (multi-board PRD D50, §8.7). */
  readonly assemblyTree: AssemblyTreeSource = {
    live: this.live,
    drawingKey: () => this.key(),
    wholeDrawing: async () => (await this.annotation.ask({ kind: 'wholeDrawing' })).records,
    treeWish: () => this.treeWish(),
    design: () => this.treeDesign(),
    markers: () => this.pcbMarkers(),
  };

  /** A design's assembly is its board's 3D one; an enclosure's drawing assembles the boards it shows. Null when nothing stands with the drawing. */
  private readonly treeWish = computed(() => {
    const design = this.boardsWish();
    if (design !== null) return design;
    const designs = this.enclosures.designs();
    if (this.boards.active() !== null || designs.length === 0) return null;
    const key = this.key();
    return { enclosures: [{ key, id: linkIdOf(key), name: this.name() }], designs, others: [], implementations: {} };
  });

  /** The open design with the boards of the implementation in view, which the tree lists also when they stand in nothing. */
  private readonly treeDesign = computed(() => {
    const beside = this.boards.beside();
    return beside.length === 0 ? null : { key: this.key(), name: this.name(), boards: beside.map((board) => ({ id: board.id, name: this.boards.nameOf(board) })) };
  });

  /** A line of the Assembly window was pressed (D50): a board or a marker of this design is shown, of another design that design opens on its board. True: the 3D window is to show it. */
  assemblyPressed(line: AssemblyLine): boolean {
    if (line.kind === 'marker' || line.kind === 'board') {
      const board = line.kind === 'board' ? line.board : line.marker.board;
      if (line.designKey !== this.key()) void this.router.navigate(['/d', linkIdOf(line.designKey)], { queryParams: board === null ? {} : { view: `board-${board}` }, queryParamsHandling: 'merge' });
      else if (line.kind === 'marker') this.showMarker(line.marker);
      else {
        const place = this.boards.byId(board);
        if (place !== null) this.showLayout(place.owner);
      }
      return false;
    }
    return line.kind !== 'assembly';
  }

  /** Model space in 3D (3D views PRD D24), from the worker that has the drawing open; null until it is. */
  private readonly space = signal<WorkerSpace | null>(null);
  private readonly unitInMm = computed(() => 1000 / unitsPerMetreOf(this.stylesPage.insUnits()));
  readonly drawing3d: Drawing3DSource = {
    cameras: this.cameras,
    name: () => this.name(),
    drawingKey: () => this.key(),
    space: this.space,
    unit: this.unitInMm,
    layers: this.layers,
  };

  /** What the enclosure's 3D window asks of this drawing (multi-board PRD §8.4). */
  readonly enclosure3d: EnclosureSource = {
    cameras: this.cameras,
    live: this.live,
    drawingKey: () => this.key(),
    name: () => this.name(),
    designsIn: () => this.enclosures.designs(),
    wholeDrawing: async () => (await this.annotation.ask({ kind: 'wholeDrawing' })).records,
    holdsLease: () => this.holdsLease(),
    setCase: (settings) => this.modify('case', [], { kind: 'case', settings }),
    turnOver: (copy, x) => {
      const at = (x / 1000) * unitsPerMetreOf(this.stylesPage.insUnits());
      this.modify('caseBoardTurn', [{ handle: copy, cell: null }], { kind: 'transform', matrix: mirrorAcross([at, 0], [at, 1]), copy: false });
    },
  };
  /** A design without an enclosure: what its tab offers (D56). */
  protected readonly enclosureAsk = signal(false);
  protected readonly enclosureBusy = signal(false);
  protected readonly enclosureFailed = signal<string | null>(null);
  /** The views of a design, as its enclosure's tabs lead back to them (D56). */
  protected readonly designViews = DESIGN_VIEWS;
  /** Whether this tab holds the edit lease, for the windows the editor docks (the Links window's buttons). */
  readonly holdsLease = computed(() => this.editSession.lease() === 'editing');
  /** The links that need a look (PCB PRD §5.8 J7): the Checks window counts them beside its markers. */
  readonly linkIssues = computed(() => this.links.rows().filter(hasConflict).length);
  /** Styles PRD D34: the built-in patterns' lookup, fetched once the style drawings have patterns to list beside them. */
  private readonly builtInPatterns = signal<PatternOption[] | null>(null);

  /**
   * Styles PRD D5, D23: the style drawing's kind, its Styles panel's rows and its Add layer dialog; the editor shows the
   * panel and the Hotspot and Snap point commands when `styles.isStyleDrawing()`.
   */
  readonly styles = new StyleDrawingHost({
    send: (request) => this.send(request),
    setCurrentLayer: (name) => this.setCurrentLayer(name),
    zoomToBox: (box) => this.fit(box),
    say: (text) => this.log(text),
    t: (key) => this.lang.t(key),
  });

  /** What the forms of FITPOINTS and paste special ask of the worker (surveying PRD D21, D31). */
  protected readonly fitting = new FitHost({
    send: (request) => this.send(request),
    following: ({ count, skipped }) => {
      const pasting = this.tool instanceof CommandSession && PASTE_POINT_IDS.has(this.drafting() ?? '');
      if (!pasting) return;
      if (count > 0) {
        this.scheduleMeasure();
        return;
      }
      // Nothing to put down: said now, not after a click that does nothing.
      this.endMeasure();
      this.clipSkipped(0, skipped, 'clipPastedSome');
    },
  });

  /** The survey points: what the points window shows and changes, and the one a typed `#123` means (surveying PRD D4, D6). */
  readonly points = new PointsHost({
    send: (request) => this.send(request),
    mayEdit: (layer) => this.mayEditLayer(layer),
    change: (point, change) => this.modify('properties', [point], { kind: 'properties', changes: [change] }),
    show: (point) => {
      if (this.tool === undefined) this.showPoints([point]);
      else this.givePoint(point);
    },
    select: (points) => {
      // A running command has its own selection.
      if (this.tool === undefined) this.selection.apply(points.map(entityOf), 'replace');
    },
    selection: () => this.selection.handles,
    scale: () => this.lengthScale(),
    pointLabels: () => this.pointLabelNames(),
    fieldOf: (source) => this.fieldSources.of(source),
  });

  /** The import of survey points (surveying PRD D8 to D12): always into the model, whichever sketch is in view. */
  readonly importPoints = new ImportPointsHost({
    send: (request) => this.send(request),
    owner: () => this.model.layout?.owner ?? null,
    crs: () => this.crs(),
    ucs: () => this.ucs.active(),
    scale: () => this.lengthScale(),
    drawn: () => this.model.extent(),
    currentStyle: () => this.currentStyleChanges() ?? [],
    pointLabels: () => this.pointLabelNames(),
    grid: async () => {
      if (!bd72GridLoaded()) await this.loadGrid();
      return bd72GridLoaded();
    },
    heights: loadHeightModel,
    sourceOf: (name, bytes) => this.sourceOfJob(name, bytes),
    keepJob: (name, bytes, source) => void this.keepImportedJob(name, bytes, source),
  });

  /** The corrections the drawing keeps of its jobs, and their switch (docs/mercator_field_scans_PRD.md D34). */
  readonly jobCorrections = new JobCorrectionsHost({
    send: (request) => this.send(request),
    owner: () => this.model.layout?.owner ?? null,
  });

  private readonly pointClouds = inject(PointCloudsService);

  /**
   * What the corrections of a kept job need of the drawing: its jobs, which only an editor sees, NGI's grids for a GPS job, the corrections it keeps,
   * the places of a job's points in it, as the import window places them first, and the overlaps of its scans, from their cloud in this browser.
   */
  protected readonly jobCorrectionsPage: JobCorrectionsPage = {
    // One row per source (docs/mercator_field_notes_PRD.md D42): its newest file, which a newer version of the job is.
    jobs: async () => {
      const { files } = await this.drawingFiles.list(this.key());
      const sources = [...new Set(files.filter((file) => file.kind === 'job').map((file) => file.source).filter((source): source is string => source !== null))];
      return sources.map((source) => newestOfSource(files, source)!).map(({ id, name, source }) => ({ id, name, source: source! }));
    },
    bytes: async (id) => new Uint8Array(await (await this.drawingFiles.download(this.key(), id)).arrayBuffer()),
    grids: async () => (await this.importPoints.page.grid()) && (await loadHeightModel()),
    angleUnit: () => this.angleUnit(),
    say: (error) => this.drawingFiles.say(error),
    kept: () => this.jobCorrections.kept(),
    place: async (points, system) => (await this.importPoints.place(points, placementFor(system, this.crs(), this.ucs.active())))?.points ?? null,
    check: (source, moves) => this.jobCorrections.check(source, moves),
    switch: (name, source, moves, handMoved, jobs) => this.jobCorrections.switch(name, source, moves, handMoved, jobs),
    overlaps: (source, stations, progress, signal) => this.pointClouds.jobOverlaps(source, stations, progress, signal),
  };

  /** The parcels form: the areas and corners of closed shapes, the area report and the cadastral coordinate file (surveying PRD D23, D24). */
  readonly parcels = new ParcelsHost({
    send: (request) => this.send(request),
    scale: () => this.lengthScale(),
    crs: () => this.crs(),
    language: () => this.lang.language(),
    t: (key) => this.lang.t(key),
    drawingName: () => this.name(),
    today: () => {
      const now = new Date();
      return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    },
  });

  /** The lines that are drawn from the points' codes, and the redraw of them (surveying PRD D13 to D18). */
  readonly surveyCodes = new SurveyCodesHost(
    {
      send: (request) => this.send(request),
      owner: () => this.activeOwner(),
      mayEdit: () => {
        if (!this.editSession.editing) this.log(this.elsewhereText());
        return this.editSession.editing;
      },
      currentStyle: () => this.currentStyleChanges() ?? [],
      pointLabels: () => this.pointLabelNames(),
      select: (lines) => {
        if (this.tool === undefined) this.selection.apply(lines, 'replace');
      },
      redraw: () => this.scheduleMeasure(),
      drawn: (done) => this.codesDrawn(done, 'codesRedrawn', done.added, done.changed, done.removed),
    },
    this.points,
    inject(CodeLibrariesService),
    inject(StyleLibraryService),
  );
  /** The lines a redraw would draw, take away or leave alone, and where they are in the view. */
  protected readonly plannedLines = computed(() => {
    const plan = this.surveyCodes.plan();
    return plan === null ? null : plannedPaths(plan);
  });
  protected readonly plannedPlace = signal('');

  private mayEditLayer(name: string): boolean {
    if (!this.editSession.editing) this.log(this.elsewhereText());
    else if (layerAcceptsShapes(this.layers().find((layer) => layer.name === name))) return true;
    else this.log(this.clipText('pointLayerLocked', name));
    return false;
  }

  /**
   * Selects points and goes to the first, as near as its labels can be read, in the part of the drawing that the points window
   * leaves free. A view that shows it so already stays.
   */
  private showPoints(points: readonly PointRow[]): void {
    if (!this.renderer || points.length === 0) return;
    this.selection.apply(points.map(entityOf), 'replace');
    const [{ x, y }] = points;
    const { canvas } = this;
    const view = this.sketch.getView();
    const drawing = canvas.getBoundingClientRect();
    const free = freePart(drawing, this.points.window());
    const middle: [number, number] = [(free.left + free.right) / 2 - drawing.left, (free.top + free.bottom) / 2 - drawing.top];
    const at = cssAt(view, canvas, [x, y]);
    const inSight = Math.abs(at[0] - middle[0]) <= ((free.right - free.left) / 2) * IN_SIGHT && Math.abs(at[1] - middle[1]) <= ((free.bottom - free.top) / 2) * IN_SIGHT;
    const readable = Math.max(MIN_PIXEL, pointLabelHeight(this.stylesPage.scale()) / (READABLE_LABEL * devicePixelRatio));
    if (inSight && view.pixel <= readable) return;
    const centred = { ...view, x, y, pixel: Math.min(view.pixel, readable) };
    const there = worldAt(centred, canvas, middle);
    this.setView({ ...centred, x: 2 * x - there[0], y: 2 * y - there[1] });
  }

  /** Gives a survey point to the running tool, where that asks for one. */
  private givePoint(point: PointRow): void {
    const { tool } = this;
    if (tool instanceof CommandSession) tool.givePoint([point.x, point.y], entityOf(point), point.height);
    else tool?.give([point.x, point.y]);
    this.updateMeasure();
  }

  /**
   * A typed `#123` (surveying PRD D6): the survey point with that number answers the prompt, or is shown when no command runs.
   * The worker may read the drawing's points first, so the prompt can be another one by then: the answer is not for that one.
   */
  private async typedPoint(number: string): Promise<void> {
    const { tool } = this;
    const prompt = tool instanceof CommandSession ? tool.request : null;
    const owner = this.activeOwner();
    const found = (await this.points.find(number)).filter((point) => point.owner === owner);
    if (this.tool !== tool || this.activeOwner() !== owner || (tool instanceof CommandSession && tool.request !== prompt)) return;
    const [point] = found;
    if (point === undefined) {
      this.log(this.clipText('pointNotFound', number));
      return;
    }
    const places = found.some(({ x, y }) => Math.hypot(x - point.x, y - point.y) > SAME_PLACE);
    if (places) this.log(this.clipText('pointNumberTwice', found.length, number));
    if (tool === undefined) this.showPoints(found);
    else if (!places) this.givePoint(point);
  }

  /** Where the user works, for the layers: each has its own current one (command UI PRD D32). */
  readonly layerSpace = computed<LayerSpace>(() => (!this.isDesign() ? 'drawing' : this.inPaper() ? 'sheet' : 'board'));
  /** The layers as the list shows them: on a board its own copper, counted from its top (multi-board PRD D5). */
  readonly layersHere = computed<readonly LayerState[]>(() => {
    if (this.layerSpace() !== 'board') return this.layers();
    const board = this.boards.active()?.id;
    return layersOfBoard(this.layers(), this.pcbBoard()?.boards.find(({ id }) => id === board)?.layers ?? null);
  });
  /** The layer new shapes go on (D32), which the user chooses in the layer list. */
  private readonly currentLayer = new CurrentLayer(this.layersHere, this.layerSpace);
  /** The layer the list marks: the running tool's own when it needs another than the current one (D34). */
  readonly toolLayer = computed(() => {
    const [current, copper] = [this.currentLayer.state(), this.promptCopper()];
    if (this.layerSpace() !== 'board') return current;
    return (copper === null ? null : this.layerOfCopper(copper)) ?? layerOfTool(this.drafting(), this.layersHere(), current);
  });
  /** The copper layer the running command works on (D40): ROUTE's, which its vias change. */
  private readonly promptCopper = signal<number | null>(null);
  private layerOfCopper(copper: number): LayerState | null {
    return this.layersHere().find((layer) => copperOf(layer, this.copperCount()) === copper) ?? null;
  }
  /** The other layers are drawn towards the background (D33), on a board. */
  readonly dimOtherLayers = signal(false);
  /** The layers as they are drawn. */
  private readonly drawnLayers = computed<readonly LayerState[]>(() => {
    const bright = this.toolLayer()?.name ?? null;
    if (!this.dimOtherLayers() || this.layerSpace() !== 'board' || bright === null) return this.layers();
    return dimmedLayers(this.layers(), bright, BACKGROUND.dark.map((value) => value * 255) as [number, number, number]);
  });
  private readonly layerUpload = effect(() => {
    this.renderer?.setLayers(this.drawnLayers());
    this.schedule();
  });
  /** Whether the board in view is seen from below (docs/mercator_pcb_quality_PRD.md Q-D24). */
  readonly boardBelow = computed(() => this.activeSketch().below());

  /**
   * Turns a board's pane over, as the made board is turned over like a page (Q-D24): its left and right change places, so what is on its bottom
   * reads as it will. The layer new shapes go on follows to the side now seen, unless a command is working on one.
   */
  turnBoard(below: boolean, sketch = this.sketch): void {
    if (!this.pcbDesign || !sketch.model || sketch.below() === below) return;
    sketch.below.set(below);
    const current = this.currentLayer.state();
    const layer = sketch !== this.sketch || this.tool !== undefined || current === null ? null : layerOfSide(this.layersHere(), current, below);
    if (layer !== null) this.setCurrentLayer(layer.name);
    this.log(this.lang.t(below ? 'app.messagePcbSeenBelow' : 'app.messagePcbSeenAbove'));
    this.schedule(sketch);
  }

  /** The Board window, the layers and the hints are about the board in view: another one has another state. */
  private readonly boardState = effect(() => {
    const board = this.boards.active()?.id;
    if (board !== undefined) untracked(() => void this.refreshBoard());
  });
  /** A board's fills lie over each other with the current layer's on top (followups PRD D20), so another layer asks for them again. */
  private readonly layerFills = effect(() => {
    if (this.layerSpace() === 'board' && this.currentLayer.state() !== null) untracked(() => this.refreshBoardView());
  });

  /** Makes a layer the one new shapes go on, from the layer list. */
  chooseLayer(name: string): void {
    this.setCurrentLayer(name);
    const state = this.currentLayer.state();
    // D40: a route goes on on the copper layer chosen, through a via.
    const copper = state === null ? null : copperOf(state, this.copperCount());
    if (copper !== null && this.tool instanceof CommandSession && this.tool.chooseCopper(copper)) return;
    this.log(`${this.lang.t('app.layerCurrent')} ${state === null ? name : this.layerText(state)}`);
  }

  /** A layer's plain name in the user's language, or its own. */
  private layerText(layer: LayerState): string {
    const title = layerTitle(layer, this.copperCount());
    return title === null ? layer.name : this.lang.t(title.key).replace('{n}', String(title.n ?? ''));
  }

  private readonly copperCount = computed(() => this.layersHere().filter((layer) => layer.pcb?.role === PcbLayerRole.Copper).length);

  private setCurrentLayer(name: string): void {
    this.currentLayer.choose(name);
    this.refreshSelectionData();
  }

  /**
   * A drawing made with New has no content yet (the worker said `empty`): imports the new-drawing template into it at
   * `version`, through the same import as Upload, and opens it again. Our documents start bare; the template brings the
   * standard tables and objects (`libs/mercator/cad/templates`). A refusal shows as the drawing's error; it does not
   * loop, because an import that went through leaves the drawing with content.
   */
  private async startNewDrawing(version: number, kind: DrawingKind): Promise<void> {
    try {
      // PCB PRD §5.4 L6: a symbol and a footprint start from a template of their own (mm, the kind's layers, the part's data).
      if (isPartKind(kind) || kind === 'PcbDesign') {
        // §5.5 C2: a design starts from its own too: its layers, and "Sheet 1" with a frame and a title block in the user's language.
        const template = kind === 'PcbDesign' ? await pcbDesignTemplate((key) => this.lang.t(key)) : await pcbPartTemplate(kind);
        await this.imports.import(this.key(), version, template);
        this.reopenDrawing();
        return;
      }
      const response = await fetch('/templates/new-drawing.dxf');
      if (!response.ok) throw new Error(`The new-drawing template answered ${response.status}.`);
      await this.imports.import(this.key(), version, await response.blob());
      this.reopenDrawing();
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
      this.state.set('failed');
    }
  }

  /**
   * Starts an export (§5.43). Where the browser has `showSaveFilePicker` the file is chosen here, in the click's
   * gesture, and the worker writes into it as it goes; elsewhere the worker answers with the file and the page
   * downloads it.
   */
  protected async startExport(options: ExportOptions): Promise<void> {
    this.exportError.set(null);
    const base = (this.name() || 'drawing').replace(/\.(dwg|dxf)$/i, '').replace(/[\\/:*?"<>|]/g, '_');
    this.exportName = base + EXPORT_EXTENSIONS[options.format];
    let handle: FileSystemFileHandle | null = null;
    const picker = (window as unknown as { showSaveFilePicker?: (o: unknown) => Promise<FileSystemFileHandle> }).showSaveFilePicker;
    if (picker !== undefined) {
      try {
        handle = await picker.call(window, { suggestedName: this.exportName });
      } catch (error) {
        // Closing the picker is a cancel, not a failure.
        if (error instanceof DOMException && error.name === 'AbortError') return;
        throw error;
      }
    }
    this.exportProgress.set({ done: 0, total: 0 });
    this.send({ type: 'export', options, handle });
  }

  protected cancelExport(): void {
    this.send({ type: 'exportCancel' });
  }

  /**
   * "Didn't open right?" (PRD §5.28): the report dialog, for a drawing that opened but looks wrong or did not open. The
   * server keeps no original file, so the dialog asks for it again.
   */
  protected async reportFile(): Promise<void> {
    try {
      await openReportDialog(this.fileTasks, this.uploadSessions, this.lang, this.error() || null);
      this.notifications.add(this.lang.t('app.reportSent'), NotificationKind.Success);
    } catch (error) {
      if (!(error instanceof SparkFileTaskCancelled)) throw error;
    }
  }
  /** The cursor's coordinates, or null while it is off the canvas. */
  readonly coordinates = signal<CursorCoordinates | null>(null, {
    // A frame redraws without the cursor moving: the same numbers change nothing.
    equal: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  /** NGI's grid (D20): loaded on first use, from the app's `/grids/`. Its credit is on /licenses (§5.54). */
  readonly grid = signal<'none' | 'loading' | 'loaded' | 'failed'>('none');
  /** The cursor over the canvas for the readout, in CSS pixels. */
  private coordinateCss: [number, number] | null = null;
  private coordinateHandle = 0;
  readonly metrics: ViewerMetrics = {
    openedMs: null,
    open: null,
    firstCompleteMs: null,
    batches: [],
    rasters: { loaded: 0, cached: 0, ms: [], uploadMs: [] },
    failures: [],
    uploadMs: [],
    snaps: { cells: 0, ms: [] },
    edits: [],
  };
  /** The armed tool, a measuring one or a drafting command (§5.34), and the snaps of the cells it picks among (§5.24). */
  private tool?: MeasureTool | CommandSession;
  private readonly snaps: SnapCellSet = new PictureSnapCellSet((world, radius) => this.pictures.linesNear(world, radius));
  /**
   * Annotation PRD D17, D26: the pictures and PDF underlays of the drawing, found among its files and drawn under the shapes
   * (`pictures/picture-layer.ts`). `pictures.placementsOf(owner)` is what a view of one layout's block draws: a sheet's viewport that
   * shows model space asks for model space's owner, a sheet's own pictures for its paper block's.
   */
  protected readonly pictures = new PictureLayer(
    {
      drawingKey: () => this.key(),
      layerMode: (index) => this.layers()[index]?.mode,
      layerName: (index) => this.layers()[index]?.name,
      repaint: () => this.schedule(),
      forget: (id) => this.renderer?.forgetImage(id),
    },
    inject(DrawingFilesService),
  );
  /** The image manager's counts cover the whole drawing: its cells are read for pictures when it opens. */
  private readonly scanPicturesOnOpen = effect(() => {
    if (this.dialog() === 'imageManager') untracked(() => this.send({ type: 'scanPictures' }));
  });
  /** What the image manager lists, made when the form opens. */
  protected readonly pictureUses = computed(() => (this.dialog() === 'imageManager' ? this.pictures.uses() : { images: [], pdfUses: {} }));
  /** A notice of a missing file links the file it gets to the shapes: the same change a command makes. */
  protected readonly layersOfPdf = (handles: readonly string[]) => this.pictures.layersOf(handles);
  protected readonly modifyPicture = (name: string, entities: readonly SelectedEntity[], change: Modification): void => this.modify(name, entities, change);
  /** The cells the last frame drew as vectors in the measured layout, by their number in the worker's list. */
  private measuredCells: number[] = [];
  /** Moves with each change of the selection: the outlines below are kept while it, the snaps and the view stay. */
  private selectionRevision = 0;
  /** The selection's outlines as last drawn, and what they were drawn from (styles PRD S7). */
  private selectionOutlines: { key: string; hidden: unknown; selected: string[]; selectedDots: [number, number][] } | null = null;
  /** What the selection layer was last drawn from; null while it is empty. */
  private selectionLayerDrawn: { key: string; hidden: unknown } | null = null;
  /** The cursor over the canvas, in CSS pixels: its point in the drawing follows the view. */
  private hoverCss: [number, number] | null = null;
  /** Where a held finger aims, in CSS pixels, while it does (§5.29): the loupe shows what is under it. */
  private aimCss: [number, number] | null = null;
  /** The loupe's top left in CSS pixels while a finger aims, or null. */
  protected readonly loupe = signal<{ left: number; top: number } | null>(null);
  // Not `#loupe`: a template reference hides the component's `loupe` signal in the template.
  private readonly loupeCanvas = viewChild<ElementRef<HTMLCanvasElement>>('loupeCanvas');
  private measureKeys?: (e: KeyboardEvent) => void;
  private measureHandle = 0;
  /** The page's time on what the worker sent, since `takeBusyMs` last read it: between frames, it lengthens one. */
  private busyMs = 0;
  /** Failed batches since the last that arrived, apart from the refusals for too many requests. */
  private failuresInARow = 0;
  private throttledInARow = 0;
  private gpuTimer: GpuTimer | null = null;
  /** The cells that arrived and wait for their frame's upload budget (§5.19). */
  private readonly uploads = new UploadQueue<{ cell: number; tiles: Tile[] }>();
  private readonly queuedCells = new Set<number>();
  /** Whether the last frame drew everything its view needs. */
  complete = false;

  /**
   * What there is one of, whichever sketch is active (D85, D87): the renderer's canvas, the overlays, the command strip
   * and the notes. It stands in the active sketch's pane, and moves with it.
   */
  private readonly layer = viewChild.required<ElementRef<HTMLElement>>('layer');
  private readonly stage = viewChild.required<ElementRef<HTMLCanvasElement>>('stage');
  /** A large selection's outlines (styles PRD S7), over the drawing and under the overlay. */
  private readonly selectionLayer = viewChild.required<ElementRef<HTMLCanvasElement>>('selectionLayer');
  private worker?: Worker;
  private renderer?: Renderer;
  /** Annotation PRD D9 (M5): model space for a sheet's white paper, kept as a light copy beside the dark one. */
  private readonly light = new LightModel(
    () => this.renderer ?? null,
    (request) => this.send(request),
  );
  /** The views of a sheet by hand: select, move, resize, turn, scale, lock, and work inside one (annotation PRD D9, D10). */
  protected readonly sheetViews = new SheetViews({
    isActive: (sketch) => sketch === this.sketch,
    idle: () => this.tool === undefined && this.drafting() === null && !this.windowArmed(),
    canEdit: () => this.editSession.editing,
    send: (request) => this.send(request),
    schedule: (sketch) => this.schedule(sketch),
    modify: (entities, change) => this.modify('viewChange', entities, change),
    say: (key) => this.log(this.lang.t(key)),
  });
  /** A run of the design's circuit (docs/mercator_simulation_PRD.md): this tab's own, whichever of its windows are open. */
  readonly simulation = new SimulationDesk({
    annotation: this.annotation,
    drawing: () => this.key() ?? null,
    editing: () => this.editSession.editing,
    say: (key, ...values) => this.log(this.clipText(key, ...values)),
    modify: (name, entities, change) => this.modify(name, entities, change),
    connect: (hear, lost) => {
      const worker = new Worker(new URL('./simulation/simulation.worker', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<SimulationResponse>) => hear(data);
      worker.onerror = lost;
      return { send: (message: SimulationRequest) => worker.postMessage(message), end: () => worker.terminate() };
    },
    drawn: () => this.simulationSheets.drawAll(),
  });
  protected readonly simulationSheets = new SimulationSheets({
    desk: this.simulation,
    idle: (sketch) => sketch === this.sketch && this.tool === undefined && this.drafting() === null && !this.windowArmed(),
    text: (key) => this.lang.t(key),
    language: () => this.lang.language(),
  });
  private circuitTimer: ReturnType<typeof setTimeout> | undefined;
  /** The circuit is read again a moment after the edits stop (simulation PRD D14): a run goes on with it, or ends. */
  private circuitSoon(): void {
    clearTimeout(this.circuitTimer);
    if (!this.pcbDesign) return;
    this.circuitTimer = setTimeout(() => {
      // A drawing closed or opened again meanwhile: the next edit asks again.
      if (!this.gone) this.simulation.edited().catch(() => undefined);
    }, CIRCUIT_AFTER);
  }

  /** SIMULATE: its window shows, and the circuit runs. */
  startSimulation(): void {
    this.simulationRequested.emit();
    if (!this.simulation.active()) void this.simulation.run().catch(() => this.log(this.lang.t('app.simFailed')));
  }

  /** The instruments among what is selected; their windows open. */
  private openInstruments(): void {
    const instruments = this.simulation.instruments().filter(({ handle }) => this.selection.handles.has(handle));
    if (instruments.length === 0) this.log(this.lang.t('app.simSelectInstrument'));
    for (const { handle } of instruments) this.instrumentRequested.emit(handle);
  }

  private readonly instrumentTaps = new InstrumentTaps();

  /** The instrument under a finger, with no command running. It is found by its place, so also in a tab that only looks (simulation PRD D36). */
  private instrumentUnder(world: Vec2): string | null {
    if (this.tool !== undefined || !this.pcbDesign) return null;
    return instrumentAt(this.simulation.instruments(), this.sketch.layout?.owner ?? '', world, this.measureContext().radius)?.handle ?? null;
  }

  /** A finger's second tap on an instrument opens its window. */
  private instrumentTapped(world: Vec2): boolean {
    if (this.lastPointerType !== 'touch') return false;
    const handle = this.instrumentUnder(world);
    if (!this.instrumentTaps.second(handle, performance.now())) return false;
    this.instrumentRequested.emit(handle!);
    return true;
  }

  /** A finger held on an instrument opens its window while the circuit runs, and wherever its menu, which has the window too, can't open. */
  private instrumentHeld({ css, world }: PickedPoint): boolean {
    const handle = this.instrumentUnder(world);
    if (handle === null) return false;
    if (!this.simulation.active() && this.shapeMenuHeld(css)) return true;
    this.instrumentRequested.emit(handle);
    return true;
  }

  /** A place in the circuit that a line of the Simulation window is about, marked as a check's is. */
  showCircuitPlace({ owner, x, y }: { readonly owner: string; readonly x: number; readonly y: number }): void {
    this.showLayout(owner);
    this.showAt([x, y]);
    this.pcbOverlay.shown.set({ owner, x, y });
    this.placePcbOverlays();
  }

  /** What a line of the Simulation window offers (simulation PRD D5, D18, D22). */
  simulationAct({ action, problem }: { readonly action: ProblemAction; readonly problem: CircuitProblem }): void {
    switch (action) {
      case 'ground':
        this.runCommand('pcbPower');
        return;
      case 'connector':
        this.partsRequested.emit();
        this.log(this.lang.t('app.simPlaceConnector'));
        return;
      case 'panel': {
        const instrument = this.simulation.instruments()[problem.instrument];
        if (instrument !== undefined) this.instrumentRequested.emit(instrument.handle);
        return;
      }
      case 'leaveOut':
        this.simulation.leaveOut(problem.part);
        return;
      case 'model': {
        const place = this.simulation.sheet()?.parts.find(({ id }) => id === problem.part)?.places[0];
        if (place === undefined) return;
        this.showLayout(place.owner);
        this.selection.apply([{ handle: place.handle, cell: null }], 'replace');
        this.updateMeasure();
        this.runCommand('pcbSimulation');
      }
    }
  }
  /** Which history changed last: one Ctrl+Z undoes the latest change, a drawing edit or an image zone's (#850 D10, M4). */
  private readonly historyLedger = new HistoryLedger();
  /** The page frames on Model: a frame per sheet view and image zone, moved, scaled and turned by hand (#850 D10, M4). */
  protected readonly frames = new PageFrames({
    store: this.imageSetup,
    layouts: () => this.layouts(),
    modelSketch: () => this.model,
    isActive: (sketch) => sketch === this.sketch,
    idle: () => this.tool === undefined && this.drafting() === null && !this.windowArmed(),
    canEdit: () => this.editSession.editing,
    send: (request) => this.send(request),
    redraw: () => this.schedule(this.model),
    say: (key) => this.log(this.lang.t(key)),
  });
  /** The tiles whose letters are too large for the atlas, as last asked for, and the question's number (annotation PRD D2). */
  private twinKeys = '';
  private twinSeq = 0;
  private twinTimer: ReturnType<typeof setTimeout> | undefined;
  /** Whether the viewer is gone: the panes go after it. */
  private gone = false;
  private atlas?: AtlasMirror;
  private frameHandle = 0;
  private cancelWindow?: () => void;
  private wanted = '';
  private started = 0;
  private readonly completeWaiters: (() => void)[] = [];
  /** A point symbol is 0.25rem on screen (D16, Q24): in device pixels, at this page's root font size. */
  private readonly pointSize = pointSizeInPixels(parseFloat(getComputedStyle(document.documentElement).fontSize) || 16, devicePixelRatio);
  /** How far past its box a cell draws here: one-pixel lines and the point symbols. */
  private readonly margin = rasterMargin({ pointSize: this.pointSize });

  constructor() {
    const destroyRef = inject(DestroyRef);
    // #850 D10 (M4): the frames toggle is the browser's, like the other aids.
    this.frames.setVisible(this.aids().frames);
    // A change of the image zones or exports, from the frames or the export dialog, is the latest step for the one Ctrl+Z.
    this.imageSetup.onChange(() => this.historyLedger.record('zone'));
    // What the cameras' pictures were made from is let go with the dialog.
    effect(() => {
      if (!this.plotOpen()) untracked(() => this.studio.close());
    });
    destroyRef.onDestroy(() => this.studio.close());
    // How lines show their weights, the user's choice (styles PRD D55): a change on the Display page redraws at once.
    effect(() => {
      const display = this.displayPreferences.lineWeights();
      untracked(() => {
        if (this.renderer === undefined) return;
        this.renderer.setLineWeights(display);
        this.schedule();
      });
    });
    // The length or angle unit changed (line tools PRD D24), here or in another tab: every shown number is made again.
    effect(() => {
      this.lengthScale();
      this.angleUnit();
      untracked(() => {
        this.updateMeasure();
        this.updateCoordinates();
      });
    });
    effect(() => {
      if (this.stylesPage.patternOptions().length === 0 || untracked(this.builtInPatterns) !== null) return;
      void this.spark.getLookupReference('MercatorFillPattern').then(
        (lookup) => this.builtInPatterns.set(lookup.values.filter((v) => v.isActive).map((v) => ({ key: v.key, label: v.values }))),
        () => undefined,
      );
    });
    destroyRef.onDestroy(() => this.commandFlash.dispose());
    // The header's search box (docs/mercator_command_ui_PRD.md D15) opens the palette of the editor's drawing.
    const finder = inject(ToolFinderService);
    effect((onCleanup) => {
      if (this.barsOutside() && this.state() === 'ready') onCleanup(finder.provide({ open: () => this.paletteOpen.set(true), key: this.paletteKey }));
    });
    // PCB PRD §5.8 J5: once the tab holds the lease on the open drawing, each link whose source changed meanwhile is updated.
    let linksLeased = false;
    let linksRead = false;
    effect(() => {
      const lease = this.editSession.lease();
      const opened = this.layouts().length > 0;
      // One tab does it, with several at work on a design: the one that has the schematic.
      const leased = this.editSession.leads() && opened;
      if (leased && !linksLeased) untracked(() => void this.linksLeased());
      // Without the lease nothing is updated, but the links are read once: they say which drawings belong together (command UI PRD D56).
      else if (opened && !leased && lease !== 'pending' && !linksRead) untracked(() => void this.links.refresh());
      linksLeased = leased;
      linksRead ||= opened && lease !== 'pending';
    });
    destroyRef.onDestroy(() => this.links.stop());
    destroyRef.onDestroy(() => {
      clearTimeout(this.circuitTimer);
      this.simulation.reset();
    });
    // Command UI PRD D56: the design's enclosures, or the enclosure's designs, as the links and the user's drawings say.
    effect(() => {
      const [links, known] = [this.links.rows(), this.links.sources()];
      this.styles.kind();
      if (known.size > 0) untracked(() => this.enclosures.found({ links, known }));
    });
    effect(() => {
      const designs = this.enclosures.designs();
      if (designs.length > 0) untracked(() => this.showCase3dAsked());
    });
    effect(() => {
      const sets = this.enclosures.tileSets();
      untracked(() => this.showEnclosures(sets));
    });
    destroyRef.onDestroy(() => this.enclosures.stop());
    destroyRef.onDestroy(() => this.stylesPage.detach());
    this.selection.changed = () => this.selectionChanged();
    // The browser's own copy, cut and paste events (D29); a rebound key calls the methods below directly.
    destroyRef.onDestroy(
      this.clipboard.attach({
        copy: (cut, id) => this.clipboardCopy(cut, id),
        paste: () => this.clipboardPaste('offset'),
        foreign: () => this.log(this.lang.t(keyOf('message', 'clipOther'))),
      }),
    );
    this.applyGroupSelection();
    // The system the commands see follows the active one (D37).
    effect(() => {
      const active = this.ucs.active();
      untracked(() => {
        if (this.tool instanceof CommandSession) this.tool.ucs = active;
        this.schedule();
      });
    });
    // Plan view (D9): the view turns to the active system, once per request.
    effect(() => {
      const request = this.ucs.planRequest();
      if (request === null) return;
      untracked(() => {
        const sketch = this.sketch;
        const { rotation: _, ...view } = sketch.getView();
        sketch.place(request.angle === 0 ? view : { ...view, rotation: request.angle });
        this.schedule(sketch);
      });
    });
    // The shape menu's client custom actions (§5.55, D75), for this caller: asked again after a sign-in or sign-out.
    effect(() => {
      this.authState?.();
      untracked(() => void this.loadShapeMenuActions());
    });
    // The panel opened (§5.38): it asks for the rows of what is selected.
    effect(() => {
      if (this.propertiesOpen()) untracked(() => this.refreshSelectionData());
    });
    // A snapshot was restored (§5.44): every tab of the drawing opens it again. The live channel and the dialog both say so.
    effect(() => {
      if (this.editSession.restored() > 0) untracked(() => this.reopenDrawing());
    });
    // The parts that tabs edit apart, and the ones on screen here (multi-board PRD §8.2).
    effect(() => {
      const [parts, inView, open] = [this.parts(), this.partInView(), this.openSketches()];
      const visible = this.layouts().filter(({ owner }) => open.has(owner)).map((layout) => this.partOf(layout));
      untracked(() => {
        this.editSession.partsAre(parts);
        this.editSession.show(inView, visible);
      });
    });
    // The lease changed (§5.36): a frame asks for the snaps a tab that edits selects from, or lets them go (§5.37).
    effect(() => {
      this.editSession.lease();
      untracked(() => this.schedule());
    });
    afterNextRender(() => {
      this.started = performance.now();
      const worker = startViewWorker();
      this.worker = worker;
      worker.addEventListener('message', ({ data }: MessageEvent<ViewResponse>) => this.receive(data));
      // A worker that could not load, or threw where nothing caught it: the drawing fails to open, not waits for ever.
      worker.addEventListener('error', (e) => {
        console.error('The drawing worker failed:', e.message);
        if (this.state() !== 'opening') return;
        this.error.set(e.message);
        this.state.set('failed');
      });
      // Styles PRD D46: the starter has no stored records; it is converted from its DXF and served to the worker from OPFS.
      const key = this.key();
      const local: Promise<string | undefined> = isStarterKey(key) ? this.starters.prepareLocal() : Promise.resolve(undefined);
      void local
        .then((local) => this.send({ type: 'open', key, cache: this.cache(), local }))
        .catch((error: unknown) => {
          this.error.set(error instanceof Error ? error.message : String(error));
          this.state.set('failed');
        });
      // In the capture phase, so the dispatcher decides before the command line's steer sees a key (§4.2).
      const editKeys = (e: KeyboardEvent): void => this.editKey(e);
      document.addEventListener('keydown', editKeys, true);
      // Leaving with edits not saved asks first (§5.36); a hidden page saves at once.
      // PCB PRD §5.5 C9: so does leaving a design with a component changed and not saved to the library.
      const unload = (e: BeforeUnloadEvent): void => {
        const saved = this.editSession.save() === 'saved';
        if (!saved || this.pcbLibrary.unsaved()) e.preventDefault();
      };
      const hidden = (): void => {
        if (document.visibilityState === 'hidden') {
          this.editSession.saveNow();
          void this.imageSetup.flush();
        }
        // #811 D7: a style drawing edited in another tab meanwhile; its line styles and patterns join the lists.
        else this.stylesPage.shown();
      };
      addEventListener('beforeunload', unload);
      document.addEventListener('visibilitychange', hidden);
      destroyRef.onDestroy(() => {
        removeEventListener('beforeunload', unload);
        document.removeEventListener('visibilitychange', hidden);
        this.editSession.stop();
        void this.imageSetup.flush();
        // The window's and the tool's keys are on the document; then the gestures they gave back.
        document.removeEventListener('keydown', editKeys, true);
        this.cancelWindow?.();
        this.endMeasure();
        this.gone = true;
        for (const sketch of this.sketches()) sketch.detachGestures?.();
        cancelAnimationFrame(this.frameHandle);
        cancelAnimationFrame(this.coordinateHandle);
        worker.terminate();
        this.space()?.close();
        this.renderer?.dispose();
        this.layer().nativeElement.remove();
      });
    });
  }

  /** The active sketch (§5.56): the commands, the selection, the overlays and the readouts are its. */
  private get sketch(): SketchView {
    return this.activeSketch();
  }

  /** The active sketch's canvas; one of no size for the moment its pane is still to come. */
  private get canvas(): HTMLCanvasElement {
    return this.sketch.elements?.canvas ?? this.noCanvas;
  }
  private readonly noCanvas = document.createElement('canvas');

  /** The active sketch's view; null until the drawing has opened. */
  getView(): View | null {
    return this.renderer === undefined ? null : this.sketch.getView();
  }

  /** A view the user chose (a gesture, a zoom, a named view): the opening fit stops following the pane's size. */
  setView(view: View): void {
    this.sketch.setView(view);
    this.schedule(this.sketch);
  }

  /** Zooms about the canvas's centre (§5.50): a factor above 1 shows more of the drawing, below 1 less. */
  zoomBy(factor: number): void {
    const view = this.getView();
    if (view) this.setView({ ...view, pixel: Math.min(MAX_PIXEL, Math.max(MIN_PIXEL, view.pixel * factor)) });
  }

  /** Shows the whole of the active sketch's layout. */
  zoomExtents(): void {
    this.fitSketch(this.sketch, this.sketch.extent());
  }

  /** Shows the whole of a sketch's layout; one whose pane has no size yet does so once it has. */
  private fitSketch(sketch: SketchView, extent = sketch.sheet === null && !sketch.fitsDrawn ? sketch.tiled?.index.extent : sketch.extent()): void {
    if (!sketch.isShown()) {
      sketch.fitting = true;
      return;
    }
    const { width, height } = sketch.elements.canvas;
    const whole = extent ?? (sketch.model ? EMPTY_VIEW[this.styles.kind()] : undefined);
    const box = whole && sketch.model && this.pcbDesign ? atLeast(whole, LEAST_BOARD) : whole;
    if (box) sketch.place(fitView(box, width, height, sketch.getView().rotation ?? 0));
    this.schedule(sketch);
  }

  /** A layout's button (§5.54) or its item in "Side by side" (§5.56, D81): the page that docks the sketches shows it. */
  protected askLayout(owner: unknown, beside: boolean): void {
    if (typeof owner !== 'string') return;
    if (this.barsOutside()) this.layoutAsked.emit({ owner, beside });
    else this.openLayout(owner);
  }

  /**
   * A layout shown and made active for the app's own reasons: the plot check's "Show", and a command that goes to model space
   * and comes back. The dock shows it in the active pane, as its button does; `activate` alone made a sketch active that no
   * pane showed (annotation PRD D36). Unlike the button, the running command goes on (`enterLayout`). The dock answers at once,
   * so the layout is the active one when this returns.
   */
  private showLayout(owner: string): void {
    if (owner === this.activeOwner()) return;
    if (this.barsOutside()) this.layoutAsked.emit({ owner, beside: false, keepTool: true });
    else this.enterLayout(owner);
  }

  /** The sheet that was active last, by its owner: where a command of the schematic goes from the board. */
  private lastSheet: string | null = null;

  /** Goes to the space of a design a command belongs to (command UI PRD D6): the board, or the sheet open last, else the first. */
  private showPcbSpace(space: PcbSpace): void {
    if ((space === 'sheet') === this.inPaper()) return;
    const layouts = this.layouts();
    const target = space === 'board' ? (this.boards.active() ?? layouts.find(({ model }) => model)) : (layouts.find(({ owner }) => owner === this.lastSheet) ?? layouts.find(({ model }) => !model));
    if (target !== undefined) this.showLayout(target.owner);
  }

  /** The projects that list this drawing (multi-board PRD D30): their names stand before its own. */
  protected readonly projects = signal<DrawingPlace['projects']>([]);

  private async findProjects(): Promise<void> {
    const key = this.key();
    // A starter lives in this browser only.
    const place = this.editable() && !isStarterKey(key) ? await placeOf(this.http, key).catch(() => null) : null;
    if (key === this.key()) this.projects.set(place?.projects ?? []);
  }

  /** The boards this drawing was made for and does not show yet. */
  private boardsWaiting: Extract<ViewResponse, { type: 'opened' }>['boardsWaiting'] = null;

  /** The tab took the edit lease: the links catch up, the board a design sent along is shown, and its connectors follow their cut-outs. */
  private async linksLeased(): Promise<void> {
    if (this.newBoardAsked) this.runCommand('pcbNewBoard');
    this.newBoardAsked = false;
    await this.links.updateWaiting();
    this.enclosures.leased();
    // D56: opened from a design's Enclosure tab, which says so in the page's history. Once: a board the user takes out again stays out.
    const { boardOf, boards, ...state } = (history.state ?? {}) as { boardOf?: unknown; boards?: unknown };
    // Multi-board PRD D29: or made with a project, for its boards.
    const waiting = this.boardsWaiting;
    this.boardsWaiting = null;
    if (this.pcbDesign || (typeof boardOf !== 'string' && waiting === null)) return;
    if (typeof boardOf === 'string') history.replaceState(state, '');
    const [design, shown] = typeof boardOf === 'string' ? [boardOf, Array.isArray(boards) ? boards.filter((id) => typeof id === 'number') : []] : [waiting!.design, waiting!.boards];
    if (!(await this.links.showBoards(design, shown))) return;
    this.sketch.fitsDrawn = true;
    this.zoomExtents();
  }

  /** The design's Enclosure tab while it has none (D56): the drawings are read again, for one may have been made elsewhere, and the offer comes when there is none. */
  protected async askEnclosure(): Promise<void> {
    await this.links.refresh();
    const [first] = enclosuresOf(this.key(), { links: this.links.rows(), known: this.links.sources() });
    if (first !== undefined) return this.openEnclosure(first.key);
    this.enclosureFailed.set(null);
    this.enclosureAsk.set(true);
  }

  protected async makeEnclosure(): Promise<void> {
    if (this.enclosureBusy()) return;
    this.enclosureBusy.set(true);
    this.enclosureFailed.set(null);
    try {
      const name = this.lang.t('app.enclosureName').replace('{0}', this.name());
      const { key } = await this.newDrawings.makeEnclosure(name, { id: linkIdOf(this.key()), boards: this.enclosureState().boards });
      this.openEnclosure(key);
    } catch (error) {
      this.enclosureFailed.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.enclosureBusy.set(false);
    }
  }

  protected chooseEnclosure(): void {
    this.enclosureAsk.set(false);
    this.links.pickEnclosure();
  }

  /** What an enclosure is opened with: this design, and the boards of the implementation in view, for it to show when it shows none (D56, multi-board PRD D21). */
  protected readonly enclosureState = computed(() => ({ boardOf: this.key(), boards: this.boards.beside().map(({ id }) => id) }));

  /** The design's enclosure is opened, and shows its boards (D56). */
  private openEnclosure(key: string): void {
    this.enclosureAsk.set(false);
    void this.router.navigate(['/d', linkIdOf(key)], { queryParamsHandling: 'preserve', state: this.enclosureState() });
  }

  /** One of the designs this enclosure holds, opened on a view of its own (multi-board PRD F2). */
  protected openDesign(design: LinkSourceRow, view: unknown): void {
    if (typeof view !== 'string') return;
    void this.router.navigate(['/d', design.id], { queryParams: { view }, queryParamsHandling: 'merge' });
  }

  /**
   * A design opened on one of its views, from its enclosure's tabs (D56) and from its project (multi-board PRD D26, D29): a sheet, the board, or the board in
   * 3D; `board-3`, the board with that id; `new-board` and `new-board-2`, the form of a new board, in the implementation with that id.
   */
  openDesignView(view: string): void {
    // An enclosure has one view beside its drawing: in 3D, once it is known which boards stand in it.
    this.case3dAsked = !this.pcbDesign && view === '3d';
    this.showCase3dAsked();
    if (!this.pcbDesign) return;
    const [, named, id] = /^(board|new-board)-(\d+)$/.exec(view) ?? [];
    const isNew = view === 'new-board' || named === 'new-board';
    const board = id === undefined ? null : isNew ? this.boards.all().find(({ implementation }) => implementation === Number(id)) : this.boards.byId(Number(id));
    if (board !== null && board !== undefined) this.showLayout(board.owner);
    else this.showPcbSpace(view === 'sheet' ? 'sheet' : 'board');
    if (view === '3d') this.runCommand(PCB_BOARD3D);
    if (!isNew) return;
    if (this.editSession.leads()) this.runCommand('pcbNewBoard');
    else this.newBoardAsked = true;
  }
  /** The form of a new board opens once this tab may edit the design. */
  private newBoardAsked = false;
  /** The 3D window that belongs to this drawing. */
  private open3d(): void {
    (this.pcbDesign ? this.board3dRequested : this.enclosures.designs().length > 0 ? this.case3dRequested : this.drawing3dRequested).emit();
  }
  private case3dAsked = false;
  private showCase3dAsked(): void {
    if (!this.case3dAsked || this.enclosures.designs().length === 0) return;
    this.case3dAsked = false;
    this.case3dRequested.emit();
  }

  /** D58: the enclosures' lines to the renderer, which lays them under the pours and the copper. */
  private showEnclosures(sets: readonly EnclosureLines[]): void {
    const renderer = this.renderer;
    if (renderer === undefined) return;
    for (const { key } of this.enclosureSets) if (!sets.some((set) => set.key === key && set.tiles.length > 0)) renderer.deleteTileSet(key);
    const drawn = sets.filter(({ tiles }) => tiles.length > 0);
    for (const { key, tiles } of drawn) renderer.setTileSet(key, tiles);
    this.enclosureSets = drawn;
    this.schedule();
  }
  private enclosureSets: readonly EnclosureLines[] = [];

  /** The hint's "From the enclosure" (D56): OUTLINE with its Drawing option, which takes that drawing without asking. */
  protected outlineFromEnclosure(): void {
    const [enclosure] = this.enclosures.drawings();
    if (enclosure !== undefined) this.links.takeOutlineFrom(enclosure.key);
    this.outlineFromDrawing();
  }

  /** The hint's "From a drawing…" (D7): OUTLINE with its Drawing option, as typed. */
  protected outlineFromDrawing(): void {
    this.runCommand('pcbOutline');
    this.submitCommand('D');
  }

  /** The loose ends of the board's outline (D37), which the hint counts. */
  protected readonly looseEnds = computed(() => this.pcbOverlay.viewOf(this.activeOwner())?.openEnds.length ?? 0);

  /** The outline hint's "Show me" (command UI PRD D37): the board goes to a loose end of the outline, and to the next one at the next press. */
  protected showOpenEnd(): void {
    const ends = this.pcbOverlay.viewOf(this.activeOwner())?.openEnds ?? [];
    if (ends.length === 0) return;
    this.shownEnd = (this.shownEnd + 1) % ends.length;
    this.showAt([...ends[this.shownEnd]]);
    this.placePcbOverlays();
  }

  /**
   * Makes a layout's sketch the active one (§5.23, §5.56), by its owner. The one left keeps its view, and one shown for
   * the first time shows its extents.
   */
  openLayout(owner: unknown): void {
    const index = this.layouts().findIndex((layout) => layout.owner === owner);
    if (!this.renderer || index < 0 || index === this.activeLayout()) return;
    // A tool measures the layout it was armed in: model space, or a paper space (§5.24).
    this.endMeasure();
    this.activate(index);
  }

  /** A layout's sketch made the active one while the running command goes on: the app's own trips (`showLayout`). */
  enterLayout(owner: string): void {
    const index = this.layouts().findIndex((layout) => layout.owner === owner);
    if (!this.renderer || index < 0 || index === this.activeLayout()) return;
    this.activate(index);
  }

  /**
   * The worker's layout tabs changed (annotation PRD D9): a sheet was made, renamed, moved or deleted, by a command, an undo or a redo.
   * A tab that stays keeps its sketch and its view; a new one starts empty, and when the active one is gone the model tab opens.
   */
  private applyLayouts(tabs: readonly LayoutTab[]): void {
    const was = this.layouts();
    const active = was[this.activeLayout()]?.owner ?? null;
    const sketchOf = new Map(was.map((layout, i) => [layout.owner, this.sketches()[i]]));
    const layouts = tabs.map((tab): OpenedLayout => {
      const own = was.find((layout) => layout.owner === tab.owner);
      return own === undefined ? { ...tab, firstCell: 0, cells: [], rasters: [], views: [] } : { ...own, ...tab };
    });
    const sketches = layouts.map((layout) => {
      const kept = sketchOf.get(layout.owner);
      const sketch = kept ?? this.sketchFor(layout, sketchOf.size === 0);
      // What is in a layout made here was all drawn since the drawing was opened.
      if (kept === undefined && sketchOf.size > 0) sketch.fitsDrawn = true;
      sketch.layout = layout;
      return sketch;
    });
    for (const [owner, sketch] of sketchOf) if (!layouts.some((layout) => layout.owner === owner) && sketch !== this.model) sketch.release();
    const index = layouts.findIndex((layout) => layout.owner === active);
    this.layouts.set(layouts);
    this.sketches.set(sketches);
    const made = this.boardAwaited ? layouts.find(({ board }) => board !== null && !was.some((layout) => layout.board?.id === board.id)) : undefined;
    if (made !== undefined) {
      this.boardAwaited = false;
      queueMicrotask(() => this.showLayout(made.owner));
    }
    if (index >= 0) this.activeLayout.set(index);
    else {
      // The sheet or the board that was open is gone: another board of the design, else the model tab, as a first opening has it.
      this.endMeasure();
      this.selection.clear();
      // What stands in its place among the layouts now is not what the user was looking at.
      this.activeLayout.set(-1);
      const next = this.boards.active()?.owner;
      this.activeLayout.set(Math.max(0, layouts.findIndex((layout) => layout.owner === next)));
      this.complete = false;
      this.sized(this.sketch);
      this.updateCoordinates();
      this.schedule();
    }
  }

  /** The active sketch changes: the selection, the cursor and a window half drawn were the other one's. */
  private activate(index: number): void {
    // The text written in place is the other sketch's: leaving its field commits it there.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && this.layer().nativeElement.contains(focused)) focused.blur();
    this.cancelWindow?.();
    this.selection.cancelLasso();
    this.selection.clear();
    this.acquisition.clear();
    this.clearTapPreview();
    this.hoverCss = null;
    this.coordinateCss = null;
    this.aimCss = null;
    this.loupe.set(null);
    this.snapMenu.set(null);
    this.commentTip.set(null);
    clearTimeout(this.commentTipTimer);
    const left = this.sketch;
    this.activeLayout.set(index);
    if (this.inPaper()) this.lastSheet = this.activeOwner();
    this.boards.entered(this.activeOwner());
    // Nothing of it is drawn yet: `whenComplete` waits for it.
    this.complete = false;
    if (!left.visible) left.release();
    this.sized(this.sketch);
    this.updateCoordinates();
    this.scheduleMeasure();
    // The one left needs a copy now, and the one entered no longer.
    this.schedule();
  }

  /**
   * A press in a sketch's pane (§5.56, D83, D84): it becomes the active one, and a tool that was given nothing yet goes
   * along. A tool that holds points of its own sketch stays there, and the press only pans. The middle button always does.
   */
  private pressed(sketch: SketchView, button: number): void {
    const index = this.sketches().indexOf(sketch);
    if (index === this.activeLayout() || button === 1) return;
    if (this.tool?.given === true || BOUND_COMMANDS.has(this.drafting() ?? '')) {
      this.log(this.lang.t(keyOf('message', 'sketchCommand')).replace('{0}', this.sketchName(this.sketch)));
      return;
    }
    this.activate(index);
  }

  /** A sketch's name, as its button has it. */
  private sketchName(sketch: SketchView): string {
    return sketch.layout === null ? this.modelName() : this.layoutName(sketch.layout);
  }

  /** What its pane's drawing is called: "Drawing", and a paper layout's with its name. */
  protected sketchLabel(sketch: SketchView): string {
    return sketch.kind === 'model' ? this.lang.t('app.drawing') : `${this.lang.t('app.drawing')}: ${this.sketchName(sketch)}`;
  }

  /** A sketch's pane took a size, or has none any more: it was closed, or went behind another tab. */
  private sized(sketch: SketchView): void {
    if (this.gone) return;
    if (sketch.measure(devicePixelRatio)) {
      if (this.renderer) sketch.open(this.renderer);
      if (sketch.fitting) this.fitSketch(sketch);
      // A board that comes on screen beside another has its own unrouted lines and fills (multi-board PRD D2).
      if (sketch.layout?.board != null && this.pcbOverlay.viewOf(sketch.layout.owner) === null) this.refreshBoardView();
    } else if (sketch !== this.sketch) sketch.release();
    this.schedule(sketch);
  }

  /** A sketch's pane is on the page (D87): its gestures and its pointer, until what this answers is called. */
  private paneShown(sketch: SketchView, elements: SketchElements): () => void {
    const { host, canvas } = elements;
    const active = () => sketch === this.sketch;
    const stop = new AbortController();
    const { signal } = stop;
    const observer = new ResizeObserver(() => this.sized(sketch));
    observer.observe(canvas);
    // Annotation PRD D9 (M5): a sheet's views take the presses that are theirs, before the listeners below see them.
    // #850 D10 (M4): on Model, the page frames take the presses that are theirs the same way.
    const detachSheet = sketch.kind === 'model' ? this.frames.attach(sketch, elements) : sketch.kind === 'sheet' ? this.sheetViews.attach(sketch, elements) : () => undefined;
    // Simulation PRD D11, D13: a press on a wire measures it while the circuit runs, and one on a switch throws it.
    const detachSimulation = sketch.kind === 'sheet' ? this.simulationSheets.attach(sketch, elements) : () => undefined;
    // In the capture phase, before the gestures ask what the press does.
    host.addEventListener(
      'pointerdown',
      (e) => {
        this.lastPointerType = e.pointerType;
        this.focusAtPress = document.activeElement;
        // A check's mark (followups PRD D19) stays until the next click on a pane.
        if (this.pcbOverlay.shown() !== null) this.pcbOverlay.shown.set(null);
        if (e.target !== canvas || this.state() !== 'ready') return;
        sketch.fitting = false;
        this.pressed(sketch, e.button);
      },
      { capture: true, signal },
    );
    // A right click: the one-off snap menu with Shift during a prompt (§5.39), the shape's menu on a shape (§5.54). On
    // the pane, in the capture phase, so the menu's own listener on the canvas only sees what it should open for.
    host.addEventListener('contextmenu', (e) => this.shapeMenuGate(sketch, e), { capture: true, signal });
    host.addEventListener('keydown', (e) => this.shapeMenuKey(sketch, e), { capture: true, signal });
    // While a tool measures, a double click is two picks. Otherwise the keymap's gestures decide (§4.4, D28); the
    // selection before the first click is kept to put back.
    canvas.addEventListener(
      'mousedown',
      (e) => {
        if (!active()) return;
        if (e.detail === 1) this.selectionBefore = this.selection.entities();
        if (this.tapGaveFocus()) e.preventDefault();
      },
      { signal },
    );
    canvas.addEventListener(
      'dblclick',
      (e) => {
        if (active() && !this.probeText(e)) this.gestureClick(e);
      },
      { signal },
    );
    // The coordinate readout follows the cursor (§5.25), over the active sketch (§5.56, D89).
    canvas.addEventListener(
      'pointermove',
      (e) => {
        if (!active()) return;
        const rect = canvas.getBoundingClientRect();
        this.coordinateCss = [e.clientX - rect.left, e.clientY - rect.top];
        this.scheduleCoordinates();
        this.scheduleCommentTip(e);
        this.followPad(e);
      },
      { signal },
    );
    canvas.addEventListener(
      'pointerleave',
      () => {
        if (!active()) return;
        this.commentTip.set(null);
        this.coordinateCss = null;
        this.followPad(null);
        this.scheduleCoordinates();
      },
      { signal },
    );
    if (this.renderer) this.attachGestures(sketch, elements);
    this.sized(sketch);
    return () => {
      stop.abort();
      detachSheet?.();
      detachSimulation();
      observer.disconnect();
      if (this.gone) return;
      if (active()) this.cancelWindow?.();
      // A pane made again meanwhile has its own.
      if (sketch.elements !== null) return;
      sketch.detachGestures?.();
      sketch.detachGestures = undefined;
      this.sized(sketch);
    };
  }

  /**
   * Adds a drawing tool's entities to the open layout as one command (D12, §5.33): the worker draws them into the
   * layout's edit layer, over its cells and rasters, until the page is closed (saving is M4).
   */
  draw(name: string, drafts: readonly Draft[], links: readonly SnappedPlace[] = [], corners: readonly PlacedCorner[] = []): void {
    const layout = this.sketch.layout;
    if (!layout || drafts.length === 0) return;
    // A command still running when the lease went draws nothing (§5.36).
    if (!this.editSession.editing) {
      this.log(this.elsewhereText());
      return;
    }
    this.send({
      type: 'draw',
      owner: layout.owner,
      name,
      drafts: [...drafts],
      links: [...links],
      ...(corners.length === 0 ? {} : { corners: [...corners] }),
      current: this.currentStyleChanges(),
      pointLabels: this.pointLabelNames(),
    });
  }

  /**
   * Styles PRD D7, D33: a plane PLANE made, as one command: the worker makes the associative hatch of the boundary in the
   * current fill style, at the drawing's scale (D29).
   */
  private plane(name: string, draft: PlaneDraft): void {
    const layout = this.sketch.layout;
    if (!layout) return;
    if (!this.editSession.editing) {
      this.log(this.elsewhereText());
      return;
    }
    const current = this.currentStyleChanges();
    const fill = planeFillOf(current);
    // Styles PRD D34: a style drawing's pattern the drawing doesn't keep yet goes in the same command.
    const change = { kind: 'properties', changes: [{ key: 'pattern', value: fill.pattern }] };
    const styles = this.stylesPage.usesOf(change);
    this.send({ type: 'plane', owner: layout.owner, name, draft, fill, printScale: this.printScaleHere(), current, ...(styles === undefined ? {} : { styles }) });
  }

  /**
   * Styles PRD D34: the panel's Pattern list, the built-in patterns and then the style drawings'. Undefined while there
   * are none of the latter, or the built-in ones are not fetched yet: the form then lists the lookup's alone. It follows
   * the style library, so a pattern read after the drawing opened joins the list (#811 D7).
   */
  protected readonly planePatterns = computed<readonly PatternOption[] | undefined>(() => {
    const library = this.stylesPage.patternOptions();
    const builtIn = this.builtInPatterns();
    if (library.length === 0 || builtIn === null) return undefined;
    return [...builtIn, ...library.map((option) => ({ key: option.key, label: { en: option.label, fr: option.label, nl: option.label } }))];
  });

  /** What the layers of the survey points' labels are called when the drawing has none yet (surveying PRD D7). */
  private readonly pointLabelNames = (): PointLabelNames => pointLabelNames((key) => this.lang.t(key));

  /** Whether the points drawn now have numbers (surveying PRD D1): in model space, and not in a style drawing. */
  private readonly surveyPoints = (): boolean => !this.styles.isStyleDrawing() && this.sketch.layout?.model === true;

  /** The user's current style (#761 §4.4), which new shapes take and the panel shows with nothing selected; none yet: undefined. */
  private currentStyleChanges(): PropertyChange[] | undefined {
    const layer = this.currentLayer.change();
    if (layer === null) return this.currentStyle === null ? undefined : [...this.currentStyle.changes];
    return [...(this.currentStyle?.changes.filter((change) => change.key !== 'layer') ?? []), layer];
  }

  /**
   * A modify command's change to entities of the open layout, as one command (§5.37): the worker takes their records
   * from their cells or the edit layer, and draws again what it changed.
   */
  modify(name: string, entities: readonly SelectedEntity[], asked: Modification): void {
    if (isOrganiseChange(asked)) {
      this.organise(name, entities, asked);
      return;
    }
    const board = this.boards.active();
    const change = asked.kind === 'pcb' && asked.board === undefined && board !== null ? { ...asked, board: board.id } : asked;
    const layout = this.sketch.layout;
    // DETACHALL with nothing selected and STRIPREMOVE name no entity: the worker looks through every cell (D11).
    const wholeDrawing = change.kind === 'stripRemove' || (change.kind === 'node' && change.op.op === 'detachAll' && change.op.drawing === true);
    // Styles PRD D27: Insert symbol and Hotspot name no entity either: they add one.
    // Annotation PRD M2, M6: a new INSERT or ATTDEF adds one too, and text styles, ATTSYNC and the fields name no shape.
    const adds = (change.kind === 'symbol' && (change.op.op === 'insert' || change.op.op === 'mark')) || (change.kind === 'block' && change.op.op === 'insert') || (change.kind === 'attribute' && change.op.op === 'define');
    const withoutShapes = adds || addsWithoutShapes(change) || sheetChangeWithoutShapes(change);
    if (!layout || (entities.length === 0 && !wholeDrawing && !withoutShapes)) return;
    if (!this.editSession.editing) {
      this.log(this.elsewhereText());
      return;
    }
    // Styles PRD D21, D25: the linetypes and the library items the change needs go in the same command.
    const styles = this.stylesPage.usesOf(change);
    // A shape the change adds takes the user's current style, its layer first (#761 §4.4), as a drawn one does.
    const current = adds ? this.currentStyleChanges() : undefined;
    // D17 (M7): while the Animate mode is on, the edit becomes a key of the open clip at the current time.
    const animate = this.animation.animateEdit();
    // docs/mercator_pcb_quality_PRD.md Q-D21e: the sizes a board is drawn with from now on are the next board's too.
    if (change.kind === 'pcb') this.pcbMaker.remember(change.op);
    this.send({ type: 'modify', owner: layout.owner, name, entities: [...entities], change, ...(styles === undefined ? {} : { styles }), ...(current === undefined ? {} : { current }), pointLabels: this.pointLabelNames(), ...(animate === undefined ? {} : { animate }) });
  }

  /**
   * The shape clipboard's copy or cut of the selection (D29, D30). Copy needs no lease; cut does. Returns how many shapes
   * go, 0 with none. `id` is the copy's, from the browser's own event when it started one (its marker names it).
   */
  clipboardCopy(cut: boolean, id: string = crypto.randomUUID(), base?: Vec2): number {
    const layout = this.sketch.layout;
    const entities = this.selection.entities();
    if (!layout || entities.length === 0) return 0;
    if (cut && !this.editSession.editing) {
      this.log(this.elsewhereText());
      return 0;
    }
    // Select All takes what is drawn as vectors, not the whole drawing (D34).
    if (this.selectedAll === entities.length && this.partlyDrawn()) this.log(this.lang.t(keyOf('message', 'clipSelectAll')));
    this.send({ type: 'copyShapes', seq: ++this.clipSeq, id, name: cut ? 'cut' : 'copy', entities, cut, ...(base === undefined ? {} : { base: [base[0], base[1]] as [number, number] }) });
    return entities.length;
  }

  /** Library update PRD D17: how many of the drawing's symbols and styles changed in the user's libraries, in words. */
  protected readonly libraryNotice = computed(() => {
    const count = this.toolState().editing ? this.stylesPage.updates.notice() : 0;
    if (count === 0) return null;
    return count === 1 ? this.lang.t('app.libraryChangedOne') : fillText(this.lang.t('app.libraryChanged'), count);
  });

  /** Survey upload PRD D11: how many marked points the drawing had at its opening, in words; null for none, and for a tab that can't change points. */
  protected readonly doubtNotice = computed(() => {
    const count = this.toolState().editing ? this.points.doubtNotice() : 0;
    if (count === 0) return null;
    return count === 1 ? this.lang.t('app.pointsDoubtNoticeOne') : fillText(this.lang.t('app.pointsDoubtNotice'), count);
  });

  /** The notice's "Show": the points window, with the marked points alone. */
  protected showDoubtful(): void {
    this.points.showDoubtful();
    this.pointsRequested.emit();
  }

  /** Whether the open layout has cells the view does not draw as vectors. */
  private partlyDrawn(): boolean {
    const { layout, tiled } = this.sketch;
    return layout !== null && layout.cells.some((_, local) => tiled?.hasCell(local) !== true);
  }

  /**
   * The shape clipboard's paste (D10, D30): at the source's own coordinates in `original` mode, or at a point; by default
   * moved a step only when this drawing is the one the shapes came from, one step more each time.
   */
  clipboardPaste(mode: ClipboardPasteMode | 'offset' = 'offset'): void {
    const layout = this.sketch.layout;
    if (!layout || !this.pasteReady()) return;
    const offset = mode === 'offset' ? this.clipboard.nextOffset(this.key(), this.sketch.getView().pixel * devicePixelRatio, this.onSchematicSheet()) : ([0, 0] as [number, number]);
    const seq = ++this.clipSeq;
    void this.pictureFilesOfClipboard().then((files) => this.send({ type: 'pasteShapes', seq, owner: layout.owner, name: 'paste', mode, offset, ...(files === null ? {} : { files }) }));
  }

  /** The files of the copied pictures in this drawing: copied from the drawing they came from when this is another one (null: nothing to say). */
  private async pictureFilesOfClipboard(): Promise<Record<string, string> | null> {
    const stored = await readClipboard();
    if (stored?.pictures === undefined || stored.pictures.length === 0) return null;
    const { files, failed } = await copyFilesForPaste(this.drawingFiles, this.key(), stored.source.drawingKey, stored.pictures.map((p) => p.file.id));
    if (failed.length > 0) this.log(this.lang.t(keyOf('message', 'pictureNotPasted')));
    return Object.fromEntries([...files].map(([from, to]) => [from, to.id]));
  }

  /** Whether this tab can paste: it edits the drawing, and the clipboard holds something. The command line says why not. */
  private pasteReady(): boolean {
    if (!this.editSession.editing) this.log(this.elsewhereText());
    else if (this.clipboard.available() === null) this.log(this.lang.t(keyOf('message', 'clipEmpty')));
    else return true;
    return false;
  }

  /** A paste at a point: the shapes hang on the cursor by their base point until the click puts them down (D31). */
  private pasteFollowing(id: string, shape: PasteShape, ucs: Ucs, then: (point: Vec2) => void): void {
    const layout = this.sketch.layout;
    if (layout === null || !this.pasteReady()) return;
    this.fitting.follow(layout.owner, shape, ucs);
    this.startDrafting(id, async (io) => {
      const point = await io.point({ prompt: 'pasteAt', preview: (cursor) => this.fitting.outlinesAt(cursor) });
      if (isPoint(point)) then(point);
    });
  }

  /** Paste special (surveying PRD D31, #759): the window, which asks the worker what the clipboard holds. */
  private openPasteSpecial(): void {
    if (this.sketch.layout === null || !this.pasteReady()) return;
    this.fitting.askClipboard();
    this.pasteSpecialOpen.set(true);
  }

  /** A paste by a plan: the changes, and then the place: a matrix, or the point the shapes' base point goes to. */
  private sendSpecial(shape: PasteShape, ucs: Ucs, name: string, place: Similarity = IDENTITY, point?: Vec2): void {
    const layout = this.sketch.layout;
    if (layout === null) return;
    const plan = planOf(shape, ucs, place);
    this.send({ type: 'pasteSpecial', seq: ++this.clipSeq, owner: layout.owner, name, plan: point === undefined ? plan : { ...plan, at: { point, shape, ucs } } });
  }

  /**
   * The window's answer: the changes and where the shapes go. At a point, the window closes and the shapes follow the cursor by
   * their base point, as the changes leave it (the copy's own, else the corner of its extents), until the click.
   */
  protected pasteSpecialAnswered(answer: PasteSpecialAnswer | null): void {
    this.pasteSpecialOpen.set(false);
    if (answer === null) return;
    const ucs = this.ucs.active();
    const { shape } = answer;
    if (answer.where.kind === 'own') this.sendSpecial(shape, ucs, 'pasteSpecial');
    else if (answer.where.kind === 'numbers') this.sendSpecial(shape, ucs, 'pasteSpecial', answer.where.matrix);
    else this.pasteFollowing('pasteSpecial', shape, ucs, (point) => this.sendSpecial(shape, ucs, 'pasteSpecial', IDENTITY, point));
  }

  /** DUPLICATE: the selection copied and pasted in one command, a step aside, the clipboard left alone (D10). */
  duplicateSelection(): void {
    const layout = this.sketch.layout;
    const entities = this.selection.entities();
    if (!layout || entities.length === 0) return;
    if (!this.editSession.editing) {
      this.log(this.elsewhereText());
      return;
    }
    const one = pasteOffset(this.sketch.getView().pixel * devicePixelRatio);
    const step = this.onSchematicSheet() ? gridStep(one) : one;
    this.send({ type: 'duplicateShapes', seq: ++this.clipSeq, owner: layout.owner, name: 'duplicate', entities, offset: [step, step] });
  }

  /** Logs a message's key with its values after colons, which fill `{0}`, `{1}` in the text. */
  private logMessage(message: string): void {
    const [key, ...values] = message.split(':');
    this.log(this.pcbBoards.withNames(this.clipText(key, ...values)));
  }

  /** The text of a message: its `{0}`, `{1}` filled in. */
  private clipText(key: string, ...values: (string | number)[]): string {
    return values.reduce<string>((text, value, i) => text.replace(`{${i}}`, String(value)), this.lang.t(keyOf('message', key)));
  }

  /**
   * "Pins on grid" (PCB PRD §5.4 L6, D10): the symbol's pins whose free end is off the 50 mil grid, one line each, so a wire can join
   * them. The worker reads the pins, as the drawing is only partly in memory.
   */
  private async checkPinsOnGrid(): Promise<void> {
    const owner = this.activeOwner();
    if (owner === null) return;
    const { total, off } = await this.annotation.ask({ kind: 'pcbPins', owner });
    if (off.length === 0) {
      this.log(this.clipText(total === 0 ? 'pcbNoPins' : 'pcbPinsOnGrid', total));
      return;
    }
    this.log(this.clipText('pcbPinsOffGrid', off.length, total));
    for (const pin of off) this.log(this.clipText('pcbPinOffGrid', pin.number, pin.name, Math.round(pin.x * 1000) / 1000, Math.round(pin.y * 1000) / 1000));
  }

  /**
   * ERC (PCB PRD §5.5 C7, D13) and DRC (§5.6) on request: the worker checks every sheet of the design and every board; the Checks window lists what
   * it found. The summary names the check the user ran (`drc`): DRC's said "Electrical check" until P5's hand check.
   */
  async runErc(drc = false): Promise<void> {
    const markers = await this.check(null);
    const errors = markers.filter((marker) => marker.excluded === null && marker.severity === 'error').length;
    const warnings = markers.filter((marker) => marker.excluded === null && marker.severity === 'warning').length;
    const clean = drc ? 'pcbDrcClean' : 'pcbErcClean';
    const found = drc ? 'pcbDrcFound' : 'pcbErcFound';
    this.log(this.clipText(errors + warnings === 0 ? clean : found, errors, warnings));
  }

  /**
   * The checks follow the changes (owner, multi-board PRD D50; PCB PRD D13 changed): an edit asks for a check once the user has stopped for
   * `CHECK_DELAY`. An edit of a board's own space checks that board's DRC, any other edit every board's; the design's own checks run each time.
   */
  private checkSoon(touched: readonly string[] | 'all'): void {
    if (!this.checkable) return;
    const places = new Map(this.boards.all().map(({ owner, id }) => [owner, id]));
    const boards = touched === 'all' || touched.length === 0 || touched.some((owner) => !places.has(owner)) ? 'all' : touched.map((owner) => places.get(owner)!);
    this.checkDue = boards === 'all' || this.checkDue === 'all' ? 'all' : new Set([...(this.checkDue ?? []), ...boards]);
    if (this.checkTimer !== null) clearTimeout(this.checkTimer);
    this.checkTimer = setTimeout(() => {
      this.checkTimer = null;
      void this.checkDueNow();
    }, CHECK_DELAY);
  }

  private async checkDueNow(): Promise<void> {
    const due = this.checkDue;
    if (due === null || !this.checkable) return;
    this.checkDue = null;
    await this.check(due === 'all' ? null : [...due]);
  }

  /** One check, after the one that runs (§8.7); `boards` null checks every board. The answer replaces the markers of what it checked. */
  private check(boards: readonly number[] | null): Promise<readonly PcbMarker[]> {
    const run = this.checkRun.then(async () => {
      this.checksRunning.update((n) => n + 1);
      try {
        const checked = this.pcbEdits();
        const { markers, drc } = await this.annotation.ask(boards === null ? { kind: 'pcbErc' } : { kind: 'pcbErc', boards });
        const before = new Map((this.checks()?.boards ?? []).map(({ board, markers: found }) => [board, found]));
        this.checks.set({ design: markers, boards: drc.map(({ board, markers: found }) => ({ board, markers: found ?? before.get(board) ?? [] })) });
        this.pcbCheckedAt.set(checked);
        return this.pcbMarkers() ?? [];
      } finally {
        this.checksRunning.update((n) => n - 1);
      }
    });
    this.checkRun = run.catch(() => undefined);
    return run;
  }

  /** Followups PRD D23 (#898): the drawing's name is being edited in the toolbar; the text so far, or null while it is not. */
  readonly renaming = signal<string | null>(null);

  /** A click on the name, or the RENAMEDRAWING command: the name becomes a text box. A drawing that is not editable has none. */
  startRename(): void {
    if (!this.editable() || this.renaming() !== null) return;
    this.renaming.set(this.name());
    afterNextRender(
      () => {
        const box = this.renameBox()?.nativeElement;
        box?.focus();
        box?.select();
      },
      { injector: this.injector },
    );
  }

  private readonly renameBox = viewChild<ElementRef<HTMLInputElement>>('renameBox');

  cancelRename(): void {
    this.renaming.set(null);
  }

  /** Saves the new name through Spark, as the list page's Rename does; an empty or unchanged name saves nothing. */
  async commitRename(): Promise<void> {
    const text = this.renaming()?.trim() ?? '';
    this.renaming.set(null);
    if (text === '' || text === this.name()) return;
    try {
      const id = drawingIdOf(this.key());
      const po = await this.spark.get('Drawing', id);
      await this.spark.update('Drawing', id, withAttributeValues(po, { Name: text }));
      this.name.set(text);
    } catch (error) {
      this.log(describeSparkError(error, this.lang, this.lang.t('app.renameFailed')));
    }
  }

  /** A marker's "Show": its sheet, and its place on it. */
  showMarker(marker: PcbMarker): void {
    if (marker.owner === null) {
      this.log(this.lang.t('app.pcbChecksNowhere'));
      return;
    }
    this.showLayout(marker.owner);
    this.showAt([marker.x, marker.y]);
    // Followups PRD D19 (#881): its place is marked until the next click on a pane.
    this.pcbOverlay.shown.set({ owner: marker.owner, x: marker.x, y: marker.y });
    this.placePcbOverlays();
  }

  /** A marker excluded with a reason the design keeps, or taken back (C7): one undoable change; the list shows it at once. */
  excludeMarker({ marker, reason }: PcbExclusionAction): void {
    if (!this.editSession.editing) {
      this.log(this.elsewhereText());
      return;
    }
    this.modify('pcbExclude', [], { kind: 'pcb', op: { op: 'exclude', key: marker.key, reason, ofBoard: marker.board !== null }, ...(marker.board === null ? {} : { board: marker.board }) });
    const excluded = (markers: readonly PcbMarker[]) => markers.map((m) => (m.key === marker.key && m.board === marker.board ? { ...m, excluded: reason } : m));
    this.checks.update((checks) =>
      checks === null ? null : { design: excluded(checks.design), boards: checks.boards.map((board) => ({ ...board, markers: board.markers === null ? null : excluded(board.markers) })) },
    );
  }

  /** A repair of the Checks window (docs/mercator_pcb_quality_PRD.md Q-D18), one undoable step; then the check runs again. */
  repairMarker({ marker, repair }: PcbRepairAction): void {
    if (!this.editSession.editing) {
      this.log(this.elsewhereText());
      return;
    }
    if (marker.board === null) return;
    // The repair is an edit of the board: the check that follows it runs by itself (§8.7).
    this.modify('pcbRepair', [], { kind: 'pcb', board: marker.board, op: { op: 'repair', repair, handles: marker.handles } });
  }

  /** What a copy or a paste left out, as the strip names it (D32): "n of m shapes copied: Image 2, …". */
  private clipSkipped(done: number, skipped: readonly { typeName: string; n: number }[], key: 'clipCopiedSome' | 'clipPastedSome'): void {
    const left = skipped.reduce((sum, s) => sum + s.n, 0);
    this.log(this.clipText(key, done, done + left, skipped.map((s) => `${shapeName(this.lang, s.typeName)}: ${s.n}`).join(', ')));
  }

  /**
   * An organising command's change (§5.41): draw order and groups are commands the worker does and saves; hide and isolate
   * are a view state, which needs no lease. The cells the page holds go along: the ones drawn again, and where TEXTTOFRONT looks.
   */
  private organise(name: string, entities: readonly SelectedEntity[], change: OrganiseChange): void {
    const layout = this.sketch.layout;
    if (!layout) return;
    const viewState = change.kind === 'hide' || change.kind === 'isolate' || change.kind === 'unisolate';
    if (!viewState && !this.editSession.editing) {
      this.log(this.elsewhereText());
      return;
    }
    this.send({ type: 'organise', owner: layout.owner, name, entities: [...entities], change, cells: this.heldCells() });
  }

  /** The cells the views hold as vectors, by their number in the worker's list. */
  private heldCells(): number[] {
    const cells: number[] = [];
    for (const { layout, tiled } of this.sketches()) {
      if (layout === null || tiled === null) continue;
      for (let local = 0; local < layout.cells.length; local++) if (tiled.hasCell(local)) cells.push(layout.firstCell + local);
    }
    return cells;
  }

  /** The Navigate window's Select, Lasso and Pan (§5.53): a tool that runs ends, and the pointer's tool is armed. */
  protected choosePointer(tool: PointerTool): void {
    this.cancelWindow?.();
    if (this.tool !== undefined) this.endMeasure();
    this.selection.cancelLasso();
    const current = this.pointerTool();
    if (tool === 'pan' && current !== 'pan') this.pointerBeforePan = current;
    this.pointerTool.set(tool);
    this.scheduleMeasure();
  }

  /**
   * A palette's click (lasso PRD D12): Select, Lasso and Pan arm their tool, and a pressed one stays pressed; the key's
   * Pan toggles back (`runCommand`), a click never does. Any other tool runs as its command.
   */
  runTool(id: string): void {
    if (id === 'select' || id === 'lasso' || id === 'pan') {
      if (!this.toolState().editing && id !== 'pan') return;
      this.choosePointer(id);
      return;
    }
    this.runCommand(id);
  }

  /** The touch toggles (§5.53): Add or Remove on, or off again; one at a time. */
  protected toggleTouchSelect(mode: 'add' | 'remove'): void {
    this.touchSelect.update((on) => (on === mode ? null : mode));
  }

  /**
   * What a press does past its slop (§5.53). A finger's drag always pans: its rectangle is two taps. A mouse's draws a
   * window at a command's "Select objects" and with Select, where on a grip or a node it moves that instead. With Pan,
   * or another tool, it pans.
   */
  private pressKind(point: PickedPoint): PressKind {
    if (point.touch === true) return 'pan';
    const tool = this.tool;
    if (tool instanceof CommandSession) return tool.request?.kind === 'select' && tool.request.single !== true ? 'window' : 'pan';
    // A Lasso-armed press is Select's, a grip or a node grabbed first; the drag it makes is a lasso, which
    // `windowDrag` routes by the armed tool, so `PressKind` has no kind of its own (lasso PRD D3, D7).
    if (tool !== undefined || !this.selectingArmed()) return 'pan';
    const onGrip = this.gripAt(point.css, this.sketch.getView(), this.canvas) !== null;
    if (point.shift !== true && this.partToMove(point.css) !== null) return 'grab';
    return onGrip || this.nodeAt(point.css) !== null ? 'grab' : 'window';
  }

  /** The part of the board a press would move (command UI PRD D43): none on a grip of another shape, on a sheet, or without the right to edit. */
  private partToMove(css: readonly [number, number]): BoardPart | null {
    const view = this.pcbOverlay.viewOf(this.activeOwner());
    if (view === null || this.layerSpace() !== 'board' || !this.editSession.editing) return null;
    const grip = this.gripAt(css, this.sketch.getView(), this.canvas);
    if (grip !== null && !view.parts.some(({ handle }) => handle === grip.handle)) return null;
    return partAt(view.parts, worldAt(this.sketch.getView(), this.canvas, css));
  }

  /** Moves a part held at a place, with its tracks (D43): every selected part, when it is one of them. */
  private moveParts(handle: string, at: Vec2): void {
    const selected = this.selection.handles;
    const parts = this.pcbOverlay.viewOf(this.activeOwner())?.parts ?? [];
    this.dropped = null;
    this.startDrafting('pcbMove', movePartsCommand({ handles: selected.has(handle) ? parts.map((part) => part.handle).filter((other) => selected.has(other)) : [handle], at }));
  }

  /** Where a part was let go before its move had read the board (D43): the move takes it as soon as it asks. */
  private dropped: PickedPoint | null = null;

  /** A mouse's window (§5.53): drawn as it is dragged; on release, a command's prompt or the selection takes what it holds. */
  private windowDrag(from: PickedPoint, to: PickedPoint | null, done: boolean): void {
    if (this.lassoWanted()) {
      this.lassoDrag(from, to, done);
      return;
    }
    if (!done && to !== null) {
      this.dragFrom = from.world;
      this.hoverCss = to.css;
      this.scheduleMeasure();
      return;
    }
    this.dragFrom = null;
    if (to !== null) {
      const tool = this.tool;
      const context = this.measureContext();
      const view = this.sketch.getView();
      // A turned view makes the window a turned rectangle in the drawing: a polygon (S5), crossing when it runs right to left.
      const turned = isTurned(view);
      const polygon = turned ? windowPolygon(view, this.canvasMetrics(this.canvas), from.css, to.css) : null;
      const crossing = to.css[0] < from.css[0];
      if (tool instanceof CommandSession) {
        const mode = selectionModeOf(to, this.touchSelect(), 'add');
        if (polygon !== null) tool.lasso(polygon, crossing, context, mode === 'replace' ? 'add' : mode);
        else tool.drag(from.world, to.world, context, mode === 'replace' ? 'add' : mode);
      } else if (this.selectingArmed()) {
        if (polygon !== null) this.selection.lasso(polygon, crossing, context, selectionModeOf(to, this.touchSelect()));
        else this.selection.drag(from.world, to.world, context, selectionModeOf(to, this.touchSelect()));
      }
    }
    this.updateMeasure();
  }

  /**
   * Whether a mouse's drag draws a lasso (lasso PRD D7): at a command's "Select objects" when the remembered tool is
   * Lasso (`pointerArmed` is null while a command runs), and otherwise when Lasso is armed.
   */
  private lassoWanted(): boolean {
    return (this.tool instanceof CommandSession ? this.pointerTool() : this.pointerArmed()) === 'lasso';
  }

  /**
   * A mouse's lasso (lasso PRD D16, D6, D17): the path is kept in the drawing, a point when it lies 2 CSS px from the
   * last kept one; the first movement past the slop decides the direction. On release, a command's prompt or the
   * selection takes what the loop holds; a loop that encloses no area selects as a click on nothing does.
   */
  private lassoDrag(from: PickedPoint, to: PickedPoint | null, done: boolean): void {
    if (this.lassoCancelled) {
      if (done) {
        this.lassoCancelled = false;
        this.updateMeasure();
      }
      return;
    }
    if (!done && to !== null) {
      if (this.lassoPath === null) {
        this.lassoPath = [from.world];
        this.lassoLast = from.css;
        this.lassoCrossing = to.css[0] < from.css[0];
      }
      if (Math.hypot(to.css[0] - this.lassoLast[0], to.css[1] - this.lassoLast[1]) >= LASSO_STEP) {
        this.lassoPath.push(to.world);
        this.lassoLast = to.css;
      }
      this.hoverCss = to.css;
      this.scheduleMeasure();
      return;
    }
    const path = this.lassoPath;
    const crossing = this.lassoCrossing;
    this.lassoPath = null;
    if (to !== null && path !== null) {
      const loop = path[path.length - 1] === to.world ? path : [...path, to.world];
      const mode = selectionModeOf(to, this.touchSelect(), this.tool instanceof CommandSession ? 'add' : 'replace');
      const context = this.measureContext();
      const empty = lassoArea(loop) === 0;
      const tool = this.tool;
      if (tool instanceof CommandSession) {
        if (!empty) tool.lasso(loop, crossing, context, mode === 'replace' ? 'add' : mode);
      } else if (this.selectingArmed()) {
        if (!empty) this.selection.lasso(loop, crossing, context, mode);
        else if (mode === 'replace') this.selection.clear();
      }
    }
    this.updateMeasure();
  }

  /** Escape ends a lasso in progress (lasso PRD D17): a mouse's drag, or a finger's open polygon. True when one was. */
  private cancelLasso(): boolean {
    if (this.lassoPath === null) return this.cancelPolygon();
    this.lassoPath = null;
    this.lassoCancelled = true;
    this.updateMeasure();
    return true;
  }

  /** The cross, and Escape (lasso PRD D17, D19): drops a finger's open polygon. True when one was open. */
  protected cancelPolygon(): boolean {
    if (!this.selection.cancelLasso()) return false;
    this.updateMeasure();
    return true;
  }

  /**
   * The check (lasso PRD D19): closes a finger's polygon from three vertices, with the same call a tap on the first vertex
   * makes: at a prompt it adds, at Select it replaces, and the Add and Remove toggles apply as for the rectangle.
   */
  protected closePolygon(): void {
    const tool = this.tool;
    const context = this.measureContext();
    const mode = selectionModeOf({}, this.touchSelect(), tool instanceof CommandSession ? 'add' : 'replace');
    if (tool instanceof CommandSession) tool.closeLasso(context, mode === 'replace' ? 'add' : mode);
    else this.selection.closeLasso(context, mode);
    this.updateMeasure();
  }

  /**
   * Where the check and the cross stand (lasso PRD D19): side by side, their centre LASSO_GAP above the last vertex so the
   * finger does not hide them, and left of it in the right half of the canvas, right of it in the left. They are clamped
   * inside the canvas, and out of its right-hand LASSO_CLEAR_RIGHT px and bottom LASSO_CLEAR_BOTTOM px, where the command
   * line's Enter is (§5.53). Returned as the pair's top left corner.
   */
  private lassoControls(last: readonly [number, number], canvas: HTMLCanvasElement, closable: boolean): { x: number; y: number; closable: boolean } {
    const width = 2 * LASSO_BUTTON;
    const rightHalf = last[0] > canvas.clientWidth / 2;
    const x = rightHalf ? last[0] - LASSO_GAP - width : last[0] + LASSO_GAP;
    const y = last[1] - LASSO_GAP - LASSO_BUTTON;
    return {
      x: Math.max(8, Math.min(x, canvas.clientWidth - LASSO_CLEAR_RIGHT - width)),
      y: Math.max(8, Math.min(y, canvas.clientHeight - LASSO_CLEAR_BOTTOM - LASSO_BUTTON)),
      closable,
    };
  }

  /** The radius of a finger polygon's close target (lasso PRD D19): 24 CSS px, in drawing units. */
  private lassoCloseRadius(): number {
    return LASSO_CLOSE * devicePixelRatio * this.sketch.getView().pixel;
  }

  /**
   * A mouse's grab (§5.53): a grip or a node pressed and dragged. Its hot-grip move starts as the press leaves its slop,
   * the cursor drives its preview, and the release gives its point as a click would: with object snaps, and with Alt
   * the vertex alone. A cancelled grab ends the move.
   */
  private grabDrag(from: PickedPoint, to: PickedPoint | null, done: boolean): void {
    if (!this.grabbing) {
      if (done || to === null) return;
      this.grabbing = this.startGrab(from.css);
      if (!this.grabbing) return;
    }
    if (to === null) {
      this.grabbing = false;
      this.endMeasure();
      return;
    }
    this.hoverCss = to.css;
    if (!done) {
      this.scheduleMeasure();
      return;
    }
    this.grabbing = false;
    if (this.tool instanceof CommandSession && (this.tool.request === null || this.tool.request.kind === 'dialog')) {
      this.dropped = to;
      return;
    }
    this.pick(to.world, { alt: to.alt, drag: true });
  }

  /**
   * Starts moving what is under a point (§5.53): a selected entity's grip, as a click on it does (§5.38); or else a node,
   * through a hot grip of an entity it joins, so every shape through the node follows (`moveSharedNodes`, §5.42).
   * False when neither is there.
   */
  private startGrab(css: readonly [number, number]): boolean {
    this.hoverCss = [css[0], css[1]];
    const part = this.partToMove(css);
    if (part !== null) {
      this.moveParts(part.handle, worldAt(this.sketch.getView(), this.canvas, css));
      return true;
    }
    if (this.gripClick(false)) return true;
    const node = this.nodeAt(css);
    if (node === null) return false;
    const context = this.measureContext();
    const entity = context.snaps.pickEntity(node, context.radius, context.drawn, context.hidden, context.edits);
    if (entity === null) return false;
    // A corner has a height (docs/mercator_leftovers_PRD.md D30); a survey point keeps the one it was measured at.
    const heights = this.heightsAt(node);
    const height = heights.length === 1 && heights[0].number === undefined ? { height: heights[0].height } : {};
    this.startDrafting('grip', gripCommand([{ entity, at: node, ...height }], [entity]));
    return true;
  }

  /** The node under a point in CSS pixels (§5.53), among those the overlay drew; null when none is, or in free mode. */
  private nodeAt(css: readonly [number, number]): Vec2 | null {
    if (!this.linkMode()) return null;
    const view = this.sketch.getView();
    const canvas = this.canvas;
    let best: { node: Vec2; d: number } | null = null;
    for (const node of this.nodeDots) {
      const at = cssAt(view, canvas, node);
      const d = Math.max(Math.abs(at[0] - css[0]), Math.abs(at[1] - css[1]));
      if (d <= GRIP_HIT && (best === null || d < best.d)) best = { node, d };
    }
    return best?.node ?? null;
  }

  /** Group selection on or off (Ctrl+Shift+A): a pick takes the whole group of the member it picks (§5.41). */
  toggleGroupSelection(on?: boolean): void {
    this.groupSelection.set(on ?? !this.groupSelection());
    this.applyGroupSelection();
    this.log(this.lang.t(keyOf('message', this.groupSelection() ? 'groupSelectionOn' : 'groupSelectionOff')));
  }

  private applyGroupSelection(): void {
    this.selection.expand = this.groupSelection()
      ? (entity, context) => this.snaps.locate(selectionOfGroups(this.groups, entity.handle), context.drawn, context.edits)
      : null;
  }

  /** The entities' outlines from the snaps the page holds: what a transform's preview moves (§5.37, M5b). */
  private outlines(entities: readonly SelectedEntity[]): Draft[] {
    const context = this.measureContext();
    return primitiveDrafts(this.snaps.primitivesOf(new Set(entities.map((e) => e.handle)), context.drawn, context.edits, context.hidden));
  }

  /** The drawn curves that meet an entity's box, as kernel segments: what TRIM cuts at and EXTEND reaches (§5.37, M5c). */
  private edgesNear(entity: SelectedEntity): Segment[] {
    const context = this.measureContext();
    return this.snaps.edgesNear(entity.handle, context.drawn, context.snapHidden, context.edits);
  }

  /** The selection changed: the grips and the rows are asked for again when the entities are other ones (§5.38). */
  private selectionChanged(): void {
    this.selectionRevision++;
    this.hasSelection.set(this.selection.size > 0);
    this.scheduleMeasure();
    const key = [...this.selection.handles].sort().join(',');
    if (key === this.selectionKey) return;
    this.selectionKey = key;
    // Styles PRD D31: a selected symbol instance draws in the selection colour.
    this.stylesPage.selectionChanged();
    this.points.selectionChanged();
    void this.probeSelection();
    this.pendingHot = [];
    this.refreshSelectionData();
    this.prefetchForAnnotate();
  }

  /** Asks the worker for the grips and the properties of the selection as it stands now (§5.38). */
  private refreshSelectionData(): void {
    if (!this.worker) return;
    const entities = this.selection.entities();
    if (this.editSession.editing && entities.length > 0 && entities.length <= GRIP_OBJECT_LIMIT) {
      this.send({ type: 'grips', seq: ++this.gripSeq, entities });
    } else {
      // More than AutoCAD's limit, or nothing: no grips, and an answer on its way is no longer wanted.
      this.gripSeq++;
      if (this.grips.length > 0) {
        this.grips = [];
        this.scheduleMeasure();
      }
    }
    if (this.propertiesOpen()) this.send({ type: 'properties', seq: ++this.propertySeq, entities, current: this.currentStyleChanges() });
    this.refreshLinkMarks();
  }

  /**
   * Whether the overlay marks the linked vertices (§5.42), in a tab that edits: while a command runs or grips are shown,
   * and always in linked mode, where the nodes are what a drawing is built from (§5.53).
   */
  private linkMarksWanted(): boolean {
    return this.editSession.editing && (this.tool !== undefined || this.selection.size > 0 || this.linkMode());
  }

  /**
   * Asks the worker for the linked vertices the overlay marks, while they are wanted; otherwise the marks go. Asked
   * again when a command ends, an edit lands, the cells drawn as vectors change, or linked mode or the lease does.
   */
  private refreshLinkMarks(): void {
    const layout = this.sketch.layout;
    const wanted = this.worker !== undefined && layout !== null && this.linkMarksWanted();
    this.linkMarkKey = wanted ? this.measuredCells.join(',') : '';
    if (!wanted || layout === null) {
      this.linkMarkSeq++;
      if (this.linkMarks.length > 0) {
        this.linkMarks = [];
        this.scheduleMeasure();
      }
      return;
    }
    this.send({ type: 'linkMarks', seq: ++this.linkMarkSeq, owner: layout.owner, cells: [...this.measuredCells] });
  }

  /** Toggles the properties panel (Ctrl+1, §5.38). */
  toggleProperties(): void {
    this.propertiesOpen.update((open) => !open);
  }

  /**
   * A field of the panel committed: one command for the selection (§5.38), one undo step (#811 D5). The "all" form's
   * change goes to every selected shape; a kind's tab changes only that kind's shapes, and the Border the planes'
   * boundary entities, as the Style dialog's OK did (D2).
   */
  protected editProperty(edit: PanelEdit): void {
    const entities = this.selection.entities();
    if (entities.length === 0 || edit.changes.length === 0) return;
    if (edit.target === 'all') this.modify('properties', entities, { kind: 'properties', changes: [...edit.changes] });
    else this.modify('properties', entities, { kind: 'style', changes: { [edit.target]: edit.changes } });
  }

  /** A corner's height was typed in the panel's list (leftovers PRD D30): one command for the one selected polyline. */
  protected editCorner(edit: CornerEdit): void {
    const entities = this.selection.entities();
    if (entities.length !== 1) return;
    this.modify('properties', entities, { kind: 'corners', heights: [{ index: edit.index, height: edit.height }] });
  }

  /** The panel's Symbol button (styles PRD D28, #811 D4): the picker for the selected points. */
  protected chooseSymbolForPoints(): void {
    this.stylesPage.chooseForPoints(this.selection.entities());
  }

  /**
   * The shape under a point of the page (§5.54), as a click picks it (§5.37): among the cells drawn as vectors and the edit
   * layer, not on a hidden layer. Null over nothing, or before the snaps are in.
   */
  private shapeAt(clientX: number, clientY: number): SelectedEntity | null {
    if (!this.renderer || !this.snapsReady()) return null;
    const canvas = this.canvas;
    const rect = canvas.getBoundingClientRect();
    const world = worldAt(this.sketch.getView(), canvas, [clientX - rect.left, clientY - rect.top]);
    const context = this.measureContext();
    return context.snaps.pickEntity(world, context.radius, context.drawn, context.hidden, context.edits);
  }

  /**
   * Before the shape's menu sees a right click (§5.54), in the capture phase: Shift during a prompt keeps the one-off snap
   * menu (§5.39); during a command, in a tab that only looks, or over nothing, no menu opens and neither does the
   * browser's. On a shape the menu opens, and a shape not yet selected becomes the selection, as in a CAD program.
   */
  private shapeMenuGate(sketch: SketchView, e: MouseEvent): void {
    if (e.target !== sketch.elements?.canvas || this.menuDispatching) return;
    const tool = this.tool;
    const stop = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    // A press activates its sketch, unless a command that holds points stays in another (§5.56, D84).
    if (sketch !== this.sketch) {
      stop();
      return;
    }
    if (e.shiftKey && tool instanceof CommandSession && tool.request !== null) {
      stop();
      const rect = this.canvas.getBoundingClientRect();
      this.snapMenu.set({ x: e.clientX - rect.left, y: e.clientY - rect.top });
      return;
    }
    // A finger's hold is the gestures' (`held`), never the browser's long press; and Shift+F10 or the menu key opened the
    // menu already, at its keydown (`shapeMenuKey`).
    if (this.lastPointerType === 'touch' || performance.now() - this.menuKeyAt < 1000) {
      stop();
      return;
    }
    const shape = this.shapeMenuWanted() ? this.shapeAt(e.clientX, e.clientY) : null;
    if (shape === null) {
      stop();
      return;
    }
    this.menuOn(shape);
  }

  /** Whether a shape's menu may open (§5.54): in a tab that edits, with no command running. */
  private shapeMenuWanted(): boolean {
    return this.tool === undefined && this.editSession.editing;
  }

  /** The shape the menu opens on: Copy style copies it, and it becomes the selection unless it is in it already. */
  private menuOn(shape: SelectedEntity): void {
    this.menuEntity = shape;
    // Annotation PRD D4, D29: a dimension or a leader has its own entries; what the shape is, is asked of the worker as the menu opens.
    this.menuAnnotation.set(null);
    this.menuTyped.set(false);
    this.menuDesign.set([]);
    if (this.pcbDesign) {
      void this.annotation.ask({ kind: 'pcbAdvanced', ask: { q: 'pick', handle: shape.handle } }).then(({ answer }) => {
        if (this.menuEntity === shape) this.menuDesign.set(designMenu(answer as PcbPickFacts | null));
      });
    }
    void this.annotate.host.prefetch([shape.handle]).then(() => {
      this.menuAnnotation.set(this.menuEntity === shape ? this.annotate.host.annotationKind(shape.handle) : null);
      this.menuTyped.set(this.menuEntity === shape && this.annotate.host.hasTypedNumber(shape.handle));
    });
    if (!this.selection.handles.has(shape.handle)) {
      this.selection.apply([shape], 'replace');
      this.updateMeasure();
    }
  }

  /**
   * Shift+F10 or the menu key on the focused drawing (§5.54): the menu opens for the selection, at the drawing's bottom
   * centre, and Copy style copies its first shape. With nothing selected, or a command running, nothing opens.
   */
  private shapeMenuKey(sketch: SketchView, e: KeyboardEvent): void {
    if (e.target !== sketch.elements?.canvas) return;
    if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
    const first = this.selection.entities()[0];
    // The selection is the active sketch's (§5.56).
    if (sketch !== this.sketch || !this.shapeMenuWanted() || first === undefined) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    this.menuKeyAt = performance.now();
    this.menuEntity = first;
  }

  /**
   * A finger held still on a shape, with Select armed and no command running (§5.54): the shape's menu opens where the
   * finger is, through the `contextmenu` the menu listens for. True when it opened; otherwise the finger aims (§5.29).
   */
  private shapeMenuHeld(css: readonly [number, number]): boolean {
    if (!this.shapeMenuWanted() || !this.selectingArmed()) return false;
    const canvas = this.canvas;
    const rect = canvas.getBoundingClientRect();
    const clientX = rect.left + css[0];
    const clientY = rect.top + css[1];
    const shape = this.shapeAt(clientX, clientY);
    if (shape === null) return false;
    this.menuOn(shape);
    this.menuDispatching = true;
    try {
      canvas.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY, button: 2 }));
    } finally {
      this.menuDispatching = false;
    }
    return true;
  }

  /**
   * The shape's menu (§5.54): the properties panel and the comment are the viewer's own; the others are
   * `MercatorShape`'s client custom actions this caller may run (§5.55, D75), Copy style on the shape the menu is on and
   * Paste style on the selection. Its Style… item went with the Style dialog (#811 D6).
   */
  protected shapeMenuChosen(item: unknown): void {
    switch (item) {
      case 'properties':
        this.openProperties();
        return;
      case 'comment':
        // Styles PRD D42: one comment for the whole selection.
        if (this.selection.size > 0) this.commentOpen.set(true);
        return;
      case 'typedAway':
        // D23: the measured number again, as the panel's "measured" button does it, one undo step.
        if (this.menuEntity !== null) this.typedAct({ mode: 'measured', ids: [this.menuEntity.handle] });
        return;
      default:
        // The dimension's and the leader's entries are commands of their own, on the selection the menu made.
        if (typeof item === 'string' && item.startsWith('command:')) {
          this.runCommand(item.slice('command:'.length));
          return;
        }
        if (typeof item === 'string' && this.menuEntity !== null) void this.runShapeAction(item, this.menuEntity, this.selection.entities());
    }
  }

  /** Styles PRD D42: sets the comment of every selected shape, as one edit (one undo step, saved, live viewers see it). */
  protected setComment(text: string): void {
    this.commentOpen.set(false);
    this.modify('comment', this.selection.entities(), { kind: 'properties', changes: [{ key: 'comment', value: text }] });
  }

  /** The shortcut a shape menu action has, shown beside it. */
  protected shapeActionAlias(name: string): string {
    return name === 'CopyStyle' ? this.keyHint('copyStyle') : name === 'PasteStyle' ? this.keyHint('pasteStyle') : '';
  }

  /** Whether a shape menu action can run now: Paste style once a style was copied. */
  protected shapeActionEnabled(name: string): boolean {
    return name !== 'PasteStyle' || this.copiedStyle() !== null;
  }

  private async loadShapeMenuActions(): Promise<void> {
    const seq = ++this.shapeMenuActionsSeq;
    let listed: readonly CustomActionDefinition[] = [];
    try {
      listed = await this.clientCustomActions.list('MercatorShape', shapeActions);
    } catch (error) {
      console.error('[mercator] the shape menu\'s actions could not be listed.', error);
    }
    if (seq === this.shapeMenuActionsSeq) this.shapeMenuActions.set(listed);
  }

  /**
   * Runs a `MercatorShape` client custom action (§5.55, D75), from the menu or a gesture: Copy style copies `shape`'s,
   * Paste style pastes onto `targets`. It runs only when the server lists it for this caller (Spark's rule).
   */
  private async runShapeAction(name: string, shape: SelectedEntity, targets: readonly SelectedEntity[]): Promise<void> {
    const context: StyleCopyContext = {
      copy: () => this.copyStyle(shape),
      paste: () => this.pasteStyle(targets),
    };
    await this.clientCustomActions.run('MercatorShape', name, { actions: shapeActions, context });
  }

  /**
   * Opens the properties panel (§5.38) and asks for its rows. On a gesture's shape that is not selected (#811 D6: the
   * Style dialog's Mod+K and gesture), that shape becomes the selection first, as the dialog was opened for it alone.
   */
  openProperties(shape: SelectedEntity | null = null): void {
    if (shape !== null && !this.selection.handles.has(shape.handle)) this.selection.apply([shape], 'replace');
    this.propertiesOpen.set(true);
    this.refreshSelectionData();
  }

  /** Copies a shape's style (§5.54): the worker answers it, and the command line says so. */
  private copyStyle(entity: SelectedEntity, into: 'copy' | 'current' = 'copy'): void {
    const seq = ++this.copySeq;
    if (into === 'current') this.styleOfPurpose.set(seq, 'current');
    this.send({ type: 'styleOf', seq, entity });
  }

  /**
   * Pastes the copied style (§5.54), as MATCHPROP does (§5.38): what a shape has no use for (a line's linetype on a point)
   * is left out, and a shape that takes none of it is named on the command line.
   */
  private pasteStyle(entities: readonly SelectedEntity[]): void {
    const copied = this.copiedStyle();
    if (copied === null) {
      this.log(this.lang.t('app.styleNothingCopied'));
      return;
    }
    if (entities.length > 0) this.modify('pasteStyle', entities, { kind: 'properties', changes: copied.changes });
  }

  /**
   * Quick select (§5.38): the worker looks through the cells drawn as vectors and the edit layer for what answers the
   * query, and the result replaces the selection, joins it or leaves it. Resolves with how many it found.
   */
  private quickSelect(request: QuickSelectRequest): Promise<number> {
    const layout = this.sketch.layout;
    if (!layout) return Promise.resolve(0);
    const hidden = this.layers().filter((layer) => layer.mode !== 'edit').map((layer) => layer.name);
    return new Promise((resolve) => {
      const seq = ++this.quickSeq;
      this.quickSelects.set(seq, (found) => {
        this.selection.apply(found, request.mode);
        if (found.length > 0) this.log(`${found.length} ${this.lang.t(keyOf('message', 'quickSelectFound'))}`);
        resolve(found.length);
      });
      this.send({ type: 'quickSelect', seq, owner: layout.owner, cells: [...this.measuredCells], hidden, query: request.query });
    });
  }

  /** The geometry of a shape a dimension can follow, from the snaps the page holds (annotation PRD D6); undefined where it has none. */
  private shapeGeometry(id: string): ShapeGeometry | undefined {
    const context = this.measureContext();
    return geometryOfPrimitives(this.snaps.primitivesByEntity(new Set([id]), context.drawn, context.edits).get(id) ?? []);
  }

  /**
   * The views of the sheet a north arrow or a scale bar can belong to (D8; sheets round): each with its own handle, its scale n of 1:n (the
   * worker's, which counts the sheet's millimetres per unit), the turn of north from its twist and its frame. Model space has none.
   */
  private viewsOfSheet(): readonly SheetViewFacts[] {
    const sheet = this.inPaper() ? this.sketch.sheet : null;
    if (sheet === null) return [];
    return sheet.views.flatMap((view) => (view.view === null || view.scale === null ? [] : [{ handle: view.handle, scale: view.scale, north: view.view.twist, box: view.box }]));
  }

  /** Where the active layout is drawn: a sheet counts in its own paper units, model space at the drawing's scale (sheets round). */
  private annotationSpace(): AnnotationSpace | null {
    const scale = this.annotation.drawingScale();
    if (scale === null) return null;
    if (this.inPaper()) {
      const paper = this.sketch.sheet?.sheet ?? null;
      return { kind: 'sheet', mmPerUnit: paper === null ? 1 : mmPerUnitOf(paper), viewScale: null };
    }
    return { kind: 'model', scale, unitsPerMetre: unitsPerMetreOf(this.stylesPage.insUnits()) };
  }

  /**
   * The print scale of the space the page draws in (print spaces round): the drawing units of that space in one metre of paper. A print-size
   * symbol, hatch or dash goes in at it: the same rule as the annotations' `paperSizeIn`, so a drawing in millimetres and a sheet are sized right.
   */
  private printScaleHere(): number {
    const space = this.annotationSpace();
    return space === null ? this.stylesPage.modelPrintScale() : printScaleOf(space);
  }

  /** The typed numbers panel's buttons (D23): a command of its own, so each action is one undo step. */
  typedAct(action: TypedNumbersAction): void {
    const change = typedNumbersChange(action);
    if (change !== null) this.modify(change.name, change.entities, change.change);
  }

  /** A row of the typed numbers' panel was clicked: the view goes to the dimension's text. */
  typedZoom(row: TypedNumberRow): void {
    this.showAt(row.at);
  }

  /** Goes to a place of the drawing, as near as the view is already, and no farther than its text can be read. */
  private showAt(at: readonly [number, number]): void {
    const view = this.sketch.getView();
    this.setView({ ...view, x: at[0], y: at[1], pixel: Math.min(view.pixel, Math.max(MIN_PIXEL, this.stylesPage.scale() / (400 * devicePixelRatio))) });
  }

  /** Runs an output once the links' question is answered yes, or at once when nothing is wrong with them (PCB PRD §5.8 J7). */
  private async afterLinks(action: string, go: () => void): Promise<void> {
    if (await this.links.askBefore(action)) go();
  }

  /** The export button: asks first about the links, as PLOT does. */
  protected openExport(): void {
    void this.afterLinks('app.linkOutputExport', () => this.exportOpen.set(true));
  }

  /** The question before an output asked to see the links: no output, and the Links window shows. */
  protected showLinksFromAsk(): void {
    this.links.answerAsk(false);
    this.linksRequested.emit();
  }

  /** Annotation PRD M7: what the screen shows in model space is a plot's area; the dialog opens on the drawing's sheets. */
  private openPlot(): void {
    const canvas = this.sketch.elements?.canvas;
    const onSheet = this.layouts()[this.activeLayout()]?.model === false;
    this.plot.setScreenBox(canvas === undefined || onSheet || this.renderer === undefined ? null : visibleBoxOf(this.sketch.getView(), canvas));
    this.plotOpen.set(true);
  }

  /** "Choose on the drawing" (D13): the dialog hides, two corners are asked, and the dialog comes back with the window. */
  protected pickPlotWindow(): void {
    const sketch = this.sketch;
    const elements = sketch.elements;
    if (!this.renderer || this.cancelWindow || elements === null) return;
    this.plotOpen.set(false);
    sketch.detachGestures?.();
    sketch.detachGestures = undefined;
    this.windowArmed.set(true);
    this.pagePick.set({ tool: 'plot', prompt: this.lang.t('app.pickPromptPlotWindow') });
    const escape = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !keepsKeys(e.target)) this.cancelWindow?.();
    };
    document.addEventListener('keydown', escape);
    this.cancelWindow = attachBoxPick(elements.canvas, () => sketch.getView(), {
      rectangle: (rectangle) => this.windowRectangle.set(rectangle),
      done: (box) => {
        document.removeEventListener('keydown', escape);
        this.cancelWindow = undefined;
        this.windowArmed.set(false);
        this.pagePick.set(null);
        if (box !== null) this.plot.setWindowBox([...box]);
        if (sketch.elements === elements) this.attachGestures(sketch, elements);
        this.schedule(sketch);
        this.plotOpen.set(true);
      },
    });
  }

  /**
   * The IMAGEZONE command (#850 D10, M4): two corners on Model, asked the way the plot's window is (a drag or two clicks), and then a
   * zone is added to the image setup and the frames are shown. A page-side pick, not a command of the snap library: the zone is the
   * page's (the database), so a command session in the worker could not make it.
   */
  protected pickImageZone(): void {
    const sketch = this.model;
    const elements = sketch.elements;
    if (!this.editSession.editing || !this.imageSetup.loaded()) return this.log(this.elsewhereText());
    if (sketch !== this.sketch) return this.log(this.lang.t('app.imageZoneOnModel'));
    if (!this.renderer || this.cancelWindow || elements === null) return;
    sketch.detachGestures?.();
    sketch.detachGestures = undefined;
    this.windowArmed.set(true);
    this.pagePick.set({ tool: 'imageZone', prompt: this.lang.t('app.pickPromptImageZone') });
    const escape = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !keepsKeys(e.target)) this.cancelWindow?.();
    };
    document.addEventListener('keydown', escape);
    this.cancelWindow = attachBoxPick(elements.canvas, () => sketch.getView(), {
      rectangle: (rectangle) => this.windowRectangle.set(rectangle),
      done: (box) => {
        document.removeEventListener('keydown', escape);
        this.cancelWindow = undefined;
        this.windowArmed.set(false);
        this.pagePick.set(null);
        if (box !== null) this.frames.addZoneFromBox(box, this.lang.t('app.imageZoneBase'));
        if (sketch.elements === elements) this.attachGestures(sketch, elements);
        this.schedule(sketch);
      },
    });
  }

  /** A cursor's hot spot (#850 D7): the dialog hides, one click on the drawing is asked, and the dialog comes back with the point. */
  protected pickImageHotspot(): void {
    const sketch = this.sketch;
    const elements = sketch.elements;
    if (!this.renderer || this.cancelWindow || elements === null) return;
    this.plotOpen.set(false);
    sketch.detachGestures?.();
    sketch.detachGestures = undefined;
    this.windowArmed.set(true);
    this.pagePick.set({ tool: 'plot', prompt: this.lang.t('app.pickPromptHotspot') });
    const escape = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !keepsKeys(e.target)) this.cancelWindow?.();
    };
    document.addEventListener('keydown', escape);
    this.cancelWindow = attachPointPick(elements.canvas, () => sketch.getView(), (world) => {
      document.removeEventListener('keydown', escape);
      this.cancelWindow = undefined;
      this.windowArmed.set(false);
      this.pagePick.set(null);
      if (sketch.elements === elements) this.attachGestures(sketch, elements);
      this.schedule(sketch);
      this.plotOpen.set(true);
      this.imageExport.hotspotPicked(world === null ? null : { x: world[0], y: world[1] });
    });
  }

  /** The user asked, in the plot dialog, for the check of the plan (D12): its window shows over the viewer and the plot waits. */
  protected askPlotCheck(): void {
    this.plotOpen.set(false);
    this.plotCheckFromPlot.set(true);
    void this.runPlotCheck();
  }

  /** The check's window closed: a command's form answers null, and the check asked from the plot dialog gives the plot back. */
  protected closePlotCheck(): void {
    if (!this.plotCheckFromPlot()) {
      this.answerDialog(null);
      return;
    }
    this.plotCheckFromPlot.set(false);
    this.plotCheck.set(null);
    this.plotOpen.set(true);
  }

  /** The check before plotting (D12, M14): the parcels among the selected shapes, what the drawing says of itself, and the decree's list. */
  private async runPlotCheck(): Promise<void> {
    const found = await this.annotate.check([...this.selection.handles], this.crs() || null);
    this.plotCheck.set(found);
  }

  /** A finding was clicked: the shapes it is about are selected and the view goes to where it is. */
  protected plotCheckZoom(finding: PlanFinding): void {
    // On the sheet the shape is on (sheets round): the tab changes first, then the shape is selected and the view goes to it.
    if (finding.sheet !== null && finding.sheet !== undefined) this.showLayout(finding.sheet);
    if (finding.shapes.length > 0) {
      // The shapes a finding names are asked of the worker, which knows where each is saved: the selection is not the check's source any more.
      void this.annotate.locate(finding.shapes).then((found) => {
        if (found.length > 0) this.selection.apply([...found], 'replace');
      });
    }
    if (finding.at !== null) this.showAt(finding.at);
  }

  /** The dimension, leader, label and table commands read what the selection is (annotation PRD D4): asked of the worker as it changes. */
  private prefetchForAnnotate(id: string | null = this.drafting()): void {
    if (id === null || !ANNOTATE_COMMAND_IDS.has(id)) return;
    void this.annotate.host.prefetch([...this.selection.handles]);
  }

  /** The form of a command answered, or dismissed with null (§5.38). */
  protected answerDialog(answer: unknown): void {
    this.plotCheck.set(null);
    const tool = this.tool;
    if (tool instanceof CommandSession) tool.submit(answer);
  }

  /** The grip under a point in CSS pixels, within a few pixels of its square's centre; null when there is none. */
  private gripAt(css: readonly [number, number] | null, view: View, canvas: HTMLCanvasElement): GripPoint | null {
    if (css === null) return null;
    let best: { grip: GripPoint; d: number } | null = null;
    for (const grip of this.grips) {
      if (!this.selection.handles.has(grip.handle)) continue;
      const at = cssAt(view, canvas, grip.at);
      const d = Math.max(Math.abs(at[0] - css[0]), Math.abs(at[1] - css[1]));
      if (d <= GRIP_HIT && (best === null || d < best.d)) best = { grip, d };
    }
    return best?.grip ?? null;
  }

  /**
   * A click that lands on a grip (§5.38): with Shift it joins the grips that will be hot together; without, it is hot,
   * and the hot-grip modes start (STRETCH, then Enter for MOVE, ROTATE, SCALE and MIRROR). False when no grip is there.
   */
  private gripClick(shift: boolean): boolean {
    if (this.grips.length === 0) return false;
    const hit = this.gripAt(this.hoverCss, this.sketch.getView(), this.canvas);
    if (hit === null) return false;
    const same = (a: GripPoint, b: GripPoint) => a.handle === b.handle && a.kind === b.kind && a.index === b.index;
    if (shift) {
      this.pendingHot = this.pendingHot.some((g) => same(g, hit)) ? this.pendingHot.filter((g) => !same(g, hit)) : [...this.pendingHot, hit];
      this.scheduleMeasure();
      return true;
    }
    // Command UI PRD D43: a part's grip moves it with its tracks, as pressing the part does.
    if (this.layerSpace() === 'board' && this.pcbOverlay.viewOf(this.activeOwner())?.parts.some(({ handle }) => handle === hit.handle) === true) {
      this.moveParts(hit.handle, hit.at);
      return true;
    }
    const hot = this.pendingHot.some((g) => same(g, hit)) ? this.pendingHot : [...this.pendingHot, hit];
    this.pendingHot = [];
    const entities = this.selection.entities();
    const grips: HotGrip[] = [];
    for (const g of hot) {
      const entity = entities.find((e) => e.handle === g.handle);
      if (entity !== undefined) grips.push({ entity, at: g.at, ...(g.height === undefined ? {} : { height: g.height }) });
    }
    if (grips.length === 0) return false;
    this.startDrafting('grip', gripCommand(grips, entities));
    // Started in a microtask: the hot grips are drawn red from the first frame.
    this.activeHot = hot;
    this.scheduleMeasure();
    return true;
  }

  /** Undoes the last command (D12). The worker holds the history: with nothing to undo, nothing changes. */
  undo(): void {
    if (!this.editSession.editing) return;
    // A turn of the camera that isn't kept yet is the latest change.
    this.cameras.commit();
    // #850 D10 (M4): the latest change, an image zone's or the drawing's.
    const kind = this.historyLedger.undo({ zone: this.imageSetup.canUndo(), drawing: this.history().undo !== null });
    if (kind === 'zone') this.imageSetup.undo();
    else if (kind === 'drawing') {
      this.historyLedger.expectEcho();
      this.send({ type: 'undo' });
    }
  }

  /** Does the last command undone again (D12). */
  redo(): void {
    if (!this.editSession.editing) return;
    this.cameras.commit();
    const kind = this.historyLedger.redo({ zone: this.imageSetup.canRedo(), drawing: this.history().redo !== null });
    if (kind === 'zone') this.imageSetup.redo();
    else if (kind === 'drawing') {
      this.historyLedger.expectEcho();
      this.send({ type: 'redo' });
    }
  }

  /** Shows one of the drawing's named views (§5.22), by its index in `namedViews`. */
  showNamedView(index: unknown): void {
    const view = typeof index === 'number' ? this.namedViews()[index] : undefined;
    if (view) this.fit(view.box);
  }

  /**
   * Arms the zoom window (§5.22), or cancels it: the next drag draws a window and the view fits it. The view gestures
   * are off meanwhile.
   */
  zoomWindow(armed: boolean): void {
    if (!armed) {
      this.cancelWindow?.();
      return;
    }
    const sketch = this.sketch;
    const elements = sketch.elements;
    if (!this.renderer || this.cancelWindow || elements === null) return;
    sketch.detachGestures?.();
    sketch.detachGestures = undefined;
    this.windowArmed.set(true);
    const escape = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !keepsKeys(e.target)) this.cancelWindow?.();
    };
    document.addEventListener('keydown', escape);
    this.cancelWindow = attachZoomWindow(elements.canvas, sketch, {
      rectangle: (rectangle) => this.windowRectangle.set(rectangle),
      done: () => {
        document.removeEventListener('keydown', escape);
        this.cancelWindow = undefined;
        this.windowArmed.set(false);
        if (sketch.elements === elements) this.attachGestures(sketch, elements);
        this.schedule(sketch);
      },
    });
  }

  /**
   * Arms a measuring tool (§5.24), or starts it again: a click picks a point, at the object snap within the aperture
   * when there is one, while a drag still pans and the wheel zooms. The frames ask the worker for the snaps of the cells
   * they draw as vectors; Escape ends the tool, Enter closes an area, F3 turns the snaps off and on.
   */
  measure(kind: unknown): void {
    const known = MEASURE_KINDS.find((k) => k === kind);
    if (!this.renderer || known === undefined) return;
    this.cancelWindow?.();
    // A drafting command ends first.
    if (this.tool instanceof CommandSession) this.endMeasure();
    const tool = new MeasureTool(known);
    tool.snapping = this.snapping();
    this.tool = tool;
    this.measureKind.set(known);
    this.armToolKeys();
    this.updateMeasure();
    this.schedule();
  }

  /** Ends the tool, a measuring one or a drafting command (Escape), and lets go of the snaps it held. */
  endMeasure(): void {
    this.clearTapPreview();
    if (this.measureKeys) document.removeEventListener('keydown', this.measureKeys);
    this.measureKeys = undefined;
    cancelAnimationFrame(this.measureHandle);
    this.measureHandle = 0;
    const tool = this.tool;
    this.tool = undefined;
    // Its ending comes back through `commandChanged`, which no longer finds it the tool.
    if (tool instanceof CommandSession && !tool.done) {
      tool.escape();
      this.log(this.lang.t('app.commandCancelled'));
      // What was typed ahead of a cancelled command goes with it.
      this.typeAhead.clear();
    }
    this.drafting.set(null);
    this.commandPrompt.set(null);
    this.commandOptions.set([]);
    this.review.set(null);
    this.dropped = null;
    this.showUnrouted(undefined);
    this.refreshLinkMarks();
    // The drafting aids' state ends with the command (§5.39).
    this.acquisition.clear();
    clearTimeout(this.acquireTimer);
    this.dyn.set(null);
    this.heightMenu.set(null);
    this.snapMenu.set(null);
    this.dialog.set(null);
    this.activeHot = [];
    // A tab that edits keeps the snaps: they are what it selects from (§5.37).
    if (!this.editSession.editing) {
      this.snaps.clear();
      this.measuredCells = [];
    }
    this.hoverCss = null;
    this.measureKind.set(null);
    this.overlay.set(null);
    this.readout.set([]);
    this.ground.show(null);
    // The readout goes back to the cursor itself.
    this.updateCoordinates();
    this.scheduleMeasure();
  }

  /**
   * Runs a command of the registry (D30, §5.34), by its id: a drafting command arms its session, which the pointer and
   * the command line answer; a page action runs at once.
   */
  runCommand(id: unknown): void {
    const command = this.registry.commands.find((c) => c.id === id);
    if (command === undefined || !this.renderer) return;
    // Styles PRD D23: Hotspot and Snap point mark an item, which only a style drawing has.
    if (STYLE_DRAWING_COMMANDS.includes(command.id) && !this.styles.isStyleDrawing()) {
      this.log(this.lang.t('app.styleOnlyCommand'));
      return;
    }
    // PCB PRD F7: a command that would lose a track's net or a placed part does not run in a PCB drawing.
    if (isPcbKind(this.styles.kind()) && pcbUseOf(command) === 'refuse') {
      this.log(this.lang.t(keyOf('message', 'pcbRefused')));
      return;
    }
    // Command UI PRD D34: on a board the layer decides what is drawn. A line on copper is a track.
    const onLayer = this.layerSpace() === 'board' ? toolOnLayer(command.id, this.currentLayer.state()?.pcb) : null;
    if (onLayer !== null) {
      if ('refuse' in onLayer) {
        this.log(this.lang.t(onLayer.refuse));
        return;
      }
      this.runCommand(onLayer.run);
      this.log(this.lang.t(onLayer.say));
      return;
    }
    // A drafting command or a measuring tool takes the running command's place: it is cancelled first, so the line
    // reads "*Cancelled*", then the new command's name.
    if ((command.run !== undefined || command.group === 'measure') && this.tool instanceof CommandSession) this.endMeasure();
    const quiet = this.runQuietly || QUIET_COMMANDS.has(command.id);
    if (!quiet) this.lastCommand = command.id;
    if (!quiet) this.log(this.commandName(command));
    // An edit needs the lease (D4, §5.36): without it the drawing is open for editing elsewhere.
    if ((command.run !== undefined || command.group === 'edit') && !this.editSession.editing && !READING_COMMAND_IDS.has(command.id)) {
      this.log(this.elsewhereText());
      return;
    }
    if (command.pcbSpace !== undefined && this.pcbDesign) this.showPcbSpace(command.pcbSpace);
    // Styles PRD D25, D27, D30: Insert symbol (once a symbol is picked), the size toggle and Update from library.
    const run = command.run;
    if (this.stylesPage.run(command.id, () => run !== undefined && this.startDrafting(command.id, run))) return;
    if (command.run !== undefined) {
      this.startDrafting(command.id, command.run);
      return;
    }
    switch (command.id) {
      // D4: the key toggles Select and Pan, and never cancels a command.
      case 'pan': {
        const next = panToggled(this.pointerTool(), this.tool !== undefined, this.pointerBeforePan);
        if (next !== null) this.choosePointer(next);
        return;
      }
      case 'select':
        this.choosePointer('select');
        return;
      case 'lasso':
        this.choosePointer('lasso');
        return;
      case 'selectAdd':
      case 'selectRemove':
        this.toggleTouchSelect(command.id === 'selectAdd' ? 'add' : 'remove');
        return;
      case 'selectAll':
        if (this.tool === undefined && !this.windowArmed()) this.selectAll();
        return;
      case 'toggleGroups':
        this.toggleGroupSelection(!this.groupSelection());
        return;
      case 'toggleProperties':
        this.toggleProperties();
        return;
      case 'palette':
        this.paletteOpen.set(true);
        return;
      case 'commandLine':
        this.toggleCommandLine();
        return;
      case 'copyStyle': {
        const shape = this.styleSubject();
        if (shape === null) this.log(this.lang.t('app.styleSelectOne'));
        else void this.runShapeAction('CopyStyle', shape, [shape]);
        return;
      }
      case 'pasteStyle': {
        const targets = this.styleTargets();
        if (targets.length === 0) this.log(this.lang.t('app.styleSelectOne'));
        else void this.runShapeAction('PasteStyle', targets[0], targets);
        return;
      }
      case 'takeCurrentProperties': {
        const shape = this.styleSubject();
        if (shape === null) this.log(this.lang.t('app.styleSelectOne'));
        else this.copyStyle(shape, 'current');
        return;
      }
      case 'applyCurrentProperties': {
        const targets = this.styleTargets();
        if (targets.length === 0) this.log(this.lang.t('app.styleSelectOne'));
        else if (this.currentStyleChanges() === undefined) this.log(this.lang.t('app.styleNoCurrent'));
        else this.modify('applyCurrentProperties', targets, { kind: 'properties', changes: this.currentStyleChanges()! });
        return;
      }
      case 'clipboardCopy':
        this.clipboardCopy(false);
        return;
      case 'clipboardCut':
        this.clipboardCopy(true);
        return;
      case 'clipboardPaste':
        this.clipboardPaste('offset');
        return;
      case 'clipboardCopyBase':
        if (this.selection.size === 0) this.log(this.lang.t(keyOf('message', 'clipEmpty')));
        else this.pointCommand(command.id, 'basePoint', (point) => this.clipboardCopy(false, undefined, point));
        return;
      case 'pasteOriginal':
        this.clipboardPaste('original');
        return;
      case 'pasteAtPoint':
        this.pasteFollowing(command.id, NO_CHANGE, WORLD_UCS, (point) => this.sendSpecial(NO_CHANGE, WORLD_UCS, 'paste', IDENTITY, point));
        return;
      case 'pasteSpecial':
        this.openPasteSpecial();
        return;
      case 'duplicate':
        this.duplicateSelection();
        return;
      case 'saveNow':
        if (this.editSession.editing) this.editSession.saveNow();
        return;
      case 'openLibrary':
        this.openLibrary();
        return;
      case 'repeat':
        if (this.lastCommand !== null) {
          this.runQuietly = false;
          this.runCommand(this.lastCommand);
        }
        return;
      case 'toggleOsnap':
      case 'toggleLink':
      case 'toggleGrid':
      case 'toggleOrtho':
      case 'toggleSnap':
      case 'togglePolar':
      case 'toggleOtrack':
      case 'toggleDyn':
      case 'toggleCoords':
      case 'toggleAround':
      case 'toggleFrames':
        this.toggleAid(command.id.slice('toggle'.length).toLowerCase() as AidToggle | 'link');
        return;
      case 'undo':
        this.undo();
        return;
      case 'redo':
        this.redo();
        return;
      case 'zoomExtents':
        this.zoomExtents();
        return;
      // The tool windows' zoom buttons (§5.50): the zoom window toggles, as the bar's button does.
      case 'zoomWindow':
        this.zoomWindow(!this.windowArmed());
        return;
      case 'zoomIn':
        this.zoomBy(1 / ZOOM_STEP);
        return;
      case 'zoomOut':
        this.zoomBy(ZOOM_STEP);
        return;
      case 'layers':
        if (this.layersWindow() && !this.styles.isStyleDrawing()) this.layersRequested.emit();
        else this.layersOpen.set(true);
        return;
      case 'points':
        this.pointsRequested.emit();
        return;
      // D17 (M7): the Timeline window, and the Animate mode (a key from each edit at the current time).
      case 'timeline':
        this.timelineRequested.emit();
        return;
      case 'animate':
        this.animation.toggleAnimate();
        return;
      case 'properties':
        // #811 D6: also Pythagoras' Mod+K and the gesture the Style dialog had, which open it on their shape.
        this.openProperties(this.gestureShape);
        return;
      case 'ucsPanel':
        this.ucsOpen.set(!this.ucsOpen());
        return;
      case 'planView':
        this.ucs.plan();
        return;
      case 'setCrs':
        this.setCrsOpen.set(true);
        return;
      case 'convertCrs':
        this.convertCrsOpen.set(true);
        return;
      case 'replacedFonts':
        this.sayReplacedFonts();
        return;
      case 'imageZone':
        this.pickImageZone();
        return;
      case 'pcbPinsOnGrid':
        void this.checkPinsOnGrid();
        return;
      case PCB_ERC:
      case PCB_DRC:
        this.checksRequested.emit();
        void this.runErc(command.id === PCB_DRC);
        return;
      case 'renameDrawing':
        this.startRename();
        return;
      case PCB_UPDATE:
        void this.pcbLibrary.open('update');
        return;
      case PCB_FREEZE:
        // §5.6 B2 (D4): FREEZE toggles; the Board window shows it, and what waits.
        this.boardRequested.emit();
        this.setFrozen(!(this.pcbBoard()?.frozen ?? false));
        return;
      case PCB_SAVE_LIBRARY:
        void this.pcbLibrary.open('save');
        return;
      // PCB PRD §5.8 J7: an output of a drawing whose links have conflicts or wait for updates asks first.
      case PCB_FAB:
        void this.afterLinks('app.linkOutputFab', () => void this.pcbOutputs.openFab());
        return;
      case PCB_BOM:
        void this.pcbOutputs.openBom();
        return;
      case PCB_BOARD_EXPORT:
        void this.afterLinks('app.linkOutputBoardExport', () => void this.pcbOutputs.openExport());
        return;
      case PCB_KICAD_EXPORT:
        // §5.11 I6: the design as a KiCad project, after the links' question as the other outputs.
        void this.afterLinks('app.linkOutputKicad', () => void this.pcbOutputs.exportKicad());
        return;
      case PCB_BOARD3D:
        // §5.10 T7: the board in 3D, in a window the page that docks the windows opens.
        this.board3dRequested.emit();
        return;
      case CASE3D:
        if (this.enclosures.designs().length > 0) this.case3dRequested.emit();
        else this.log(this.lang.t('app.case3dNoBoards'));
        return;
      case DRAWING3D:
        // 3D views PRD D24. A design's board has a 3D window of its own.
        (this.pcbDesign ? this.board3dRequested : this.drawing3dRequested).emit();
        return;
      case CAMERA_HERE:
        // 3D views PRD D7: from what the 3D window shows; without one it is opened, and the camera is placed once there is a picture.
        if (!this.cameras.editable()) this.log(this.elsewhereText());
        else if (!this.cameras.here.ask()) this.open3d();
        return;
      case KEEP_VIEW:
        if (!this.cameras.editable()) this.log(this.elsewhereText());
        else if (!this.cameras.view.ask()) this.open3d();
        return;
      case SECTION_3D:
        if (!this.cameras.section.ask()) this.open3d();
        return;
      case PCB_BELOW:
        this.turnBoard(!this.boardBelow());
        return;
      case PCB_SIMULATE:
        if (this.simulation.active()) this.simulation.stop();
        else this.startSimulation();
        return;
      case PCB_OPEN_INSTRUMENT:
        this.openInstruments();
        return;
      case PCB_CONNECTIONS:
        this.connectionsRequested.emit();
        return;
      case 'plot':
        // Annotation PRD M7: the dialog holds the image export too, so the question covers it.
        void this.afterLinks('app.linkOutputPlot', () => this.openPlot());
        return;
      case 'penTables':
        // Annotation PRD M13: the dialog holds the pen tables' editor too.
        this.openPlot();
        return;
      case LINKS_WINDOW:
        this.linksRequested.emit();
        void this.links.refresh();
        return;
      case 'importInto':
        this.importMessage.set(null);
        this.importFile.set(null);
        this.importOpen.set(true);
        return;
      case 'importPoints':
        this.openPointsImport(null);
        return;
      case 'jobCorrections':
        // A style drawing has no survey points (surveying PRD D1), so it keeps no job.
        if (this.styles.isStyleDrawing()) this.log(this.lang.t('app.pointsStyleDrawing'));
        else this.jobCorrectionsOpen.set(true);
        return;
      case 'redrawCodes':
        this.surveyCodes.shown.set(true);
        this.pointsRequested.emit();
        return;
      case 'measureDistance':
      case 'measureArea':
      case 'measureAngle':
      case 'measurePoint':
        this.measure(command.id.slice('measure'.length).toLowerCase());
        return;
    }
  }

  /**
   * The toolbar's button for the command strip (§5.54): it shows the strip and focuses its field, or hides a strip the
   * user opened. A strip shown only because a command prompts is opened, so it stays when the command ends.
   */
  toggleCommandLine(): void {
    if (this.commandOpened()) {
      this.commandOpened.set(false);
      this.commandFlash.cancel();
      return;
    }
    this.commandOpened.set(true);
    this.commandFocus.update((n) => n + 1);
  }

  /**
   * A click outside the strip, or Escape in its empty field, with no command running (§5.54). Not while its help is
   * open: the help's own clicks are outside the strip, and the strip it explains stays.
   */
  protected hideCommandLine(): void {
    if (this.commandHelpOpen()) return;
    this.commandOpened.set(false);
    this.commandFlash.cancel();
  }

  private heightsAt(at: Vec2): PlaceHeight[] {
    return this.snaps.heightsAt(at, SAME_HEIGHT, this.measuredCells, this.snapHiddenLayers(), this.sketch.layout?.owner);
  }

  /** One of the heights at the click chosen (docs/mercator_leftovers_PRD.md D28): the command goes on with it. */
  protected heightChosen(index: number): void {
    if (this.tool instanceof CommandSession && this.tool.chooseHeight(index)) this.updateMeasure();
  }

  /** What the panel at the cursor types into (point-on-shape PRD D17): the running command's session. */
  protected panelSession(): CommandSession | null {
    return this.tool instanceof CommandSession ? this.tool : null;
  }

  /**
   * The panel moved, placed or let go of the held point: the cursor, the preview and the panel are measured again. Drawn before the next
   * key: a box that Tab reached would lose its selection when its new value came later, and Enter would not know that X was typed.
   */
  protected panelChanged(): void {
    this.updateMeasure();
    this.application.tick();
  }

  /**
   * A line from the command line (§5.34): while a drafting command awaits, a point or an option for it; otherwise a
   * command's id or alias, and an empty line runs the last command again.
   */
  protected submitCommand(text: string): void {
    const typed = text.trim();
    const tool = this.tool;
    // A line typed while the command waits on the page goes to its next prompt (`typeAhead`).
    if (tool instanceof CommandSession && holdsTypedLine(tool)) {
      this.typeAhead.hold(text);
      return;
    }
    const number = typedPointNumber(typed);
    if (number !== null && (!(tool instanceof CommandSession) || tool.takesPoint)) {
      this.log(typed);
      void this.typedPoint(number);
      return;
    }
    if (tool instanceof CommandSession && tool.request !== null) {
      // An empty line is Enter, which a prompt without an Enter ignores.
      if (typed === '') {
        tool.enter();
        return;
      }
      this.log(typed);
      if (!tool.type(text, this.typedAngle)) this.log(`${this.lang.t('app.commandInvalid')} ${typed}`);
      return;
    }
    if (typed === '') {
      if (this.lastCommand !== null) this.runCommand(this.lastCommand);
      return;
    }
    // The keymap's aliases, the user's own among them, not the registry's fixed ones.
    const id = commandOfTyped(this.keymap(), this.registry.commands.map((c) => c.id), typed);
    if (id === null) this.log(`${this.lang.t('app.commandUnknown')} ${typed}`);
    else this.runCommand(id);
  }

  /**
   * The lines typed while the running command waits on the page (`holdsTypedLine`). Typed there, a line was lost: Enter ran the last
   * command again (a dialog request ignores Enter) and left the command waiting at its prompt for good, and a point was an unknown
   * command. P5's questions to the worker after each edit made that wait long enough for PR #870's E2E to hit it on CI.
   */
  private readonly typeAhead = new TypeAhead();

  /** The next line typed ahead, to the command's prompt now up. */
  private feedTypeAhead(session: CommandSession): void {
    if (this.tool !== session || session.request === null || holdsTypedLine(session)) return;
    const line = this.typeAhead.next();
    if (line !== undefined) this.submitCommand(line);
  }

  /**
   * The command ended with lines typed ahead: they are the page's own input now, but an empty one, which answered a prompt of the
   * command, is dropped (`leftover`). A line that starts a command leaves the rest to its prompts; one that starts none leaves them to
   * the page as well.
   */
  private replayTypeAhead(): void {
    if (this.typeAhead.size === 0) return;
    queueMicrotask(() => {
      const line = this.typeAhead.leftover();
      if (line === undefined) return;
      this.submitCommand(line);
      if (!(this.tool instanceof CommandSession)) this.replayTypeAhead();
    });
  }

  /** A typed angle (§5.34): a bearing, clockwise from north, in the readout's unit (D10), as radians from +x. */
  private readonly typedAngle = (text: string): number | null => {
    const bearing = parseBearing(text, this.angleUnit() === 'gon' ? 'gon' : 'deg');
    return bearing === null ? null : angleFromBearing(bearing);
  };

  /** The legend's items were read for the command that starts now (annotation PRD D8). */
  private legendFresh = false;

  private startDrafting(id: string, run: CommandRun): void {
    // A legend lists what the drawing uses now: the worker reads that first, then the command starts.
    if (LEGEND_COMMAND_IDS.has(id) && !this.legendFresh) {
      void this.annotate.legend().then(() => {
        this.legendFresh = true;
        try {
          this.startDrafting(id, run);
        } finally {
          this.legendFresh = false;
        }
      });
      return;
    }
    this.cancelWindow?.();
    this.endMeasure();
    // The last drawn end outlives the command: ARC and LINE continue from it (§5.35).
    const lastDrawn = this.lastDrawn;
    const stylesPage = this.stylesPage;
    // Every typed length is in the user's unit, a suffix winning (D22); the model stays in drawing units.
    const session: CommandSession = new CommandSession(id, run, {
      draw: (name, drafts, links, corners) => this.draw(name, drafts, links, corners),
      // The heights of what lies under a point (docs/mercator_leftovers_PRD.md D28), among what the snaps see.
      heightsAt: (at) => this.heightsAt(at),
      modify: (name, entities, change) => {
        if (name === 'pcbMove' || name === 'pcbPlaceAll' || name === 'pcbAutoroute') this.partsMoved = true;
        // 3D views PRD D46: a copy, which changes nothing here.
        if (change.kind === 'stripCopy' || change.kind === 'sideView') {
          const seen = change.kind === 'stripCopy' ? 'space' : { from: change.from, to: change.to, depth: change.depth };
          this.send({ type: 'copyShapes', seq: ++this.clipSeq, id: crypto.randomUUID(), name, entities: [...entities], seen });
          return;
        }
        this.modify(name, entities, change);
      },
      outlines: (entities) => this.outlines(entities),
      edgesNear: (entity) => this.edgesNear(entity),
      // Styles PRD D33: PLANE searches the curves near a click, and the page makes its hatch.
      sourcesNear: (point, reach) => planeSourcesNear(this.snaps, point, reach, this.measuredCells, this.snapHiddenLayers(), this.sketch.layout?.owner),
      plane: (name, draft) => this.plane(name, draft),
      quickSelect: (request) => this.quickSelect(request),
      // Annotation PRD D4: an annotation command reads what its shapes are right after its select. A failed question leaves
      // them undescribed; the command says so.
      describe: (entities) => (ANNOTATE_COMMAND_IDS.has(id) ? this.annotate.host.prefetch(entities.map((entity) => entity.handle)).catch(() => undefined) : Promise.resolve()),
      selectAll: () => this.selectAll(),
      selection: this.selection,
      undo: () => this.undo(),
      placed: (point) => this.showPlaced(point),
      changed: () => this.commandChanged(session),
      updated: () => this.commandUpdated(session),
      autoroute: this.autoroute,
      findLines: this.findLines,
      get last() {
        return lastDrawn.end;
      },
      set last(end) {
        lastDrawn.end = end;
      },
      // A message may carry numbers after colons: `{0}`, `{1}` in the text take them (FITPOINTS' pairs and distance).
      say: (message) => {
        this.logMessage(message);
      },
      apply: (op) => this.applyOp(op),
      // Styles PRD D27: the symbol Insert symbol places.
      get symbol() {
        return stylesPage.choice();
      },
      surveyPoints: this.surveyPoints,
      // Annotation PRD D17, D1, D11: the drawing's blocks and text styles, its scale, and what a sheet's fields fill in with.
      blocks: this.annotation.blocks,
      blockOwner: this.annotation.blockOwner,
      textStyles: this.annotation.textStyles,
      currentTextStyle: this.annotation.currentTextStyle,
      drawingScale: this.annotation.drawingScale,
      unitsPerMetre: () => unitsPerMetreOf(this.stylesPage.insUnits()),
      annotationSpace: () => this.annotationSpace(),
      inModel: () => !this.inPaper(),
      offGridJoints: () => {
        const sheet = this.pcbDangling();
        return sheet === null || sheet.owner !== this.activeOwner() ? [] : sheet.offGrid;
      },
      fieldContext: this.annotation.fieldContext,
      // Annotation PRD D4 to D8: what the dimension, leader, label and table commands read of the drawing.
      annotation: () => this.annotate.host,
    });
    // What the shapes selected before the command are, for the commands that start from them.
    this.prefetchForAnnotate(id);
    // The first point needs the drawing's next number: its points are read while the user picks where it goes.
    if (NUMBERING_COMMAND_IDS.has(id) && this.surveyPoints()) this.send({ type: 'readPoints' });
    session.ucs = this.ucs.active();
    session.snapping = this.snapping();
    session.linkMode = this.linkMode();
    // A command drops a finger's open polygon (lasso PRD D17).
    this.selection.cancelLasso();
    session.lengthEntry = (text) => parseDrawingLength(text, this.lengthScale());
    // Surveying PRD D23: a number typed where a dividing line is asked for is an area, in the user's unit squared.
    session.areaEntry = (text) => parseDrawingArea(text, this.lengthScale());
    this.tool = session;
    this.drafting.set(id);
    this.refreshLinkMarks();
    this.armToolKeys();
    // A command's own error ends it; the line says why.
    session.ended.catch((error: unknown) => this.log(error instanceof Error ? error.message : String(error)));
    this.schedule();
  }

  /** The sheet a new view's command left for model space, to come back to (annotation PRD D9), by its owner: a sheet made meanwhile moves the others' places. */
  private sheetToReturnTo: string | null = null;

  /**
   * The prompts of a new view that are about the drawing, not the sheet (annotation PRD D9, M5): the two corners of the window are picked
   * in model space, so the command goes there for them and comes back for the rest; the extents and the current view are known to the
   * page, which answers for the user. True when the page answered the request itself.
   */
  private followViewPrompt(request: CommandRequest): boolean {
    if (request.kind === 'dialog' && request.dialog === 'viewModelBox') {
      const answer = this.modelBoxFor((request.data as { kind: string }).kind);
      queueMicrotask(() => this.answerDialog(answer));
      return true;
    }
    // The table of coordinates from a sheet (sheets round): its points and boundary are the drawing's, so they are picked in model space,
    // and the form and the corner of the table come back on the sheet.
    const aboutModel =
      (request.kind === 'point' && (request.prompt === 'viewWindowFirst' || request.prompt === 'viewWindowSecond')) || (request.kind === 'select' && request.prompt === 'selectPointsOrBoundary');
    if (aboutModel && this.inPaper()) {
      const model = this.layouts().find((layout) => layout.model);
      if (model !== undefined) {
        this.sheetToReturnTo = this.activeOwner();
        this.showLayout(model.owner);
      }
    } else if (!aboutModel) this.returnToSheet();
    return false;
  }

  private returnToSheet(): void {
    const back = this.sheetToReturnTo;
    this.sheetToReturnTo = null;
    if (back !== null && this.layouts().some((layout) => layout.owner === back)) this.showLayout(back);
  }

  /** What the extents or the current view of model space is, for a new view: a box, or a centre with the height the pane shows. */
  private modelBoxFor(kind: string): { min: [number, number]; max: [number, number] } | { center: [number, number]; height: number } | null {
    const extent = this.model.extent();
    const canvas = this.model.elements?.canvas;
    if (kind === 'current' && canvas !== undefined) {
      const view = this.model.getView();
      return { center: [view.x, view.y], height: view.pixel * canvas.height };
    }
    return extent === null ? null : { min: [extent[0], extent[1]], max: [extent[2], extent[3]] };
  }

  /** The layer list follows the copper layer a route is on (D40), and keeps the last one when the route ends. */
  private followCopper(copper: number | null): void {
    this.promptCopper.set(copper);
    const [current, count] = [this.currentLayer.state(), this.copperCount()];
    const layer = copper === null ? null : this.layerOfCopper(copper);
    if (layer !== null && current !== null && current !== layer && copperOf(current, count) !== null) this.currentLayer.choose(layer.name);
  }

  /** Where ROUTE starts when the user pointed at it first (D39): a pad, or the end of an unrouted line. */
  private routeFrom: Vec2 | null = null;

  /** The board's pad at a point of the canvas, in CSS pixels; null off the board. */
  private padAt(css: readonly [number, number] | null): PcbBoardView['pads'][number] | null {
    const view = this.pcbOverlay.viewOf(this.activeOwner());
    if (css === null || view === null || this.layerSpace() !== 'board') return null;
    const [x, y] = worldAt(this.sketch.getView(), this.canvas, css);
    return view.pads.find((pad) => onPad(pad, x, y)) ?? null;
  }

  /** Where a route from a point of the canvas starts: the pad there, or the nearer end of the unrouted line there. */
  private routeStartAt(css: readonly [number, number]): Vec2 | null {
    const pad = this.padAt(css);
    if (pad !== null) return [pad.x, pad.y];
    const view = this.pcbOverlay.viewOf(this.activeOwner());
    if (view === null || this.layerSpace() !== 'board') return null;
    const [x, y] = worldAt(this.sketch.getView(), this.canvas, css);
    const reach = this.sketch.getView().pixel * devicePixelRatio * 6;
    for (let i = 0; i + 3 < view.ratsnest.length; i += 4) {
      const line = view.ratsnest.slice(i, i + 4);
      if (nearestOnTrack(line, x, y).distance > reach) continue;
      return Math.hypot(line[0] - x, line[1] - y) <= Math.hypot(line[2] - x, line[3] - y) ? [line[0], line[1]] : [line[2], line[3]];
    }
    return null;
  }

  /** The pad the pointer is on, named beside it with its net, whose copper and wires light up (D39). */
  protected readonly padTip = signal<{ readonly x: number; readonly y: number; readonly name: string; readonly net: string; readonly lines: readonly string[] } | null>(null);
  private hoveredPad: PcbBoardView['pads'][number] | null = null;
  private hoveredPart: string | undefined;
  /** The part the pointer is on, on a sheet, with the board it is on (multi-board PRD D7). */
  private partUnder(css: readonly [number, number] | null): PartOnSheet | null {
    if (css === null || !this.pcbDesign || !this.inPaper() || this.tool !== undefined) return null;
    const [x, y] = worldAt(this.sketch.getView(), this.canvas, css);
    return this.pcbBoards.partAt(this.activeOwner(), x, y);
  }
  private padCss: readonly [number, number] | null = null;
  private followPad(e: PointerEvent | null): void {
    this.padCss = e === null || e.pointerType !== 'mouse' || e.buttons !== 0 ? null : this.coordinateCss;
    this.showPad();
    this.restOnNet();
    // D43: the cursor says that the part under it can be dragged.
    if (this.layerSpace() === 'board') this.canvas.style.cursor = this.padCss !== null && this.tool === undefined && this.selectingArmed() && this.partToMove(this.padCss) !== null ? 'move' : '';
  }
  private showPad(): void {
    const css = this.padCss;
    const pad = this.padAt(css);
    const part = this.partUnder(css);
    if (pad === this.hoveredPad && part?.designator === this.hoveredPart) return;
    this.hoveredPad = pad;
    this.hoveredPart = part?.designator;
    const about = part !== null ? { name: part.designator, net: part.board } : pad !== null ? { name: pad.name, net: pad.netName || this.lang.t('app.pcbPadNoNet') } : null;
    this.padTip.set(about === null || css === null ? null : { x: css[0], y: css[1], ...about, lines: [] });
    if (pad === null) this.lightNet(null);
    else if (pad.net !== 0) this.lightNet({ owner: '', net: pad.net });
  }

  /** The net whose light was asked for last: a later one is not overtaken by its answer. */
  private lightSeq = 0;
  private lightTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Lights a net up on every sheet and board, the one with this id or the one at a place, and says beside the pointer what it joins (multi-board
   * PRD D45); null puts the light out.
   */
  private lightNet(of: { readonly owner: string; readonly net?: number; readonly at?: { readonly x: number; readonly y: number; readonly reach: number } } | null): void {
    const seq = ++this.lightSeq;
    if (of === null) {
      if (this.pcbOverlay.hover() !== null) this.pcbOverlay.hover.set(null);
      this.placePcbOverlays();
      return;
    }
    void this.annotation
      .ask({ kind: 'pcbProbe', handles: [], ...of })
      .then(({ probe }) => {
        if (seq !== this.lightSeq) return;
        this.pcbOverlay.hover.set(probe.nets.length === 0 ? null : probe);
        this.sayNet(probe.about, this.padCss);
        this.placePcbOverlays();
      })
      .catch(() => undefined);
  }

  /** What a net joins, beside this place: under what is said there already, or by itself. */
  private sayNet(about: PcbNetAbout | null, css: readonly [number, number] | null): void {
    const tip = this.padTip();
    const alone = tip !== null && tip.name === '';
    if (css === null) return;
    if (about === null) {
      if (alone) this.padTip.set(null);
      return;
    }
    const lines = this.pcbBoards.netLines(about);
    if (tip === null || alone) this.padTip.set({ x: css[0], y: css[1], name: '', net: about.net, lines });
    else this.padTip.set({ ...tip, lines: this.hoveredPad === null ? [about.net, ...lines] : lines });
  }

  /** The wire, the pin or the track the pointer rests on: its net lights up (D45). A pad says its net itself. */
  private restOnNet(): void {
    if (this.lightTimer !== null) clearTimeout(this.lightTimer);
    this.lightTimer = null;
    const css = this.padCss;
    const owner = this.activeOwner();
    if (!this.pcbDesign || this.hoveredPad !== null) return;
    if (css === null || owner === null || this.tool !== undefined) {
      if (this.padTip()?.name === '') this.padTip.set(null);
      if (this.pcbOverlay.hover() !== null) this.lightNet(null);
      return;
    }
    this.lightTimer = setTimeout(() => {
      const view = this.sketch.getView();
      const [x, y] = worldAt(view, this.canvas, css);
      this.lightNet({ owner, at: { x, y, reach: view.pixel * devicePixelRatio * NET_REACH } });
    }, NET_REST);
  }

  /** A drafting command asks anew, or has ended (§5.34). */
  private commandChanged(session: CommandSession): void {
    if (this.tool !== session) return;
    if (session.done) {
      this.promptCopper.set(null);
      this.routeFrom = null;
      this.returnToSheet();
      this.endMeasure();
      this.replayTypeAhead();
      return;
    }
    const request = session.request;
    if (request === null) return;
    this.followCopper(request.copper ?? null);
    if (request.kind !== 'dialog') this.showUnrouted(request.unrouted);
    if (request.kind === 'point' && this.dropped !== null) {
      const dropped = this.dropped;
      this.dropped = null;
      queueMicrotask(() => {
        if (this.tool === session && session.request === request) this.pick(dropped.world, { alt: dropped.alt, drag: true });
      });
    }
    // D39: ROUTE was started on a pad or an unrouted line, which answers its first prompt.
    if (request.kind === 'point' && request.prompt === 'pcbRouteStart' && this.routeFrom !== null) {
      const from = this.routeFrom;
      this.routeFrom = null;
      queueMicrotask(() => {
        if (this.tool === session && session.request === request) session.pick(from, this.measureContext());
      });
    }
    // A line typed while the command waited answers this prompt, once the page has set it up below.
    if (this.typeAhead.size > 0 && !holdsTypedLine(session)) queueMicrotask(() => this.feedTypeAhead(session));
    // Annotation PRD D9 (M5): a new view asks for its part of the drawing in model space, then comes back to the sheet.
    if (this.followViewPrompt(request)) return;
    if (request.kind === 'text' && request.inPlace !== undefined) this.openInPlace(session, request.inPlace);
    else if (this.textAnswer !== null) this.closeEditor();
    this.commandPrompt.set(this.promptOf(request));
    this.showReview(request);
    // Point-on-shape PRD D16: `/n` at a point prompt takes the hovered shape's points at each nth of its length, for one point.
    const divisions: CommandSuggestion[] =
      request.kind === 'point'
        ? DIVISIONS.map((n) => ({ value: `/${n}`, label: `${this.lang.t(SNAP_LABELS.division)} 1/${n}`, hint: `/${n}`, typedOnly: true }))
        : [];
    this.commandOptions.set([
      ...(request.options ?? []).map((option) => ({ value: option.alias, label: this.lang.t(keyOf('option', option.key)), hint: option.alias })),
      ...divisions,
    ]);
    // A point, a distance or an angle may be typed with spaces ("N 45 E"); a count, a choice or an object may not.
    // A hot grip's prompts take Space as Enter, which cycles its modes (§5.38). A form is shown, not typed at (QSELECT).
    this.typingValue.set((request.kind === 'point' || request.kind === 'distance' || request.kind === 'angle') && this.drafting() !== 'grip');
    // Annotation PRD D23: the panel of typed numbers is a window of the dock, which the command shows and leaves open; the command ends.
    if (request.kind === 'dialog' && request.dialog === 'typedNumbers') {
      this.typedNumbersRequested.emit();
      queueMicrotask(() => this.answerDialog(null));
      return;
    }
    // PCB PRD §5.6 B1: BOARDSETUP's form opens with the stack as it is, which only the worker can read.
    if (request.kind === 'dialog' && request.dialog === PCB_BOARD_SETUP_DIALOG) {
      this.pcbStack.set(null);
      void this.annotation.ask({ kind: 'pcbStack' }).then(({ stack }) => this.pcbStack.set(stack));
    }
    // PCB PRD §5.6 B5: ROUTE and DRAG take the board as the worker reads it; the page answers for the user.
    if (request.kind === 'dialog' && request.dialog === PCB_ROUTE_DIALOG) {
      void this.answerRouteBoard((request.data as { ratsnest?: boolean } | undefined)?.ratsnest === true);
      return;
    }
    // 3D views PRD D45, D48: FINDLINES and FITLINE take the strip's points as the worker reads them.
    if (request.kind === 'dialog' && request.dialog === STRIP_POINTS_DIALOG) {
      void this.annotation.ask({ kind: 'stripPoints' }).then(
        ({ points }) => this.answerDialog(points),
        () => this.answerDialog(null),
      );
      return;
    }
    // PCB PRD §5.9: what P6's commands ask of the worker, answered without a form; SILKIMAGE's image read to its pixels.
    if (request.kind === 'dialog' && request.dialog === PCB_QUERY_DIALOG) {
      void this.annotation.ask({ kind: 'pcbAdvanced', ask: request.data as PcbQuery }).then(
        ({ answer }) => this.answerDialog(answer),
        () => this.answerDialog(null),
      );
      return;
    }
    if (request.kind === 'dialog' && request.dialog === PCB_SILK_IMAGE_DIALOG) {
      void this.answerSilkImage(request.data as PcbQuery);
      return;
    }
    // PCB PRD §5.9 A4, A8, A10: STACKUP's, VARIANTS' and the Lengths window's forms open with what the worker reads.
    if (request.kind === 'dialog' && (request.dialog === PCB_STACKUP_DIALOG || request.dialog === PCB_VARIANTS_DIALOG || request.dialog === PCB_LENGTHS_DIALOG)) {
      this.pcbAdvancedFacts.set(null);
      const q = request.dialog === PCB_STACKUP_DIALOG ? 'stackup' : request.dialog === PCB_VARIANTS_DIALOG ? 'variants' : 'lengths';
      void this.annotation.ask({ kind: 'pcbAdvanced', ask: { q } }).then(({ answer }) => this.pcbAdvancedFacts.set(answer));
    }
    // Multi-board PRD D2, D8, D42, D43: the boards' forms.
    if (request.kind === 'dialog') this.pcbBoards.opened(request);
    // PCB PRD §5.10 T6: BODY3D's form opens with the footprint's body, which only the worker can read.
    if (request.kind === 'dialog' && request.dialog === PCB_BODY3D_DIALOG) {
      this.pcbBody3d.set(null);
      void this.annotation.ask({ kind: 'pcbBody3d' }).then(({ footprint, body }) => this.pcbBody3d.set({ footprint, body }));
    }
    // PCB PRD §5.6 B6, B7: ZONE's and RULES' forms open with the nets, the copper layers and the rules, which only the worker can read.
    if (request.kind === 'dialog' && (request.dialog === PCB_ZONE_DIALOG || request.dialog === PCB_RULES_DIALOG)) {
      this.pcbRules.set(null);
      void this.annotation.ask({ kind: 'pcbRules', ...this.layerAsked() }).then(({ facts }) => this.pcbRules.set(facts));
    }
    // Command UI PRD D44: PLACE's part is the one the Parts window just gave, or the window opens and gives one.
    if (request.kind === 'dialog' && request.dialog === PCB_PLACE_DIALOG) {
      const part = this.partToPlace;
      this.partToPlace = null;
      if (part !== null) {
        queueMicrotask(() => {
          if (this.tool === session && session.request === request) this.answerDialog(part);
        });
        return;
      }
      this.partsRequested.emit();
    }
    // D26: a waiting part's gates, which the worker reads; the page answers for the user.
    if (request.kind === 'dialog' && request.dialog === PCB_WAITING_DIALOG) {
      const { part } = request.data as { part: number };
      void this.annotation.ask({ kind: 'pcbAdvanced', ask: { q: 'waitingGates', part } }).then(
        ({ answer }) => this.answerDialog(answer),
        () => this.answerDialog(null),
      );
      return;
    }
    // Command UI PRD D45: Place all's parts and the board, which the worker reads; the page answers for the user.
    if (request.kind === 'dialog' && request.dialog === PCB_ARRANGE_DIALOG) {
      void this.annotation.ask({ kind: 'pcbArrange', selected: (request.data as ArrangeRequest).selected }).then(
        ({ facts }) => this.answerDialog(facts),
        () => this.answerDialog(null),
      );
      return;
    }
    // PCB PRD §5.6 B2: PLACEBOARD's part is the tray's, which the worker reads; the page answers for the user.
    if (request.kind === 'dialog' && request.dialog === PCB_TRAY_DIALOG) {
      void this.answerTray((request.data as TrayRequest).placed);
      return;
    }
    // PCB PRD §5.8 J5, J6: OUTLINE's Drawing option and XREF ask for a document; the links' picker answers with what it read of it.
    if (request.kind === 'dialog' && request.dialog === PCB_OUTLINE_SOURCE_DIALOG) {
      this.links.pickOutlineSource();
      return;
    }
    if (request.kind === 'dialog' && request.dialog === LINK_REFERENCE_DIALOG) {
      this.links.pickReferenceSource();
      return;
    }
    // §5.8 J7: TIE's anchors are the picked reference's, where it draws them now, which the worker reads; the page answers for the user.
    if (request.kind === 'dialog' && request.dialog === LINK_ANCHORS_DIALOG) {
      void this.annotation.ask({ kind: 'linkAnchors', entity: request.data as SelectedEntity }).then(({ anchors }) => this.answerDialog(anchors));
      return;
    }
    // Annotation PRD D12: the check before plotting reads the parcels among the selection, and its form shows what it found.
    if (request.kind === 'dialog' && request.dialog === 'plotCheck') {
      this.plotCheck.set(null);
      void this.runPlotCheck();
    }
    // The forms that show a dimension or a leader draw it as the builder does: the context is made once as a form opens.
    if (request.kind === 'dialog' && ANNOTATE_FORMS.has(request.dialog ?? '')) this.annotContext.set(this.annotate.host.context());
    this.dialogData.set(request.kind === 'dialog' ? request.data : undefined);
    // Annotation PRD D24: the texts a template can empty are the sheet's, which only the worker can read.
    if (request.kind === 'dialog' && request.dialog === 'sheetSaveTemplate' && this.activeOwner() !== null) {
      void this.annotation.ask({ kind: 'templateTexts', owner: this.activeOwner()! }).then((answer) => this.dialogData.set({ texts: answer.texts }));
    }
    // Annotation PRD D10: the page setup starts from the paper each sheet has, which only the worker can read.
    if (request.kind === 'dialog' && request.dialog === 'sheetSetup') {
      void this.annotation.ask({ kind: 'pageSetups' }).then((answer) => this.dialogData.set({ setups: answer.setups }));
    }
    // Surveying PRD D21: the form of FITPOINTS lists the pairs the numbers give, asked of the worker at each showing.
    if (request.kind === 'dialog' && request.dialog === FIT_DIALOG) this.fitting.askCandidates((request.data as FitDialogData).shapes);
    this.dialog.set(request.kind === 'dialog' ? (request.dialog ?? null) : null);
    this.updateMeasure();
  }

  /** The question that stands goes on while a command works (`CommandIo.update`): what it says, and what is drawn. */
  private commandUpdated(session: CommandSession): void {
    const { request } = session;
    const review = this.review();
    if (this.tool !== session || request === null || review === null) return;
    this.showUnrouted(request.unrouted);
    this.commandPrompt.set(this.promptOf(request));
    this.review.set({ ...review, text: this.promptText(request) });
    if (!this.reviewLive && (request.shown ?? []).length > 0) {
      this.reviewLive = true;
      this.bringIntoView(request);
    }
    this.updateMeasure();
  }

  /** The question shows what a command finds while it works: brought into view once, and from then on the user looks where they like. */
  private reviewLive = false;

  /** A question over the drawing (command UI PRD D45); what it shows is brought into view when it is off the screen, or a speck on it. */
  private showReview(request: CommandRequest): void {
    this.reviewNote.set(null);
    const live = this.reviewLive;
    this.reviewLive = false;
    if (request.review !== true) {
      this.review.set(null);
      return;
    }
    this.review.set({
      text: this.promptText(request),
      options: (request.options ?? []).map(({ key, alias }) => ({ key, alias, label: this.lang.t(keyOf('option', key)) })),
      primary: request.entered ?? (typeof request.default === 'string' ? request.default : null),
    });
    if (!live) this.bringIntoView(request);
    // Asked again after each click: the user looks where they like meanwhile.
    if (request.kind === 'point') this.reviewLive = true;
  }

  private bringIntoView(request: CommandRequest): void {
    const points = (request.shown ?? []).flatMap(({ drafts }) => previewOutlines(drafts, 0)).flat();
    if (points.length === 0) return;
    const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const { canvas } = this;
    const css = cssMapper(this.sketch.getView(), canvas);
    const corners = [css([box[0], box[1]]), css([box[2], box[1]]), css([box[2], box[3]]), css([box[0], box[3]])];
    const { clientWidth: width, clientHeight: height } = canvas;
    const inView = corners.every(([x, y]) => x >= 0 && y >= REVIEW_BAR && x <= width && y <= height);
    const across = Math.max(Math.abs(corners[2][0] - corners[0][0]) / width, Math.abs(corners[2][1] - corners[0][1]) / height);
    // The question itself stands at the top, and what it is about below it.
    if (!inView || across < 0.35) this.fit([box[0], box[1], box[2], box[3] + ((box[3] - box[1]) * REVIEW_BAR) / Math.max(REVIEW_BAR, height - REVIEW_BAR)]);
  }

  /** What the running review shows, as outlines in the world: made once for a question, and placed on the screen at each frame. */
  private shownOutlines: { readonly request: CommandRequest; readonly shown: { readonly outline: readonly Vec2[]; readonly color: string | null; readonly wire: boolean; readonly found: ShownDrafts['found'] }[] } | null = null;
  private shownOf(request: CommandRequest | null): { readonly outline: readonly Vec2[]; readonly color: string | null; readonly wire: boolean; readonly found: ShownDrafts['found'] }[] {
    if (request?.shown === undefined) return [];
    if (this.shownOutlines?.request !== request) {
      const shown = request.shown.flatMap(({ drafts, copper, wires, found }) => {
        const layer = copper === undefined ? null : this.layerOfCopper(copper);
        const color = layer === null ? null : cssColor(layer.rgb);
        return previewOutlines(drafts, 0).map((outline) => ({ outline, color, wire: wires === true, found }));
      });
      this.shownOutlines = { request, shown };
    }
    return this.shownOutlines.shown;
  }

  /** A command's name in the user's language; a measuring tool's with its menu's ("Measure: Point"), as Point draws. */
  private commandName(command: ViewerCommand): string {
    const name = this.lang.t(command.name);
    return command.group === 'measure' ? `${this.lang.t('app.measure')}: ${name}` : name;
  }

  private promptText(request: CommandRequest): string {
    return (request.fills ?? []).reduce((text, fill, i) => text.replaceAll(`{${i}}`, fill), this.lang.t(keyOf('prompt', request.prompt)));
  }

  /** A prompt as the command line shows it: `Next point [Undo (U) / Close (C)]:`, a default as `<4>` or `<I>`. */
  private promptOf(request: CommandRequest): string {
    const prompt = this.promptText(request);
    const options = (request.options ?? []).map((option) => {
      const name = this.lang.t(keyOf('option', option.key));
      return name.toUpperCase() === option.alias.toUpperCase() ? name : `${name} (${option.alias})`;
    });
    const fallback = request.default;
    const shown =
      fallback === undefined
        ? ''
        : ` <${typeof fallback === 'number' ? String(fallback) : (request.options?.find((option) => option.key === fallback)?.alias ?? fallback)}>`;
    return `${prompt}${options.length === 0 ? '' : ` [${options.join(' / ')}]`}${shown}:`;
  }

  /** Annotation PRD D2: which fonts stand in for others, and whether the letters keep their widths, in the command line's own way. */
  private sayReplacedFonts(): void {
    const lines = this.annotation.replaced();
    if (lines.length === 0) {
      this.log(this.lang.t('app.fontsReplacedNone'));
      return;
    }
    this.log(lines.length === 1 ? this.lang.t('app.fontsReplacedOne') : fillText(this.lang.t('app.fontsReplaced'), lines.length));
    for (const line of lines) this.log(fillText(this.lang.t(line.key), ...line.values));
  }

  private log(line: string): void {
    this.commandLines.update((lines) => [...lines, line].slice(-COMMAND_LINES));
    if (this.review() !== null) this.reviewNote.set(line);
    // Hidden, the strip opens for the message (D11); while a command prompts it already shows.
    if (this.barsOutside() && !this.commandOpened() && this.commandPrompt() === null) this.commandFlash.message();
  }

  /** The tool's keys, on the document while a tool is armed: Escape, Enter and F3. */
  private armToolKeys(): void {
    if (this.measureKeys) return;
    const keys = (e: KeyboardEvent): void => this.measureKey(e);
    this.measureKeys = keys;
    document.addEventListener('keydown', keys);
  }

  /** A kind chosen from the Shift + right click menu: it snaps the next point only (§5.39). */
  protected chooseOnce(kind: SnapKind | 'none'): void {
    this.snapMenu.set(null);
    if (this.tool instanceof CommandSession) this.tool.setOnce(kind);
    this.updateMeasure();
  }

  /** Turns the object snaps on or off (F3, OSNAP). */
  setSnapping(on: boolean): void {
    this.setAid('osnap', on);
  }

  /** A drafting toggle (§5.39) turned on or off, by its button or its function key; ORTHO and POLAR exclude each other. */
  protected setAid(id: AidToggle | 'link', on: boolean): void {
    if (id === 'link') {
      this.setLink(on);
      return;
    }
    const next: DraftingAids = { ...this.aids(), [id]: on };
    if (on && id === 'ortho') next.polar = false;
    if (on && id === 'polar') next.ortho = false;
    this.changeAids(next);
  }

  /** The toggles or their settings changed: kept in the browser, and applied to the tool and the grid. */
  protected changeAids(next: DraftingAids): void {
    const redraw = next.around !== this.aids().around;
    // #850 D10 (M4): the toggle that shows the page frames on Model.
    this.frames.setVisible(next.frames);
    this.aids.set(next);
    saveAids(next);
    this.snapping.set(next.osnap);
    if (this.tool) this.tool.snapping = next.osnap;
    for (const sketch of this.sketches()) this.updateGrid(sketch);
    this.updateMeasure();
    // AROUND (D47) changes how the sheets are drawn.
    if (redraw) this.schedule();
  }

  /**
   * LINK on or off (§5.42): the mode is stored in the drawing, by a command of the head (undoable, saved), which the
   * worker answers with the mode it now holds. The tool running takes it at once.
   */
  protected setLink(on: boolean): void {
    if (on === this.linkMode()) return;
    if (!this.editSession.editing) {
      this.log(this.elsewhereText());
      return;
    }
    this.send({ type: 'linkMode', name: 'linkMode', linked: on });
  }

  /** The user's default for drawings that store no mode, kept on the server (`MercatorUserSettings`, §5.42). */
  protected setLinkedByDefault(on: boolean): void {
    const before = this.linkedByDefault();
    this.linkedByDefault.set(on);
    this.applyLinkMode();
    firstValueFrom(this.http.put('/api/mercator/settings', { linkedByDefault: on })).catch(() => {
      this.linkedByDefault.set(before);
      this.applyLinkMode();
    });
  }

  /** The user's default, read once the drawing opened; the server answers linked when the user never set one. */
  private async loadLinkedByDefault(): Promise<void> {
    try {
      const settings = await firstValueFrom(this.http.get<{ linkedByDefault: boolean }>('/api/mercator/settings'));
      this.linkedByDefault.set(settings.linkedByDefault !== false);
      this.applyLinkMode();
    } catch {
      // Without it the default stays linked, D11's own.
    }
  }

  /** The running tool takes the mode as it stands now. */
  private applyLinkMode(): void {
    if (this.tool instanceof CommandSession) this.tool.linkMode = this.linkMode();
  }

  /**
   * The grid as one path (§5.39): lines at the grid's spacing, thinned by powers of ten until they are twelve pixels
   * apart. In its pane's CSS pixels, redrawn with the view. A sketch off the screen draws its own when it comes back.
   */
  private updateGrid(sketch: SketchView): void {
    const aids = this.aids();
    if (!sketch.isShown() || !aids.grid || this.state() !== 'ready') sketch.grid.set('');
    else sketch.grid.set(ucsGridPath(sketch.getView(), this.canvasMetrics(sketch.elements.canvas), this.pcbGridOf(sketch) ?? aids.gridSpacing, this.ucs.active()));
  }

  /**
   * §5.6 B9 (D10): a design's grid, the board's own on the board (50 mil unless the user chose another) and the schematic's 50 mil on
   * a sheet; null elsewhere, which takes the drafting aids' spacing. It is the grid shown and the one F9 snaps to.
   */
  private pcbGridOf(sketch: SketchView): number | null {
    if (!this.pcbDesign) return null;
    return sketch.layout?.model === true ? (this.pcbBoard()?.grid ?? BOARD_GRID.mm) : PIN_GRID;
  }

  /** Whether a design's sheet is on screen: what is copied there lands on its grid. */
  private onSchematicSheet(): boolean {
    return this.pcbDesign && this.sketch.layout?.model !== true;
  }

  /** The canvas as the coordinate systems' maths sees it. */
  private canvasMetrics(canvas: HTMLCanvasElement): { width: number; height: number; ratio: number } {
    return { width: canvas.width, height: canvas.height, ratio: canvas.clientWidth === 0 ? 1 : canvas.width / canvas.clientWidth };
  }

  /** D38: pressing the indicator shows or hides the axes at once; a still view draws no frame that would. */
  protected toggleAxes(): void {
    this.ucs.toggleAxes();
    for (const sketch of this.sketches()) this.updateUcsOverlays(sketch);
  }

  /**
   * The axes drawn on a sketch follow its frame (D38), and the active one's indicator and text editor too (D39).
   */
  private updateUcsOverlays(sketch: SketchView): void {
    if (!sketch.isShown() || this.state() !== 'ready') return;
    const canvas = this.canvasMetrics(sketch.elements.canvas);
    const view = sketch.getView();
    const ucs = this.ucs.active();
    sketch.axes.set(this.ucs.axesShown() ? axesOverlay(view, canvas, ucs) : null);
    if ((sketch as unknown) !== this.sketch) return;
    const rotations = arrowRotations(view, canvas, ucs);
    const known = this.axisRotations();
    if (known.x !== rotations.x || known.y !== rotations.y) this.axisRotations.set(rotations);
    if (this.textTarget() !== null) {
      this.editorView.set(view);
      this.editorCanvas.set(canvas);
    }
  }

  /** What a command asks beyond drafts and modifications: TEXT and MTEXT are put in the drawing, the UCS ops go to the systems (D37, D39). */
  private applyOp(op: CommandOp): void {
    if (op.kind === 'text' || op.kind === 'mtext') this.drawTexts('text', [op]);
    else if (op.kind === 'inverse') this.sayInverse(op);
    else this.ucs.apply(op);
  }

  /** The bearing and distance between two points, on the command line in the units of the readout (surveying PRD D20). */
  private sayInverse({ from, to, distance, dx, dy, bearing }: InverseOp): void {
    const rows = measureReadout({ kind: 'distance', distance, dx, dy, bearing }, this.angleUnit(), this.lengthScale());
    const nameOf = ({ name, translate }: { name: string; translate: boolean }): string => (translate ? this.lang.t(name) : name);
    this.log(rows.map(({ label, value }) => `${nameOf(READOUT_NAMES[label])} ${value}`).join(', '));
    void this.ground.between(from, to).then((ground) => {
      if (ground !== null) this.log(`${this.lang.t('app.groundDistance')} ${this.groundText(ground)}, ${this.groundHeight(ground)}`);
    });
  }

  /** The distance on the ground in the user's unit, and the height it was taken at (surveying PRD D28). */
  protected groundText(ground: GroundDistance): string {
    return formatDrawingLength(ground.metres, { unit: this.lengthUnit(), metresPerDrawingUnit: 1 }, { suffix: true });
  }

  protected groundHeight(ground: GroundDistance): string {
    return fill(this.lang, ground.known ? 'app.groundHeight' : 'app.groundHeightUnknown', ground.height.toFixed(1));
  }

  /** TEXT's and MTEXT's entities, in the drawing's current text style, as one command (D39). */
  private drawTexts(name: string, texts: TextOp[]): void {
    const layout = this.sketch.layout;
    if (!layout || texts.length === 0) return;
    if (!this.editSession.editing) {
      this.log(this.elsewhereText());
      return;
    }
    this.send({ type: 'draw', owner: layout.owner, name, drafts: [], texts, current: this.currentStyleChanges(), pointLabels: this.pointLabelNames() });
  }

  /** Opens the in-place editor for the prompt that asks for text: what is written answers it, Escape ends the command (D39). */
  private openInPlace(session: CommandSession, edit: InPlaceEdit): void {
    const target: TextEditorTarget =
      edit.kind === 'text'
        ? { kind: 'text', at: edit.at, rotation: edit.rotation, height: edit.height > 0 ? edit.height : this.defaultTextHeight(), value: '', font: this.annotation.typefaceOf(null) }
        : { kind: 'mtext', at: edit.at, rotation: edit.rotation, height: this.defaultTextHeight(), width: edit.width, value: '', font: this.annotation.typefaceOf(null) };
    this.textAnswer = (value) => {
      this.closeEditor();
      if (this.tool !== session) return;
      if (value === null) this.endMeasure();
      else if (!session.type(value, this.typedAngle)) session.enter();
    };
    // The target first: the overlays give the editor its view only while it has one, and a still view draws no frame.
    this.textTarget.set(target);
    this.updateUcsOverlays(this.sketch);
  }

  /** The height a text has before anyone sizes it: 2.5 mm printed at the drawing's scale (D29). */
  private defaultTextHeight(): number {
    return printedHeight();
  }

  protected textCommitted(value: string): void {
    this.textAnswer?.(value);
  }

  protected textCancelled(): void {
    this.textAnswer?.(null);
  }

  private closeEditor(): void {
    this.textAnswer = null;
    this.textTarget.set(null);
  }

  /**
   * A double click on a TEXT or MTEXT edits it in place (D39): the worker's property rows say what the shape is and holds. True
   * when the click was on a shape that may be a text (the answer decides), so the keymap's own double click waits.
   */
  private probeText(e: MouseEvent): boolean {
    if (this.tool !== undefined || !this.editSession.editing) return false;
    const shape = this.shapeAt(e.clientX, e.clientY);
    if (shape === null) return false;
    this.textProbe = { seq: ++this.textProbeSeq };
    this.send({ type: 'properties', seq: this.textProbe.seq, entities: [shape] });
    this.probedShape = shape;
    this.probedEvent = e;
    return true;
  }

  private probedShape: SelectedEntity | null = null;
  private probedEvent: MouseEvent | null = null;

  private editFound(rows: readonly PropertyRow[]): void {
    const shape = this.probedShape;
    this.probedShape = null;
    const row = (key: string): PropertyRow | undefined => rows.find((r) => r.key === key);
    // PCB PRD §5.9 A9: a sheet symbol opens the sheet it stands for.
    if (shape !== null && row('type')?.value === 'MERCATOR_PCB_SHEET_SYMBOL') {
      this.probedEvent = null;
      void this.annotation.ask({ kind: 'pcbAdvanced', ask: { q: 'child', handle: shape.handle, cell: shape.cell } }).then(({ answer }) => {
        const owner = (answer as { owner: string } | null)?.owner;
        if (owner !== undefined) this.showLayout(owner);
      });
      return;
    }
    const contents = row('contents');
    const x = row('positionX')?.value;
    const y = row('positionY')?.value;
    if (shape === null || contents === undefined || contents.readOnly || typeof contents.value !== 'string' || typeof x !== 'number' || typeof y !== 'number') {
      // Not a text: the double click is the keymap's own.
      const event = this.probedEvent;
      this.probedEvent = null;
      if (event !== null) this.gestureClick(event);
      return;
    }
    const height = row('height')?.value;
    const rotation = row('rotation')?.value;
    const mtext = row('rotation') === undefined;
    const target: TextEditorTarget = {
      kind: mtext ? 'mtext' : 'text',
      at: [x, y],
      rotation: typeof rotation === 'number' ? rotation : 0,
      height: typeof height === 'number' && height > 0 ? height : this.defaultTextHeight(),
      value: contents.value,
      font: this.annotation.typefaceOf(typeof row('style')?.value === 'string' ? (row('style')?.value as string) : null),
    };
    this.textAnswer = (value) => {
      this.closeEditor();
      if (value !== null && value !== target.value) this.modify('properties', [shape], { kind: 'properties', changes: [{ key: 'contents', value }] });
    };
    this.textTarget.set(target);
    this.updateUcsOverlays(this.sketch);
  }

  /** A file held over the drawing (surveying PRD D8): the browser lets it go here only when it is told so. */
  protected dragFile(event: DragEvent, sketch: SketchView): void {
    if (this.draggedPart !== null && event.dataTransfer !== null) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      return;
    }
    if (event.dataTransfer?.types.includes('Files') !== true) return;
    event.preventDefault();
    this.fileOver.set(sketch);
  }

  /** A file let go on the drawing: a drawing opens the Import dialog, any other file the one for survey points. */
  protected async dropFile(event: DragEvent, sketch: SketchView): Promise<void> {
    if (this.draggedPart !== null) {
      event.preventDefault();
      await this.dropPart(event, sketch, this.draggedPart);
      return;
    }
    const files = [...(event.dataTransfer?.files ?? [])];
    // A survey can come with its code file, in any order.
    const file = files.find(({ name }) => !isCodeFile(name)) ?? files[0];
    this.fileOver.set(null);
    if (file === undefined) return;
    event.preventDefault();
    if (!this.editSession.editing) {
      this.log(this.elsewhereText());
      return;
    }
    if (!isDrawingFile(file.name, latin1(await headOf(file)))) {
      this.openPointsImport(files);
      return;
    }
    this.importMessage.set(null);
    this.importFile.set(file);
    this.importOpen.set(true);
  }

  /** The Import dialog was given a file that is no drawing. */
  protected importPointsOf(file: File): void {
    this.importOpen.set(false);
    this.openPointsImport([file]);
  }

  private openPointsImport(files: readonly File[] | null): void {
    // A style drawing has no survey points (surveying PRD D1).
    if (this.styles.isStyleDrawing()) {
      this.log(this.lang.t('app.pointsStyleDrawing'));
      return;
    }
    this.importPointsFiles.set(files);
    this.importPointsOpen.set(true);
  }

  /** What the import did with the file's points, in the command strip; the drawing shows them when none was in view. */
  protected pointsImported({ added, moved, renumbered, same, skipped, drawn, box }: PointsImported): void {
    this.log(this.clipText(added === 1 ? 'pointsImportedOne' : 'pointsImported', added));
    if (moved > 0) this.log(this.clipText('pointsMoved', moved));
    const some = (texts: readonly string[]): string => texts.slice(0, 12).join(', ') + (texts.length > 12 ? ' …' : '');
    if (renumbered.length > 0) this.log(this.clipText('pointsRenumbered', renumbered.length, some(renumbered.map(([from, to]) => `${from} → ${to}`))));
    if (same.length > 0) this.log(this.clipText('pointsSame', same.length));
    if (skipped.length > 0) this.log(this.clipText('pointsSkipped', skipped.length, some(skipped)));
    if (drawn !== null) this.codesDrawn(drawn, 'codesDrawn', drawn.added + drawn.changed);
    this.showImported(box);
  }

  /** Keeps a job whose points were imported with this drawing (field scans PRD D32), and says so in the command strip. */
  private async keepImportedJob(name: string, bytes: Uint8Array, source: string): Promise<void> {
    try {
      if ((await keepJob(this.drawingFiles, this.key(), new Blob([bytes as BlobPart]), name, source)) === 'kept') {
        this.fieldSources.forget();
        this.points.refreshFields();
        this.log(this.clipText('jobKept', name));
      }
    } catch (error) {
      this.log(this.clipText('jobNotKept', name, error instanceof Error ? error.message : String(error)));
    }
  }

  /** The field data of the selected point (D51), from its source's newest kept file; nothing when the drawing keeps none, or not for this user. */
  private async showField(link: PointSource | null): Promise<void> {
    const asked = ++this.fieldSeq;
    if (link === null) {
      this.propertyField.set(null);
      return;
    }
    const read = await this.fieldSources.of(link.source);
    if (asked !== this.fieldSeq) return;
    const point = read?.field.points.get(link.record);
    this.propertyField.set(read === null || point === undefined ? null : { job: read.name, point, photographs: read.photographs, source: link.source });
  }

  /** Whether a job's report is being made: its button waits. */
  protected readonly jobReporting = signal(false);
  private readonly reportPdfs = new ReportPdfHost((request) => this.send(request));

  /**
   * The report of the job a point was read from (docs/mercator_field_notes_PRD.md D52): a PDF in the page's language and units, from the
   * source's newest kept file and the drawing's points of it, saved through the browser.
   */
  protected async makeJobReport(source: string): Promise<void> {
    if (this.jobReporting()) return;
    this.jobReporting.set(true);
    const say = (key: string, ...values: (string | number)[]): string => fillText(this.lang.t(key), ...values);
    try {
      const read = await this.fieldSources.of(source);
      if (read === null) throw new Error(this.lang.t('app.jobReportNone'));
      const kept = this.jobCorrections.kept().find((job) => job.source === source);
      const corrections = (kept?.corrections ?? []).filter(({ on }) => on).map(({ correction }) => correction);
      const [points, survey] = await Promise.all([this.points.ofSource(source), this.jobSurvey(source, corrections)]);
      const report = jobReport(
        { job: read.name, drawing: this.name(), crs: this.crs() || null, made: new Date().toLocaleString(this.lang.language()), field: read.field, points, survey, corrections },
        { t: (key) => this.lang.t(key), say, scale: this.lengthScale(), angle: this.angleUnit() },
      );
      // Written in the view worker, where the plot's PDF writer is.
      const pdf = await this.reportPdfs.write(report, this.lang.t('app.jobReportPage'));
      downloadFile(pdf, say('app.jobReportFile', read.name.replace(/\.[^.]*$/u, '').replace(/[\\/:*?"<>|]/gu, '_')));
    } catch (error) {
      this.notifications.add(say('app.jobReportFailed', error instanceof Error ? error.message : String(error)), NotificationKind.Error);
    } finally {
      this.jobReporting.set(false);
    }
  }

  /** The stations of a source's newest `.job`, read with the corrections that are on; null for a JobXML (D53), or a job that can't be read now. */
  private async jobSurvey(source: string, corrections: readonly JobCorrection[]): Promise<JobPoints | null> {
    const file = newestOfSource((await this.drawingFiles.list(this.key())).files, source);
    if (file?.kind !== 'job') return null;
    const bytes = new Uint8Array(await (await this.drawingFiles.download(this.key(), file.id)).arrayBuffer());
    const opened = await openSurveyJob(bytes, this.jobCorrectionsPage.grids);
    if (opened.kind !== 'job') return null;
    return corrections.length === 0 ? opened.survey : (opened.job.read(lambert72, corrections).job ?? opened.survey);
  }

  /**
   * The source an imported job is (docs/mercator_field_notes_PRD.md D42): the one of the drawing's kept jobs it is, or a newer version of
   * (S31), else a new one. A list of the drawing's files that fails makes it a new source: the points still name it, and the job is kept as one.
   */
  private async sourceOfJob(name: string, bytes: Uint8Array): Promise<string> {
    try {
      return (await sourceOfJob(this.drawingFiles, this.key(), bytes, name)) ?? newSourceId();
    } catch {
      return newSourceId();
    }
  }

  /** What was drawn from the codes, in the command strip, and what a layer kept from being drawn. */
  private codesDrawn({ locked }: CodesDrawn, key: string, ...counts: number[]): void {
    this.log(this.clipText(key, ...counts));
    if (locked.length > 0) this.log(this.clipText('codesLocked', locked.join(', ')));
  }

  /** Reads a file with the import worker, then asks the viewer's worker to place it (D45). */
  protected startImport(choice: ImportChoice): void {
    const layout = this.model.layout;
    if (!layout || this.importRunning()) return;
    if (!this.editSession.editing) {
      this.importMessage.set(this.elsewhereText());
      return;
    }
    this.importRunning.set(true);
    this.importMessage.set(null);
    const worker = new Worker(new URL('../import/import-into.worker', import.meta.url), { type: 'module' });
    this.importWorker = worker;
    const id = crypto.randomUUID();
    worker.addEventListener('message', ({ data }: MessageEvent<ImportIntoResponse>) => {
      worker.terminate();
      this.importWorker = undefined;
      if (!data.ok) {
        this.importRunning.set(false);
        this.importMessage.set(data.error);
        return;
      }
      if (data.count === 0) {
        this.importRunning.set(false);
        this.importMessage.set(this.lang.t(keyOf('message', 'importEmpty')));
        return;
      }
      const crs = this.crs();
      const known = choice.options.sourceCrs !== '' && crsKnown(crs);
      const seq = ++this.importSeq;
      this.importPending = { seq, error: null };
      this.send({
        type: 'importInto',
        seq,
        owner: layout.owner,
        name: 'import',
        id: data.id,
        placement: known ? { kind: 'crs', to: crs } : { kind: 'system', ucs: this.ucs.active() },
        unitScale: choice.options.unitScale,
      });
    });
    worker.addEventListener('error', (e) => {
      worker.terminate();
      this.importRunning.set(false);
      this.importMessage.set(e.message);
    });
    const request: ImportIntoRequest = { file: choice.file, options: choice.options, id, pointLabels: this.pointLabelNames() };
    worker.postMessage(request);
  }

  /** The import is in the drawing, which closes the dialog (D45), or it was refused, which the dialog says. */
  private importPlaced(message: ImportPlacedResponse): void {
    if (this.importPending?.seq !== message.seq) return;
    if (message.refused !== null) {
      this.importRunning.set(false);
      this.importPending = null;
      this.importMessage.set(this.lang.t(keyOf('message', { crs: 'importCrsRefused', empty: 'importEmpty', failed: 'importFailed' }[message.refused])));
      return;
    }
    if (message.error !== null && message.error > 0.01) this.log(this.clipText('importPlacedApprox', formatDrawingLength(message.error, this.lengthScale(), { suffix: true })));
    this.importOpen.set(false);
    this.importRunning.set(false);
    this.importPending = null;
    this.showImported(message.box);
  }

  /** Goes to what an import brought in when none of it is in view (surveying PRD F11): it would seem to have done nothing. */
  private showImported(box: ImportPlacedResponse['box']): void {
    const sketch = this.model;
    if (box === null || !sketch.isShown()) return;
    const { width, height } = sketch.elements.canvas;
    if (boxInView(sketch.getView(), box, width, height)) return;
    sketch.place(fitView(box, width, height, sketch.getView().rotation ?? 0));
    this.schedule(sketch);
  }

  /** Shows angles in gon, degrees or DMS (D10), kept for the user (D24). */
  setAngleUnit(unit: unknown): void {
    const known = ANGLE_UNITS.find((u) => u.unit === unit);
    if (known === undefined) return;
    void this.displayPreferences.setAngleUnit(known.unit).catch(() => this.log(this.lang.t('app.displaySaveFailed')));
  }

  /** Shows and takes every length and coordinate in this unit (D21, D22), kept for the user (D24). */
  setLengthUnit(unit: unknown): void {
    const known = LENGTH_UNITS.find((u) => u === unit);
    if (known === undefined) return;
    void this.displayPreferences.setLengthUnit(known).catch(() => this.log(this.lang.t('app.displaySaveFailed')));
  }

  /** Sets the drawing's own unit (D23): an edit of the header alone, with the lease and an undo. */
  setDrawingUnit(unit: unknown): void {
    const known: LengthUnit | undefined = LENGTH_UNITS.find((u) => u === unit);
    if (known === undefined) return;
    this.stylesPage.setDrawingUnit(insUnitsOf(known));
  }

  /** Shows the cursor in a second CRS (§5.25), by its EPSG code, or in none (`''`). */
  setSecondCrs(code: unknown): void {
    const known = secondCrsChoices(this.crs()).find((c) => c === code);
    this.secondCrs.set(known ?? null);
    this.updateCoordinates();
  }

  /**
   * Styles PRD D42: the comment of the shape under a resting mouse pointer, as a tooltip (a touch screen reads it in the
   * properties panel). The pointer must rest a moment, and the worker is asked only when the shape under it changed.
   */
  private scheduleCommentTip(e: PointerEvent): void {
    clearTimeout(this.commentTipTimer);
    if (e.pointerType !== 'mouse' || this.tool !== undefined) {
      this.commentTip.set(null);
      return;
    }
    if (this.commentTip() !== null) this.commentTip.set(null);
    const [clientX, clientY] = [e.clientX, e.clientY];
    const rect = this.canvas.getBoundingClientRect();
    this.commentTipTimer = setTimeout(() => {
      const shape = this.shapeAt(clientX, clientY);
      if (shape === null) return;
      const seq = ++this.commentSeq;
      this.commentAsked = { seq, x: clientX - rect.left, y: clientY - rect.top };
      this.send({ type: 'commentOf', seq, entity: shape });
    }, 400) as unknown as number;
  }

  private scheduleCoordinates(): void {
    if (this.coordinateHandle !== 0) return;
    this.coordinateHandle = requestAnimationFrame(() => {
      this.coordinateHandle = 0;
      this.updateCoordinates();
    });
  }

  /**
   * The cursor's coordinates in the current view (§5.25): at the measuring tool's snap when it has one, so the readout
   * shows what a click would pick. Paper space has no CRS. Crossing BD72 loads NGI's grid on first use.
   */
  private updateCoordinates(): void {
    if (!this.renderer || this.coordinateCss === null) {
      this.coordinates.set(null);
      return;
    }
    const point = this.tool?.cursor?.point ?? worldAt(this.sketch.getView(), this.canvas, this.coordinateCss);
    if (this.inPaper()) {
      // A PCB design's sheets are typed in the design's unit (PCB PRD D10, §5.6 B9), so a mil design reads in mil there too: a bare
      // readout in mm beside the unit's name gave numbers that a typed point put somewhere else.
      const scale = this.lengthScale();
      const own = this.pcb() ? [{ label: 'X' as const, value: formatDrawingLength(point[0], scale) }, { label: 'Y' as const, value: formatDrawingLength(point[1], scale) }] : coordinateRows(null, point);
      this.coordinates.set({ own, second: null });
      return;
    }
    const crs = this.crs();
    const second = this.secondCrs();
    if (second !== null && approximate(crs, second) && this.grid() === 'none') void this.loadGrid();
    this.coordinates.set({ own: coordinateRows(crs, readoutPoint(this.ucs.active(), point), this.lengthScale()), second: second === null ? null : secondCoordinates(crs, second, point, this.lengthScale()) });
  }

  /** Loads NGI's grid once (D20): until it has, BD72's coordinates are approximate, and if it fails, they stay so. */
  private async loadGrid(): Promise<void> {
    this.grid.set('loading');
    this.grid.set((await loadLambertGrid()) ? 'loaded' : 'failed');
    this.updateCoordinates();
  }

  /** What the snaps the page holds take, in bytes. */
  snapBytes(): number {
    return this.snaps.bytes;
  }

  /**
   * A click or a tap (§5.53): the armed tool's point, or what a command's "Select objects" gathers. With Select, a grip
   * goes hot (§5.38), or the selection takes the pick: a click replaces, Shift (or the Add toggle) adds, Ctrl toggles,
   * the Remove toggle takes out, and a click on nothing clears. A finger's tap on nothing places a rectangle's corner,
   * which the next tap closes. Pan picks nothing.
   */
  private pick(world: Vec2, keys: Pick<PickedPoint, 'shift' | 'ctrl' | 'alt' | 'touch'> & { drag?: true } = {}): void {
    // The click that ends a zoom window is no point.
    if (!this.renderer || this.windowArmed()) return;
    this.snapMenu.set(null);
    const tool = this.tool;
    const shift = keys.shift === true;
    const touch = keys.touch === true;
    // A finger's tap with Lasso armed places a polygon's vertex and never picks (lasso PRD D4, D19).
    const polygon = touch && this.lassoWanted();
    if (tool instanceof CommandSession) {
      // A finger has no hover (D13, D20): a tap that snaps to something previews first, and a tap on its marker clicks.
      const target = touch && !polygon ? this.tapTarget(tool, world) : world;
      if (target === null) {
        this.updateMeasure();
        return;
      }
      world = target;
      this.clearTapPreview();
      const mode = selectionModeOf(keys, this.touchSelect(), 'add');
      this.lastToolPick = world;
      tool.pick(world, this.measureContext(), {
        // Point-on-shape PRD D14: a grip's drag released on a shape places at once; a click would hold the point.
        drag: keys.drag === true ? true : undefined,
        shift,
        // Styles PRD D7: Ctrl at a PLANE pick asks for the islands too.
        ctrl: keys.ctrl === true,
        alt: keys.alt === true,
        touch,
        select: mode === 'replace' ? 'add' : mode,
        lasso: polygon ? this.lassoCloseRadius() : undefined,
      });
    } else if (tool !== undefined) tool.pick(world, this.measureContext());
    else if (polygon) {
      this.selection.lassoTap(world, this.measureContext(), this.lassoCloseRadius(), selectionModeOf(keys, this.touchSelect()));
    } else if (this.selectingArmed() && !(keys.ctrl !== true && this.gripClick(shift))) {
      this.selection.click(world, this.measureContext(), selectionModeOf(keys, this.touchSelect()), touch);
    }
    this.updateMeasure();
    // Point confirmation PRD S4: drawn within the click, so the X box has the focus before the first digit, and a phone opens its keyboard.
    if (tool instanceof CommandSession && tool.panel()?.free === true) this.application.tick();
  }

  /** A point placed by its typed coordinates that lies off the screen comes into view, at the same scale (point confirmation PRD D10). */
  private showPlaced(point: Vec2): void {
    if (!this.renderer) return;
    const view = this.sketch.getView();
    const { canvas } = this;
    const [x, y] = cssAt(view, canvas, point);
    if (x < 0 || y < 0 || x > canvas.clientWidth || y > canvas.clientHeight) this.setView({ ...view, x: point[0], y: point[1] });
  }

  /**
   * A finger's tap at a point prompt (point-on-shape PRD D13, D20). Returns the point to pick, or null when the tap only
   * previewed:
   * - a tap within 22 px of the live preview's marker is the click, at the marker's point;
   * - a tap whose hover snaps to something previews there for 3 s, and the panel shows its values;
   * - a tap with no snap places at once, as before.
   */
  private tapTarget(tool: CommandSession, world: Vec2): Vec2 | null {
    if (tool.request?.kind !== 'point') return world;
    const view = this.sketch.getView();
    const canvas = this.canvas;
    const preview = this.tapPreview;
    if (preview !== null && performance.now() < preview.until && this.hoverCss !== null) {
      const marker = cssAt(view, canvas, preview.world);
      if (Math.hypot(marker[0] - this.hoverCss[0], marker[1] - this.hoverCss[1]) <= TAP_PREVIEW_RADIUS) {
        this.hoverCss = [marker[0], marker[1]];
        return preview.world;
      }
    }
    tool.hover(world, this.measureContext());
    const snap = tool.cursor?.snap ?? null;
    if (snap === null) return world;
    this.tapPreview = { world: snap.point, until: performance.now() + TAP_PREVIEW_MS };
    const at = cssAt(view, canvas, snap.point);
    this.hoverCss = [at[0], at[1]];
    clearTimeout(this.tapPreviewTimer);
    this.tapPreviewTimer = setTimeout(() => {
      this.tapPreview = null;
      // The finger lifted long ago: with the preview, its hover goes.
      if (this.lastPointerType === 'touch') this.hoverCss = null;
      this.updateMeasure();
    }, TAP_PREVIEW_MS);
    return null;
  }

  private clearTapPreview(): void {
    clearTimeout(this.tapPreviewTimer);
    this.tapPreview = null;
  }

  /**
   * Whether the finger's tap gave a field the focus: a held point's box (point-on-shape PRD D20), or the text editor. The
   * browser sends a tap's mouse down after its touch, and the canvas takes the focus with it. A page that drew in between
   * has focused the field by then, and a phone would close its keyboard again.
   */
  private tapGaveFocus(): boolean {
    const focused = document.activeElement;
    if (this.lastPointerType !== 'touch' || !typesItself(focused)) return false;
    return focused !== this.focusAtPress || (this.tool instanceof CommandSession && this.tool.panel()?.held === true);
  }

  private measureKey(e: KeyboardEvent): void {
    // The palette's Escape closes the palette, and nothing else; so does a tool window's menu's.
    if (this.paletteOpen() || keepsKeys(e.target, e.key)) return;
    if (e.key === 'Escape') {
      // A held point lets go first (point-on-shape PRD D17); a second Escape ends the command. Escape ends an armed zoom window first.
      if (this.tool instanceof CommandSession && this.tool.releaseHeld()) this.updateMeasure();
      else if (!this.windowArmed()) this.endMeasure();
    } else if (e.key === 'Enter') {
      // The command line's Enter is its own (§5.34).
      if (typesItself(e.target)) return;
      const tool = this.tool;
      // A held point is placed (D14, D17); with none held Enter goes on as before (a grip's next mode).
      if (tool instanceof CommandSession) {
        if (tool.placeHeld({ split: e.ctrlKey })) this.updateMeasure();
        else tool.enter();
      } else if (tool?.finish()) this.updateMeasure();
    } else if (e.key === 'Control' && !e.repeat && this.tool instanceof CommandSession && this.tool.cycle()) {
      // Styles PRD D27: Ctrl cycles Insert symbol's insertion point through the hotspot and the snap points.
      e.preventDefault();
    } else if (e.key === 'Backspace' && this.tool instanceof CommandSession && !typesItself(e.target)) {
      // Styles PRD D7: Backspace takes back the last pick of a prompt that has an Undo option (PLANE); the key goes on otherwise.
      if (this.tool.backspace()) e.preventDefault();
    } else if (e.key === ' ' && this.drafting() === 'grip' && !typesItself(e.target, e.key)) {
      // Space cycles a hot grip's modes as Enter does (§5.38).
      e.preventDefault();
      if (this.tool instanceof CommandSession) this.tool.enter();
    }
  }

  /**
   * The one keyboard dispatcher (PRD §4.2): the keymap turns the key into a command (D14, D15), and `runCommand` runs it.
   * `preventDefault` only for a key that ran a command, so the browser's own keys keep working. The browser's copy, cut
   * and paste are left to its events, which the shape clipboard turns into the same calls (`isNativeClipboardKey`).
   * Escape stays fixed (D20): with no tool it lets go of the selection's window, then of the selection (§5.37).
   */
  private editKey(e: KeyboardEvent): void {
    if (this.state() !== 'ready' || keepsKeys(e.target, e.key)) return;
    // Escape cancels a lasso in progress, and ends nothing else (lasso PRD D17).
    if (e.key === 'Escape' && this.cancelLasso()) {
      e.stopPropagation();
      return;
    }
    const typing = typesItself(e.target);
    const prompting = this.tool !== undefined || this.windowArmed();
    const modal = this.paletteOpen() || this.exportOpen() || this.snapshotsOpen() || this.setCrsOpen() || this.convertCrsOpen() || this.commandHelpOpen() || this.plotOpen() || this.plotCheckFromPlot() || this.dialog() !== null;
    // Command UI PRD D43: R turns the part that is moved or placed, with no Enter; the command line takes every other key.
    if (!typing && !modal && !(e.ctrlKey || e.metaKey || e.altKey) && this.tool instanceof CommandSession && this.tool.key(e.key)) {
      e.preventDefault();
      this.updateMeasure();
      return;
    }
    const keymap = this.keymap();
    const emptyLine = e.target instanceof HTMLInputElement && e.target.hasAttribute('data-viewer-command-input') && e.target.value === '';
    const command = commandOfKey(keymap, e, { typing, emptyLine, prompting, modal });
    if (command !== null) {
      // Delete with nothing selected starts no ERASE (as before).
      if (command === 'erase' && this.selection.size === 0) return;
      if (isNativeClipboardKey(keymap, e, command)) return;
      e.preventDefault();
      this.runQuietly = QUIET_COMMANDS.has(command);
      try {
        this.runCommand(command);
      } finally {
        this.runQuietly = false;
      }
      return;
    }
    if (e.key === 'Escape' && !(e.ctrlKey || e.metaKey || e.altKey) && !prompting && !modal && !typing) this.selection.escape();
  }

  /** Toggles a status-bar aid by its command (§4.3). */
  private toggleAid(id: AidToggle | 'link'): void {
    this.setAid(id, !(id === 'link' ? this.linkMode() : this.aids()[id]));
  }

  /**
   * A double click's gesture (§4.4, D28): the keymap picks the command by the modifiers and by what lies under the
   * pointer. The selection as it was before the click sequence is put back first, and the style gestures leave no grip
   * pending hot (D27). Only with no command running: a command's double click is two picks.
   */
  private gestureClick(e: MouseEvent): void {
    const before = this.selectionBefore;
    this.selectionBefore = null;
    const running = this.tool !== undefined;
    // Styles PRD D7: a command's double click is its two picks and then the same point once more, marked double (PLANE
    // follows the lines connected to the one clicked).
    if (this.tool instanceof CommandSession && this.lastToolPick !== null) {
      this.tool.pick(this.lastToolPick, this.measureContext(), { double: true });
      this.updateMeasure();
      return;
    }
    // Simulation PRD D36: on an instrument it opens the instrument's window.
    const pressed = running || !this.pcbDesign ? null : this.shapeAt(e.clientX, e.clientY);
    if (pressed !== null && this.simulation.instruments().some(({ handle }) => handle === pressed.handle)) {
      this.pendingHot = [];
      this.instrumentRequested.emit(pressed.handle);
      return;
    }
    // Command UI PRD D39: on a pad or an unrouted line it draws a track from there.
    const box = this.canvas.getBoundingClientRect();
    const from = running || !this.editSession.editing ? null : this.routeStartAt([e.clientX - box.left, e.clientY - box.top]);
    if (from !== null) {
      if (before !== null) this.selection.apply(before, 'replace');
      this.routeFrom = from;
      this.runCommand('pcbRoute');
      return;
    }
    const shape = running ? null : this.shapeAt(e.clientX, e.clientY);
    const command = commandOfGesture(this.keymap(), e, shape !== null, running);
    if (command === null) return;
    this.pendingHot = [];
    if (before !== null) this.selection.apply(before, 'replace');
    this.gestureShape = shape;
    this.runQuietly = true;
    try {
      this.runCommand(command);
    } finally {
      this.gestureShape = null;
      this.runQuietly = false;
    }
  }

  /** What the style commands act on: the gesture's shape, or the one shape selected. */
  private styleSubject(): SelectedEntity | null {
    if (this.gestureShape !== null) return this.gestureShape;
    const selected = this.selection.entities();
    return selected.length === 1 ? selected[0] : null;
  }

  /** What Paste style and Apply current properties act on: the gesture's shape, or the selection. */
  private styleTargets(): SelectedEntity[] {
    return this.gestureShape !== null ? [this.gestureShape] : this.selection.entities();
  }

  /** Copy with a base point, and Paste at a point: a command that asks for one point, as the others do. */
  private pointCommand(id: string, prompt: string, then: (point: Vec2) => void): void {
    this.startDrafting(id, async (io) => {
      const point = await io.point({ prompt });
      if (isPoint(point)) then(point);
    });
  }

  /** The drafting aids as the library's settings, with a design's grid as the snap spacing (§5.6 B9). */
  private snapSettings(): InputSettings {
    const settings = inputSettings(this.aids(), this.angleUnit());
    const grid = this.pcbGridOf(this.sketch);
    return grid === null ? settings : { ...settings, snapSpacing: grid };
  }

  /** Select All (§5.45): everything drawn as vectors in the open layout; the command line says how many. */
  private selectAll(): number {
    const found = this.selection.all(this.measureContext());
    this.selectedAll = this.selection.size;
    this.log(found > 0 ? `${found} ${this.lang.t(keyOf('message', 'quickSelectFound'))}` : this.lang.t(keyOf('message', 'quickSelectNone')));
    return found;
  }

  private measureContext(): MeasureContext {
    const pixel = this.sketch.getView().pixel;
    return {
      radius: SNAP_APERTURE * devicePixelRatio * pixel,
      snaps: this.snaps,
      drawn: this.measuredCells,
      hidden: this.hiddenLayers(),
      snapHidden: this.snapHiddenLayers(),
      edits: this.sketch.layout?.owner,
      ...(this.sketch.below() ? { mirrored: true } : {}),
      input: {
        settings: this.snapSettings(),
        acquired: this.acquisition.points,
        pixels: devicePixelRatio * pixel,
        kinds: new Set(this.aids().kinds),
      },
    };
  }

  /**
   * After a frame (§5.24): the cells it drew as vectors in the measured layout are where the tool snaps; their snaps
   * that are lacking are asked for, and those of the cells the view let go of go too.
   */
  private measureFrame(layout: OpenedLayout, drawn: readonly number[]): void {
    this.measuredCells = drawn.map((cell) => layout.firstCell + cell);
    this.snaps.retain((cell) => {
      const target = this.viewOfCell(cell);
      return target !== null && target.tiled.hasCell(target.local);
    });
    const wanted = this.snaps.ask(this.measuredCells);
    if (wanted.length > 0) this.send({ type: 'snaps', cells: wanted });
    this.snapsReady.set(this.measuredCells.every((cell) => this.snaps.has(cell)));
    // The marks follow the cells drawn as vectors (§5.42), and come and go with linked mode and the lease (§5.53).
    if (this.linkMarksWanted() ? this.linkMarkKey !== this.measuredCells.join(',') : this.linkMarkKey !== '') this.refreshLinkMarks();
    this.updateMeasure();
  }

  private scheduleMeasure(): void {
    if (this.measureHandle !== 0) return;
    this.measureHandle = requestAnimationFrame(() => {
      this.measureHandle = 0;
      this.updateMeasure();
    });
  }

  /** The cursor snapped in the current view, the overlay and the readout; without a tool, the selection (§5.37). */
  private updateMeasure(): void {
    const tool = this.tool;
    if (!this.renderer) return;
    const canvas = this.canvas;
    const view = this.sketch.getView();
    const selected = this.selectionOverlay(view, canvas);
    const planned = this.plannedLines();
    if (planned !== null) this.plannedPlace.set(plannedTransform(planned.origin, cssMapper(view, canvas)));
    if (!tool) {
      this.overlay.set(selected.selected.length + selected.selectedDots.length + selected.linkDots.length + selected.typedMarks.length + selected.danglingMarks.length + selected.grips.length === 0 && selected.window === null && selected.lasso === null ? null : { ...EMPTY_OVERLAY, ...selected });
      return;
    }
    tool.hover(this.hoverCss === null ? null : worldAt(view, canvas, this.hoverCss), this.measureContext());
    // A command's preview can be every outline of a large selection (Move after an import): one mapper per frame (S7).
    const css = cssMapper(view, canvas);
    const cursor = tool.cursor;
    // The first point of an area closes it: its marker is an endpoint's.
    const kind: SnapKind | null = cursor?.snap?.kind ?? (cursor?.closes ? 'endpoint' : null) ?? (cursor?.guide ? guideSnapKind(cursor.guide) : null);
    const at = cursor !== null && kind !== null ? css(cursor.point) : null;
    const marker = at !== null && kind !== null ? { x: at[0], y: at[1], d: SNAP_GLYPHS[kind], kind } : null;
    if (tool instanceof CommandSession) {
      // The preview (§5.34): what the command would draw at the cursor. A ray reaches past the view's corners.
      const reach = 4 * Math.hypot(canvas.width, canvas.height) * view.pixel;
      const outlines = previewOutlines(tool.preview(), reach);
      const svg = (outline: readonly Vec2[]) => outline.map((point) => css(point).join(',')).join(' ');
      const from = tool.request?.from;
      this.overlay.set({
        band: '',
        closed: false,
        points: from === undefined ? [] : [css(from)],
        marker,
        shown: this.shownOf(tool.request).map(({ outline, color, wire, found }) => ({ points: svg(outline), color, wire, found })),
        preview: outlines.filter((outline) => outline.length > 1).map(svg),
        dots: outlines.filter((outline) => outline.length === 1).map((outline) => css(outline[0])),
        highlight: tool.highlight === null ? [] : previewOutlines([tool.highlight], reach).map(svg),
        ...this.aidsOverlay(tool, view, canvas),
        ...selected,
      });
      this.updateCoordinates();
      return;
    }
    const outline = tool.outline();
    this.overlay.set({
      ...EMPTY_OVERLAY,
      band: outline.points.map((point) => css(point).join(',')).join(' '),
      closed: outline.closed,
      points: tool.measurement.points.map(css),
      marker,
    });
    const result = tool.result();
    const [from, to] = tool.measurement.points;
    this.ground.show(result?.kind === 'distance' && tool.measurement.done ? { from, to } : null);
    this.readout.set(result === null ? [] : measureReadout(result, this.angleUnit(), this.lengthScale()).map((row) => ({ ...row, ...READOUT_NAMES[row.label] })));
    // The coordinate readout shows the snapped point.
    this.updateCoordinates();
  }

  /**
   * The drafting aids at the cursor (§5.39): the dotted guide lines and the tooltip naming them, the `+` of each acquired
   * point, and dynamic input's box. Resting the cursor on a snap acquires it, and resting again releases it.
   */
  private aidsOverlay(tool: CommandSession, view: View, canvas: HTMLCanvasElement): Pick<MeasureOverlay, 'guides' | 'acquired' | 'tip' | 'legs' | 'held' | 'tapMarker'> {
    const css = cssMapper(view, canvas);
    const aids = this.aids();
    const cursor = tool.cursor;
    const request = tool.request;
    // Acquiring: a snap the cursor rests on for half a second. A timer re-checks, since a rest has no pointer moves.
    clearTimeout(this.acquireTimer);
    const tracking = aids.otrack || aids.kinds.includes('extension') || aids.kinds.includes('parallel');
    if (tracking && cursor?.snap && request !== null) {
      const context = this.measureContext();
      const primitive = context.snaps.pickObject(cursor.snap.point, context.radius, context.drawn, context.hidden, context.edits)?.primitive ?? null;
      const found = this.acquisition.rest(acquiredAt(cursor.snap.point, primitive), performance.now());
      if (found) this.scheduleMeasure();
      else this.acquireTimer = setTimeout(() => this.scheduleMeasure(), ACQUIRE_MS + 20);
    } else {
      this.acquisition.rest(null, performance.now());
    }
    const guide = cursor?.guide ?? null;
    const unit = this.angleUnit();
    let tip: MeasureOverlay['tip'] = null;
    const at = cursor === null ? null : css(cursor.point);
    if (guide !== null && at !== null) {
      const label = this.lang.t(`app.guide${guide.kind[0].toUpperCase()}${guide.kind.slice(1)}`);
      const text =
        guide.distance !== undefined && guide.angle !== undefined
          ? `${label}: ${formatDrawingLength(guide.distance, this.lengthScale())} < ${formatAngle(bearingFromAngle(guide.angle - this.ucs.active().angle), unit, 2)}`
          : cursor!.snap !== null
            ? `${this.lang.t(SNAP_LABELS[cursor!.snap.kind])}: ${label}`
            : label;
      tip = { x: at[0] + 14, y: at[1] + 28, text };
    }
    // Dividing a parcel (surveying PRD D23): the area of the part the line cuts off, in the user's unit, above the
    // pointer: dynamic input's box is below it.
    const live = at === null ? null : tool.liveArea();
    if (live !== null && at !== null) {
      const area = formatDrawingArea(live, this.lengthScale(), { suffix: true, decimals: 2 });
      tip = { x: at[0] + 14, y: at[1] - 16, text: tip === null ? area : `${area} · ${tip.text}` };
    }
    // Dynamic input: the live distance and bearing from the base point, in the readout's unit.
    const from = request?.from;
    const dynWanted = aids.dyn && request !== null && cursor !== null && this.hoverCss !== null && (request.kind === 'point' || request.kind === 'distance' || request.kind === 'angle');
    // Point-on-shape PRD D11, D18: one panel, DYN on or off. Hovering it follows the cursor; held, it stays beside its point.
    const panel = tool.panel();
    const anchor = panel === null ? null : panel.held ? css(panel.anchor ?? panel.point) : this.hoverCss;
    // Leftovers PRD D28: while a height is chosen, its list is at the click and nothing else.
    const choice = tool.heightChoice();
    if (choice !== null) {
      const [x, y] = css(choice.point);
      const open = this.heightMenu();
      if (open === null || open.choice !== choice || open.x !== x || open.y !== y) this.heightMenu.set({ x, y, choice });
    } else if (this.heightMenu() !== null) this.heightMenu.set(null);
    // Leftovers PRD D29: the Z box, with DYN off only where there is a height to see.
    const box = tool.heightBox();
    const height = box !== null && (aids.dyn || box.typed || box.several || box.height !== null || panel?.free === true) ? box : null;
    if (choice !== null) {
      this.dyn.set(null);
    } else if (panel !== null && anchor !== null) {
      const { x, y, flipX, flipY } = this.panelPlace(anchor, canvas);
      this.dyn.set({ ...this.dynFields(cursor, from, request?.kind === 'point' && from !== undefined, unit), x, y, flipX, flipY, panel, showDyn: dynWanted && !panel.held, height });
    } else if ((dynWanted || height !== null) && cursor !== null && this.hoverCss !== null) {
      this.dyn.set({ ...this.dynFields(cursor, from, request?.kind === 'point' && from !== undefined, unit), x: this.hoverCss[0], y: this.hoverCss[1], flipX: false, flipY: false, panel: null, showDyn: dynWanted, height });
    } else if (this.dyn() !== null) {
      this.dyn.set(null);
    }
    const legs: MeasureOverlay['legs'] = [];
    if (panel !== null) {
      // D19: two dimension-like legs, labelled with their box's letter and value.
      const label = (field: PanelField, letter: string) => `${letter} ${formatDrawingLength(panel.fields.find((f) => f.field === field)?.value ?? 0, this.lengthScale())}`;
      // Extend's panel (line tools PRD D19) labels its legs with its own boxes: the change from the original end, the length
      // from the fixed one.
      const extend = panel.fields.some((f) => f.field === 'delta');
      panel.legs.forEach((leg, i) => {
        if (leg.length < 2) return;
        const points = leg.map((point) => css(point));
        const middle = points[Math.floor((points.length - 1) / 2)];
        const next = points[Math.floor(points.length / 2)];
        legs.push({
          id: i === 0 ? 'a' : 'b',
          points: points.map((p) => p.join(',')).join(' '),
          label: { x: (middle[0] + next[0]) / 2 + 6, y: (middle[1] + next[1]) / 2 - 6, text: extend ? (i === 0 ? label('delta', 'Δ') : label('total', 'L')) : i === 0 ? label('near', 'A') : label('far', 'B') },
        });
      });
    }
    const preview = this.tapPreview;
    const tapAt = preview === null ? null : css(preview.world);
    return {
      guides: guide === null ? [] : guide.lines.map((line) => line.map((point) => css(point).join(',')).join(' ')),
      acquired: this.acquisition.points.map((a) => css(a.point)),
      tip,
      legs,
      held: panel?.held === true ? { x: css(panel.point)[0], y: css(panel.point)[1] } : null,
      tapMarker: tapAt === null ? null : { x: tapAt[0], y: tapAt[1] },
    };
  }

  /** Dynamic input's own numbers at the cursor: the live distance and bearing from the base point, in the readout's unit. */
  private dynFields(cursor: CommandSession['cursor'], from: Vec2 | undefined, polar: boolean, unit: ReadoutAngleUnit | 'dms') {
    const point = cursor?.point ?? [0, 0];
    const dx = point[0] - (from?.[0] ?? point[0]);
    const dy = point[1] - (from?.[1] ?? point[1]);
    return {
      polar,
      relative: polar,
      distance: from === undefined ? '' : formatDrawingLength(Math.hypot(dx, dy), this.lengthScale()),
      // Styles PRD D37: in the active system, as a typed `@d<a` is read (parsePointEntry).
      angle: from === undefined ? '' : formatAngle(bearingFromAngle(Math.atan2(dy, dx) - this.ucs.active().angle), unit, 2),
    };
  }

  /**
   * Where the panel stands by its point (D20, D24): whether it sits left of / above the point, and the point's x it is
   * placed from. The edges choose first: near the right and the bottom, which keeps clear of the ↵ button, it flips. A
   * canvas narrower than the panel beside its point (a phone's) slides it across to stay on the canvas, still above or
   * below the point. A tool window over the drawing hides the panel as an edge would, so the first of the four placements
   * that stays above the ↵ strip and under nothing but the viewer's own is taken. Where none does, on a canvas that is low for the
   * four boxes of a point's coordinates, it slides down or up to stay whole. The panel's size is its own once shown.
   */
  private panelPlace(anchor: readonly [number, number], canvas: HTMLCanvasElement): { x: number; y: number; flipX: boolean; flipY: boolean } {
    const box = this.layer().nativeElement.querySelector<HTMLElement>('[data-viewer-panel]');
    // Its first showing is placed by the estimate: once drawn, it is placed again by its own size.
    if (box === null) afterNextRender(() => this.scheduleMeasure(), { injector: this.injector });
    const width = box?.offsetWidth || PANEL_WIDTH;
    const height = box?.offsetHeight || PANEL_HEIGHT;
    const bottom = canvas.clientHeight - PANEL_BOTTOM_CLEAR;
    const edges: [boolean, boolean] = [anchor[0] + PANEL_OFFSET + width > canvas.clientWidth, anchor[1] + PANEL_OFFSET + height > bottom];
    const rect = canvas.getBoundingClientRect();
    const place = ([flipX, flipY]: readonly [boolean, boolean]) => {
      const beside = flipX ? anchor[0] - PANEL_OFFSET - width : anchor[0] + PANEL_OFFSET;
      const left = Math.min(Math.max(beside, 0), Math.max(0, canvas.clientWidth - width));
      const top = flipY ? anchor[1] - PANEL_OFFSET - height : anchor[1] + PANEL_OFFSET;
      // Its corners, a pixel in, and its middle.
      const points = [[left + 1, top + 1], [left + width - 1, top + 1], [left + 1, top + height - 1], [left + width - 1, top + height - 1], [left + width / 2, top + height / 2]];
      const clear =
        top >= 0 &&
        top + height <= bottom &&
        points.every(([x, y]) => {
          const over = document.elementFromPoint(rect.left + x, rect.top + y);
          return over === null || this.sketch.elements?.host.contains(over) === true;
        });
      const kept = Math.max(0, Math.min(top, bottom - height));
      return { x: anchor[0] + left - beside, y: anchor[1] + kept - top, flipX, flipY, clear };
    };
    const placements = ([edges, [!edges[0], edges[1]], [edges[0], !edges[1]], [!edges[0], !edges[1]]] as const).map(place);
    const { x, y, flipX, flipY } = placements.find((p) => p.clear) ?? placements[0];
    return { x, y, flipX, flipY };
  }

  /**
   * The marks of the typed numbers that differ and nobody settled (annotation PRD D23), in CSS pixels, in view. They are the overlay's
   * alone: never written into the drawing and never plotted. Only model space shows them: the rows know no sheet.
   */
  private typedMarksOnScreen(view: View, canvas: HTMLCanvasElement): [number, number][] {
    if (this.sketch.kind !== 'model') return [];
    const marks = this.annotate.marks();
    if (marks.length === 0) return [];
    const css = cssMapper(view, canvas);
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    const found: [number, number][] = [];
    for (const mark of marks) {
      const at = css([mark.at[0], mark.at[1]]);
      if (at[0] >= 0 && at[1] >= 0 && at[0] <= width && at[1] <= height) found.push([at[0], at[1]]);
    }
    return found;
  }

  /** PCB PRD §5.5 C9: the active sheet's wire ends that touch nothing, in CSS pixels, in view; the overlay's alone. */
  private danglingOnScreen(view: View, canvas: HTMLCanvasElement): [number, number][] {
    const dangling = this.pcbDangling();
    if (dangling === null || dangling.owner !== this.activeOwner() || dangling.ends.length === 0) return [];
    const css = cssMapper(view, canvas);
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    return dangling.ends.map(([x, y]) => css([x, y])).filter(([x, y]) => x >= 0 && y >= 0 && x <= width && y <= height).map(([x, y]) => [x, y]);
  }

  /** D58: the enclosures' lines on the board in view, for its 3D window. */
  enclosureRuns(): readonly number[] {
    const board = this.boards.active();
    return board === null ? [] : this.enclosures.runsOf(board.id);
  }

  /** §5.10 T7: the board in 3D and the model files it names, as the worker reads the design now; a null board for no design. */
  async board3d(): Promise<Board3DFacts> {
    if (!this.pcbDesign) return { board: null, models: [], maskColor: '', silkColor: '' };
    const { board, models, maskColor, silkColor } = await this.annotation.ask({ kind: 'pcbBoard3d' });
    return { board, models, maskColor, silkColor };
  }

  /** Multi-board PRD D45: the nets the user lit, for the 3D window; a new list only when they are other nets. */
  readonly litNets = computed(() => this.pcbOverlay.probe()?.nets ?? [], { equal: (a, b) => a.join('\n') === b.join('\n') });
  async litCopper(nets: readonly string[]): Promise<readonly Item3D[]> {
    return (await this.annotation.ask({ kind: 'pcbLitCopper', nets })).items;
  }

  /** What the board in view belongs to (multi-board PRD D23): its implementation's other boards, its enclosures, and what else stands in those. */
  private readonly boardsWish = computed(() => {
    const active = this.boards.active();
    const enclosures = this.enclosures.drawings();
    if (active === null || (enclosures.length === 0 && this.boards.beside().length < 2)) return null;
    const key = this.key();
    return {
      enclosures,
      designs: [{ key, id: linkIdOf(key), name: this.name() }, ...designsBeside(key, enclosures, this.links.sources())],
      others: [key],
      implementations: { [key]: active.implementation },
    };
  });
  readonly rest: Board3DSource['rest'] = {
    live: this.live,
    drawingKey: () => this.key(),
    wholeDrawing: async () => (await this.annotation.ask({ kind: 'wholeDrawing' })).records,
    wish: () => this.boardsWish(),
    board: () => this.boards.active()?.id ?? null,
    implementation: () => this.boards.active()?.implementation ?? null,
  };

  /** §5.10 T7: the mask's and the silkscreen's colours set in the design, as one step (the 3D window's choice). */
  setBoardColors(mask: string, silk: string): void {
    if (!this.pcbDesign) return;
    if (!this.editSession.editing) {
      this.log(this.elsewhereText());
      return;
    }
    this.modify('pcbBoardColors', [], { kind: 'pcb', op: { op: 'boardColors', mask, silk } });
  }

  /** §5.6 B2: asks the worker for the board's state (frozen, the changes that wait, the tray); null for a drawing that is no design. */
  private async refreshBoard(): Promise<void> {
    if (!this.pcbDesign) {
      if (this.pcbBoard() !== null) this.pcbBoard.set(null);
      this.pcbOverlay.clear();
      this.forgetBoardViews(new Set());
      return;
    }
    this.refreshBoardView();
    try {
      const { state } = await this.annotation.ask({ kind: 'pcbBoard' });
      // The answer for a board that was left meanwhile: the one in view has its own on the way.
      if (state === null || state.board === (this.boards.active()?.id ?? state.board)) this.pcbBoard.set(state);
    } catch {
      // A drawing closed or opened again meanwhile: the next edit asks again.
    }
  }

  private boardViewTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Command UI PRD D43: the nets whose unrouted lines the running command draws, so the overlay leaves its own out. After a move those are the
   * lines of before it, until the worker answers with the board's new ones (`refreshBoardView`).
   */
  private showUnrouted(nets: ReadonlySet<number> | undefined): void {
    if (nets === undefined && this.partsMoved) return;
    if (nets === undefined && this.pcbOverlay.moving().size === 0) return;
    this.pcbOverlay.moving.set(nets ?? new Set());
  }
  private partsMoved = false;

  /**
   * §5.6 B4, B6 (D12): the ratsnest and the pours' fills, asked of the worker a moment after the edits stop; the old ones stay on
   * screen meanwhile. The worker refills only the zones whose copper changed. Every board on screen has its own (multi-board PRD D2); one that
   * is not is asked for when it comes back.
   */
  private refreshBoardView(): void {
    if (this.boardViewTimer !== null) clearTimeout(this.boardViewTimer);
    this.boardViewTimer = setTimeout(() => {
      this.boardViewTimer = null;
      const active = this.boards.active();
      const wanted = this.boards.all().filter((board) => board === active || this.sketchOf(board.owner)?.isShown() === true);
      this.forgetBoardViews(new Set(wanted.map(({ owner }) => owner)));
      for (const board of wanted) void this.askBoardView(board.id);
    }, BOARD_VIEW_DELAY);
  }

  /** The user made a board or an implementation: its tab opens when the worker has made it. */
  private boardAwaited = false;

  /** The form of a board or an implementation is answered (multi-board PRD D2, D42). */
  protected answerBoardForm(changes: readonly BoardsChange[]): void {
    this.boardAwaited = changes.some((change) => change.do === 'new' || change.do === 'newImplementation');
    this.answerDialog(changes);
  }

  /** "Send to board" is answered: the light on its parts goes out. */
  protected sent(answer: SendAnswer | null): void {
    this.answerDialog(answer);
    this.pcbBoards.light(null);
  }

  /** "Suggest a split" is answered: the new implementation is shown when the worker has made it, and the light on its parts goes out. */
  protected splitAnswered(answer: SplitAnswer | null): void {
    this.boardAwaited = answer !== null;
    this.answerDialog(answer);
    this.pcbBoards.light(null);
  }

  /** The Board window's name and colour of a board, or the name of an implementation. */
  boardForm(about: BoardFormRequest): void {
    this.startDrafting('pcbBoardForm', boardFormCommand(about));
  }

  /** The Board window's "Send": these parts to another board (D8). */
  sendParts(parts: readonly number[]): void {
    this.startDrafting('pcbSend', sendToBoardCommand(parts));
  }

  /** Lights parts up on every sheet and board, until the next selection; null puts the light out. */
  private async lightParts(parts: readonly number[] | null): Promise<void> {
    const seq = ++this.probeSeq;
    if (parts === null) {
      void this.probeSelection();
      return;
    }
    const { probe } = await this.annotation.ask({ kind: 'pcbProbe', owner: '', handles: [], parts });
    if (seq !== this.probeSeq) return;
    this.pcbOverlay.probe.set(probe);
    this.placePcbOverlays();
  }

  private async askBoardView(board: number): Promise<void> {
    try {
      const { view } = await this.annotation.ask({ kind: 'pcbBoardView', ...this.layerAsked() }, board);
      if (view === null || !this.boards.all().some(({ id }) => id === view.board)) return;
      this.pcbOverlay.viewArrived(view);
      this.partsMoved = false;
      this.showUnrouted(this.tool instanceof CommandSession ? this.tool.request?.unrouted : undefined);
      this.showPcbFills(view);
      this.placePcbOverlays();
      // The pads are new ones: the one under the pointer may be on another net now, and what is selected may stand elsewhere.
      this.showPad();
      if (this.pcbOverlay.probe() !== null) void this.probeSelection();
    } catch {
      // Asked again with the next edit.
    }
  }

  /** The boards whose fills the renderer holds, by their owners. */
  private readonly filled = new Set<string>();

  /**
   * A board's fills to the renderer, which lays them under its vectors (followups PRD D20, #894): the other sides', then the active
   * side's.
   */
  private showPcbFills({ owner, fillTiles }: PcbBoardView): void {
    const renderer = this.renderer;
    if (renderer === undefined) return;
    const [below, active] = pcbFillSets(owner);
    for (const [key, tiles] of [
      [below, fillTiles.below],
      [active, fillTiles.active],
    ] as const) {
      if (tiles.length === 0) renderer.deleteTileSet(key);
      else renderer.setTileSet(key, tiles);
    }
    this.filled.add(owner);
    this.schedule();
  }

  /** Lets go of the overlays and the fills of every board but these. */
  private forgetBoardViews(kept: ReadonlySet<string>): void {
    this.pcbOverlay.keepOnly(kept);
    for (const owner of [...this.filled]) {
      if (kept.has(owner)) continue;
      for (const key of pcbFillSets(owner)) this.renderer?.deleteTileSet(key);
      this.filled.delete(owner);
    }
  }

  /** The overlay's paths changed while the panes may be still: each one places them now. */
  private placePcbOverlays(): void {
    for (const sketch of this.sketches()) this.pcbOverlay.updateOverlay(sketch);
  }

  /**
   * §5.6 B3: cross-probing. What is selected in a design, on a sheet or on the board, names its parts and nets; every pane draws
   * them. An empty selection clears it.
   */
  private async probeSelection(): Promise<void> {
    const owner = this.activeOwner();
    const handles = [...this.selection.handles];
    if (!this.pcbDesign || owner === null || handles.length === 0) {
      if (this.pcbOverlay.probe() !== null) this.pcbOverlay.probe.set(null);
      if (this.padCss === null && this.padTip() !== null) this.padTip.set(null);
      return;
    }
    const seq = ++this.probeSeq;
    try {
      const { probe } = await this.annotation.ask({ kind: 'pcbProbe', owner, handles });
      if (seq !== this.probeSeq) return;
      this.pcbOverlay.probe.set(probe.boards.length + probe.sheets.length === 0 ? null : probe);
      // A finger doesn't rest on a wire: the tap that selected it says what it joins.
      if (this.padCss === null && !matchMedia('(hover: hover)').matches) this.sayNet(probe.about, this.coordinateCss);
      this.placePcbOverlays();
    } catch {
      // Asked again with the next selection.
    }
  }

  private probeSeq = 0;

  /**
   * SILKIMAGE's image (§5.9 A8): where the worker says it lies, its file downloaded and drawn to a canvas, its pixels the answer. Null
   * when it is no image of the board or its file cannot be read.
   */
  private async answerSilkImage(ask: PcbQuery): Promise<void> {
    try {
      const { answer } = await this.annotation.ask({ kind: 'pcbAdvanced', ask });
      const facts = answer as PcbImageFacts | null;
      if (facts === null) {
        this.answerDialog(null);
        return;
      }
      const bitmap = await createImageBitmap(await this.drawingFiles.download(this.key(), facts.fileId));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d');
      if (context === null) {
        this.answerDialog(null);
        return;
      }
      context.drawImage(bitmap, 0, 0);
      const pixels: SilkImagePixels = { width: bitmap.width, height: bitmap.height, rgba: context.getImageData(0, 0, bitmap.width, bitmap.height).data, matrix: facts.matrix };
      bitmap.close();
      this.answerDialog(pixels);
    } catch {
      this.answerDialog(null);
    }
  }

  /** The current layer, for what the worker works out with it (command UI PRD D32). */
  private layerAsked(): { layer?: string } {
    const layer = this.currentLayer.state();
    return layer === null ? {} : { layer: layer.name };
  }

  // ─── The Parts window (command UI PRD D44) ───

  /** The part PLACE takes next, when the window gave one before the command ran. */
  private partToPlace: PlaceAnswer | null = null;
  /** The part being dragged from the window: what reads it, once it is dropped. */
  private draggedPart: (() => Promise<PlaceAnswer | null>) | null = null;

  async designParts(): Promise<PcbDesignParts> {
    const none: PcbDesignParts = { components: [], waiting: [] };
    if (!this.pcbDesign) return none;
    const { answer } = await this.annotation.ask({ kind: 'pcbAdvanced', ask: { q: 'parts' } });
    return (answer as PcbDesignParts | null) ?? none;
  }

  async designChoice(component: number): Promise<PlaceChoice | null> {
    const { answer } = await this.annotation.ask({ kind: 'pcbAdvanced', ask: { q: 'componentChoice', component } });
    return answer as PlaceChoice | null;
  }

  /** The chosen part follows the pointer: it answers the PLACE that waits for one, or starts PLACE. The keyboard goes to the drawing, where R turns it. */
  placePart(answer: PlaceAnswer): void {
    if (!this.editSession.editing) {
      this.log(this.elsewhereText());
      return;
    }
    // On the board a part goes on the board's grid.
    const part: PlaceAnswer = 'waiting' in answer ? answer : { ...answer, grid: this.pcbBoard()?.grid ?? BOARD_GRID.mm };
    if (this.placingPart()) this.answerDialog(part);
    else {
      this.partToPlace = part;
      this.runCommand('pcbPlace');
    }
    this.canvas.focus({ preventScroll: true });
  }

  partDragged(read: (() => Promise<PlaceAnswer | null>) | null): void {
    this.draggedPart = read;
  }

  cancelPart(): void {
    if (this.placingPart()) this.answerDialog(null);
    this.canvas.focus({ preventScroll: true });
  }

  /** A part let go on the drawing: one of it is placed there. */
  private async dropPart(event: DragEvent, sketch: SketchView, read: () => Promise<PlaceAnswer | null>): Promise<void> {
    this.pressed(sketch, 0);
    const rect = this.canvas.getBoundingClientRect();
    const css: [number, number] = [event.clientX - rect.left, event.clientY - rect.top];
    const world = worldAt(this.sketch.getView(), this.canvas, css);
    const answer = await read();
    if (answer === null) return;
    if ('waiting' in answer && this.partsOnBoard()) {
      this.placeFromTray(answer.waiting);
      this.trayOnce = true;
    } else this.placePart('waiting' in answer ? answer : { ...answer, once: true });
    this.dropped = { world, css };
  }

  /** What a line of the Board window's list does (D45). */
  runBoardTodo(action: BoardTodoAction): void {
    switch (action) {
      case 'schematic':
        // An empty design: its parts begin there.
        this.showPcbSpace('sheet');
        this.runCommand('pcbPlace');
        return;
      case 'openEnd':
        this.showPcbSpace('board');
        this.showOpenEnd();
        return;
      case 'check':
        this.runCommand(PCB_DRC);
        return;
      default:
        this.runCommand(action);
    }
  }

  /** §5.6 B5: ROUTE and DRAG's board, read by the worker. AUTOROUTE's has the ratsnest too. */
  private async answerRouteBoard(ratsnest = false): Promise<void> {
    try {
      const { board } = await this.annotation.ask({ kind: 'pcbRouteBoard', ratsnest, ...this.layerAsked() });
      const layerNames = Array.from({ length: board?.copperCount ?? 0 }, (_, copper) => {
        const layer = this.layerOfCopper(copper);
        return layer === null ? String(copper + 1) : this.layerText(layer);
      });
      this.answerDialog(board === null ? null : { ...board, layerNames, autoroute: this.autorouteSettings.of(this.key(), board.copperCount) });
    } catch {
      this.answerDialog(null);
    }
  }

  /** AUTOROUTE's settings were chosen: they are there the next time too. */
  protected routeWith(settings: AutorouteSettings): void {
    this.autorouteSettings.keep(this.key(), settings);
    this.answerDialog(settings);
  }

  /** §5.6 B2 (D4): Freeze stops the board's sync; Unfreeze applies what waited, as one undoable step. */
  setFrozen(frozen: boolean): void {
    if (!this.pcbDesign) return;
    if (!this.editSession.editing) {
      this.log(this.elsewhereText());
      return;
    }
    this.modify(frozen ? 'pcbFreeze' : 'pcbUnfreeze', [], { kind: 'pcb', op: { op: 'freeze', frozen } });
  }

  /** §5.6 B9 (D10): the board's grid and the design's display unit, as one undoable step. */
  setBoardUnits(change: { grid?: number; gridUnit?: string; displayUnit?: string }): void {
    const board = this.pcbBoard();
    if (!this.pcbDesign || board === null) return;
    if (!this.editSession.editing) {
      this.log(this.elsewhereText());
      return;
    }
    const op = { op: 'units' as const, grid: change.grid ?? board.grid, gridUnit: change.gridUnit ?? board.gridUnit, displayUnit: change.displayUnit ?? board.displayUnit };
    this.modify('pcbUnits', [], { kind: 'pcb', op });
  }

  /** §5.6 B2: the tray's "Place": PLACEBOARD with that part, on the board. */
  placeFromTray(part: number): void {
    this.trayPart = part;
    this.runCommand('pcbPlaceBoard');
  }

  /** The tray part PLACEBOARD takes; null takes the tray's first. Used once. */
  private trayPart: number | null = null;
  /** That part was dragged to the board: PLACEBOARD ends with it. */
  private trayOnce = false;

  /** PLACEBOARD's part (§5.6 B2): the one the tray chose, else the first; on the board, which is model space. None left: the line says so. */
  private async answerTray(placed: readonly number[]): Promise<void> {
    const part = this.trayPart;
    const once = this.trayOnce;
    this.trayPart = null;
    this.trayOnce = false;
    try {
      const { choice } = await this.annotation.ask({ kind: 'pcbTray', part, placed });
      if (choice === null) this.log(this.lang.t(keyOf('message', 'pcbTrayEmpty')));
      else this.showPcbSpace('board');
      this.answerDialog(choice === null ? null : { ...choice, once });
    } catch {
      this.answerDialog(null);
    }
  }

  /** Asks the worker for a design's sheet's wire ends that touch nothing, and draws them (C9). */
  private async refreshDangling(owner: string | null): Promise<void> {
    if (!this.pcbDesign || owner === null) {
      if (this.pcbDangling() !== null) this.pcbDangling.set(null);
      return;
    }
    try {
      const { ends, offGrid } = await this.annotation.ask({ kind: 'pcbDangling', owner });
      this.pcbDangling.set({ owner, ends, offGrid });
      this.updateMeasure();
    } catch {
      // A drawing closed or opened again meanwhile: the next edit or sheet asks again.
    }
  }

  /**
   * The selection as the overlay draws it (§5.37): the outlines of what is selected among the cells the view draws as
   * vectors and the edit layer, the window a mouse drags or a finger's first tap opened, to the cursor (§5.53), and the
   * nodes.
   */
  private selectionOverlay(view: View, canvas: HTMLCanvasElement): Pick<MeasureOverlay, 'selected' | 'selectedDots' | 'linkDots' | 'typedMarks' | 'danglingMarks' | 'grips' | 'window' | 'lasso'> {
    const selection = this.selection;
    // A tab that lost the lease selects nothing (§5.36).
    if (!this.editSession.editing) selection.clear();
    // A finger's rectangle from its first tap, or a mouse's window from its press (§5.53), to the cursor.
    const corner = selection.corner ?? this.dragFrom;
    // Every outline point of the selection, each frame: the pixel ratio and the canvas's size are read once (S7: per
    // point, they cost an imported survey's 80,000 outlines about 60 ms a frame).
    const css = cssMapper(view, canvas);
    let selected: string[] = [];
    let selectedDots: [number, number][] = [];
    if (selection.size > 0) {
      const context = this.measureContext();
      // The outlines are drawn again only when what they come from changed: a pointer move changes none of it (S7: an
      // imported survey's 80,000 outlines took about 100 ms to build, on each move).
      const key = [
        this.selectionRevision,
        this.snaps.revision,
        context.edits ?? '',
        view.x,
        view.y,
        view.pixel,
        view.rotation ?? 0,
        view.mirror === true,
        canvas.width,
        canvas.height,
        devicePixelRatio,
        this.measuredCells.join(','),
      ].join(' ');
      if (selection.size > SELECTION_ELEMENT_LIMIT) {
        // Too many for an element each (S7: an imported survey's 177,151 shapes took the page past 9 GB): the layer.
        const drawn = this.selectionLayerDrawn;
        if (drawn === null || drawn.key !== key || drawn.hidden !== context.hidden) this.drawSelectionLayer(view, canvas, context, key);
      } else {
        const kept = this.selectionOutlines;
        if (kept !== null && kept.key === key && kept.hidden === context.hidden) {
          selected = kept.selected;
          selectedDots = kept.selectedDots;
        } else {
          const drafts = primitiveDrafts(this.snaps.primitivesOf(selection.handles, context.drawn, context.edits, context.hidden));
          const outlines = previewOutlines(drafts, 0);
          selected = outlines.filter((outline) => outline.length > 1).map((outline) => outline.map((point) => css(point).join(',')).join(' '));
          selectedDots = outlines.filter((outline) => outline.length === 1).map((outline) => css(outline[0]));
          this.selectionOutlines = { key, hidden: context.hidden, selected, selectedDots };
        }
      }
    }
    if (selection.size <= SELECTION_ELEMENT_LIMIT && this.selectionLayerDrawn !== null) this.drawSelectionLayer(view, canvas, null, null);
    // The grips (§5.38): shown with no command running, and while a hot grip's modes do; cold, under the cursor, or hot.
    const grips: MeasureOverlay['grips'] = [];
    if (selection.size > 0 && (this.tool === undefined || this.drafting() === 'grip')) {
      const under = this.tool === undefined ? this.gripAt(this.hoverCss, view, canvas) : null;
      const hot = [...this.pendingHot, ...this.activeHot];
      const is = (a: GripPoint | null, b: GripPoint) => a !== null && a.handle === b.handle && a.kind === b.kind && a.index === b.index;
      for (const grip of this.grips) {
        if (!selection.handles.has(grip.handle)) continue;
        const [x, y] = css(grip.at);
        grips.push({ x, y, state: hot.some((h) => is(h, grip)) ? 'hot' : is(under, grip) ? 'hover' : 'cold' });
      }
    }
    let window: MeasureOverlay['window'] = null;
    const to = this.hoverCss;
    if (corner !== null && to !== null) {
      const from = css(corner);
      window = {
        x: Math.min(from[0], to[0]),
        y: Math.min(from[1], to[1]),
        width: Math.abs(to[0] - from[0]),
        height: Math.abs(to[1] - from[1]),
        crossing: to[0] < from[0],
      };
    }
    // The linked vertices (§5.42) are marked while a command runs or grips are shown, and always while a linked drawing
    // is edited (§5.53): its nodes are what it is built from. Past NODE_MARK_LIMIT in view, none is.
    let linkDots: [number, number][] = [];
    this.nodeDots = [];
    if (this.tool !== undefined || grips.length > 0 || (this.linkMode() && this.editSession.editing)) {
      const [width, height] = [canvas.clientWidth, canvas.clientHeight];
      for (const mark of this.linkMarks) {
        const at = css(mark);
        if (at[0] < 0 || at[1] < 0 || at[0] > width || at[1] > height) continue;
        linkDots.push(at);
        this.nodeDots.push(mark);
        if (linkDots.length > NODE_MARK_LIMIT) break;
      }
      if (linkDots.length > NODE_MARK_LIMIT) {
        linkDots = [];
        this.nodeDots = [];
      }
    }
    // A mouse's lasso (lasso PRD D18): its path in the drawing, to the cursor, closed while it is drawn.
    let lasso: MeasureOverlay['lasso'] = null;
    if (this.lassoPath !== null && to !== null) {
      lasso = {
        points: [...this.lassoPath.map((point) => css(point)), to].map((point) => point.join(',')).join(' '),
        crossing: this.lassoCrossing,
        first: null,
        controls: null,
      };
    }
    // A finger's open polygon (lasso PRD D4, D5, D18, D19): its vertices are kept in the drawing, so a pan or a pinch moves
    // the outline with the view; it is drawn closed back to the first vertex.
    const vertices = selection.vertices;
    if (lasso === null && vertices.length > 0) {
      const points = vertices.map((vertex) => css(vertex));
      lasso = {
        points: points.map((point) => point.join(',')).join(' '),
        crossing: points.length > 1 && points[1][0] < points[0][0],
        first: points[0],
        controls: this.lassoControls(points[points.length - 1], canvas, points.length >= 3),
      };
    }
    return { selected, selectedDots, linkDots, typedMarks: this.typedMarksOnScreen(view, canvas), danglingMarks: this.danglingOnScreen(view, canvas), grips, window, lasso };
  }

  /**
   * A selection of more shapes than the overlay draws an element each for (styles PRD S7), on the selection layer and
   * as the overlay's `.selected` outlines and `.selected-dot`s look. One primitive at a time, none of them kept, and only
   * the items that reach into the view. Without a context, the layer is emptied.
   */
  private drawSelectionLayer(view: View, canvas: HTMLCanvasElement, context: MeasureContext | null, key: string | null): void {
    const layer = this.selectionLayer().nativeElement;
    if (layer.width !== canvas.width) layer.width = canvas.width;
    if (layer.height !== canvas.height) layer.height = canvas.height;
    const { width, height } = layer;
    this.selectionLayerDrawn = context === null || key === null ? null : { key, hidden: context.hidden };
    const g = layer.getContext('2d');
    if (g === null) return;
    g.clearRect(0, 0, width, height);
    let outlines = 0;
    let squares = 0;
    if (context !== null) {
      const ratio = devicePixelRatio;
      // The overlay's `.selected` and `.selected-dot` (the component's styles), in device pixels.
      g.strokeStyle = SELECTED_COLOUR;
      g.fillStyle = SELECTED_COLOUR;
      g.lineWidth = 2 * ratio;
      g.setLineDash([5 * ratio, 3 * ratio]);
      const dot = 3 * ratio;
      const dots = new Path2D();
      const at = (point: readonly [number, number]) => worldToDevice(view, width, height, point);
      // Zoomed out, a shape under two pixels across is a square of two (S7: an imported survey's 2 million outlines in
      // view took 20 s to draw; tessellating and mapping each was the cost, not the canvas).
      const walk = {
        window: viewWorldBox(view, width, height),
        under: 2 * ratio * view.pixel,
        small: (x: number, y: number) => {
          const [px, py] = at([x, y]);
          g.fillRect(px - ratio, py - ratio, 2 * ratio, 2 * ratio);
          squares++;
        },
      };
      g.beginPath();
      this.snaps.eachPrimitiveOf(this.selection.handles, context.drawn, context.edits, context.hidden, walk, (primitive) => {
        for (const outline of previewOutlines(primitiveDrafts([primitive]), 0)) {
          const [x, y] = at(outline[0]);
          if (outline.length === 1) {
            dots.moveTo(x + dot, y);
            dots.arc(x, y, dot, 0, 2 * Math.PI);
          } else {
            g.moveTo(x, y);
            for (let i = 1; i < outline.length; i++) {
              const [px, py] = at(outline[i]);
              g.lineTo(px, py);
            }
          }
          // A path of millions of segments costs the browser more than strokes of ten thousand each.
          if (++outlines % 10_000 === 0) {
            g.stroke();
            g.beginPath();
          }
        }
      });
      g.stroke();
      g.fill(dots);
    }
    layer.dataset['outlines'] = String(outlines);
    layer.dataset['squares'] = String(squares);
  }

  /** Shows a box of the active sketch's layout, and stays there. */
  private fit(box: readonly number[]): void {
    const { width, height } = this.canvas;
    if (this.renderer) this.setView(fitView(box, width, height, this.sketch.getView().rotation ?? 0));
  }

  /** The gestures of a sketch's pane. One that is not active only pans and zooms: a press that activates it comes first. */
  private attachGestures(sketch: SketchView, { canvas }: SketchElements): void {
    const active = () => sketch === this.sketch;
    sketch.detachGestures = attachViewGestures(canvas, sketch, () => this.schedule(sketch), {
      minPixel: MIN_PIXEL,
      maxPixel: MAX_PIXEL,
      // A measuring tool's points and its cursor (§5.24); without a tool, the selection's, in a tab that edits (§5.37).
      pick: (point) => {
        if (!active() || this.instrumentTapped(point.world) || (!this.tool && !this.editSession.editing)) return;
        this.hoverCss = point.css;
        this.pick(point.world, point);
      },
      // What a press does past its slop, and the window or the grab it makes (§5.53); the middle button always pans.
      press: (point) => (active() ? this.pressKind(point) : 'pan'),
      window: (from, to, done) => this.windowDrag(from, to, done),
      grab: (from, to, done) => this.grabDrag(from, to, done),
      hover: (point) => {
        if (!active() || (!this.tool && !this.editSession.editing)) return;
        // A finger leaves the canvas as it lifts after its tap: the tap's preview keeps the hover at its marker, and the
        // panel its values, until the preview goes (point-on-shape PRD D13, D20).
        if (point === null && this.tapPreview !== null) return;
        this.hoverCss = point?.css ?? null;
        this.scheduleMeasure();
      },
      // A held finger on a shape with Select armed opens the shape's menu (§5.54); elsewhere it aims.
      held: (point) => active() && (this.instrumentHeld(point) || this.shapeMenuHeld(point.css)),
      // A held finger (§5.29): the loupe follows it, and so do the coordinates; the frame draws the loupe.
      aim: (point) => {
        if (!active()) return;
        this.aimCss = point?.css ?? null;
        this.loupe.set(point === null ? null : loupeBox(point.css, [canvas.clientWidth, canvas.clientHeight]));
        if (point !== null) {
          this.coordinateCss = point.css;
          this.scheduleCoordinates();
          // The aim starts without a move: the tool's cursor, its snap and its band are at the finger from the start.
          if (this.tool) {
            this.hoverCss = point.css;
            this.scheduleMeasure();
          }
        }
        this.schedule(sketch);
      },
    });
  }

  /**
   * Draws the loupe (§5.29): twice what is under the aiming finger, with a crosshair, and the snap's marker when a
   * measuring tool has one. It copies the renderer's canvas in the frame that drew it, since WebGL keeps no drawing
   * buffer: the pane's part of it, from its bottom left (§5.56, D85).
   */
  private drawLoupe(): void {
    const at = this.aimCss;
    const loupe = this.loupeCanvas()?.nativeElement;
    if (at === null || !loupe) return;
    const ratio = window.devicePixelRatio || 1;
    const size = Math.round(LOUPE_SIZE * ratio);
    if (loupe.width !== size || loupe.height !== size) {
      loupe.width = size;
      loupe.height = size;
    }
    const context = loupe.getContext('2d');
    if (!context) return;
    const source = this.stage().nativeElement;
    const canvas = this.canvas;
    const half = (LOUPE_SIZE / LOUPE_ZOOM / 2) * ratio;
    context.fillStyle = '#1e1e1e';
    context.fillRect(0, 0, size, size);
    context.imageSmoothingEnabled = false;
    // What lies past the pane's edge is left out, and the loupe keeps its place: the rest stays background.
    const [left, top] = [at[0] * ratio - half, at[1] * ratio - half];
    const [x0, y0] = [Math.max(0, left), Math.max(0, top)];
    const [width, height] = [Math.min(canvas.width, left + 2 * half) - x0, Math.min(canvas.height, top + 2 * half) - y0];
    const zoom = size / (2 * half);
    if (width > 0 && height > 0) {
      context.drawImage(source, x0, y0 + source.height - canvas.height, width, height, (x0 - left) * zoom, (y0 - top) * zoom, width * zoom, height * zoom);
    }
    const centre = size / 2;
    context.lineWidth = ratio;
    context.strokeStyle = 'rgb(220 53 69 / 0.9)';
    // Styles PRD D37: the cross lies along the active system's axes as they stand on screen (a turned view or system).
    const turn = (this.axisRotations().x * Math.PI) / 180;
    const [ux, uy] = [Math.cos(turn) * 10 * ratio, Math.sin(turn) * 10 * ratio];
    context.beginPath();
    context.moveTo(centre - ux, centre - uy);
    context.lineTo(centre + ux, centre + uy);
    context.moveTo(centre + uy, centre - ux);
    context.lineTo(centre - uy, centre + ux);
    context.stroke();
    const cursor = this.tool?.cursor;
    const kind = cursor?.snap?.kind ?? null;
    if (cursor && kind !== null) {
      const css = cssAt(this.sketch.getView(), canvas, cursor.point);
      context.save();
      context.translate(centre + (css[0] - at[0]) * LOUPE_ZOOM * ratio, centre + (css[1] - at[1]) * LOUPE_ZOOM * ratio);
      context.scale(ratio, ratio);
      context.lineWidth = 2;
      context.strokeStyle = '#ffd400';
      context.stroke(new Path2D(SNAP_GLYPHS[kind]));
      context.restore();
    }
  }

  /**
   * Changes a layer's state for this session (§5.21): one upload of the layer-state texture, and the next frame shows
   * it, at any drawing size.
   */
  setLayer(index: number, change: LayerChange): void {
    // Styles PRD D43: a state is an edit (lease, undo, saved, live viewers see it); a tab that only views keeps it to its session.
    const layer = this.layers()[index];
    if (change.mode !== undefined && layer !== undefined) {
      if (this.editable() && this.editSession.editing) {
        this.sessionModes.delete(layer.name);
        this.send({ type: 'layerMode', name: 'layerMode', layer: layer.name, mode: change.mode });
        return;
      }
      this.sessionModes.add(layer.name);
    }
    const layers = this.layers().map((layer, i) => (i === index ? { ...layer, ...change } : layer));
    this.layers.set(layers);
    this.renderer?.setLayers(this.drawnLayers());
    this.pictures.layersChanged();
    this.schedule();
  }

  /**
   * Adds a layer to the drawing, by an undoable command that is saved like any edit. Resolves with why the name was
   * refused, 'readOnly' when the drawing cannot be edited, or null when the layer was added.
   */
  readonly addLayer = (name: string): Promise<'empty' | 'invalid' | 'duplicate' | 'readOnly' | 'cancelled' | null> => {
    if (!this.editable()) return Promise.resolve('readOnly');
    // Styles PRD D5: in a style drawing Add layer asks for the item's kind, size and display too, and adds its pairs.
    if (this.styles.isStyleDrawing()) return this.styles.askLayer(name);
    return new Promise((resolve) => {
      const seq = ++this.layerSeq;
      this.layerAdds.set(seq, resolve);
      this.send({ type: 'addLayer', seq, name, command: '-LAYER' });
    });
  };

  /** Draws the current view now, not at the next animation frame: the lab times it. */
  frameNow(): FrameStats | null {
    cancelAnimationFrame(this.frameHandle);
    this.frameHandle = 0;
    return this.drawFrame();
  }

  /** Resolves at the first frame that lacks nothing. */
  whenComplete(): Promise<void> {
    if (this.complete) return Promise.resolve();
    return new Promise((resolve) => this.completeWaiters.push(resolve));
  }

  /** Times every frame on the GPU from now on, for the lab (§5.19); null where the browser times nothing. */
  timeGpu(): GpuTimer | null {
    if (!this.renderer) return null;
    this.gpuTimer ??= new GpuTimer(this.renderer.gl);
    return this.gpuTimer.available ? this.gpuTimer : null;
  }

  /** The page's time on uploads since the last call, in milliseconds: the lab sets it beside each frame. */
  takeBusyMs(): number {
    const ms = this.busyMs;
    this.busyMs = 0;
    return ms;
  }

  /** Where the viewer stands: for a bench whose wait ran out. */
  diagnose(): Record<string, unknown> {
    return {
      state: this.state(),
      error: this.error(),
      complete: this.complete,
      wanted: this.wanted.slice(0, 300),
      batches: this.metrics.batches.length,
      rasters: this.metrics.rasters.loaded,
      failures: this.metrics.failures,
      frameScheduled: this.frameHandle !== 0,
    };
  }

  /** The active sketch's index, once the worker has opened the drawing. */
  index(): ViewIndex | null {
    return this.sketch.tiled?.index ?? null;
  }

  /** The active paper layout's viewports that show model space, once the worker has read them (§5.23). */
  viewports(): readonly ViewportView[] | null {
    return this.sketch.viewports;
  }

  /** What the renderer holds on the GPU, in bytes. */
  gpuBytes(): number {
    return this.renderer?.info().gpuBytes ?? 0;
  }

  /** What the page holds: the cells' vertex data and the rasters, in bytes. */
  held(): { vertexBytes: number; rasterBytes: number } {
    const views = this.sketches().flatMap(({ tiled }) => (tiled === null ? [] : [tiled]));
    return {
      vertexBytes: views.reduce((sum, tiled) => sum + tiled.vertexBytes, 0),
      rasterBytes: views.reduce((sum, tiled) => sum + tiled.rasterBytes, 0),
    };
  }

  /** The tiles a cell of the worker's list belongs to, while its sketch holds any, and the cell's number in them. */
  private viewOfCell(cell: number): { tiled: TiledView; local: number; model: boolean } | null {
    for (const { layout, tiled, model } of this.sketches()) {
      if (layout === null || tiled === null) continue;
      const local = cell - layout.firstCell;
      if (local >= 0 && local < layout.cells.length) return { tiled, local, model };
    }
    return null;
  }

  /** The tiles a raster (`owner/cellKey`) belongs to, while its sketch holds any, and the raster's `cellKey`. */
  private viewOfRaster(key: string): { tiled: TiledView; local: string } | null {
    const slash = key.indexOf('/');
    const tiled = this.sketchOf(key.slice(0, slash))?.tiled ?? null;
    return tiled === null ? null : { tiled, local: key.slice(slash + 1) };
  }

  /**
   * Letters taller than the glyph atlas holds sharp (annotation PRD D2): the tiles of the active pane that have some are drawn from
   * vector texts the worker makes of their cells. The question is asked once the view rests, and a view that shows none lets the set go.
   */
  private wantTextTwins(renderer: Renderer, { sketch, own }: SketchFrame): void {
    const keys = renderer.largeTextTiles(own.frame.vectors.sets);
    const wanted = `${sketch.layout.owner}|${keys.join(',')}`;
    if (wanted === this.twinKeys) return;
    this.twinKeys = wanted;
    clearTimeout(this.twinTimer);
    const seq = ++this.twinSeq;
    if (keys.length === 0) {
      renderer.deleteTileSet(TEXT_TWIN_SET);
      return;
    }
    const first = sketch.layout.firstCell;
    this.twinTimer = setTimeout(() => {
      if (seq === this.twinSeq) this.send({ type: 'textTwins', seq, cells: own.drawnCells.map((cell) => first + cell), tiles: keys });
    }, 150);
  }

  /** S9: the open clip's frame to the renderer, and the snaps of the edit layer with the framed shapes' (so they can be picked where they are shown). */
  private showAnimationFrame(message: AnimationFrameResponse): void {
    const renderer = this.renderer;
    if (renderer === undefined) return;
    if (message.tiles.length > 0) {
      renderer.setTileSet(ANIMATION_SET, message.tiles);
      this.animationFrameShown = true;
    } else if (this.animationFrameShown) {
      renderer.deleteTileSet(ANIMATION_SET);
      this.animationFrameShown = false;
    }
    if (message.snaps !== null) this.snaps.setEdits(message.owner, message.snaps.ids.length === 0 ? null : message.snaps);
    this.schedule();
  }

  /** An edit layer's tiles to the renderer (annotation PRD D9, M5): dark for model space, a light copy too when a sheet shows it, light only for a sheet's own. */
  private setEditLayer(owner: string, tiles: Tile[]): void {
    if (this.renderer === undefined) return;
    const kind = this.sketchOf(owner)?.kind ?? 'model';
    // No sheet shows a board in a layout, so it has no light copy.
    if (kind !== 'board') this.light.editLayer(this.renderer, owner, tiles, kind === 'model');
    else if (tiles.length === 0) this.renderer.deleteTileSet(editLayerKey(owner));
    else this.renderer.setTileSet(editLayerKey(owner), tiles);
  }

  /** The sheets on screen are read again: a command, an undo or a redo may have changed their views (annotation PRD D9). */
  private refreshSheets(): void {
    for (const sketch of this.sketches()) if (!sketch.model && sketch.asked) this.sheetViews.request(sketch);
    this.frames.requestSheets();
  }

  /** A new sketch for a layout; the first one is model space's, which is there before the drawing opens. */
  private sketchFor(layout: LayoutTab, first: boolean): SketchView {
    return first ? this.model : new SketchView(layout.model ? 'board' : 'sheet', (shown, elements) => this.paneShown(shown, elements));
  }

  /** A layout's sketch, by its owner. */
  sketchOf(owner: string): SketchView | undefined {
    return this.sketches()[this.layouts().findIndex((layout) => layout.owner === owner)];
  }

  /**
   * A cell's box as a save measured it (annotation PRD D32), by its server name (`owner:level:ix:iy`): the layout's cell takes
   * it, and its view's index the extent of its cells anew. A cell the page doesn't know (a block's, or one this session made)
   * changes nothing.
   */
  private cellBoxChanged(name: string, box: [number, number, number, number] | null): void {
    const [owner, level, ix, iy] = name.split(':');
    const node = { level: Number(level), ix: Number(ix), iy: Number(iy) };
    const sameNode = (cell: RasterCell) => cell.node.level === node.level && cell.node.ix === node.ix && cell.node.iy === node.iy;
    const index = this.sketchOf(owner)?.tiled?.index;
    const lists: (readonly RasterCell[])[] = [this.layouts().find((layout) => layout.owner === owner)?.cells ?? [], index?.cells ?? []];
    for (const cells of lists) {
      const cell = cells.find(sameNode);
      if (cell !== undefined) cell.box = box;
    }
    if (index !== undefined) index.extent = extentOfCells(index.cells);
  }

  private receive(message: ViewResponse): void {
    if (message.type.startsWith('plot') && this.plot.handle(message as PlotResponse)) return;
    if (message.type.startsWith('image') && this.imageExport.handle(message as ImageExportResponse)) return;
    switch (message.type) {
      case 'progress':
        this.progress.set({ done: message.done, total: message.total });
        return;
      case 'opened': {
        this.ucs.reset();
        this.metrics.openedMs = Math.round(performance.now() - this.started);
        this.metrics.open = message.stats;
        this.name.set(message.name);
        this.crs.set(message.crs);
        this.secondCrs.set(secondCrsChoices(message.crs)[0] ?? null);
        this.atlas = new AtlasMirror(message.capPx);
        this.annotation.reset();
        this.annotate.reset();
        const renderer = new Renderer(this.stage().nativeElement, this.atlas, { pointSize: this.pointSize });
        renderer.setLineWeights(this.displayPreferences.lineWeights());
        renderer.setLinetypes({ data: message.linetypes });
        renderer.setPointSymbol(message.pointSymbol);
        renderer.setLayers(message.layers);
        this.layers.set(message.layers);
        // Annotation PRD D17, D26: the pictures of the drawing before this one are not this one's; the GPU asks the layer for each tile.
        this.pictures.reset();
        renderer.setImages(this.pictures.tiles, { budget: textureBudget(isPhone()), onLoaded: () => this.schedule() });
        this.groups = message.groups;
        this.storedLink.set(message.linkMode);
        // Styles PRD D23: a style drawing has its Styles panel and its Hotspot and Snap point commands.
        this.styles.opened(message.kind);
        // PCB PRD §5.5 C9: a design says which of its components the library has a newer version of.
        this.pcbDesign = message.kind === 'PcbDesign';
        this.edits.update((n) => n + 1);
        this.parted.set(message.parted);
        this.boardsWaiting = message.boardsWaiting;
        void this.findProjects();
        if (this.pcbDesign) void this.pcbLibrary.opened();
        this.pcbEdits.update((n) => n + 1);
        // Multi-board PRD §8.7: a design is checked once it is open, and again after every change; another drawing's findings are not this one's.
        this.checkable = this.pcbDesign || message.kind === 'PcbFootprint';
        this.checks.set(null);
        this.checkDue = null;
        this.checkSoon('all');
        // PCB PRD §5.8 J5: the drawing's links, and each source's live channel; the updates wait for the lease (`linksLeased`).
        void this.links.refresh();
        void this.refreshBoard();
        this.simulation.reset();
        this.circuitSoon();
        void this.loadLinkedByDefault();
        this.renderer = renderer;
        this.layouts.set(message.layouts);
        this.space()?.close();
        this.space.set(message.layouts.length === 0 ? null : new WorkerSpace(message.layouts[0], (request) => this.send(request)));
        this.sketches.set(
          message.layouts.map((layout) => {
            // The worker always gives model space's layout, first.
            const sketch = this.sketchFor(layout, layout === message.layouts[0]);
            sketch.layout = layout;
            return sketch;
          }),
        );
        this.activeLayout.set(0);
        this.model.open(renderer);
        this.stylesPage.attach();
        if (this.model.elements !== null) this.attachGestures(this.model, this.model.elements);
        this.progress.set(null);
        this.state.set('ready');
        this.points.opened();
        // Only a tab that can change points hears of the marked ones: the points window has no use for them otherwise (survey upload PRD D11).
        const modelOwner = this.model.layout?.owner;
        if (this.editable() && !this.styles.isStyleDrawing() && modelOwner !== undefined) this.points.countDoubts(modelOwner);
        this.importPoints.opened();
        this.jobCorrections.opened();
        this.surveyCodes.opened();
        this.sized(this.model);
        // The lease and the drawing's news (D4, §5.36), once the worker holds the drawing to apply another tab's saves to.
        if (this.editable()) {
          this.editSession.start(this.key(), { version: message.version, crs: message.crs, handles: message.handles, parts: this.parts(), inView: this.partInView() }, {
            takeSave: () => this.send({ type: 'save' }),
            saved: (version) => this.send({ type: 'saved', version, token: xsrfToken() }),
            saveFailed: () => this.send({ type: 'saveFailed' }),
            remote: (save) => this.send({ type: 'remote', save }),
            parts: ({ held, lost, version, handles }) => this.send({ type: 'parts', held: [...held], lost: [...lost], version, handles }),
            borrowed: ({ held, version, handles }) => this.send({ type: 'borrowed', held: [...held], version, handles }),
            rasterStored: (name, version, imageType) => this.send({ type: 'rasterStored', name, version, imageType }),
          });
          // The image zones and exports (#850 D4) are the server's, so a starter that lives only in this browser has none.
          this.historyLedger.clear();
          if (!isStarterKey(this.key())) this.imageSetup.open({ kind: 'drawing', key: this.key() }).catch((error: unknown) => console.error('The image zones could not be read:', error));
        }
        return;
      }
      case 'pictures':
        this.pictures.receive(message);
        return;
      case 'atlas':
        // Annotation PRD D2: only the pages whose version moved.
        this.atlas?.apply(message);
        return;
      case 'annotationFacts':
        this.annotation.factsArrived(message.facts);
        return;
      case 'annotateSnapshot':
      case 'annotateAnswer':
      case 'annotateNotice':
        // Annotation PRD D4 to D8, D23: dimension styles, what a selection is, the typed numbers, the check before plotting.
        this.annotate.receive(message);
        return;
      case 'annotationAnswer':
        this.annotation.answerArrived(message.seq, message.answer);
        return;
      case 'fonts':
        // Once per drawing (D2); the command "Replaced fonts" reads it again.
        if (this.annotation.fontsArrived(message.replaced)) this.sayReplacedFonts();
        return;
      case 'layouts':
        this.applyLayouts(message.tabs);
        return;
      case 'sheetTemplate':
        // Saved as a paper layout of the user's style drawing; what came of it is said in the command line.
        void this.sheetTemplates.save(message.template, this.key(), null).then((outcome) => this.log(outcome.message));
        return;
      case 'relaid':
        // Cells whose texts got their own fonts (D2): their tiles are swapped in the same way an edit's are, the view stays as it is.
        for (const { owner, tiles } of message.layers) this.setEditLayer(owner, tiles);
        for (const { cell, tiles, snaps } of message.cells) {
          this.uploads.push({ cell, tiles }, tiles.reduce((bytes, tile) => bytes + tileBytes(tile), 0));
          this.queuedCells.add(cell);
          this.snaps.add(cell, snaps);
        }
        this.space()?.changed('letters');
        this.schedule();
        return;
      case 'space':
        this.space()?.answered(message);
        return;
      case 'cells': {
        this.failuresInARow = 0;
        this.throttledInARow = 0;
        this.metrics.batches.push(message.stats);
        // Uploaded a frame's worth at a time (§5.19), not all at once.
        for (const { cell, tiles } of message.cells) {
          this.uploads.push({ cell, tiles }, tiles.reduce((bytes, tile) => bytes + tileBytes(tile), 0));
          this.queuedCells.add(cell);
        }
        this.schedule();
        return;
      }
      case 'raster': {
        this.failuresInARow = 0;
        this.throttledInARow = 0;
        const at = performance.now();
        // A raster of a layout closed meanwhile is not kept.
        const target = this.viewOfRaster(message.key);
        if (target !== null) {
          const key = target.tiled.rasterKey(target.local);
          this.renderer!.setRaster(key, message.image, message.layer);
          target.tiled.rasterLoaded(target.local, this.renderer!.rasterBytesOf(key));
          this.light.rasterLoaded(target.local, message.image, message.layer);
        }
        message.image.close();
        message.layer.close();
        const uploadMs = performance.now() - at;
        this.busyMs += uploadMs;
        this.metrics.rasters.loaded++;
        if (message.cached) this.metrics.rasters.cached++;
        this.metrics.rasters.ms.push(message.ms);
        this.metrics.rasters.uploadMs.push(Math.round(uploadMs * 10) / 10);
        this.schedule();
        return;
      }
      case 'viewports': {
        const sketch = this.sketchOf(message.owner);
        // One let go of meanwhile asks again when it comes back.
        if (sketch === undefined || !sketch.asked) return;
        sketch.viewports = message.viewports;
        this.schedule(sketch);
        return;
      }
      case 'sheetInfo': {
        // Annotation PRD D9 (M5): a paper layout's sheet and views. One let go of meanwhile asks again when it comes back.
        // #850 D10 (M4): the page frames on Model keep every sheet's views, also those of a sheet no pane shows.
        this.frames.receive(message.owner, message.info);
        const sketch = this.sketchOf(message.owner);
        if (sketch === undefined || !sketch.asked) return;
        this.sheetViews.receive(sketch, message.info);
        if (sketch.fitting) this.fitSketch(sketch);
        return;
      }
      case 'correctedCells':
        // Annotation PRD D22: cells drawn again for the views that correct their texts and line weights.
        this.light.correctedCells(message.correction, message.cells);
        this.schedule();
        return;
      case 'textTwins':
        // Annotation PRD D2: the vector texts of the tiles whose letters are too large for the atlas; the answer to the last question counts.
        if (message.seq !== this.twinSeq) return;
        if (message.tiles.length === 0) this.renderer?.deleteTileSet(TEXT_TWIN_SET);
        else this.renderer?.setTileSet(TEXT_TWIN_SET, message.tiles);
        this.schedule();
        return;
      case 'snaps':
        this.metrics.snaps.ms.push(message.ms);
        // The snaps of a tool ended meanwhile are not kept, unless the tab selects from them (§5.37).
        if (this.tool === undefined && !this.editSession.editing) return;
        for (const { cell, snaps } of message.cells) this.snaps.add(cell, snaps);
        this.snapsReady.set(this.measuredCells.every((cell) => this.snaps.has(cell)));
        this.metrics.snaps.cells += message.cells.length;
        this.updateMeasure();
        return;
      case 'styles':
        this.styles.receive(message);
        return;
      case 'edited':
        // Styles PRD D23: the Styles panel's items follow the edit.
        this.styles.changed();
        this.historyLedger.drawingEdited(message.depth);
        this.refreshSheets();
        // Each layout the edit changed: its edit layer, drawn over its cells and rasters, and its snaps (§5.33).
        for (const { owner, tiles, snaps } of message.layers) {
          this.setEditLayer(owner, tiles);
          this.snaps.setEdits(owner, snaps.ids.length === 0 ? null : snaps);
          const sketch = this.sketches().find(({ layout }) => layout?.owner === owner);
          if (sketch !== undefined) sketch.edits = tiles.map((tile) => tile.bounds).reduce<SketchView['edits']>((box, bounds) => (box === null ? bounds : joinedBox(box, bounds)), null);
        }
        // Each cell the edit changed (§5.37), drawn again without what the edit layer now stands for.
        for (const { cell, tiles, snaps } of message.cells) {
          this.uploads.push({ cell, tiles }, tiles.reduce((bytes, tile) => bytes + tileBytes(tile), 0));
          this.queuedCells.add(cell);
          this.snaps.add(cell, snaps);
        }
        this.space()?.changed(message.touched ?? 'all');
        // A transform leaves the types it has no rules for as they were (M5b): the line names them.
        if (message.refused.length > 0) this.log(`${this.lang.t(keyOf('message', 'refused'))} ${[...new Set(message.refused)].join(', ')}`);
        // What a kernel tool could not do (M5c): trim found nothing to cut, a fillet's radius is too large.
        // A key may carry numbers after colons (OVERKILL's counts, M5e): `{0}`, `{1}` in the text take them.
        for (const said of message.said) {
          this.logMessage(said);
        }
        // The boards of a proposal have their edges now (multi-board PRD D18). Their tab opened before that, on an empty board.
        if (this.sketch.fitting && message.said.some((said) => said.startsWith('pcbSplitMade'))) this.zoomExtents();
        this.history.set(message.history);
        this.metrics.edits.push(message.ms);
        this.editSession.edited(message.unsaved);
        this.edits.update((n) => n + 1);
        // PCB PRD §5.8 J7: the links' rows follow the edit (a link made, updated, frozen; a tie).
        void this.links.afterEdit();
        // PCB PRD §5.5 C9: whether a component is changed in the design now, for the reminder on leaving.
        if (this.pcbDesign) {
          void this.pcbLibrary.edited();
          void this.refreshDangling(this.activeOwner());
          void this.refreshBoard();
          this.pcbEdits.update((n) => n + 1);
          this.circuitSoon();
        }
        this.checkSoon(message.layers.map(({ owner }) => owner));
        // What is selected may have moved or changed (§5.38): its grips and rows are asked for again.
        this.refreshSelectionData();
        this.updateMeasure();
        this.schedule();
        return;
      case 'grips':
        if (message.seq === this.gripSeq) {
          this.grips = message.grips;
          this.scheduleMeasure();
        }
        return;
      case 'ucsState':
        this.ucs.fromState(message);
        this.schedule();
        return;
      case 'ucsAck':
        this.ucs.fromAck(message);
        return;
      case 'animState':
        this.animation.fromState(message);
        return;
      case 'animAck':
        this.animation.fromAck(message);
        return;
      case 'animFrame':
        // S9: the open clip's shapes at the current time, drawn over the cells from which their rest poses were left out.
        this.animation.fromFrame(message);
        this.showAnimationFrame(message);
        return;
      case 'importPlaced':
        this.importPlaced(message);
        return;
      case 'properties':
        if (this.textProbe !== null && message.seq === this.textProbe.seq) {
          this.textProbe = null;
          this.editFound(message.rows);
          return;
        }
        if (message.seq === this.propertySeq) {
          // Annotation PRD D5: a dimension's kind comes as a code ('linear'); the panel shows it in the user's language.
          this.propertyRows.set(message.rows.map((row) => (row.key === 'dimensionKind' && typeof row.value === 'string' ? { ...row, value: this.lang.t(`app.dimensionKind_${row.value}`, row.value) } : row)));
          this.propertySelected.set(message.selected);
          this.propertyKinds.set(message.kinds);
          this.propertyKind.set(message.kind);
          this.propertyPlanes.set(message.planes);
          this.propertyBorder.set(message.border);
          this.propertyBorderless.set(message.borderless);
          this.propertyCorners.set(message.corners);
          this.propertyModel.set(message.simulation);
          this.propertyInstrument.set(this.selection.size === 1 ? (this.simulation.instruments().find(({ handle }) => this.selection.handles.has(handle))?.designator ?? null) : null);
          void this.showField(message.pointSource);
          this.propertyPointMode.set(message.pointMode);
          this.propertyLayers.set(message.layers);
          // #811 D7: the drawing's own linetypes; the style library's line styles join them as it is read.
          this.stylesPage.ownLinetypes.set(message.linetypes);
        }
        return;
      case 'styleOf':
        if (this.styleOfPurpose.delete(message.seq)) {
          // Taken as the current properties (§4.4): its own slot, apart from the style clipboard. New shapes take it, and
          // the panel shows it with nothing selected. It is the user's, for this visit: the drawing's header is untouched.
          if (message.name !== null) {
            this.currentStyle = { name: message.name, changes: message.changes };
            const layer = message.changes.find((change) => change.key === 'layer')?.value;
            if (typeof layer === 'string') this.currentLayer.choose(layer);
            this.log(`${this.lang.t('app.styleTaken')} ${message.name}`);
            this.refreshSelectionData();
          }
          return;
        }
        if (message.seq === this.copySeq && message.name !== null) {
          this.copiedStyle.set({ name: message.name, changes: message.changes });
          this.log(`${this.lang.t('app.styleCopied')} ${message.name}`);
        }
        return;
      case 'heightsFound':
        this.ground.receive(message);
        return;
      case 'points':
      case 'pointsFound':
      case 'doubtsCounted':
        this.points.receive(message);
        return;
      case 'reportPdfWritten':
        this.reportPdfs.receive(message);
        return;
      case 'fitCandidates':
      case 'pasteInfo':
      case 'pastePreview':
        this.fitting.receive(message);
        return;
      case 'pointsChecked':
      case 'pointsImported':
        this.importPoints.receive(message);
        return;
      case 'surveyJobs':
      case 'jobSwitchChecked':
      case 'jobSwitched':
        this.jobCorrections.receive(message);
        return;
      case 'parcelsRead':
        this.parcels.receive(message);
        return;
      case 'surveyCodes':
      case 'codesPlanned':
      case 'codesDrawn':
        this.surveyCodes.receive(message);
        return;
      case 'quickSelected': {
        const done = this.quickSelects.get(message.seq);
        this.quickSelects.delete(message.seq);
        done?.(message.entities);
        return;
      }
      case 'groups':
        this.groups = message.groups;
        return;
      case 'shapesCopied': {
        if (message.count === 0) {
          this.log(message.seen !== null ? this.lang.t(keyOf('message', message.seen === 'side' ? 'sideViewNothing' : 'stripCopyNothing')) : this.clipText('clipNothing'));
          return;
        }
        this.clipboard.announce({ id: message.id, count: message.count, drawingKey: this.key() });
        if (message.cut) this.selection.clear();
        if (message.skipped.length > 0) this.clipSkipped(message.count, message.skipped, 'clipCopiedSome');
        else this.log(this.clipText(`${message.cut ? 'clipCut' : 'clipCopied'}${message.count === 1 ? 'One' : ''}`, message.count));
        if (message.seen !== null) this.log(this.lang.t(keyOf('message', message.seen === 'side' ? 'sideViewCopied' : 'stripCopied')));
        return;
      }
      case 'shapesPasted': {
        // Refused before its point was asked for: the shapes can't follow the cursor.
        if (message.refused !== null && PASTE_POINT_IDS.has(this.drafting() ?? '')) this.endMeasure();
        if (message.refused === 'empty') {
          this.log(this.clipText('clipEmpty'));
          return;
        }
        if (message.refused === 'crs') {
          this.log(this.clipText('clipCrs', message.sourceCrs, message.targetCrs));
          return;
        }
        if (message.crsUnknown) this.log(this.clipText('clipCrsUnknown'));
        if (message.handles.length > 0) this.selection.apply(message.handles, 'replace');
        if (message.skipped.length > 0) this.clipSkipped(message.count, message.skipped, 'clipPastedSome');
        else this.log(this.clipText(message.count === 1 ? 'clipPastedOne' : 'clipPasted', message.count));
        return;
      }
      case 'layerAdded': {
        const done = this.layerAdds.get(message.seq);
        this.layerAdds.delete(message.seq);
        done?.(message.refused);
        return;
      }
      case 'layers': {
        // The page's own state (on, frozen, locked: the Layers panel's) stays with a layer it has; a new one comes from the
        // worker, and one the head lost goes.
        // Styles PRD D43: the mode is the drawing's (an edit, undo or another tab's save changes it), unless this tab only
        // views and changed it for its session.
        const known = new Map(this.layers().map((layer) => [layer.name, layer]));
        const layers = message.layers.map((layer) => {
          const own = known.get(layer.name);
          return own === undefined ? layer : { ...layer, rgb: own.rgb, mode: this.sessionModes.has(layer.name) ? own.mode : layer.mode };
        });
        this.layers.set(layers);
        this.propertyLayers.set(layers.map((layer) => layer.name));
        this.renderer?.setLayers(this.drawnLayers());
        this.pictures.layersChanged();
        this.schedule();
        return;
      }
      // Styles PRD D29, D31: the drawing's scale, the print-size symbols' instances, and what it has of the libraries.
      case 'scale':
      case 'drawingUnit':
      case 'symbols':
      case 'styleCopies':
      case 'planeCopies':
      case 'stylesUpdated':
        this.stylesPage.receive(message);
        return;
      case 'linetypes':
        this.renderer?.setLinetypes({ data: message.linetypes });
        this.schedule();
        return;
      case 'linkMode':
        this.storedLink.set(message.linked);
        this.applyLinkMode();
        return;
      case 'commentOf':
        // Styles PRD D42: the answer to the hover's question, if the pointer has not moved on since.
        if (message.seq === this.commentSeq && this.commentAsked !== null && message.text !== '') {
          this.commentTip.set({ x: this.commentAsked.x, y: this.commentAsked.y, text: message.text });
        }
        return;
      case 'linkMarks':
        if (message.seq === this.linkMarkSeq) {
          this.linkMarks = message.points;
          this.scheduleMeasure();
        }
        return;
      case 'hidden':
        this.hiding.set(HiddenObjects.from(message.state).active);
        return;
      case 'said': {
        // A command that another tab's part was needed for, and did not get (multi-board PRD §8.2 item 7).
        if (message.message.startsWith('partBusy:')) {
          for (const part of message.message.slice('partBusy:'.length).split(' ')) this.log(this.partText('partBusy', part));
          return;
        }
        // A message may carry numbers after colons, as the edited ones do (`xrefsNotShown:2`).
        this.logMessage(message.message);
        return;
      }
      case 'save':
        void this.editSession.send(message.batch, message.unsaved, message.stated, message, message.handles);
        return;
      case 'state':
        this.editSession.state(message.version, message.stated);
        return;
      case 'borrow':
        void this.editSession.borrow(message.parts);
        return;
      case 'made':
        this.editSession.made(message.parts);
        return;
      case 'commandDone':
        this.editSession.commandDone();
        return;
      case 'behind':
        this.editSession.behind();
        return;
      case 'conflict':
        this.editSession.conflict();
        return;
      case 'rasters': {
        // A save's redraw (§5.36): a raster stored anew is fetched again, a removed one's cells draw instead. The layout
        // keeps the list for when its tab opens again.
        if (message.error !== null) this.metrics.failures.push(message.error);
        const layout = this.layouts().find((l) => l.owner === message.owner);
        if (layout === undefined) return;
        const tiled = this.sketchOf(message.owner)?.tiled;
        for (const key of message.stored) {
          tiled?.rasterChanged(key, true);
          this.light.rasterChanged(key, true);
          if (!layout.rasters.includes(key)) layout.rasters.push(key);
        }
        for (const key of message.removed) {
          tiled?.rasterChanged(key, false);
          this.light.rasterChanged(key, false);
          const at = layout.rasters.indexOf(key);
          if (at >= 0) layout.rasters.splice(at, 1);
        }
        this.wanted = '';
        this.schedule();
        return;
      }
      case 'cellBoxes':
        // A save measured cells again (annotation PRD D32): what it took out no longer counts, and zoom extents fits what is left.
        for (const { cell, box } of message.cells) this.cellBoxChanged(cell, box);
        return;
      case 'exportProgress':
        this.exportProgress.set({ done: message.done, total: message.total });
        return;
      case 'storing':
        this.storing?.progress(message.done, message.total);
        return;
      case 'stored':
        if (message.error === null) this.storing?.resolve(message.version);
        else this.storing?.reject(new Error(message.error));
        this.storing = null;
        return;
      case 'exported': {
        this.exportProgress.set(null);
        this.exportOpen.set(false);
        if (message.blob !== null) {
          const url = URL.createObjectURL(message.blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = this.exportName;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
        }
        this.notifications.add(this.lang.t('app.exportDone'), NotificationKind.Success);
        return;
      }
      case 'exportFailed':
        this.exportProgress.set(null);
        if (!message.cancelled) this.exportError.set(message.message);
        return;
      case 'empty':
        void this.startNewDrawing(message.version, message.kind);
        return;
      case 'failed': {
        this.metrics.failures.push(message.message);
        if (message.command) {
          this.log(this.clipText('commandFailed', message.message));
          return;
        }
        if (message.save) {
          // Said once: the session tries again every few seconds, and the bar says "failed" meanwhile.
          if (this.editSession.save() !== 'failed') this.log(this.clipText('saveNotMade', message.message));
          this.editSession.notMade();
          return;
        }
        // A refusal for too many requests is waited out, never given up on; another failure counts while in a row.
        const inARow = message.throttled ? ++this.throttledInARow : ++this.failuresInARow;
        if (message.fatal || (!message.throttled && inARow > MAX_RETRIES)) {
          this.error.set(message.message);
          this.state.set('failed');
          return;
        }
        // Ask for the whole list again after a pause, longer at each failure in a row, at most 16 s.
        this.wanted = '';
        setTimeout(() => {
          // The viewports on screen are asked for again too, if they had not come.
          for (const sketch of this.sketches()) if (sketch.viewports === null) sketch.asked = false;
          // So are the snaps that had not come.
          this.snaps.failed();
          this.schedule();
        }, Math.min(16_000, 500 * 2 ** (inARow - 1)));
        return;
      }
    }
  }

  private send(request: ViewRequest, transfer: Transferable[] = []): void {
    // A change reads "unsaved" from the moment it goes, so leaving the page asks first (D65's question, before the worker tells of it).
    if (changesDrawing(request)) this.editSession.changing();
    else if (!NEVER_EDITS.has(request.type)) this.editSession.mayEdit();
    this.worker?.postMessage(request, transfer);
  }

  /** Draws a sketch in the next frame (D86), or every one on screen: after an edit, a layer's state, an arriving cell. */
  private schedule(only?: SketchView): void {
    for (const sketch of only === undefined ? this.sketches() : [only]) sketch.dirty = true;
    if (this.frameHandle !== 0 || this.gone) return;
    this.frameHandle = requestAnimationFrame(() => {
      this.frameHandle = 0;
      this.drawFrame();
    });
  }

  private drawFrame(): FrameStats | null {
    const renderer = this.renderer;
    const model = this.model;
    if (!renderer || model.tiled === null || model.layout === null) return null;
    // This frame's share of the cells that arrived: the GPU process copies it before the next frame (§5.19).
    if (this.uploads.length > 0) {
      const at = performance.now();
      for (const { cell, tiles } of this.uploads.take()) {
        this.queuedCells.delete(cell);
        // A cell of a sketch closed meanwhile is not kept.
        const target = this.viewOfCell(cell);
        if (target === null) continue;
        const key = target.tiled.setKey(target.local);
        // Annotation PRD D9 (M5): a sheet's own cells are drawn for its white paper; model space's go as they are, and as a light copy
        // when a view of a sheet shows them.
        renderer.setTileSet(key, target.model ? tiles : lightTiles(tiles));
        target.tiled.cellLoaded(target.local, renderer.tileSetBytes(key));
        if (target.tiled === model.tiled) this.light.modelCell(target.local, tiles);
      }
      const uploadMs = performance.now() - at;
      this.busyMs += uploadMs;
      this.metrics.uploadMs.push(Math.round(uploadMs * 10) / 10);
    }
    const active = this.sketch;
    // The active sketch first: the worker's list starts with what it lacks (§5.56, D86).
    const shown = [active, ...this.sketches().filter((sketch) => sketch !== active)].filter((sketch): sketch is ShownSketch => sketch.isShown());
    const frames = this.planFrames(model.tiled, shown);
    const first = frames[0]?.sketch === active ? frames[0] : undefined;
    this.gpuTimer?.begin();
    const stats = this.drawSketches(renderer, frames, first);
    this.gpuTimer?.end();
    if (first !== undefined) this.wantTextTwins(renderer, first);
    if (first !== undefined) {
      // The cells it draws as vectors are where a measuring tool snaps (§5.24). A tab that edits holds the snaps without a
      // tool too: they are what it selects from (§5.37).
      if (this.tool || this.editSession.editing) this.measureFrame(first.sketch.layout, first.own.drawnCells);
      // A still cursor is over another point once the view moved.
      else if (this.coordinateCss !== null) this.updateCoordinates();
    }
    // The grid and the axes follow their view (§5.39, D89).
    for (const sketch of shown) {
      if (!sketch.dirty) continue;
      this.updateGrid(sketch);
      this.updateUcsOverlays(sketch);
      this.sheetViews.updateOverlay(sketch);
      this.frames.updateOverlay(sketch);
      this.pcbOverlay.updateOverlay(sketch);
      this.simulationSheets.draw(sketch);
      sketch.dirty = false;
    }
    // In the frame that drew the canvas, after the tool's snap (§5.29).
    if (this.aimCss !== null) this.drawLoupe();
    // What the frames lack, in the worker's names: the cells by their number in its list, the rasters by owner.
    const lacking = { cells: new Set<number>(), rasters: new Set<string>() };
    const lack = ({ firstCell, owner }: OpenedLayout, frame: TiledViewFrame) => {
      for (const cell of frame.missingCells) lacking.cells.add(firstCell + cell);
      for (const key of frame.missingRasters) lacking.rasters.add(`${owner}/${key}`);
    };
    for (const { sketch, own, passes } of frames) {
      // Paper space's own first: it is few cells, and it shows where the viewports are.
      lack(sketch.layout, own);
      for (const { frame } of passes) lack(model.layout, frame);
    }
    // A cell waiting to be uploaded has arrived: it is not asked for again.
    const missingCells = [...lacking.cells].filter((cell) => !this.queuedCells.has(cell));
    const missingRasters = [...lacking.rasters];
    // The worker's list is replaced only when it changes: a pan within the same tiles asks for nothing new.
    const wanted = `${missingCells.join(',')}|${missingRasters.join(',')}`;
    if (wanted !== this.wanted) {
      this.wanted = wanted;
      this.send({ type: 'want', cells: missingCells, rasters: missingRasters });
    }
    this.complete = first !== undefined && lacking.cells.size === 0 && missingRasters.length === 0 && shown.every((sketch) => sketch.model || sketch.viewports !== null);
    // What is still queued goes up in the frames that follow.
    if (this.uploads.length > 0) this.schedule();
    if (this.complete) {
      this.metrics.firstCompleteMs ??= Math.round(performance.now() - this.started);
      for (const resolve of this.completeWaiters.splice(0)) resolve();
    }
    return stats;
  }

  /**
   * The frames of every sketch on screen (§5.56, D86), those that did not change too: they are planned together, model
   * space's pane with each paper layout's viewports, so none lets go of what another shows.
   */
  private planFrames(model: TiledView, shown: readonly ShownSketch[]): SketchFrame[] {
    const around = this.aids().around;
    const planned = shown.map((sketch) => {
      const { width, height } = sketch.elements.canvas;
      const view = { ...sketch.getView(), width, height };
      if (sketch.model) return { sketch, view, passes: [], plans: sketch.kind === 'model' ? [view] : [] };
      if (sketch.viewports === null && !sketch.asked) {
        sketch.asked = true;
        this.sheetViews.request(sketch);
      }
      // Annotation PRD D47, AROUND: the largest view draws the model on the whole canvas, first; the others over it, each on white.
      const viewports = sketch.viewports ?? [];
      const main = around ? mainViewport(viewports) : null;
      const ordered = main === null ? viewports : [main, ...viewports.filter((viewport) => viewport !== main)];
      const passes = ordered.flatMap((viewport) => {
        const drawn = viewportPass(viewport, view, width, height, viewport === main);
        if (drawn === null) return [];
        if (main !== null && viewport !== main) drawn.pass.clear = BACKGROUND.light;
        return [{ viewport, ...drawn }];
      });
      return { sketch, view, passes, plans: passes.map(({ plan }) => plan) };
    });
    // Annotation PRD D9 (M5): model space's own pane is drawn from the dark cells, a sheet's views from the light copy.
    const darkPlans = planned.filter(({ sketch }) => sketch.kind === 'model').flatMap(({ plans }) => plans);
    const darkFrames = model.frames(darkPlans.map((plan) => planView(model.index, plan, this.margin)));
    // Each view, with the correction factor of its texts and line weights (D22).
    const views = planned.filter(({ sketch }) => !sketch.model).flatMap(({ passes }) => passes.map(({ plan, viewport }) => ({ rect: plan, correction: viewport.correction })));
    const lightFrames = this.model.layout === null ? [] : this.light.frames(this.model.layout, views, this.margin);
    let [darkAt, lightAt] = [0, 0];
    return planned.map(({ sketch, view, passes, plans }) => {
      // A board in a layout has cells of its own, and nothing else shows them.
      if (sketch.kind === 'board') return { sketch, own: sketch.tiled.frame(planView(sketch.tiled.index, view, this.margin)), passes: [] };
      const own = sketch.model ? darkFrames.slice(darkAt, (darkAt += plans.length)) : lightFrames.slice(lightAt, (lightAt += plans.length));
      if (sketch.model) return { sketch, own: own[0], passes: [] };
      return {
        sketch,
        own: sketch.tiled.frame(planView(sketch.tiled.index, view, this.margin)),
        passes: passes.map(({ viewport, pass }, i) => ({ viewport, pass, frame: own[i] })),
      };
    });
  }

  /**
   * Draws the sketches that changed (§5.56, D85): the others' copies first, and the active one last, in whose pane the
   * renderer's canvas stands. The browser shows what was drawn last, so a frame with a copy draws the active one again.
   */
  private drawSketches(renderer: Renderer, frames: readonly SketchFrame[], active: SketchFrame | undefined): FrameStats {
    const stats = noStats();
    const stage = this.stage().nativeElement;
    const size = stageSize(frames.map(({ sketch }) => sketch.elements.canvas));
    const resized = stage.width !== size.width || stage.height !== size.height;
    if (stage.width !== size.width) stage.width = size.width;
    if (stage.height !== size.height) stage.height = size.height;
    const draw = (frame: SketchFrame) => {
      const { width, height } = frame.sketch.elements.canvas;
      renderer.setSize([width, height]);
      renderer.setView(frame.sketch.getView());
      addStats(stats, frame.sketch.model ? this.drawModel(renderer, frame) : this.drawPaper(renderer, frame, width, height));
    };
    const changed = frames.filter(({ sketch }) => sketch.dirty);
    for (const frame of changed) {
      if (frame === active) continue;
      draw(frame);
      frame.sketch.copy(stage);
    }
    if (active !== undefined && (resized || changed.length > 0)) {
      const { host, canvas } = active.sketch.elements;
      const layer = this.layer().nativeElement;
      if (layer.parentElement !== host) host.append(layer);
      this.activePane.set(host);
      Object.assign(stage.style, stageStyle(stage, canvas));
      draw(active);
      active.sketch.uncover();
    }
    return stats;
  }

  /** The names of the files a picture's frame asks for, in CSS pixels of the active pane (D17): small, as the drawing's own notes are. */
  protected readonly pictureLabels = signal<readonly { key: string; x: number; y: number; text: string }[]>([], {
    equal: (a, b) => a.length === b.length && a.every((label, i) => label.key === b[i].key && label.x === b[i].x && label.y === b[i].y && label.text === b[i].text),
  });

  /** Writes the name of each missing file on its frame, for the sketch the user looks at; the frames of the others are not shown. */
  private writeMissingNames(sketch: ShownSketch, owner: string): void {
    if ((sketch as unknown) !== this.sketch) return;
    const missing = this.pictures.missingOf(owner);
    if (missing.length === 0 && this.pictureLabels().length === 0) return;
    const css = cssMapper(sketch.getView(), sketch.elements.canvas);
    this.pictureLabels.set(missing.map((entry) => ({ key: entry.key, x: Math.round(css(entry.at)[0]), y: Math.round(css(entry.at)[1]), text: entry.name })));
  }

  /** Model space's frame, with its edit layer over it (§5.33), and a board's pour fills under it (followups PRD D20). */
  private drawModel(renderer: Renderer, { sketch, own }: SketchFrame): FrameStats {
    this.writeMissingNames(sketch, sketch.layout.owner);
    return renderer.renderTiles({
      ...own.frame,
      images: this.pictures.placementsOf(sketch.layout.owner),
      underlay: [...this.enclosureSets.filter(({ board }) => board === sketch.layout.board?.id).map(({ key }) => key), ...pcbFillSets(sketch.layout.owner)],
      overlay: [editLayerKey(sketch.layout.owner), ...(this.animationFrameShown ? [ANIMATION_SET] : [])],
    });
  }

  /**
   * A paper layout's frame (§5.23): model space through each viewport, in its rectangle and with its own frozen layers;
   * then paper space over them, as AutoCAD draws it.
   */
  private drawPaper(renderer: Renderer, { sketch, own, passes }: SketchFrame, width: number, height: number): FrameStats {
    const stats = noStats();
    // Annotation PRD D9 (M5): a sheet is white paper on the dark screen, and all that is drawn on it is drawn for a light background:
    // the layers' colours here, the tiles' in the light copies (sheets/light-tiles.ts, light-model.ts).
    const overlay = this.model.layout === null ? [] : [lightEditKey(this.model.layout.owner)];
    const light = lightLayers(this.layers());
    // Around the sheet a grey, as AutoCAD shows it: what is drawn off the paper is drawn for paper too, and black on the dark screen was not seen.
    // AROUND (annotation PRD D47): white all over, as Pythagoras shows a page over its drawing, and the page is its edge, drawn over the views.
    const around = this.aids().around;
    renderer.clearFrame(around ? BACKGROUND.light : SHEET_SURROUND);
    renderer.setLayers(light);
    const modelPictures = this.model.layout === null ? [] : this.pictures.placementsOf(this.model.layout.owner);
    const paper = sketch.sheet?.sheet;
    if (paper != null && !around) renderer.drawSheet(paper, sketch.getView());
    // A viewport that freezes layers (VPFREEZE) draws under its own layer state, one upload; the next goes back.
    let layersChanged = false;
    passes.forEach(({ viewport, pass, frame }) => {
      const frozen = viewport.frozenLayers;
      if (frozen.length > 0 || layersChanged) {
        renderer.setLayers(frozen.length === 0 ? light : light.map((layer) => (frozen.includes(layer.name) ? { ...layer, mode: 'hidden' as const } : layer)));
        layersChanged = frozen.length > 0;
      }
      // Model space's edit layer shows through each viewport too (§5.33).
      // The pictures and pages of model space show through the viewport too, as the viewport's own layers allow (annotation PRD D17).
      addStats(stats, renderer.renderTiles({ ...frame.frame, overlay, images: frozen.length === 0 || this.model.layout === null ? modelPictures : this.pictures.placementsOf(this.model.layout.owner, frozen) }, pass));
    });
    if (layersChanged) renderer.setLayers(light);
    if (paper != null && around) renderer.drawSheet(paper, sketch.getView(), true);
    // The paper's own pictures (a logo), over the views, and the names of the files that are missing from them.
    this.writeMissingNames(sketch, sketch.layout.owner);
    const ownFrame = { ...own.frame, overlay: [editLayerKey(sketch.layout.owner)], background: 'light' as const, images: this.pictures.placementsOf(sketch.layout.owner) };
    addStats(stats, renderer.renderTiles(ownFrame, { view: sketch.getView(), scissor: [0, 0, width, height], ...(paper == null ? {} : { printScale: printScaleOf({ kind: 'sheet', mmPerUnit: mmPerUnitOf(paper), viewScale: null }) }) }));
    // The dark screen's layer colours again, for the panes that draw model space.
    renderer.setLayers(this.drawnLayers());
    return stats;
  }
}
