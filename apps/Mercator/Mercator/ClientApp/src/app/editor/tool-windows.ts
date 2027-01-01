import {
  dockOpenPanes,
  openDockPane,
  reconcileDockLayout,
  showDockPane,
  type DockFloatingStackLayout,
  type DockLayoutInput,
  type DockLayoutNode,
  type DockLayoutSnapshot,
  type DockPaneAnchor,
  type DockPanesOptions,
} from '@mintplayer/ng-bootstrap/dock';
import { MODIFY_PANE, TOOLS_PANE, type Situation, type ToolTree } from './tool-presets';
import { isOwn, toolIcon, toolName, usedWindows, type Translate } from './tool-tree';

/*
 * The editor's tool windows (owner, 2026-12-03, §5.50): the viewer's commands in windows of icons, as a surveyor's CAD
 * (Pythagoras) has them, which float over the drawing, dock beside it and close, through ng-bootstrap's dock. The
 * command line and the palette (Ctrl+K) stay; the top bar has a toggle per window instead of the windows' commands
 * (§5.53). The dock draws the windows, the toolbars and their trays itself since ng-bootstrap#474 (§5.52).
 *
 * Which windows there are, and what stands in them, is the user's tool set (`tool-set.service.ts`,
 * docs/mercator_tool_customization_PRD.md); here is where they stand.
 */

/** The drawing's pane: model space, docked, under the windows. */
export const DRAWING_PANE = 'drawing';
/** A paper layout's pane (docs/mercator_PRD.md §5.56, `sketch-panes.ts`): this, and its block record's handle. */
export const SKETCH_PREFIX = 'sketch:';
/** Whether a pane shows a sketch: model space's, or a paper layout's. */
export const isSketchPane = (pane: string): boolean => pane === DRAWING_PANE || pane.startsWith(SKETCH_PREFIX);
/** The viewer's toolbar (owner, §5.51): a toolbar of the dock, in its top tray. */
export const TOOLBAR_PANE = 'toolbar';
/** The viewer's status bar (owner, §5.51): the CRS and the coordinates (§5.54), a toolbar of the dock's bottom tray. */
export const STATUS_PANE = 'status';
/** The layouts' buttons (owner, §5.54): a toolbar of the dock's bottom tray. */
export const LAYOUTS_PANE = 'layouts';
/** The drafting aids, GRID to LINK (owner, §5.54): a toolbar of the dock's bottom tray. */
export const AIDS_PANE = 'aids';

/**
 * Styles PRD D23, D54: the Styles panel's window in a style drawing, and the same window as the Layers window in an
 * ordinary drawing (its layers' colours and states, which the Layers command opens there). One pane, so a kept
 * arrangement holds one window whatever the drawing it was kept in. It holds a panel, so no tool set has it.
 */
export const STYLES_PANE = 'styles';

/** The survey points' window (docs/mercator_surveying_PRD.md D4): a list, so no tool set has it. */
export const POINTS_PANE = 'points';

/** The typed numbers' window (annotation PRD D23): a list of the dimensions with a typed number, so no tool set has it. */
export const TYPED_NUMBERS_PANE = 'typedNumbers';

/** The Timeline (docs/mercator_image_icon_export_PRD.md D17): a tool window of the clips and the keys of the open clip, so no tool set has it. */
export const TIMELINE_PANE = 'timeline';

/** The Checks window (docs/mercator_pcb_PRD.md §5.5 C7): a design's ERC markers, a list, so no tool set has it. Only a design has it. */
export const CHECKS_PANE = 'checks';

/** The Board window (docs/mercator_pcb_PRD.md §5.6 B2): the sync's Freeze switch, what waits, and the unplaced tray. Only a design has it. */
export const BOARD_PANE = 'board';

/** The Parts window (docs/mercator_command_ui_PRD.md D44): what can be placed, on a sheet and on the board. Only a design has it. */
export const PARTS_PANE = 'parts';

/** The 3D window (docs/mercator_pcb_PRD.md §5.10 T7): the board in 3D, opened by BOARD3D. Only a design has it. */
export const BOARD3D_PANE = 'board3d';

/** The Connections window (docs/mercator_multi_board_PRD.md D17): what joins a design's boards. Only a design has it. */
export const CONNECTIONS_PANE = 'connections';

/** The enclosure's 3D window (docs/mercator_multi_board_PRD.md D20, D23): its case with the boards that stand in it. Only a drawing that shows a board has it. */
export const CASE3D_PANE = 'case3d';

/** An ordinary drawing's 3D window (docs/mercator_3d_views_PRD.md D24). Every drawing but a design has it. */
export const DRAWING3D_PANE = 'drawing3d';

