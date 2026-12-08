import {
  dockOpenPanes,
  openDockPane,
  type DockFloatingStackLayout,
  type DockLayoutInput,
  type DockLayoutNode,
  type DockLayoutSnapshot,
  type DockPanesOptions,
} from '@mintplayer/ng-bootstrap/dock';
import { DRAFTING_COMMANDS, MODIFY_COMMANDS, NODE_COMMANDS, ORGANISE_COMMANDS, UCS_COMMANDS } from '@mintplayer/mercator-snap';
import { VIEWER_COMMANDS, type ViewerCommand } from '../viewer/drawing-viewer.component';

/*
 * The editor's tool windows (owner, 2026-12-03, §5.50): the viewer's commands in windows of icons, as a surveyor's CAD
 * (Pythagoras) has them, which float over the drawing, dock beside it and close, through ng-bootstrap's dock. The
 * command line and the palette (Ctrl+K) stay; the top bar has a toggle per window instead of the windows' commands
 * (§5.53). The dock draws the windows, the toolbars and their trays itself since ng-bootstrap#474 (§5.52).
 */

/** The drawing's pane: the viewer, docked, under the windows. */
export const DRAWING_PANE = 'drawing';
/** The viewer's toolbar (owner, §5.51): a toolbar of the dock, in its top tray. */
export const TOOLBAR_PANE = 'toolbar';
/** The viewer's status bar (owner, §5.51): the CRS and the coordinates (§5.54), a toolbar of the dock's bottom tray. */
export const STATUS_PANE = 'status';
/** The layouts as pills (owner, §5.54): a toolbar of the dock's bottom tray. */
export const LAYOUTS_PANE = 'layouts';
/** The drafting aids, GRID to LINK (owner, §5.54): a toolbar of the dock's bottom tray. */
export const AIDS_PANE = 'aids';
/**
 * The panes every layout holds: the dock closes none of them, and a saved layout without one is not restored: one saved
 * before §5.54 had the layouts and the aids in its status bar.
 */
const KEPT_PANES = [DRAWING_PANE, TOOLBAR_PANE, STATUS_PANE, LAYOUTS_PANE, AIDS_PANE];

/**
 * Styles PRD D23, D54: the Styles panel's window in a style drawing, and the same window as the Layers window in an
 * ordinary drawing (its layers' colours and states, which the Layers command opens there). One pane, so a kept
 * arrangement holds one window whatever the drawing it was kept in.
 */
export const STYLES_PANE = 'styles';

/**
 * A tool window's pane: its title's translation key, its tools by their commands' ids, and the icon of its toggle in
 * the top bar (§5.53), one of its own tools'.
 */
export interface ToolPane {
  readonly pane: string;
  readonly title: string;
  readonly tools: readonly ViewerCommand[];
  readonly icon: string;
}

const commands = (ids: readonly string[]): readonly ViewerCommand[] =>
  ids.map((id) => {
    const command = VIEWER_COMMANDS.find((c) => c.id === id);
    if (!command) throw new Error(`The tool windows name a command the viewer does not have: ${id}.`);
    return command;
  });

/**
 * The panes, in the Windows menu's order. Navigate and Measure share a window, as Modify and Organise do; Draw has its
 * own. Every command of the registry is in one, but Undo and Redo, which the bar keeps beside the drawing's name.
 */
export const TOOL_PANES: readonly ToolPane[] = [
  {
    pane: 'navigate',
    title: 'app.windowNavigate',
    icon: 'tool-zoomExtents',
    tools: commands([
      // The pointer's tools, then the selecting modes (docs/mercator_lasso_select_PRD.md D1, D2, D13).
      'select',
      'lasso',
      'pan',
      'toggleGroups',
      'selectAdd',
      'selectRemove',
      'zoomIn',
      'zoomOut',
      'zoomWindow',
      'zoomExtents',
      // Styles PRD D30: the size toggle.
      'cycleSize',
      'layers',
      'properties',
      // Styles PRD D37: the coordinate systems and Plan view; D45: import into the open drawing.
      ...UCS_COMMANDS.map((c) => c.id),
      'ucsPanel',
      'planView',
      'importInto',
      ...ORGANISE_COMMANDS.filter((c) => c.group === 'view').map((c) => c.id),
    ]),
  },
  {
    pane: 'measure',
    title: 'app.measure',
    icon: 'tool-measureDistance',
    tools: commands(['measureDistance', 'measureArea', 'measureAngle', 'measurePoint']),
  },
  {
    pane: 'draw',
    title: 'app.draw',
    icon: 'tool-line',
    tools: commands(DRAFTING_COMMANDS.map((c) => c.id)),
  },
  {
    pane: 'modify',
    title: 'app.modify',
    icon: 'tool-move',
    tools: commands([...MODIFY_COMMANDS.map((c) => c.id), 'matchProperties']),
  },
  {
    pane: 'organise',
    title: 'app.windowOrganise',
    icon: 'tool-group',
    tools: commands([
      ...ORGANISE_COMMANDS.filter((c) => c.group !== 'view').map((c) => c.id),
      'quickSelect',
      // Styles PRD D25.
      'updateFromLibrary',
      ...NODE_COMMANDS.map((c) => c.id),
    ]),
  },
  // Styles PRD D23, D54: no palette of tools: the editor shows `app-styles-panel` in it, or the layers in an ordinary drawing.
  { pane: STYLES_PANE, title: 'app.windowStyles', icon: 'layers', tools: [] },
];

