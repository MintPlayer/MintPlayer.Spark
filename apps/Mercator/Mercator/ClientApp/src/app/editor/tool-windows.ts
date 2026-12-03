import type { DockFloatingStackLayout, DockLayoutInput, DockLayoutNode, DockLayoutSnapshot } from '@mintplayer/ng-bootstrap/dock';
import { DRAFTING_COMMANDS, MODIFY_COMMANDS, NODE_COMMANDS, ORGANISE_COMMANDS } from '@mintplayer/mercator-snap';
import { VIEWER_COMMANDS, type ViewerCommand } from '../viewer/drawing-viewer.component';

/*
 * The editor's tool windows (owner, 2026-12-03, §5.50): the viewer's commands in windows of icons, as a surveyor's CAD
 * (Pythagoras) has them, which float over the drawing, dock beside it and close, through ng-bootstrap's dock. The
 * command line, the palette (Ctrl+K) and the bar's menus stay: the windows are another way to the same commands.
 */

/** The drawing's pane: the viewer, docked, under the windows. */
export const DRAWING_PANE = 'drawing';
/**
 * The viewer's toolbar (owner, §5.51), docked above the drawing. The status bar is not a pane: it stands below the
 * dock, across the shell's main area.
 */
export const TOOLBAR_PANE = 'toolbar';
/** The bars' titles' translation keys: their tabs, to move them by. */
export const BAR_TITLES: Readonly<Record<string, string>> = { [TOOLBAR_PANE]: 'app.windowToolbar' };
/** The panes every layout keeps: closed or lost, they come back where the default has them. */
const KEPT_PANES = [DRAWING_PANE, TOOLBAR_PANE];

/** A tool window's pane: its title's translation key, and its tools by their commands' ids. */
export interface ToolPane {
  readonly pane: string;
  readonly title: string;
  readonly tools: readonly ViewerCommand[];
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
    tools: commands([
      'zoomIn',
      'zoomOut',
      'zoomWindow',
      'zoomExtents',
      'layers',
      'properties',
      ...ORGANISE_COMMANDS.filter((c) => c.group === 'view').map((c) => c.id),
    ]),
  },
  {
    pane: 'measure',
    title: 'app.measure',
    tools: commands(['measureDistance', 'measureArea', 'measureAngle', 'measurePoint']),
  },
  {
    pane: 'draw',
    title: 'app.draw',
    tools: commands(DRAFTING_COMMANDS.map((c) => c.id)),
  },
  {
    pane: 'modify',
    title: 'app.modify',
    tools: commands([...MODIFY_COMMANDS.map((c) => c.id), 'matchProperties']),
  },
  {
    pane: 'organise',
    title: 'app.windowOrganise',
    tools: commands([
      ...ORGANISE_COMMANDS.filter((c) => c.group !== 'view').map((c) => c.id),
      'quickSelect',
      ...NODE_COMMANDS.map((c) => c.id),
    ]),
  },
];

/** Whether a command needs the lease (§5.36), as `runCommand` decides: a drafting command, or one of the edit group. */
export const needsEditing = (command: ViewerCommand): boolean => command.run !== undefined || command.group === 'edit';

/** The windows a wide screen opens with, top down along the drawing's right edge. */
const DEFAULT_WINDOWS: readonly (readonly string[])[] = [['navigate', 'measure'], ['draw'], ['modify', 'organise']];

/** A window's measures, the palette's (`tool-palette.component.scss`): six 32-pixel buttons a row. */
const COLUMNS = 6;
const BUTTON = 32;
const GAP = 2;
const PADDING = 6;
/** The window's title bar and its tabs (hidden for one pane), and its border. */
const CHROME = 34;
const TABS = 38;
const BORDER = 2;
/** What the window's frame takes beyond these: 2 pixels measured in the dark theme; a scrollbar would cost a column. */
const SLACK = 4;
export const WINDOW_WIDTH = COLUMNS * BUTTON + (COLUMNS - 1) * GAP + 2 * PADDING + BORDER;

/** From this width up, the drawing opens with the windows; a tablet's or a phone's opens them from the menu. */
export const WIDE_DOCK = 992;
const MARGIN = 8;
/**
 * The toolbar's height on a wide screen: its tab and a row of buttons. The dock takes it as a share, but a docked bar
 * keeps its content's height (`editor.component.scss`). The windows open under it.
 */
const TOOLBAR_HEIGHT = 64;
const TOP = TOOLBAR_HEIGHT + MARGIN;
const BOTTOM = MARGIN;

const windowHeight = (panes: readonly string[]): number => {
  const tools = Math.max(...panes.map((pane) => TOOL_PANES.find((p) => p.pane === pane)?.tools.length ?? 0));
  const rows = Math.max(1, Math.ceil(tools / COLUMNS));
  return CHROME + (panes.length > 1 ? TABS : 0) + 2 * PADDING + rows * BUTTON + (rows - 1) * GAP + BORDER + SLACK;
};

/** The windows' places down the right edge: a column, and another to its left when the first is full. */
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
      bounds: { left: Math.max(0, left), top, width: WINDOW_WIDTH, height: h },
      root: { kind: 'stack', panes: [...panes], activePane: panes[0] },
      activePane: panes[0],
    };
    top += h + MARGIN;
    return window;
  });
}