/**
 * The Assembly window (docs/mercator_multi_board_PRD.md D50): the assembly a design's boards stand in, or an enclosure's, with what is wrong in each board and
 * the physical conflicts. A design and an enclosure's drawing have it.
 */
export const ASSEMBLY_PANE = 'assembly';

/** The Simulation window (docs/mercator_simulation_PRD.md D9, D23): runs a design's circuit and says what is wrong with it. Only a design has it. */
export const SIMULATION_PANE = 'simulation';

/** The window of an instrument (docs/mercator_simulation_PRD.md D36): this, and its handle. It opens from the instrument, so no menu has it. */
export const INSTRUMENT_PREFIX = 'instrument:';
export const isInstrumentPane = (pane: string): boolean => pane.startsWith(INSTRUMENT_PREFIX);

/** The Links window (docs/mercator_pcb_PRD.md §5.8 J7): the links the drawing holds, a list, so no tool set has it. Every drawing has it. */
export const LINKS_PANE = 'links';

/** Whether a window is a list, as large as the user makes it rather than as its bar. */
const isListPane = (pane: string): boolean =>
  pane === POINTS_PANE ||
  pane === TYPED_NUMBERS_PANE ||
  pane === TIMELINE_PANE ||
  pane === CHECKS_PANE ||
  pane === BOARD_PANE ||
  pane === PARTS_PANE ||
  pane === BOARD3D_PANE ||
  pane === CONNECTIONS_PANE ||
  pane === CASE3D_PANE ||
  pane === DRAWING3D_PANE ||
  pane === ASSEMBLY_PANE ||
  pane === SIMULATION_PANE ||
  isInstrumentPane(pane) ||
  pane === LINKS_PANE;

/** The Customize window (docs/mercator_tool_customization_PRD.md D18): there while the user customizes, and never kept. */
export const CUSTOMIZE_PANE = 'customize';

/** A window as the top bar and the Windows menu show it. */
export interface ToolWindow {
  readonly pane: string;
  /** Its title in the page's language, or the user's own name for it. */
  readonly title: string;
  readonly icon: string;
}

/** The windows, in the Windows menu's order: the user's, then the points and the Styles window (Layers in an ordinary drawing, D54). */
export function toolWindows(tree: ToolTree, styleDrawing: boolean, t: Translate, design = false, footprint = false, enclosure = false): readonly ToolWindow[] {
  return [
    ...usedWindows(tree).map((window) => ({ pane: window.id, title: toolName(window.data, t), icon: toolIcon(window) })),
    { pane: TIMELINE_PANE, title: t('app.windowTimeline'), icon: 'tool-timeline' },
    { pane: POINTS_PANE, title: t('app.windowPoints'), icon: 'tool-points' },
    { pane: TYPED_NUMBERS_PANE, title: t('app.windowTypedNumbers'), icon: 'tool-typedNumbers' },
    // A footprint has the Checks window too (followups PRD D18, #896): its silkscreen and courtyard checks.
    ...(footprint && !design ? [{ pane: CHECKS_PANE, title: t('app.windowChecks'), icon: 'tool-pcbErc' }] : []),
    ...(design
      ? [
          { pane: PARTS_PANE, title: t('app.windowParts'), icon: 'tool-pcbPlace' },
          { pane: CHECKS_PANE, title: t('app.windowChecks'), icon: 'tool-pcbErc' },
          { pane: BOARD_PANE, title: t('app.windowBoard'), icon: 'tool-pcbPlaceBoard' },
          { pane: BOARD3D_PANE, title: t('app.windowBoard3d'), icon: 'tool-pcbBoard3d' },
          { pane: CONNECTIONS_PANE, title: t('app.windowConnections'), icon: 'tool-pcbConnections' },
          { pane: SIMULATION_PANE, title: t('app.windowSimulation'), icon: 'tool-pcbSimulate' },
          { pane: ASSEMBLY_PANE, title: t('app.windowAssembly'), icon: 'tool-pcbAssembly' },
        ]
      : []),
    ...(enclosure && !design
      ? [
          { pane: CASE3D_PANE, title: t('app.windowCase3d'), icon: 'tool-pcbBoard3d' },
          { pane: ASSEMBLY_PANE, title: t('app.windowAssembly'), icon: 'tool-pcbAssembly' },
        ]
      : []),
    ...(design ? [] : [{ pane: DRAWING3D_PANE, title: t('app.windowDrawing3d'), icon: 'tool-pcbBoard3d' }]),
    { pane: LINKS_PANE, title: t('app.windowLinks'), icon: 'tool-links' },
    { pane: STYLES_PANE, title: t(styleDrawing ? 'app.windowStyles' : 'app.layers'), icon: 'layers' },
  ];
}