/** A tool window's title key: the Styles window is the Layers window in a drawing that is not a style drawing (D54). */
export function toolPaneTitle(pane: ToolPane, styleDrawing: boolean): string {
  return pane.pane === STYLES_PANE && !styleDrawing ? 'app.layers' : pane.title;
}

/** Whether a command needs the lease (§5.36), as `runCommand` decides: a drafting command, or one of the edit group. */
export const needsEditing = (command: ViewerCommand): boolean => command.run !== undefined || command.group === 'edit';

/** The windows a wide screen opens with, top down along the drawing's right edge. */
const DEFAULT_WINDOWS: readonly (readonly string[])[] = [['navigate', 'measure'], ['draw'], ['modify', 'organise']];

/**
 * The palette's measures (`tool-palette.component.scss`): six 32-pixel buttons a row, 2 apart, 6 from its edge. The
 * dock sizes each window to its palette; these only place the windows.
 */
const COLUMNS = 6;
const BUTTON = 32;
const GAP = 2;
const PADDING = 6;
/**
 * What the dock adds around a palette, as measured (§5.52): a window's frame, a tool window's caption, the small tabs
 * of a window of two panes, and a tray of one row of 32-pixel buttons. Only the windows' places depend on them: a
 * wrong one moves a window by as much, and never cuts its palette.
 */
const FRAME = 2;
const CAPTION = 25;
const TABS = 30;
const TRAY = 47;
const WINDOW_WIDTH = COLUMNS * BUTTON + (COLUMNS - 1) * GAP + 2 * PADDING + FRAME;
/** The Styles window's (Layers in an ordinary drawing, D54), at its panel's least: 18rem. */
const PANEL_WINDOW_WIDTH = 288 + FRAME;

/** From this width up, the windows float over the drawing; on a tablet's or a phone's, they are tabs below it (§5.53). */
export const WIDE_DOCK = 992;
const MARGIN = 8;
/** The windows open under the toolbar's tray and above the status bar's. */
const TOP = TRAY + MARGIN;
const BOTTOM = TRAY + MARGIN;

const windowHeight = (panes: readonly string[]): number => {
  const tools = Math.max(...panes.map((pane) => TOOL_PANES.find((p) => p.pane === pane)?.tools.length ?? 0));
  const rows = Math.max(1, Math.ceil(tools / COLUMNS));
  return FRAME + CAPTION + (panes.length > 1 ? TABS : 0) + 2 * PADDING + rows * BUTTON + (rows - 1) * GAP;
};

/**
 * The windows' places down the right edge: a column, and another to its left when the first is full. They give no
 * width or height: the dock sizes each window to its palette.
 */
function placed(windows: readonly (readonly string[])[], width: number, height: number): DockFloatingStackLayout[] {
  let left = width - MARGIN - WINDOW_WIDTH;
  let top = TOP;
  return windows.map((panes) => {
    const h = windowHeight(panes);
    if (top > TOP && top + h > height - BOTTOM) {
      left -= WINDOW_WIDTH + MARGIN;
      top = TOP;
    }
    const window: DockFloatingStackLayout = {
      id: panes[0],
      bounds: { left: Math.max(0, left), top },
      root: { kind: 'stack', panes: [...panes], activePane: panes[0] },
      activePane: panes[0],
    };
    top += h + MARGIN;
    return window;
  });
}

/**
 * The panes as the dock shows them (§5.52), by code and never in the layout, with their titles in the page's language:
 * - the drawing, without a frame or a tab, never moved, floated or closed;
 * - the toolbar and the status bar, toolbars of the dock that move by their thumbs but never close;
 * - the tool windows, each with a caption to move it by and a ×, as wide (docked beside the drawing) or as tall (above
 *   or below it) as its palette.
 */