const stack = (pane: string): DockLayoutNode => ({ kind: 'stack', panes: [pane] });

/** The layout a drawing opens with on a dock this large: the toolbar above the drawing, and on a wide screen the windows. */
export function defaultToolLayout(width: number, height: number): DockLayoutSnapshot {
  return {
    root: {
      kind: 'split',
      direction: 'vertical',
      children: [stack(TOOLBAR_PANE), stack(DRAWING_PANE)],
      sizes: [TOOLBAR_HEIGHT, Math.max(height - TOOLBAR_HEIGHT, 1)],
    },
    floating: width < WIDE_DOCK ? [] : placed(DEFAULT_WINDOWS, width, height),
  };
}

/**
 * The layout with the kept panes it lacks (the toolbar's window closed, or a saved layout of an older version): the
 * drawing beside the rest, the toolbar above it.
 */
export function withKeptPanes(layout: DockLayoutSnapshot): DockLayoutSnapshot {
  const present = panesOf(layout);
  let root = layout.root;
  const add = (pane: string, direction: 'horizontal' | 'vertical'): void => {
    if (present.includes(pane)) return;
    root = root === null ? stack(pane) : { kind: 'split', direction, children: [stack(pane), root] };
  };
  add(DRAWING_PANE, 'horizontal');
  add(TOOLBAR_PANE, 'vertical');
  return root === layout.root ? layout : { ...layout, root };
}


/** Any layout the dock takes or writes back, as a snapshot: the dock writes back snapshots, but takes a bare node too. */
export function snapshotOf(input: DockLayoutInput): DockLayoutSnapshot {
  if (input === null) return { root: null, floating: [] };
  if ('kind' in input) return { root: input, floating: [] };
  return { root: input.root, floating: input.floating ?? [], titles: input.titles };
}

/** Every pane a layout places, docked and floating. */
export function panesOf(layout: DockLayoutSnapshot): string[] {
  const names: string[] = [];
  const walk = (node: DockLayoutNode | null): void => {
    if (node === null) return;
    if (node.kind === 'stack') names.push(...node.panes);
    else node.children.forEach(walk);
  };
  walk(layout.root);
  layout.floating.forEach((window) => walk(window.root));
  return names;
}

/** The layout without a pane; the dock drops the stack and the window it empties. */
export function withoutPane(layout: DockLayoutSnapshot, pane: string): DockLayoutSnapshot {
  const prune = (node: DockLayoutNode | null): DockLayoutNode | null => {
    if (node === null) return null;
    if (node.kind === 'stack') {
      const panes = node.panes.filter((p) => p !== pane);
      return { ...node, panes, activePane: node.activePane === pane ? panes[0] : node.activePane };
    }
    return { ...node, children: node.children.map(prune).filter((child): child is DockLayoutNode => child !== null) };
  };
  return {
    ...layout,
    root: prune(layout.root),
    floating: layout.floating.map((window) => ({
      ...window,
      root: prune(window.root),
      activePane: window.activePane === pane ? undefined : window.activePane,
    })),
  };
}

/** The layout with a pane opened again: in a window of its own, where its default window stands on a wide screen. */
export function withPane(layout: DockLayoutSnapshot, pane: string, width: number, height: number): DockLayoutSnapshot {
  const home = placed(DEFAULT_WINDOWS, Math.max(width, WIDE_DOCK), height)[DEFAULT_WINDOWS.findIndex((panes) => panes.includes(pane))];
  const left = home?.bounds.left ?? width - MARGIN - WINDOW_WIDTH;
  const window: DockFloatingStackLayout = {
    bounds: {
      left: Math.max(0, Math.min(left, width - WINDOW_WIDTH)),
      top: home?.bounds.top ?? TOP,
      width: WINDOW_WIDTH,
      height: windowHeight([pane]),
    },
    root: { kind: 'stack', panes: [pane], activePane: pane },
    activePane: pane,
  };
  return { ...layout, floating: [...layout.floating, window] };
}

/**
 * A layout kept from an earlier visit, if it is one this editor can show: every pane known, each once, the drawing and
 * the bars among them. Its windows are moved inside a smaller screen. Anything else (an older version, a hand edit) is
 * null.
 */
export function restoreToolLayout(saved: unknown, width: number, height: number): DockLayoutSnapshot | null {
  if (typeof saved !== 'object' || saved === null) return null;
  const layout = saved as Partial<DockLayoutSnapshot>;
  if (!Array.isArray(layout.floating) || layout.root === undefined) return null;
  try {
    const known = new Set([...KEPT_PANES, ...TOOL_PANES.map((p) => p.pane)]);
    const panes = panesOf(layout as DockLayoutSnapshot);
    if (KEPT_PANES.some((p) => !panes.includes(p)) || new Set(panes).size !== panes.length || panes.some((p) => !known.has(p))) return null;
    return {
      root: layout.root,
      floating: layout.floating.map((window) => {
        const { left, top, width: w, height: h } = window.bounds;
        if (![left, top, w, h].every(Number.isFinite)) throw new Error('A window without bounds.');
        return {
          ...window,
          bounds: {
            left: Math.max(0, Math.min(left, width - w)),
            top: Math.max(0, Math.min(top, height - h)),
            width: w,
            height: h,
          },
        };
      }),
    };
  } catch {
    return null;
  }
}