/**
 * The panes as the dock shows them (§5.52), by code and never in the layout, with their titles in the page's language:
 * - the drawing, without a frame or a tab, never moved, floated or closed, until it has sketches beside it (§5.56);
 * - the toolbar and the status bar, toolbars of the dock that move by their thumbs but never close;
 * - the tool windows, each with a caption to move it by and a ×, as wide (docked beside the drawing) or as tall (above
 *   or below it) as its bar; and while the user customizes them, the Customize window. The points window holds a list, which
 *   has no size of its own: it is as large as the user makes it.
 */
export function toolPaneOptions(windows: readonly ToolWindow[], customizing: boolean, t: Translate): DockPanesOptions {
  // Typed, or an option the dock does not have passes unseen in the entries below: the lists had no least size for a while.
  // A bar docked below the drawing has room for its row of tools, whatever it is dragged to.
  const tool = (title: string): DockPanesOptions[string] => ({ title, kind: 'tool', size: 'auto', minHeight: DOCKED + ROW + 2 * PADDING });
  const list = ({ pane, title }: ToolWindow): DockPanesOptions[string] => ({
    title,
    kind: 'tool',
    minWidth: LIST_LEAST,
    minHeight: LIST_LEAST,
    ...(PANELS.has(pane) ? { size: PANEL_WIDTH } : {}),
    // A 3D view is a picture to look at: its caption has the dock's maximise button (followups PRD D10). Every
    // other window still maximises by a double-click on its caption, its menu or Shift+Alt+Enter.
    ...(pane === BOARD3D_PANE || pane === CASE3D_PANE || pane === DRAWING3D_PANE ? { maximizeButton: true } : {}),
  });
  return {
    [DRAWING_PANE]: { title: t('app.windowDrawing'), chrome: 'none', closable: false, movable: false, floatable: false },
    [TOOLBAR_PANE]: { title: t('app.windowToolbar'), kind: 'toolbar', closable: false },
    [STATUS_PANE]: { title: t('app.windowStatus'), kind: 'toolbar', closable: false },
    [LAYOUTS_PANE]: { title: t('app.windowLayouts'), kind: 'toolbar', closable: false },
    [AIDS_PANE]: { title: t('app.windowAids'), kind: 'toolbar', closable: false },
    ...Object.fromEntries(
      windows.map((window) => [
        window.pane,
        isListPane(window.pane) || PANELS.has(window.pane) ? list(window) : tool(window.title),
      ]),
    ),
    ...(customizing ? { [CUSTOMIZE_PANE]: tool(t('app.windowCustomize')) } : {}),
  };
}

/** What the windows' places follow: the user's windows, the dock's panes (`toolPaneOptions`) and its size. */
export interface ToolDock {
  readonly tree: ToolTree;
  readonly options: DockPanesOptions;
  readonly width: number;
  readonly height: number;
  /** How wide a tab's title is drawn, in pixels: at `TAB_FONT` times the page's font size. */
  readonly textWidth: (title: string) => number;
}

/** The font size of a tool window's tab in the dock, in rem. */
export const TAB_FONT = 0.8125;

/** The panels that stand beside the drawing, across from the tools, by what the user works on (command UI PRD D63). */
const PANELS_OF: Readonly<Record<Situation, readonly string[]>> = { drawing: [], sheet: [PARTS_PANE], board: [BOARD_PANE, STYLES_PANE], part: [] };
const PANELS: ReadonlySet<string> = new Set([PARTS_PANE, BOARD_PANE, STYLES_PANE]);
/** How wide such a panel starts, in pixels: three tiles of the Parts window, or the layers with their colours and states. */
const PANEL_WIDTH = 320;

/**
 * A bar's measures (`tool-bar.component.scss`): six buttons of 34 a row, 6 from its edge, each over its neighbours' borders. The dock
 * sizes each window to its bar; these only place the windows that float.
 */