export function toolPaneOptions(t: (key: string) => string, styleDrawing: boolean): DockPanesOptions {
  return {
    [DRAWING_PANE]: { title: t('app.windowDrawing'), chrome: 'none', closable: false, movable: false, floatable: false },
    [TOOLBAR_PANE]: { title: t('app.windowToolbar'), kind: 'toolbar', closable: false },
    [STATUS_PANE]: { title: t('app.windowStatus'), kind: 'toolbar', closable: false },
    [LAYOUTS_PANE]: { title: t('app.windowLayouts'), kind: 'toolbar', closable: false },
    [AIDS_PANE]: { title: t('app.windowAids'), kind: 'toolbar', closable: false },
    ...Object.fromEntries(TOOL_PANES.map((p) => [p.pane, { title: t(toolPaneTitle(p, styleDrawing)), kind: 'tool' as const, size: 'auto' as const }])),
  };
}

/** The window a narrow screen shows in front of its tabs: Navigate, which holds Select, Lasso and Pan (lasso PRD D9). */
const NARROW_FRONT = 'navigate';

/**
 * The layout a drawing opens with on a dock this large: the drawing, the toolbar in the top tray, and in the bottom one
 * the status bar lowest, under the layouts and the aids (§5.54). The bottom tray stacks its rows upwards, and a row does
 * not wrap: a wide screen gives the layouts and the aids one row, a narrower one a row each. A wide screen floats the
 * windows along the drawing's right edge. A narrower one (a phone's, a tablet's) docks all five below the drawing as one
 * stack of tabs, each palette one row (§5.53): no window covers the drawing, and every tool is two taps away. Before the
 * dock's size is known (0), there are no windows.
 */
export function defaultToolLayout(width: number, height: number): DockLayoutSnapshot {
  const narrow = width > 0 && width < WIDE_DOCK;
  const bottom = narrow
    ? [{ panes: [STATUS_PANE] }, { panes: [AIDS_PANE] }, { panes: [LAYOUTS_PANE] }]
    : [{ panes: [STATUS_PANE] }, { panes: [LAYOUTS_PANE, AIDS_PANE] }];
  const toolbars = { top: [{ panes: [TOOLBAR_PANE] }], bottom };
  if (narrow) {
    return {
      root: {
        kind: 'split',
        direction: 'vertical',
        children: [
          { kind: 'stack', panes: [DRAWING_PANE] },
          // The Styles panel opens when a style drawing does (the editor), not with the tools.
          { kind: 'stack', panes: TOOL_PANES.filter((p) => p.pane !== STYLES_PANE).map((p) => p.pane), activePane: NARROW_FRONT },
        ],
      },
      floating: [],
      toolbars,
    };
  }
  return {
    root: { kind: 'stack', panes: [DRAWING_PANE] },
    floating: width < WIDE_DOCK ? [] : placed(DEFAULT_WINDOWS, width, height),
    toolbars,
  };
}

/**
 * The layout with a closed tool window opened again: where the dock last had it. Never closed here: on a wide screen
 * in a window of its own where its default window stands; on a narrow one among the tabs below the drawing (§5.53), or
 * below it by itself when no other window is docked there.
 */
export function withToolPane(
  layout: DockLayoutSnapshot,
  pane: string,
  panes: DockPanesOptions,
  width: number,
  height: number,
): DockLayoutSnapshot {
  if (layout.closed?.some((closed) => closed.pane === pane)) return openDockPane(layout, pane, panes);
  if (width < WIDE_DOCK) {
    const docked = new Set<string>();
    const walk = (node: DockLayoutNode | null): void => {
      if (node === null) return;
      if (node.kind === 'stack') node.panes.forEach((p) => docked.add(p));
      else node.children.forEach(walk);
    };
    walk(layout.root);
    const beside = TOOL_PANES.find((p) => docked.has(p.pane))?.pane;
    return openDockPane(layout, pane, panes, beside !== undefined ? { kind: 'stack', with: beside } : { kind: 'beside', pane: DRAWING_PANE, zone: 'bottom' });
  }
  const defaults = placed(DEFAULT_WINDOWS, Math.max(width, WIDE_DOCK), height);
  const home = defaults[DEFAULT_WINDOWS.findIndex((p) => p.includes(pane))];
  if (home === undefined) {
    // Styles PRD D54: the Styles window (Layers in an ordinary drawing) has no default place. It opens left of the
    // default windows' columns, under the toolbar, so it covers none of their tools: in the corner, it covered
    // Navigate's, the Layers command among them.
    const left = Math.min(...defaults.map((window) => window.bounds.left)) - MARGIN - PANEL_WINDOW_WIDTH;
    return openDockPane(layout, pane, panes, { kind: 'floating', bounds: { left: Math.max(0, left), top: TOP } });
  }
  const bounds = { left: Math.max(0, Math.min(home.bounds.left, width - WINDOW_WIDTH)), top: home.bounds.top };
  return openDockPane(layout, pane, panes, { kind: 'floating', bounds });
}

