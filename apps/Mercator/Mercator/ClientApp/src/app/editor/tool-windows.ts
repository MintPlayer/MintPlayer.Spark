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
import { SELECT_PANE, type ToolNode, type ToolTree } from './tool-presets';
import { isOwn, toolIcon, toolName, type Translate } from './tool-tree';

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
export function toolWindows(tree: ToolTree, styleDrawing: boolean, t: Translate, design = false, footprint = false): readonly ToolWindow[] {
  return [
    ...tree.map((window) => ({ pane: window.id, title: toolName(window.data, t), icon: toolIcon(window) })),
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
        ]
      : []),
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
  const tool = (title: string) => ({ title, kind: 'tool' as const, size: 'auto' as const });
  return {
    [DRAWING_PANE]: { title: t('app.windowDrawing'), chrome: 'none', closable: false, movable: false, floatable: false },
    [TOOLBAR_PANE]: { title: t('app.windowToolbar'), kind: 'toolbar', closable: false },
    [STATUS_PANE]: { title: t('app.windowStatus'), kind: 'toolbar', closable: false },
    [LAYOUTS_PANE]: { title: t('app.windowLayouts'), kind: 'toolbar', closable: false },
    [AIDS_PANE]: { title: t('app.windowAids'), kind: 'toolbar', closable: false },
    ...Object.fromEntries(
      windows.map((window) => [
        window.pane,
        isListPane(window.pane)
          ? {
              title: window.title,
              kind: 'tool' as const,
              minSize: LIST_LEAST,
              // The 3D view is a picture to look at: its caption has the dock's maximise button (followups PRD D10). Every
              // other window still maximises by a double-click on its caption, its menu or Shift+Alt+Enter.
              ...(window.pane === BOARD3D_PANE ? { maximizeButton: true } : {}),
            }
          : tool(window.title),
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

/** The windows a wide screen opens with, top down along the drawing's right edge, as far as the user still has them. */
const DEFAULT_WINDOWS: readonly (readonly string[])[] = [[SELECT_PANE, 'navigate', 'measure'], ['draw', 'annotate', 'survey'], ['modify', 'organise'], ['properties', 'ucs']];

/**
 * A bar's measures (`tool-bar.component.scss`): six buttons of 34 by 32 a row, 6 from its edge, each over its neighbours'
 * borders. The dock sizes each window to its bar; these only place the windows.
 */
const COLUMNS = 6;
const COLUMN = 34;
const ROW = 32;
const OVERLAP = 1;
const PADDING = 6;
/** Between two groups: the gap, the rule and its space. */
const SEPARATOR = 13;
/**
 * What the dock adds around a bar, as measured (§5.52): a window's frame, a tool window's caption, the small tabs of a
 * window of two panes, and a tray of one row of buttons. Only the windows' places depend on them: a wrong one
 * moves a window by as much, and never cuts its bar.
 */
const FRAME = 2;
const CAPTION = 25;
const TABS = 30;
const TRAY = 47;
const WINDOW_WIDTH = COLUMNS * COLUMN - (COLUMNS - 1) * OVERLAP + 2 * PADDING + FRAME;
/** What the dock adds around a tab's title, between two tabs and beside all of them. */
const TAB = 18;
const TAB_GAP = 2;
const TAB_STRIP = 8;
/** The Styles window's (Layers in an ordinary drawing, D54), at its panel's least: 18rem. */
const PANEL_WINDOW_WIDTH = 288 + FRAME;
/** The points window's: its five columns and a scroll bar, and some ten points. Docked, it keeps its tools and a few rows. */
const LIST_WINDOW = { width: 572, height: 440 };
const LIST_LEAST = 180;
/** The Parts window's: a column of three tiles and a scroll bar, and as many rows of them as a laptop's screen has room for. */
const PARTS_WINDOW = { width: 320, height: 560 };
/** The Timeline's: its clip bar, the ruler and some rows. */
const TIMELINE_WINDOW = { width: 640, height: 280 };

/** From this width up, the windows float over the drawing; on a tablet's or a phone's, they are tabs below it (§5.53). */
export const WIDE_DOCK = 992;
const MARGIN = 8;
/** The windows open under the toolbar's tray and above the status bar's. */
const TOP = TRAY + MARGIN;
const BOTTOM = TRAY + MARGIN;

/** A bar's height: each group's rows, with a separator between two groups. */
function barHeight(window: ToolNode | undefined): number {
  const groups = (window?.children ?? []).map((group) => Math.ceil((group.children?.length ?? 0) / COLUMNS)).filter((rows) => rows > 0);
  const heights = groups.reduce((sum, rows) => sum + rows * ROW - (rows - 1) * OVERLAP, 0);
  return Math.max(ROW, heights + Math.max(0, groups.length - 1) * SEPARATOR);
}

/** A window's width: its bar's, or its tabs' when their titles need more, as Dutch and French ones do. */
function windowWidth(panes: readonly string[], { options, textWidth }: ToolDock): number {
  if (panes.length < 2) return WINDOW_WIDTH;
  const tabs = panes.reduce((sum, pane) => sum + textWidth(options[pane]?.title ?? '') + TAB, (panes.length - 1) * TAB_GAP);
  return Math.max(WINDOW_WIDTH, Math.ceil(FRAME + TAB_STRIP + tabs));
}

/**
 * The default windows' places down the right edge: a column, and another to its left when the first is full, each as wide as
 * its widest window. They give no width or height: the dock sizes each window to its bar and its tabs.
 */
function defaultWindows(dock: ToolDock, widthOf: typeof windowWidth = windowWidth): DockFloatingStackLayout[] {
  const { tree, width, height } = dock;
  const columns: { width: number; windows: { panes: string[]; top: number }[] }[] = [];
  let top = TOP;
  for (const defaults of DEFAULT_WINDOWS) {
    const panes = defaults.filter((pane) => tree.some((window) => window.id === pane));
    if (panes.length === 0) continue;
    const bars = panes.map((pane) => barHeight(tree.find((window) => window.id === pane)));
    const h = FRAME + CAPTION + (panes.length > 1 ? TABS : 0) + 2 * PADDING + Math.max(...bars);
    if (columns.length === 0 || (top > TOP && top + h > height - BOTTOM)) {
      columns.push({ width: WINDOW_WIDTH, windows: [] });
      top = TOP;
    }
    const column = columns[columns.length - 1];
    column.width = Math.max(column.width, widthOf(panes, dock));
    column.windows.push({ panes, top });
    top += h + MARGIN;
  }
  let left = width;
  return columns.flatMap((column) => {
    left -= MARGIN + column.width;
    return column.windows.map(
      ({ panes, top }): DockFloatingStackLayout => ({
        id: panes[0],
        bounds: { left: Math.max(0, left), top },
        root: { kind: 'stack', panes, activePane: panes[0] },
        activePane: panes[0],
      }),
    );
  });
}

/**
 * The layout a drawing opens with on a dock this large: the drawing, the toolbar in the top tray, and in the bottom one
 * the status bar lowest, under the layouts and the aids (§5.54). The bottom tray stacks its rows upwards, and a row does
 * not wrap: a wide screen gives the layouts and the aids one row, a narrower one a row each. A wide screen floats the
 * windows along the drawing's right edge. A narrower one (a phone's, a tablet's) docks all of them below the drawing as
 * one stack of tabs, each bar one row (§5.53), with Select in front (lasso PRD D9): no window covers the drawing, and
 * every tool is two taps away. The user's own windows and the Customize window take their places after those.
 */
export function defaultToolLayout(dock: ToolDock): DockLayoutSnapshot {
  const narrow = dock.width < WIDE_DOCK;
  const bottom = narrow
    ? [{ panes: [STATUS_PANE] }, { panes: [AIDS_PANE] }, { panes: [LAYOUTS_PANE] }]
    : [{ panes: [STATUS_PANE] }, { panes: [LAYOUTS_PANE, AIDS_PANE] }];
  const toolbars = { top: [{ panes: [TOOLBAR_PANE] }], bottom };
  const drawing: DockLayoutNode = { kind: 'stack', panes: [DRAWING_PANE] };
  // The Styles window opens when a style drawing does (the editor), not with the tools.
  const panes = dock.tree.map((window) => window.id);
  const layout: DockLayoutSnapshot =
    narrow && panes.length > 0
      ? {
          root: {
            kind: 'split',
            direction: 'vertical',
            children: [drawing, { kind: 'stack', panes, activePane: panes.includes(SELECT_PANE) ? SELECT_PANE : panes[0] }],
          },
          floating: [],
          toolbars,
        }
      : { root: drawing, floating: narrow ? [] : defaultWindows(dock), toolbars };
  return withWindows(layout, [...panes.filter(isOwn), CUSTOMIZE_PANE], dock);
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
 * - on a wide one with the windows it opens with by default, or else floating where its default window stands;
 * - the user's own, and the Styles window (D54), left of the default windows' columns, under the toolbar, so it covers none
 *   of their tools: in the corner, the Styles window covered the Layers command among others;
 * - the points window there too, as large as its list needs (surveying PRD D4);
 * - the Customize window in the left corner, away from all of them.
 */
function placeOf(layout: DockLayoutSnapshot, pane: string, dock: ToolDock): DockPaneAnchor {
  const { width, height } = dock;
  if (width < WIDE_DOCK) {
    const docked = panesIn(layout.root);
    const beside = docked.find((other) => !isSketchPane(other));
    return beside === undefined ? { kind: 'beside', pane: docked.find(isSketchPane) ?? DRAWING_PANE, zone: 'bottom' } : { kind: 'stack', with: beside };
  }
  if (pane === CUSTOMIZE_PANE) return { kind: 'floating', bounds: { left: MARGIN, top: TOP } };
  const open = new Set(dockOpenPanes(layout));
  const mate = DEFAULT_WINDOWS.find((panes) => panes.includes(pane))?.find((other) => open.has(other));
  if (mate !== undefined) return { kind: 'stack', with: mate };
  const defaults = defaultWindows(dock);
  const home = defaults.find((window) => panesIn(window.root).includes(pane));
  if (home !== undefined) return { kind: 'floating', bounds: home.bounds };
  const columns = Math.min(width, ...defaults.map((window) => window.bounds.left));
  if (pane === TIMELINE_PANE) {
    // Wide and short: a ruler and a few rows, under the toolbar, left of the default windows' columns.
    const size = { width: Math.min(TIMELINE_WINDOW.width, width - 2 * MARGIN), height: Math.min(TIMELINE_WINDOW.height, Math.max(LIST_LEAST, height - TOP - BOTTOM)) };
    return { kind: 'floating', bounds: { left: Math.max(MARGIN, columns - MARGIN - size.width), top: Math.max(TOP, height - BOTTOM - size.height), ...size } };
  }
  if (pane === PARTS_PANE) {
    // A palette: in the left corner, as every CAD program has it, away from the tools on the right.
    return { kind: 'floating', bounds: { left: MARGIN, top: TOP, width: PARTS_WINDOW.width, height: Math.min(PARTS_WINDOW.height, Math.max(LIST_LEAST, height - TOP - BOTTOM)) } };
  }
  if (pane === POINTS_PANE || pane === TYPED_NUMBERS_PANE || pane === CHECKS_PANE || pane === BOARD_PANE || pane === BOARD3D_PANE || pane === LINKS_PANE) {
    const size = { width: Math.min(LIST_WINDOW.width, width - 2 * MARGIN), height: Math.min(LIST_WINDOW.height, Math.max(LIST_LEAST, height - TOP - BOTTOM)) };
    return { kind: 'floating', bounds: { left: Math.max(MARGIN, columns - MARGIN - size.width), top: TOP, ...size } };
  }
  const left = columns - MARGIN - (pane === STYLES_PANE ? PANEL_WINDOW_WIDTH : WINDOW_WIDTH);
  // One under the other's caption, so each can be taken hold of.
  const above = isOwn(pane) ? [...open].filter(isOwn).length : 0;
  return { kind: 'floating', bounds: { left: Math.max(0, left), top: Math.min(TOP + above * (CAPTION + MARGIN), Math.max(TOP, height - BOTTOM - 2 * ROW)) } };
}

/**
 * The layout with a closed tool window opened: where the dock last had it, or where a new one goes. On a screen that got
 * smaller, a window that would hang over the edge moves inside.
 */
export function withToolPane(layout: DockLayoutSnapshot, pane: string, dock: ToolDock): DockLayoutSnapshot {
  const stood = layout.closed?.some((closed) => closed.pane === pane && closed.at.length > 0) === true;
  return inside(openDockPane(layout, pane, dock.options, stood ? undefined : placeOf(layout, pane, dock)), dock);
}

const withWindows = (layout: DockLayoutSnapshot, panes: readonly string[], dock: ToolDock): DockLayoutSnapshot =>
  panes.filter((pane) => pane in dock.options).reduce((arranged, pane) => withToolPane(arranged, pane, dock), layout);

/**
 * A tool window shown, as a command shows one (D54: Layers in an ordinary drawing): opened when it is closed, as the
 * Windows menu opens it, or brought to the front of its stack when it is open. Unlike the menu's toggle it never closes
 * the window.
 */
export function withToolPaneShown(layout: DockLayoutSnapshot, pane: string, dock: ToolDock): DockLayoutSnapshot {
  return dockOpenPanes(layout).includes(pane) ? showDockPane(layout, pane, dock.options) : withToolPane(layout, pane, dock);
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

/**
 * Library update PRD D14 (#833): the default windows' places that were made for a dock wider than the one there is, because
 * they were placed while the side menu still slid open, or for windows no wider than their bars. Two shapes are stored:
 * - the untouched defaults for a wider dock, or for this one before the tabs counted: the rightmost column tells how wide, and
 *   every bound is the default's there;
 * - the same after a later visit, where `inside` put every column at one left: the columns lie on each other, at the default
 *   tops.
 * Both are put to the defaults for this dock. Anything else is left as it is: a window the user moved, resized, closed or added
 * (so the windows are not the defaults' any more), and a dock that is narrow. The z order and the active panes don't count.
 */
export function repairedLayout(layout: DockLayoutSnapshot, dock: ToolDock): DockLayoutSnapshot {
  // What the browser kept is not checked yet here, so a hand edit gives nothing to repair.
  const floating = (layout as { floating?: unknown } | null)?.floating;
  if (!Array.isArray(floating) || floating.length === 0 || dock.width < WIDE_DOCK) return layout;
  if (!floating.every((window: DockFloatingStackLayout | null) => typeof window?.bounds?.left === 'number' && typeof window.bounds.top === 'number' && window.root?.kind === 'stack')) return layout;
  const now = defaultWindows(dock);
  if (now.length !== floating.length) return layout;
  // Every window stands alone as the defaults group it, and has no measure of its own.
  const same = (window: DockFloatingStackLayout, other: DockFloatingStackLayout | undefined): other is DockFloatingStackLayout =>
    other !== undefined &&
    panesIn(window.root).join() === panesIn(other.root).join() &&
    window.bounds.width === undefined &&
    window.bounds.height === undefined;
  const at = (windows: readonly DockFloatingStackLayout[], id: string | undefined) => windows.find((window) => window.id === id);
  if (!floating.every((window) => same(window, at(now, window.id)))) return layout;
  const stays = (windows: readonly DockFloatingStackLayout[]) =>
    floating.every((window) => {
      const other = at(windows, window.id);
      return other !== undefined && other.bounds.left === window.bounds.left && other.bounds.top === window.bounds.top;
    });
  if (stays(now)) return layout;
  // The first shape: the rightmost column, as wide as its windows or as their bars, stood MARGIN from the right edge.
  const lefts = new Set(floating.map((window) => window.bounds.left));
  const first = dock.width - MARGIN - Math.max(...now.map((window) => window.bounds.left));
  const madeFor = (column: number, widthOf: typeof windowWidth): boolean => {
    const width = Math.max(...lefts) + MARGIN + column;
    return width >= dock.width && stays(defaultWindows({ ...dock, width }, widthOf));
  };
  const wider = madeFor(first, windowWidth) || madeFor(WINDOW_WIDTH, () => WINDOW_WIDTH);
  // The second: more than one column in the defaults, and all on one left, at the defaults' tops.
  // The cap is a dock's width less a window's, so it is not left of the defaults' first column: a user who stacked the columns
  // further left than that did it themselves.
  const capped =
    new Set(now.map((window) => window.bounds.left)).size > 1 &&
    lefts.size === 1 &&
    [...lefts][0] >= Math.max(...now.map((window) => window.bounds.left)) &&
    floating.every((window) => at(now, window.id)?.bounds.top === window.bounds.top);
  if (!wider && !capped) return layout;
  return { ...layout, floating: floating.map((window) => ({ ...window, bounds: at(now, window.id)!.bounds })) };
}

/** Whether what the browser kept is an object at all, before its fields are read. */
export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/**
 * Library update PRD D23 (ng-bootstrap#498): a kept split whose weights are all alike loses them, so that the dock fits it to its
 * windows. Before ng-bootstrap 22.41 a window sized by its content could not be resized, and every split that had no weights was
 * kept with even ones: the dock and `sketch-panes.ts` wrote them. Since then the dock keeps the weights it is given as the user's
 * own, and those would hold a phone's tools at half the screen. A split the dock has fitted, or whose divider the user moved,
 * has weights of its own, which stay. What the browser kept is not checked yet here, so what is no split is left as it is.
 */
export function withoutEvenWeights(kept: unknown): unknown {
  const node = (value: unknown): unknown => {
    if (!isRecord(value) || value['kind'] !== 'split' || !Array.isArray(value['children'])) return value;
    const { sizes, ...split } = value;
    const children = split['children'] as unknown[];
    const even = Array.isArray(sizes) && sizes.every((size) => typeof size === 'number' && Math.abs(size - sizes[0]) <= 1e-9 * Math.abs(sizes[0]));
    return { ...split, children: children.map(node), ...(even || sizes === undefined ? {} : { sizes }) };
  };
  if (!isRecord(kept)) return kept;
  const { root, floating } = kept;
  return {
    ...kept,
    ...('root' in kept ? { root: node(root) } : {}),
    ...(Array.isArray(floating) ? { floating: floating.map((window: unknown) => (isRecord(window) && 'root' in window ? { ...window, root: node(window['root']) } : window)) } : {}),
  };
}

/** A kept arrangement with the windows the user has now. */
export interface ArrangedLayout {
  readonly layout: DockLayoutSnapshot;
  /** The user's own windows that stood in it and are not among the windows now. */
  readonly lost: readonly string[];
}

/**
 * An arrangement kept from an earlier visit, or the one on the screen, with the windows the user has now
 * (docs/mercator_tool_customization_PRD.md D14): one that is gone leaves it, and one it doesn't know takes its place in it.
 * What is no arrangement at all (nothing kept yet, a hand edit) gives the default. `repair` puts defaults that were made for a
 * wider dock right (`repairedLayout`) and drops the even weights of an earlier version (`withoutEvenWeights`): for what was kept
 * from an earlier visit, not for the arrangement on the screen.
 */
export function arrangedLayout(kept: unknown, dock: ToolDock, repair = true): ArrangedLayout {
  // Before the dock moves the windows inside its own size, which would hide the places that were made for a wider one.
  const { layout, dropped, added } = reconcileDockLayout(repair ? repairedLayout(withoutEvenWeights(kept) as DockLayoutSnapshot, dock) : kept, {
    panes: Object.keys(dock.options),
    place: (pane) => BAR_PLACES[pane] ?? 'closed',
    paneOptions: dock.options,
    viewport: { width: dock.width, height: dock.height },
  });
  const lost = dropped.filter(isOwn);
  if (added.includes(DRAWING_PANE) && !dockOpenPanes(layout).some((pane) => pane !== DRAWING_PANE && isSketchPane(pane))) return { layout: defaultToolLayout(dock), lost };
  // The Styles window is opened by its drawing, the points window by its command, and a sketch by its layout's button (§5.56).
  return { layout: withWindows(inside(repair ? repairedLayout(layout, dock) : layout, dock), added.filter((pane) => !isSketchPane(pane) && !(pane in BAR_PLACES) && opensByItself(pane, dock)), dock), lost };
}

/**
 * Whether a window that a kept arrangement does not know opens by itself: only where a new arrangement has it (annotation PRD D30).
 * On a wide screen those are the default windows, the user's own and the Customize window; on a narrow one every window of the set.
 * The lists (the points, the typed numbers), the Styles window and the windows no default stack has (Sheets, Insert) open by hand:
 * otherwise every arrangement kept from before them would open them over the drawing.
 */
function opensByItself(pane: string, dock: ToolDock): boolean {
  if (isOwn(pane) || pane === CUSTOMIZE_PANE) return true;
  return dock.width < WIDE_DOCK ? dock.tree.some((window) => window.id === pane) : DEFAULT_WINDOWS.some((panes) => panes.includes(pane));
}

/**
 * The arrangement as it is kept, for every drawing: the Customize window is only there while the user customizes (D18), and
 * the sketches are the drawing's own (§5.56, D88): `layout` has the drawing's pane alone.
 */
export function keptLayout(layout: DockLayoutSnapshot, options: DockPanesOptions): DockLayoutSnapshot {
  if (!(CUSTOMIZE_PANE in options)) return layout;
  const kept = Object.keys(options).filter((pane) => pane !== CUSTOMIZE_PANE && (pane === DRAWING_PANE || !isSketchPane(pane)));
  return reconcileDockLayout(layout, { panes: kept, paneOptions: options }).layout;
}