const COLUMNS = 6;
const COLUMN = 34;
const ROW = 32;
const OVERLAP = 1;
const PADDING = 6;
/** What the dock adds around a bar, as measured (§5.52): a window's frame, a tool window's caption, and a tray of one row of buttons. */
const FRAME = 2;
const CAPTION = 25;
/** The same for a window docked beside or below the drawing. */
const DOCKED = 30;
const TRAY = 47;
const WINDOW_WIDTH = COLUMNS * COLUMN - (COLUMNS - 1) * OVERLAP + 2 * PADDING + FRAME;
/** Docked beside the drawing, a bar is as high as the dock and scrolls: six buttons a row, and the scroll bar. */
const SCROLL_BAR = 16;
/** The bar between two panes, which takes its room from none of them. */
const DIVIDER = 14;
const COLUMN_WIDTH = WINDOW_WIDTH + SCROLL_BAR;
/** What the dock adds around a tab's title, between two tabs and beside all of them. */
const TAB = 18;
const TAB_GAP = 2;
const TAB_STRIP = 8;
/** The points window's: its five columns and a scroll bar, and some ten points. Docked, it keeps its tools and a few rows. */
const LIST_WINDOW = { width: 572, height: 440 };
const LIST_LEAST = 180;
/** The Simulation window's and an instrument's: a scope's screen with its knobs under it. */
const SIMULATION_WINDOW = { width: 380, height: 460 };
/** The Timeline's: its clip bar, the ruler and some rows. */
const TIMELINE_WINDOW = { width: 640, height: 280 };

/** From this width up, the tools stand beside the drawing; on a tablet's or a phone's, they are one row below it (§5.53). */
export const WIDE_DOCK = 992;
const MARGIN = 8;
/** The windows that float open under the toolbar's tray and above the status bar's. */
const TOP = TRAY + MARGIN;
const BOTTOM = TRAY + MARGIN;

/** A window's width: its bar's, or its tabs' when their titles need more, as Dutch and French ones do. */
function windowWidth(panes: readonly string[], { options, textWidth }: ToolDock): number {
  if (panes.length < 2) return WINDOW_WIDTH;
  const tabs = panes.reduce((sum, pane) => sum + textWidth(options[pane]?.title ?? '') + TAB, (panes.length - 1) * TAB_GAP);
  return Math.max(WINDOW_WIDTH, Math.ceil(FRAME + TAB_STRIP + tabs));
}

const stackOf = (panes: readonly string[], front = panes[0]): DockLayoutNode => ({ kind: 'stack', panes: [...panes], activePane: front });

/** The windows that stand beside the drawing by default: the tools at its left, and at its right AutoCAD's Modify above the panels. */
function besides(dock: ToolDock, situation: Situation): { readonly left: readonly string[]; readonly right: readonly string[] } {
  const has = (pane: string): boolean => pane in dock.options;
  return { left: [TOOLS_PANE].filter(has), right: [MODIFY_PANE, ...PANELS_OF[situation]].filter(has) };
}

/**
 * The layout a drawing opens with on a dock this large: the drawing, the toolbar in the top tray, and in the bottom one the status bar
 * lowest, under the layouts and the aids (§5.54). The bottom tray stacks its rows upwards, and a row does not wrap: a wide screen gives
 * the layouts and the aids one row, a narrower one a row each.
 *
 * A wide screen has the tools in a column at the drawing's left and the panels of what the user works on at its right (command UI PRD
 * D11, D63): nothing covers the drawing. A narrower one (a phone's, a tablet's) docks the tools below the drawing as one row, with the
 * rest behind "More" (§5.53, D26); that split has no weights, so the dock fits it to the row. The user's own windows and the Customize
 * window take their places after those.
 */
export function defaultToolLayout(dock: ToolDock, situation: Situation = 'drawing'): DockLayoutSnapshot {
  const narrow = dock.width < WIDE_DOCK;
  const bottom = narrow
    ? [{ panes: [STATUS_PANE] }, { panes: [AIDS_PANE] }, { panes: [LAYOUTS_PANE] }]
    : [{ panes: [STATUS_PANE] }, { panes: [LAYOUTS_PANE, AIDS_PANE] }];
  const toolbars = { top: [{ panes: [TOOLBAR_PANE] }], bottom };
  const drawing: DockLayoutNode = { kind: 'stack', panes: [DRAWING_PANE] };
  // The Styles window opens when a style drawing does (the editor), not with the tools.
  const panes = usedWindows(dock.tree).map((window) => window.id);
  let root: DockLayoutNode = drawing;
  if (narrow) {
    if (panes.length > 0) root = { kind: 'split', direction: 'vertical', children: [drawing, stackOf(panes, panes.includes(TOOLS_PANE) ? TOOLS_PANE : panes[0])] };
  } else {
    const { left, right } = besides(dock, situation);
    // The widths are given, not fitted by the dock: it fits a window, but a column of windows gets as much room as the drawing. And the
    // tools' own width leaves no room for their scroll bar.
    const row: { readonly node: DockLayoutNode; readonly width: number }[] = left.map((pane) => ({ node: stackOf([pane]), width: COLUMN_WIDTH }));
    if (right.length > 0) {
      const windows = right.map((pane) => stackOf([pane]));
      const width = right.some((pane) => PANELS.has(pane)) ? PANEL_WIDTH : COLUMN_WIDTH;
      row.push({ node: windows.length === 1 ? windows[0] : { kind: 'split', direction: 'vertical', children: windows }, width });
    }
    if (row.length > 0) {
      const taken = row.reduce((sum, { width }) => sum + width + DIVIDER, 0);
      row.splice(left.length, 0, { node: drawing, width: Math.max(PANEL_WIDTH, dock.width - taken) });
      root = { kind: 'split', direction: 'horizontal', children: row.map(({ node }) => node), sizes: row.map(({ width }) => width) };
    }
  }
  const own = panes.filter((pane) => opensByItself(pane, dock, situation));
  return withWindows({ root, floating: [], toolbars }, [...own, CUSTOMIZE_PANE], dock);
}

