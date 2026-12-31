import type { CommandInfo } from '@mintplayer/mercator-core';
import {
  BLOCK_COMMANDS,
  IMAGE_COMMANDS,
  LINK_COMMANDS,
  LINKS_WINDOW,
  SHEET_COMMANDS,
  UNDERLAY_COMMANDS,
  DRAFTING_COMMANDS,
  MODIFY_COMMANDS,
  NODE_COMMANDS,
  ORGANISE_COMMANDS,
  PARCEL_COMMANDS,
  PCB_COMMANDS,
  PCB_BOARD_EXPORT,
  PCB_BOARD3D,
  PCB_BELOW,
  PCB_CONNECTIONS,
  PCB_BOM,
  PCB_KICAD_EXPORT,
  PCB_DESIGN_COMMANDS,
  PCB_DRC,
  PCB_ERC,
  PCB_FAB,
  PCB_FREEZE,
  PCB_OPEN_INSTRUMENT,
  PCB_SIMULATE,
  PCB_SAVE_LIBRARY,
  PCB_UPDATE,
  POINT_COMMANDS,
  SELECTION_COMMANDS,
  SURVEY_COMMANDS,
  TEXT_STYLE_COMMANDS,
  UCS_COMMANDS,
  type CommandRun,
} from '@mintplayer/mercator-snap';
import { ANNOTATE_COMMANDS, READING_ANNOTATE_IDS } from './dimensions/annotate-commands';

// The viewer's command catalogue, apart from the viewer so that the shortcuts page and the keymap service
// (docs/mercator_shortcuts_PRD.md §4.7) can list the commands without loading the viewer.

/**
 * A command of the viewer's registry (D30, §5.34): its name's translation key, and either a drafting command's run or
 * one of the page's own actions.
 */
export interface ViewerCommand extends CommandInfo {
  readonly name: string;
  readonly run?: CommandRun;
  /** A palette shows it on a touch screen only (docs/mercator_lasso_select_PRD.md D11). */
  readonly touchOnly?: boolean;
}

/** The enclosure's 3D window (docs/mercator_multi_board_PRD.md D20): its tab and the Windows menu have it, so no tool set does. */
export const CASE3D = 'case3d';
/** An ordinary drawing in 3D (docs/mercator_3d_views_PRD.md D24): its tab and the Windows menu have it, so no tool set does. */
export const DRAWING3D = 'drawing3d';
/** A camera where the 3D window looks from (docs/mercator_3d_views_PRD.md D7): that window has the button, so no tool set does. */
export const CAMERA_HERE = 'cameraHere';
/** A cut in the 3D window (docs/mercator_3d_views_PRD.md D34): that window has the button, so no tool set does. */
export const SECTION_3D = 'section3d';
/** The view of the 3D window, kept to make images of (docs/mercator_3d_views_PRD.md D38): that window has the button, so no tool set does. */
export const KEEP_VIEW = 'keepView';

/**
 * The commands that run without the lease: the UCS ones, as a system the tab does not store is the page's own (D37), and the
 * bearing and distance between two points, which draws nothing (surveying PRD D20), and the parcels' form, which only reads (D24).
 */
export const READING_COMMAND_IDS: ReadonlySet<string> = new Set([
  ...UCS_COMMANDS.map((command) => command.id),
  'surveyInverse',
  'parcels',
  'attributeTable',
  'replacedFonts',
  'plot',
  'penTables',
  'imageZone',
  'pcbPinsOnGrid',
  // PCB PRD §5.8 J7: the Links window shows without the lease; its buttons ask for it.
  LINKS_WINDOW,
  CASE3D,
  DRAWING3D,
  SECTION_3D,
  ...READING_ANNOTATE_IDS,
]);

/** The commands that make a numbered survey point: they need the drawing's next number (surveying PRD D5, D20). */
export const NUMBERING_COMMAND_IDS: ReadonlySet<string> = new Set(['point', ...SURVEY_COMMANDS.map((command) => command.id).filter((id) => id !== 'surveyInverse')]);