/**
 * A tool window shown, as a command shows one (D54: Layers in an ordinary drawing): opened when it is closed, as the
 * Windows menu opens it, or brought to the front of its stack when it is open. Unlike the menu's toggle it never closes
 * the window.
 */
export function withToolPaneShown(
  layout: DockLayoutSnapshot,
  pane: string,
  panes: DockPanesOptions,
  width: number,
  height: number,
): DockLayoutSnapshot {
  if (!dockOpenPanes(layout).includes(pane)) return withToolPane(layout, pane, panes, width, height);
  const holds = (node: DockLayoutNode | null): boolean =>
    node !== null && (node.kind === 'stack' ? node.panes.includes(pane) : node.children.some(holds));
  const front = (node: DockLayoutNode | null): DockLayoutNode | null => {
    if (node === null) return null;
    if (node.kind === 'stack') return node.panes.includes(pane) ? { ...node, activePane: pane } : node;
    return { ...node, children: node.children.map((child) => front(child) ?? child) };
  };
  return {
    ...layout,
    root: front(layout.root),
    floating: layout.floating.map((window) => (holds(window.root) ? { ...window, root: front(window.root), activePane: pane } : window)),
  };
}

/** Any layout the dock takes or writes back, as a snapshot: the dock writes back snapshots, but takes a bare node too. */
export function snapshotOf(input: DockLayoutInput): DockLayoutSnapshot {
  if (input === null) return { root: null, floating: [] };
  if ('kind' in input) return { root: input, floating: [] };
  return { root: input.root, floating: input.floating ?? [], toolbars: input.toolbars, closed: input.closed };
}

/** Every pane a layout places, docked, floating and in the trays, as often as it places it. */
function panesOf(layout: DockLayoutSnapshot): string[] {
  const names: string[] = [];
  const walk = (node: DockLayoutNode | null): void => {
    if (node === null) return;
    if (node.kind === 'stack') names.push(...node.panes);
    else node.children.forEach(walk);
  };
  walk(layout.root);
  layout.floating.forEach((window) => walk(window.root));
  Object.values(layout.toolbars ?? {}).forEach((rows) => rows?.forEach((row) => names.push(...row.panes)));
  return names;
}

/**
 * A layout kept from an earlier visit, if it is one this editor can show: every pane known, each once, the drawing and
 * the bars among them. Its windows are moved inside a smaller screen. Anything else (an older version, a hand edit) is
 * null. A layout saved before §5.52 has no status bar among its panes, so it is not restored.
 */
export function restoreToolLayout(saved: unknown, width: number, height: number): DockLayoutSnapshot | null {
  if (typeof saved !== 'object' || saved === null) return null;
  const layout = saved as Partial<DockLayoutSnapshot>;
  if (!Array.isArray(layout.floating) || layout.root === undefined) return null;
  if (layout.toolbars !== undefined && (typeof layout.toolbars !== 'object' || layout.toolbars === null)) return null;
  if (layout.closed !== undefined && !Array.isArray(layout.closed)) return null;
  try {
    const known = new Set([...KEPT_PANES, ...TOOL_PANES.map((p) => p.pane)]);
    const panes = panesOf(layout as DockLayoutSnapshot);
    if (KEPT_PANES.some((p) => !panes.includes(p)) || new Set(panes).size !== panes.length || panes.some((p) => !known.has(p))) return null;
    return {
      root: layout.root,
      floating: layout.floating.map((window) => {
        const { left, top, width: w, height: h } = window.bounds;
        if (![left, top].every(Number.isFinite) || ![w, h].every((v) => v === undefined || Number.isFinite(v))) {
          throw new Error('A window without bounds.');
        }
        // An axis without a size is the window's content's (auto): it stays so.
        return {
          ...window,
          bounds: {
            ...window.bounds,
            left: Math.max(0, Math.min(left, width - (w ?? WINDOW_WIDTH))),
            top: Math.max(0, Math.min(top, height - (h ?? CAPTION))),
          },
        };
      }),
      toolbars: layout.toolbars,
      closed: layout.closed,
    };
  } catch {
    return null;
  }
}