/** The drawing and its bars, without a window: what shows until the dock's size and the user's windows are known. */
export const BARE_LAYOUT: DockLayoutSnapshot = {
  root: { kind: 'stack', panes: [DRAWING_PANE] },
  floating: [],
  toolbars: { top: [{ panes: [TOOLBAR_PANE] }], bottom: [{ panes: [STATUS_PANE] }, { panes: [LAYOUTS_PANE, AIDS_PANE] }] },
};

/** Where a bar of the viewer stands when a layout from before it existed is opened (§5.54). */
const BAR_PLACES: Readonly<Record<string, DockPaneAnchor>> = {
  [TOOLBAR_PANE]: { kind: 'tray', side: 'top', row: 0, index: 0 },
  [STATUS_PANE]: { kind: 'tray', side: 'bottom', row: 0, index: 0 },
  [LAYOUTS_PANE]: { kind: 'tray', side: 'bottom', row: 1, index: 0 },
  [AIDS_PANE]: { kind: 'tray', side: 'bottom', row: 1, index: 1 },
};

const panesIn = (node: DockLayoutNode | null | undefined): string[] => (!node ? [] : node.kind === 'stack' ? node.panes : node.children.flatMap(panesIn));

/**
 * Where a window goes that never stood anywhere:
 * - on a narrow screen among the tabs below the drawing (§5.53), or below it by itself when no other window is docked;
 * - on a wide one the tools beside the drawing at its left, and the panels at its right, under one that stands there already;
 * - the lists (the points, the typed numbers, the checks, the links) and the 3D view float, as large as they need (surveying PRD D4);
 * - the user's own and the Customize window float at the tools' right, so they cover none of them.
 */