/**
 * The libraries' keys as translation keys (§5.35): a command's name is `app.cmd<Id>`, a prompt `app.prompt<Key>`, an
 * option `app.option<Key>`, a command's message `app.message<Key>`.
 */
export const keyOf = (prefix: string, key: string): string => `app.${prefix}${key.charAt(0).toUpperCase()}${key.slice(1)}`;

/**
 * The registry: the drafting and modify commands, then the page's own, which the command line, the palette and the tool
 * windows (§5.50) reach too.
 */
export const VIEWER_COMMANDS: readonly ViewerCommand[] = [
  ...DRAFTING_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  // PCB PRD §5.4 L6: the tools of a symbol and a footprint drawing, and the check of a symbol's pins.
  ...PCB_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  // Followups PRD D23 (#898): the drawing's name edited in the toolbar. Not RENAME: that is AutoCAD's, for named objects.
  { id: 'renameDrawing', group: 'view', aliases: ['RENAMEDRAWING'], name: keyOf('cmd', 'renameDrawing') },
  { id: 'pcbPinsOnGrid', group: 'view', aliases: [], name: keyOf('cmd', 'pcbPinsOnGrid') },
  // PCB PRD §5.5: a design's schematic tools, and its electrical rules check in the Checks window.
  ...PCB_DESIGN_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  { id: PCB_ERC, group: 'view', aliases: ['ERC'], name: keyOf('cmd', PCB_ERC) },
  // §5.6 B7: the same check from the board's side; ERC and DRC fill the Checks window together.
  { id: PCB_DRC, group: 'view', aliases: ['DRC'], name: keyOf('cmd', PCB_DRC) },
  // §5.5 C9: the library's newer versions into the design, and the design's changes to a component back into the library.
  { id: PCB_UPDATE, group: 'view', aliases: ['PCBUPDATE'], name: keyOf('cmd', PCB_UPDATE) },
  { id: PCB_SAVE_LIBRARY, group: 'view', aliases: ['PCBSAVELIB'], name: keyOf('cmd', PCB_SAVE_LIBRARY) },
  // §5.6 B2 (D4): the board's sync stopped, or started again with what waited.
  { id: PCB_FREEZE, group: 'view', aliases: ['FREEZE'], name: keyOf('cmd', PCB_FREEZE) },
  // §5.7 F4-F6: the fab's files, the BOM, and the board as a drawing.
  { id: PCB_FAB, group: 'view', aliases: ['FAB'], name: keyOf('cmd', PCB_FAB) },
  { id: PCB_BOM, group: 'view', aliases: ['BOM'], name: keyOf('cmd', PCB_BOM) },
  { id: PCB_BOARD_EXPORT, group: 'view', aliases: ['BOARDEXPORT'], name: keyOf('cmd', PCB_BOARD_EXPORT) },
  // §5.10 T7: the board in 3D, in a window of its own.
  { id: PCB_BOARD3D, group: 'view', aliases: ['BOARD3D'], name: keyOf('cmd', PCB_BOARD3D) },
  // docs/mercator_pcb_quality_PRD.md Q-D24: the board seen from below, as the made board turned over.
  { id: PCB_BELOW, group: 'view', aliases: ['FLIPVIEW'], pcbSpace: 'board', name: keyOf('cmd', PCB_BELOW) },
  // Multi-board PRD D17: what joins the boards, in a window of its own.
  { id: PCB_CONNECTIONS, group: 'view', aliases: ['CONNECTIONS'], name: keyOf('cmd', PCB_CONNECTIONS) },
  // docs/mercator_simulation_PRD.md D9, D36: the circuit runs, or stops; the selected instruments' windows.
  { id: PCB_SIMULATE, group: 'view', aliases: ['SIMULATE'], name: keyOf('cmd', PCB_SIMULATE) },
  { id: PCB_OPEN_INSTRUMENT, group: 'view', aliases: ['OPENINSTRUMENT'], name: keyOf('cmd', PCB_OPEN_INSTRUMENT) },
  // §5.11 I6: the design as a KiCad project.
  { id: PCB_KICAD_EXPORT, group: 'view', aliases: ['KICADEXPORT'], name: keyOf('cmd', PCB_KICAD_EXPORT) },
  ...MODIFY_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  ...SELECTION_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  ...ORGANISE_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  ...NODE_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  ...POINT_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  ...SURVEY_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  ...PARCEL_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  // Annotation PRD D17, M2, M6: blocks with attributes, and text styles.
  ...BLOCK_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  ...TEXT_STYLE_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  // Annotation PRD D9, D10, D26: sheets and views, pictures and PDF underlays.
  ...SHEET_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  ...IMAGE_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  ...UNDERLAY_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  // Annotation PRD D4 to D8, D12, D23: dimensions, leaders, labels, tables, the typed numbers and the check of a plan.
  ...ANNOTATE_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  // Annotation PRD D2: which fonts stand in for others, read again.
  { id: 'replacedFonts', group: 'view', aliases: [], name: keyOf('cmd', 'replacedFonts') },
  // PCB PRD §5.8 J5, J7: another document's content shown and kept up to date, a shape tied to it, and the Links window.
  ...LINK_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  { id: LINKS_WINDOW, group: 'view', aliases: ['LINKS', 'XREFMANAGER'], name: keyOf('cmd', LINKS_WINDOW) },
  // Multi-board PRD D20: an enclosure in 3D with its boards, in a window of its own.
  { id: CASE3D, group: 'view', aliases: ['ENCLOSURE3D'], name: keyOf('cmd', CASE3D) },
  { id: DRAWING3D, group: 'view', aliases: ['VIEW3D'], name: keyOf('cmd', DRAWING3D) },
  { id: CAMERA_HERE, group: 'view', aliases: ['CAMERA'], name: keyOf('cmd', CAMERA_HERE) },
  { id: SECTION_3D, group: 'view', aliases: ['SECTIONPLANE'], name: keyOf('cmd', SECTION_3D) },
  { id: KEEP_VIEW, group: 'view', aliases: ['KEEPVIEW'], name: keyOf('cmd', KEEP_VIEW) },
  // Annotation PRD M7, M13: the plot dialog (Ctrl+P), and the pen tables through it.
  { id: 'plot', group: 'view', aliases: ['PLOT', 'PRINT'], name: keyOf('cmd', 'plot') },
  { id: 'penTables', group: 'view', aliases: ['PENTABLES', 'CTB'], name: keyOf('cmd', 'penTables') },
  { id: 'points', group: 'view', aliases: [], name: keyOf('cmd', 'points') },
  // D17 (image and icon export PRD, M7): the Timeline window, and the Animate mode that makes keys of edits.
  { id: 'timeline', group: 'view', aliases: ['TIMELINE'], name: keyOf('cmd', 'timeline') },
  { id: 'animate', group: 'view', aliases: ['ANIMATE'], name: keyOf('cmd', 'animate') },
  { id: 'importPoints', group: 'edit', aliases: [], name: keyOf('cmd', 'importPoints') },
  // Field scans PRD D33, D35: the corrections of a job kept with the drawing.
  { id: 'jobCorrections', group: 'edit', aliases: [], name: keyOf('cmd', 'jobCorrections') },
  // In the 'view' group: it opens the points window on what the codes leave open, and a tab that only looks may look there too.
  { id: 'redrawCodes', group: 'view', aliases: [], name: keyOf('cmd', 'redrawCodes') },
  // Styles PRD D37: the UCS commands, then the panel and Plan view; D45: import into the open drawing.
  ...UCS_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  { id: 'ucsPanel', group: 'view', aliases: [], name: keyOf('cmd', 'ucsPanel') },
  { id: 'planView', group: 'view', aliases: ['PLAN'], name: keyOf('cmd', 'planView') },
  // Surveying PRD D25: which system the coordinates are in, and moving the drawing to the other. Never one command.
  { id: 'setCrs', group: 'edit', aliases: [], name: keyOf('cmd', 'setCrs') },
  { id: 'convertCrs', group: 'edit', aliases: [], name: keyOf('cmd', 'convertCrs') },
  { id: 'importInto', group: 'edit', aliases: ['IMPORT'], name: keyOf('cmd', 'importInto') },
  { id: 'properties', group: 'view', aliases: ['PR'], name: 'app.properties' },
  { id: 'undo', group: 'edit', aliases: ['U'], name: 'app.cmdUndo' },
  { id: 'redo', group: 'edit', aliases: [], name: 'app.cmdRedo' },
  { id: 'zoomExtents', group: 'view', aliases: ['ZE'], name: 'app.zoomExtents' },
  { id: 'zoomWindow', group: 'view', aliases: [], name: 'app.zoomWindow' },
  { id: 'zoomIn', group: 'view', aliases: [], name: 'app.zoomIn' },
  { id: 'zoomOut', group: 'view', aliases: [], name: 'app.zoomOut' },
  { id: 'layers', group: 'view', aliases: ['LA', 'LAYER'], name: 'app.layers' },
  { id: 'measureDistance', group: 'measure', aliases: ['DI', 'DIST'], name: 'app.measureDistance' },
  { id: 'measureArea', group: 'measure', aliases: ['AA', 'AREA'], name: 'app.measureArea' },
  { id: 'measureAngle', group: 'measure', aliases: [], name: 'app.measureAngle' },
  { id: 'measurePoint', group: 'measure', aliases: ['ID'], name: 'app.measurePoint' },
  // The keyboard's commands (docs/mercator_shortcuts_PRD.md §4.3). Those that change the drawing are in the 'edit' group,
  // which makes runCommand check the edit lease first.
  { id: 'pan', group: 'view', aliases: ['P'], name: keyOf('cmd', 'pan') },
  { id: 'select', group: 'view', aliases: [], name: keyOf('cmd', 'select') },
  // The lasso and the touch toggles (docs/mercator_lasso_select_PRD.md D11): no key in either preset; Add and Remove show
  // on a touch screen only.
  { id: 'lasso', group: 'view', aliases: [], name: keyOf('cmd', 'lasso') },
  { id: 'selectAdd', group: 'view', aliases: [], name: keyOf('cmd', 'selectAdd'), touchOnly: true },
  { id: 'selectRemove', group: 'view', aliases: [], name: keyOf('cmd', 'selectRemove'), touchOnly: true },
  { id: 'selectAll', group: 'view', aliases: [], name: keyOf('cmd', 'selectAll') },
  { id: 'toggleGroups', group: 'view', aliases: [], name: keyOf('cmd', 'toggleGroups') },
  { id: 'toggleProperties', group: 'view', aliases: [], name: keyOf('cmd', 'toggleProperties') },
  { id: 'palette', group: 'view', aliases: [], name: keyOf('cmd', 'palette') },
  { id: 'commandLine', group: 'view', aliases: [], name: keyOf('cmd', 'commandLine') },
  { id: 'copyStyle', group: 'view', aliases: [], name: keyOf('cmd', 'copyStyle') },
  { id: 'pasteStyle', group: 'edit', aliases: [], name: keyOf('cmd', 'pasteStyle') },
  { id: 'takeCurrentProperties', group: 'view', aliases: [], name: keyOf('cmd', 'takeCurrentProperties') },
  { id: 'applyCurrentProperties', group: 'edit', aliases: [], name: keyOf('cmd', 'applyCurrentProperties') },
  { id: 'clipboardCopy', group: 'view', aliases: [], name: keyOf('cmd', 'clipboardCopy') },
  { id: 'clipboardCut', group: 'edit', aliases: [], name: keyOf('cmd', 'clipboardCut') },
  { id: 'clipboardPaste', group: 'edit', aliases: [], name: keyOf('cmd', 'clipboardPaste') },
  { id: 'clipboardCopyBase', group: 'view', aliases: [], name: keyOf('cmd', 'clipboardCopyBase') },
  { id: 'pasteOriginal', group: 'edit', aliases: [], name: keyOf('cmd', 'pasteOriginal') },
  { id: 'pasteAtPoint', group: 'edit', aliases: [], name: keyOf('cmd', 'pasteAtPoint') },
  { id: 'pasteSpecial', group: 'edit', aliases: [], name: keyOf('cmd', 'pasteSpecial') },
  { id: 'duplicate', group: 'edit', aliases: [], name: keyOf('cmd', 'duplicate') },
  { id: 'saveNow', group: 'edit', aliases: [], name: keyOf('cmd', 'saveNow') },
  { id: 'openLibrary', group: 'view', aliases: [], name: keyOf('cmd', 'openLibrary') },
  { id: 'repeat', group: 'view', aliases: [], name: keyOf('cmd', 'repeat') },
  // Styles PRD D25, D30: the Navigate size toggle, and update from library (edits the drawing, so it needs the lease).
  { id: 'cycleSize', group: 'view', aliases: [], name: keyOf('cmd', 'cycleSize') },
  { id: 'updateFromLibrary', group: 'edit', aliases: [], name: keyOf('cmd', 'updateFromLibrary') },
  { id: 'toggleOsnap', group: 'view', aliases: [], name: keyOf('cmd', 'toggleOsnap') },
  { id: 'toggleLink', group: 'view', aliases: [], name: keyOf('cmd', 'toggleLink') },
  { id: 'toggleGrid', group: 'view', aliases: [], name: keyOf('cmd', 'toggleGrid') },
  { id: 'toggleOrtho', group: 'view', aliases: [], name: keyOf('cmd', 'toggleOrtho') },
  { id: 'toggleSnap', group: 'view', aliases: [], name: keyOf('cmd', 'toggleSnap') },
  { id: 'togglePolar', group: 'view', aliases: [], name: keyOf('cmd', 'togglePolar') },
  { id: 'toggleOtrack', group: 'view', aliases: [], name: keyOf('cmd', 'toggleOtrack') },
  { id: 'toggleDyn', group: 'view', aliases: [], name: keyOf('cmd', 'toggleDyn') },
  // Point confirmation PRD D7: a click on a free spot asks for its coordinates. No key of its own.
  { id: 'toggleCoords', group: 'view', aliases: [], name: keyOf('cmd', 'toggleCoords') },
  // Annotation PRD D47: a sheet's surroundings, on white, as Pythagoras shows a page over its drawing. No key of its own.
  { id: 'toggleAround', group: 'view', aliases: [], name: keyOf('cmd', 'toggleAround') },
  // #850 D10: the page frames of the plot sheets' views and the image zones on Model, and the command that makes a zone from two corners.
  { id: 'toggleFrames', group: 'view', aliases: [], name: keyOf('cmd', 'toggleFrames') },
  { id: 'imageZone', group: 'view', aliases: ['IMAGEZONE'], name: keyOf('cmd', 'imageZone') },
];

/** The page's own toggle commands, by the status bar's toggle they flip (§4.3). */
export const AID_COMMANDS = {
  osnap: 'toggleOsnap',
  link: 'toggleLink',
  grid: 'toggleGrid',
  ortho: 'toggleOrtho',
  snap: 'toggleSnap',
  polar: 'togglePolar',
  otrack: 'toggleOtrack',
  dyn: 'toggleDyn',
  coords: 'toggleCoords',
  around: 'toggleAround',
  frames: 'toggleFrames',
} as const;