function placeOf(layout: DockLayoutSnapshot, pane: string, dock: ToolDock): DockPaneAnchor {
  const { width, height } = dock;
  const docked = panesIn(layout.root);
  const drawing = docked.find(isSketchPane) ?? DRAWING_PANE;
  if (width < WIDE_DOCK) {
    const beside = docked.find((other) => !isSketchPane(other));
    return beside === undefined ? { kind: 'beside', pane: drawing, zone: 'bottom' } : { kind: 'stack', with: beside };
  }
  if (pane === TOOLS_PANE) return { kind: 'beside', pane: drawing, zone: 'left' };
  if (pane === MODIFY_PANE || PANELS.has(pane)) {
    const above = docked.filter((other) => other === MODIFY_PANE || PANELS.has(other)).at(-1);
    return above === undefined ? { kind: 'beside', pane: docked.filter(isSketchPane).at(-1) ?? drawing, zone: 'right' } : { kind: 'beside', pane: above, zone: 'bottom' };
  }
  const left = MARGIN + (docked.includes(TOOLS_PANE) ? WINDOW_WIDTH : 0);
  const right = width - MARGIN - (docked.some((other) => other === MODIFY_PANE || PANELS.has(other)) ? PANEL_WIDTH : 0);
  if (pane === TIMELINE_PANE) {
    // Wide and short: a ruler and a few rows, above the bottom bars.
    const size = { width: Math.min(TIMELINE_WINDOW.width, width - 2 * MARGIN), height: Math.min(TIMELINE_WINDOW.height, Math.max(LIST_LEAST, height - TOP - BOTTOM)) };
    return { kind: 'floating', bounds: { left: Math.max(MARGIN, right - size.width), top: Math.max(TOP, height - BOTTOM - size.height), ...size } };
  }
  if (pane === SIMULATION_PANE || isInstrumentPane(pane)) {
    // Narrow, so that the circuit stays in sight. The Simulation window stands at the right, and no instrument over it, for it has the buttons to run
    // and stop; the instruments stand at its left, and when the room is full a caption lower.
    const size = { width: Math.min(SIMULATION_WINDOW.width, width - 2 * MARGIN), height: Math.min(SIMULATION_WINDOW.height, Math.max(LIST_LEAST, height - TOP - BOTTOM)) };
    const open = dockOpenPanes(layout);
    const across = Math.max(1, Math.floor((right - left) / (size.width + MARGIN)));
    const beside = pane !== SIMULATION_PANE && open.includes(SIMULATION_PANE) ? 1 : 0;
    // With room for one, it stands over the Simulation window, a caption lower.
    const kept = across > 1 ? beside : 0;
    const before = pane === SIMULATION_PANE ? 0 : open.filter(isInstrumentPane).length + beside - kept;
    const step = Math.floor(before / (across - kept)) * (CAPTION + MARGIN);
    return { kind: 'floating', bounds: { left: Math.max(MARGIN, right - size.width - (kept + (before % (across - kept))) * (size.width + MARGIN) - step), top: Math.max(MARGIN, Math.min(TOP + step, height - BOTTOM - size.height)), ...size } };
  }
  if (isListPane(pane)) {
    const size = { width: Math.min(LIST_WINDOW.width, width - 2 * MARGIN), height: Math.min(LIST_WINDOW.height, Math.max(LIST_LEAST, height - TOP - BOTTOM)) };
    return { kind: 'floating', bounds: { left: Math.max(MARGIN, right - size.width), top: TOP, ...size } };
  }
  // One under the other's caption, so each can be taken hold of.
  const open = new Set(dockOpenPanes(layout));
  const above = pane === CUSTOMIZE_PANE ? 0 : [...open].filter(isOwn).length;
  const most = Math.max(TOP, height - BOTTOM - 2 * ROW);
  return { kind: 'floating', bounds: { left: pane === CUSTOMIZE_PANE ? left : Math.max(left, right - WINDOW_WIDTH), top: Math.min(TOP + above * (CAPTION + MARGIN), most) } };
}

/**
 * The layout with a closed tool window opened: where the dock last had it, or where a new one goes. On a screen that got
 * smaller, a window that would hang over the edge moves inside.
 */
export function withToolPane(layout: DockLayoutSnapshot, pane: string, dock: ToolDock): DockLayoutSnapshot {
  const stood = layout.closed?.some((closed) => closed.pane === pane && closed.at.length > 0) === true;
  const place = stood ? undefined : placeOf(layout, pane, dock);
  const shared = inPanelsColumn(layout, pane, place);
  if (shared !== null) return inside(shared, dock);
  const opened = inside(openDockPane(layout, pane, dock.options, place), dock);
  if (opened.root === null || place?.kind !== 'beside' || (place.zone !== 'left' && place.zone !== 'right')) return opened;
  return { ...opened, root: asWideAs(opened.root, pane, PANELS.has(pane) ? PANEL_WIDTH : COLUMN_WIDTH, dock.width) };
}

/** Whether a pane stands across from the tools, in the panels' column. */
const isPanel = (pane: string): boolean => pane === MODIFY_PANE || PANELS.has(pane);

/**
 * The layout with a window under or over a panel that stands alone beside the drawing: the two share its column. The dock would put it under the
 * whole row, across the tools and the drawing (ng-bootstrap#516). Null where the dock places the window well itself: the panels stand in a column
 * already, or the window goes elsewhere.
 */
function inPanelsColumn(layout: DockLayoutSnapshot, pane: string, place: DockPaneAnchor | undefined): DockLayoutSnapshot | null {
  const open = new Set(dockOpenPanes(layout));
  const anchors = place === undefined ? (layout.closed?.find((closed) => closed.pane === pane)?.at ?? []) : [place];
  // As the dock does: the first of the places whose other window is still there.
  const at = anchors.find((anchor) => (anchor.kind === 'stack' ? open.has(anchor.with) : anchor.kind !== 'beside' || open.has(anchor.pane)));
  if (layout.root === null || open.has(pane) || at?.kind !== 'beside' || (at.zone !== 'top' && at.zone !== 'bottom') || !isPanel(at.pane)) return null;
  const { zone, share = 0.5 } = at;
  let placed = false;
  const shared = (node: DockLayoutNode, column: boolean): DockLayoutNode => {
    if (node.kind === 'split') return { ...node, children: node.children.map((child) => shared(child, node.direction === 'vertical')) };
    if (column || !node.panes.includes(at.pane)) return node;
    placed = true;
    return zone === 'top'
      ? { kind: 'split', direction: 'vertical', children: [stackOf([pane]), node], sizes: [share, 1 - share] }
      : { kind: 'split', direction: 'vertical', children: [node, stackOf([pane])], sizes: [1 - share, share] };
  };
  const root = shared(layout.root, false);
  return placed ? { ...layout, root, closed: layout.closed?.filter((closed) => closed.pane !== pane) } : null;
}

/**
 * A window that opened beside the drawing for the first time, as wide as the default layout has it. The dock gives such a window a third
 * of the room, and takes it from the tools as well, which then have four buttons a row instead of six. Here the drawing alone makes room,
 * unless that would leave it less than a panel has: then the dock's shares stay. `room` is how wide `node` is, in pixels.
 */
function asWideAs(node: DockLayoutNode, pane: string, width: number, room: number): DockLayoutNode {
  if (node.kind === 'stack') return node;
  const { sizes, children } = node;
  if (node.direction === 'vertical') return { ...node, children: children.map((child) => asWideAs(child, pane, width, room)) };
  if (sizes === undefined) return node;
  const at = children.findIndex((child) => child.kind === 'stack' && child.panes.includes(pane));
  const total = sizes.reduce((sum, size, i) => (i === at ? sum : sum + size), 0);
  // As wide as each was before the window came, when there was one divider less.
  const before = room - DIVIDER * (children.length - (at < 0 ? 1 : 2));
  const pixels = sizes.map((size) => (size / total) * before);
  if (at < 0) return { ...node, children: children.map((child, i) => asWideAs(child, pane, width, pixels[i])) };
  const drawn = children.map((child, i) => i !== at && panesIn(child).some(isSketchPane));
  const had = pixels.reduce((sum, size, i) => (drawn[i] ? sum + size : sum), 0);
  const has = had - width - DIVIDER;
  if (has < PANEL_WIDTH) return node;
  return { ...node, sizes: pixels.map((size, i) => (i === at ? width : drawn[i] ? (size / had) * has : size)) };
}

const withWindows = (layout: DockLayoutSnapshot, panes: readonly string[], dock: ToolDock): DockLayoutSnapshot =>
  panes.filter((pane) => pane in dock.options).reduce((arranged, pane) => withToolPane(arranged, pane, dock), layout);

/**
 * A tool window shown, as a command shows one (D54: Layers in an ordinary drawing): opened when it is closed, as the
 * Windows menu opens it, or brought to the front of its stack when it is open. Unlike the menu's toggle it never closes
 * the window.
 */
export function withToolPaneShown(layout: DockLayoutSnapshot, pane: string, dock: ToolDock): DockLayoutSnapshot {
  if (dockOpenPanes(layout).includes(pane)) return showDockPane(layout, pane, dock.options);
  const placed = withToolPane(layout, pane, dock);
  const opened = isInstrumentPane(pane) && dock.width < WIDE_DOCK && placed.root !== null ? { ...placed, root: halfFor(placed.root, pane) } : placed;
  // One that floats would open behind the window that was used last.
  return dockOpenPanes({ root: null, floating: opened.floating }).includes(pane) ? showDockPane(opened, pane, dock.options) : opened;
}

/**
 * The windows below the drawing with half of its room, when an instrument opens among them on a narrow screen: they are as high as a row of
 * tools, which cuts an oscilloscope's wave off (docs/mercator_simulation_PRD.md S8). What the user made higher stays.
 */
function halfFor(node: DockLayoutNode, pane: string): DockLayoutNode {
  if (node.kind === 'stack') return node;
  const at = node.children.findIndex((child) => panesIn(child).includes(pane));
  if (at < 0) return node;
  const child = node.children[at];
  if (node.direction !== 'vertical' || child.kind !== 'stack') return { ...node, children: node.children.map((other, i) => (i === at ? halfFor(other, pane) : other)) };
  // Without sizes the dock fits the windows to their row.
  const sizes = node.sizes ?? node.children.map((_, i) => (i === at ? 0 : 1));
  const others = sizes.reduce((sum, size, i) => (i === at ? sum : sum + size), 0);
  return sizes[at] >= others ? node : { ...node, sizes: sizes.map((size, i) => (i === at ? others : size)) };
}

/**
 * Any layout the dock takes or writes back, as a snapshot: the dock writes back snapshots, but takes a bare node too. The
 * windows a user auto-hid stay hidden (ng-bootstrap#494): without them here, every change the editor made to the layout
 * would lose those windows.
 */
export function snapshotOf(input: DockLayoutInput): DockLayoutSnapshot {
  if (input === null) return { root: null, floating: [] };
  if ('kind' in input) return { root: input, floating: [] };
  return { root: input.root, floating: input.floating ?? [], toolbars: input.toolbars, closed: input.closed, autoHidden: input.autoHidden };
}

/** The dock keeps a window without a width by its corner alone; its bar's and its tabs' is known here. */
function inside(layout: DockLayoutSnapshot, dock: ToolDock): DockLayoutSnapshot {
  return {
    ...layout,
    floating: layout.floating.map((window) => {
      const most = Math.max(0, dock.width - windowWidth(panesIn(window.root), dock));
      return window.bounds.width !== undefined || window.bounds.left <= most ? window : { ...window, bounds: { ...window.bounds, left: most } };
    }),
  };
}

/** Whether what the browser kept is an object at all, before its fields are read. */
export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** A kept arrangement with the windows the user has now. */
export interface ArrangedLayout {
  readonly layout: DockLayoutSnapshot;
  /** The user's own windows that stood in it and are not among the windows now. */
  readonly lost: readonly string[];
}

/**
 * An arrangement kept from an earlier visit, or the one on the screen, with the windows the user has now
 * (docs/mercator_tool_customization_PRD.md D14): one that is gone leaves it, and one it doesn't know takes its place in it.
 * What is no arrangement at all (nothing kept yet, a hand edit) gives the situation's default.
 */
export function arrangedLayout(kept: unknown, dock: ToolDock, situation: Situation = 'drawing'): ArrangedLayout {
  const { layout, dropped, added } = reconcileDockLayout(kept, {
    panes: Object.keys(dock.options),
    place: (pane) => BAR_PLACES[pane] ?? 'closed',
    paneOptions: dock.options,
    viewport: { width: dock.width, height: dock.height },
  });
  const lost = dropped.filter(isOwn);
  if (added.includes(DRAWING_PANE) && !dockOpenPanes(layout).some((pane) => pane !== DRAWING_PANE && isSketchPane(pane))) return { layout: defaultToolLayout(dock, situation), lost };
  // The Styles window is opened by its drawing, the points window by its command, and a sketch by its layout's button (§5.56).
  const besideIt = new Set(Object.values(besides(dock, situation)).flat());
  const opened = added.filter((pane) => !isSketchPane(pane) && !(pane in BAR_PLACES) && (besideIt.has(pane) || opensByItself(pane, dock, situation)));
  const arranged = withWindows(inside(layout, dock), opened, dock);
  // On a narrow screen a new window stands among the Customize window's tabs, and that one is asking for its name.
  const stays = isInFront(layout, CUSTOMIZE_PANE) && !isInFront(arranged, CUSTOMIZE_PANE);
  return { layout: stays ? showDockPane(arranged, CUSTOMIZE_PANE, dock.options) : arranged, lost };
}

/** Whether a pane is the one that shows of its tabs. */
function isInFront(layout: DockLayoutSnapshot, pane: string): boolean {
  const shows = (node: DockLayoutNode): boolean => (node.kind === 'stack' ? node.panes.includes(pane) && (node.activePane ?? node.panes[0]) === pane : node.children.some(shows));
  return (layout.root !== null && shows(layout.root)) || layout.floating.some(({ root }) => root !== null && shows(root));
}

/**
 * Whether a window opens by itself, beside those that stand by the drawing: the user's own, the Customize window, and a window of before
 * that the user put tools in (command UI PRD D61). The lists open by hand: they would cover the drawing.
 */
function opensByItself(pane: string, dock: ToolDock, situation: Situation): boolean {
  if (isOwn(pane) || pane === CUSTOMIZE_PANE) return true;
  if (!usedWindows(dock.tree).some((window) => window.id === pane)) return false;
  return dock.width < WIDE_DOCK || !Object.values(besides(dock, situation)).flat().includes(pane);
}

/**
 * The arrangement as it is kept, for every drawing: the Customize window is only there while the user customizes (D18), and
 * the sketches are the drawing's own (§5.56, D88): `layout` has the drawing's pane alone. So are its instruments (`instrument-panes.ts`).
 */
export function keptLayout(layout: DockLayoutSnapshot, options: DockPanesOptions): DockLayoutSnapshot {
  if (!Object.keys(options).some((pane) => pane === CUSTOMIZE_PANE || isInstrumentPane(pane))) return layout;
  const kept = Object.keys(options).filter((pane) => pane !== CUSTOMIZE_PANE && !isInstrumentPane(pane) && (pane === DRAWING_PANE || !isSketchPane(pane)));
  return reconcileDockLayout(layout, { panes: kept, paneOptions: options }).layout;
}
