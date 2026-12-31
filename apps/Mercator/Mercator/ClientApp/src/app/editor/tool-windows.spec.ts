import { closeDockPane, dockOpenPanes, type DockLayoutNode, type DockLayoutSnapshot } from '@mintplayer/ng-bootstrap/dock';
import { describe, expect, it } from 'vitest';
import { sketchPaneOptions, withSketchInPlace } from './sketch-panes';
import { toolSetOf, type ToolTree } from './tool-presets';
import { usedWindows, withNewWindow, withoutWindow } from './tool-tree';
import {
  AIDS_PANE,
  arrangedLayout,
  ASSEMBLY_PANE,
  BOARD_PANE,
  BOARD3D_PANE,
  CASE3D_PANE,
  DRAWING3D_PANE,
  CHECKS_PANE,
  CONNECTIONS_PANE,
  SIMULATION_PANE,
  CUSTOMIZE_PANE,
  defaultToolLayout,
  DRAWING_PANE,
  isSketchPane,
  keptLayout,
  LAYOUTS_PANE,
  LINKS_PANE,
  PARTS_PANE,
  POINTS_PANE,
  TYPED_NUMBERS_PANE,
  TIMELINE_PANE,
  snapshotOf,
  STATUS_PANE,
  STYLES_PANE,
  TOOLBAR_PANE,
  toolPaneOptions,
  toolWindows,
  withToolPane,
  withToolPaneShown,
  type ToolDock,
} from './tool-windows';

const t = (key: string) => key;
const ALL = toolSetOf('all').tree;
const AUTOCAD = toolSetOf('autocad').tree;
const BARS = [TOOLBAR_PANE, STATUS_PANE, LAYOUTS_PANE, AIDS_PANE];

/** A letter's width in a tab: 0 gives windows as wide as their bars. */
function dockOf(tree: ToolTree = ALL, { width = 1600, height = 900, customizing = false, letter = 0, design = false } = {}): ToolDock {
  return { tree, options: toolPaneOptions(toolWindows(tree, false, t, design), customizing, t), width, height, textWidth: (title) => title.length * letter };
}
/** The columns of a layout: the panes of each, with its width in pixels. */
function columns(layout: DockLayoutSnapshot): [string[], number][] {
  const { root } = layout;
  if (root?.kind !== 'split' || root.direction !== 'horizontal') return [];
  return root.children.map((child, i) => [panesIn(child), root.sizes?.[i] ?? NaN]);
}
/** The columns with their shares of the width: the default layout states pixels, and one the dock changed shares. */
function shares(layout: DockLayoutSnapshot): [string[], number][] {
  const all = columns(layout);
  const total = all.reduce((sum, [, size]) => sum + size, 0);
  return all.map(([panes, size]) => [panes, Math.round((size / total) * 1e6)]);
}
/** A window of the user's own beside the default ones. */
function own(tree: ToolTree = ALL): { readonly tree: ToolTree; readonly pane: string } {
  return withNewWindow(tree, 'Mine', 'Tools');
}

const panesIn = (node: DockLayoutNode | null | undefined): string[] => (!node ? [] : node.kind === 'stack' ? node.panes : node.children.flatMap(panesIn));
const stacks = (layout: DockLayoutSnapshot): string[][] => layout.floating.map((window) => panesIn(window.root));
const windowOf = (layout: DockLayoutSnapshot, pane: string) => layout.floating.find((window) => panesIn(window.root).includes(pane));
const tray = (layout: DockLayoutSnapshot): string[] => [...(layout.toolbars?.top ?? []), ...(layout.toolbars?.bottom ?? [])].flatMap((row) => row.panes);
const closed = (layout: DockLayoutSnapshot): string[] => (layout.closed ?? []).map((window) => window.pane);

describe('toolWindows', () => {
  it('lists the user’s windows, the points, then the Styles window, which is the Layers window in an ordinary drawing (styles PRD D54)', () => {
    const { tree, pane } = own();
    expect(toolWindows(tree, false, t).map((window) => window.pane)).toEqual(['draw', pane, TIMELINE_PANE, POINTS_PANE, TYPED_NUMBERS_PANE, DRAWING3D_PANE, LINKS_PANE, STYLES_PANE]);
    expect(toolWindows(tree, false, t).at(-1)?.title).toBe('app.layers');
    expect(toolWindows(tree, true, t).at(-1)?.title).toBe('app.windowStyles');
    // PCB PRD §5.8 J7: every drawing has the Links window, before the Styles window.
    expect(toolWindows(tree, false, t).at(-2)).toEqual({ pane: LINKS_PANE, title: 'app.windowLinks', icon: 'tool-links' });
    expect(toolWindows(tree, false, t).at(-3)).toEqual({ pane: DRAWING3D_PANE, title: 'app.windowDrawing3d', icon: 'tool-pcbBoard3d' });
    expect(toolWindows(tree, false, t).at(-5)?.title).toBe('app.windowPoints');
    expect(toolWindows(tree, false, t).at(-7)?.title).toBe('Mine');
  });

  it('has the Checks window in a PCB design only, after the points (PCB PRD §5.5 C7)', () => {
    const { tree } = own();
    expect(toolWindows(tree, false, t).some((window) => window.pane === CHECKS_PANE)).toBe(false);
    const design = toolWindows(tree, false, t, true);
    expect(design.find((window) => window.pane === CHECKS_PANE)).toEqual({ pane: CHECKS_PANE, title: 'app.windowChecks', icon: 'tool-pcbErc' });
    expect(design.map((window) => window.pane).slice(-10)).toEqual([TYPED_NUMBERS_PANE, PARTS_PANE, CHECKS_PANE, BOARD_PANE, BOARD3D_PANE, CONNECTIONS_PANE, SIMULATION_PANE, ASSEMBLY_PANE, LINKS_PANE, STYLES_PANE]);
    // A list window, as the points are: it opens with room for its rows.
    const options = toolPaneOptions(design, false, t);
    const untitled = (pane: string) => ({ ...options[pane], title: '' });
    expect(untitled(CHECKS_PANE)).toEqual(untitled(POINTS_PANE));
  });

  it('has the Parts window in a PCB design only (command UI PRD D44)', () => {
    const { tree } = own();
    expect(toolWindows(tree, false, t).some((window) => window.pane === PARTS_PANE)).toBe(false);
    expect(toolWindows(tree, false, t, true).find((window) => window.pane === PARTS_PANE)).toEqual({ pane: PARTS_PANE, title: 'app.windowParts', icon: 'tool-pcbPlace' });
  });

  it('has the Board window in a PCB design only, a list window (PCB PRD §5.6 B2)', () => {
    const { tree } = own();
    expect(toolWindows(tree, false, t).some((window) => window.pane === BOARD_PANE)).toBe(false);
    const design = toolWindows(tree, false, t, true);
    expect(design.find((window) => window.pane === BOARD_PANE)).toEqual({ pane: BOARD_PANE, title: 'app.windowBoard', icon: 'tool-pcbPlaceBoard' });
    const options = toolPaneOptions(design, false, t);
    const untitled = (pane: string) => ({ ...options[pane], title: '' });
    // It stands beside the board, so it has a width of its own (command UI PRD D63).
    expect(untitled(BOARD_PANE)).toEqual({ ...untitled(POINTS_PANE), size: 320 });
  });

  it('has the Connections window in a PCB design only, a list window (multi-board PRD D17)', () => {
    const { tree } = own();
    expect(toolWindows(tree, false, t).some((window) => window.pane === CONNECTIONS_PANE)).toBe(false);
    const design = toolWindows(tree, false, t, true);
    expect(design.find((window) => window.pane === CONNECTIONS_PANE)).toEqual({ pane: CONNECTIONS_PANE, title: 'app.windowConnections', icon: 'tool-pcbConnections' });
  });

  it('has the 3D window in a PCB design only, after the Board window, as large as a list (PCB PRD §5.10 T7)', () => {
    const { tree } = own();
    expect(toolWindows(tree, false, t).some((window) => window.pane === BOARD3D_PANE)).toBe(false);
    const design = toolWindows(tree, false, t, true);
    expect(design.find((window) => window.pane === BOARD3D_PANE)).toEqual({ pane: BOARD3D_PANE, title: 'app.windowBoard3d', icon: 'tool-pcbBoard3d' });
    const options = toolPaneOptions(design, false, t);
    const untitled = (pane: string) => ({ ...options[pane], title: '' });
    // Only the 3D view has the maximise button on its caption (followups PRD D10); every window maximises otherwise.
    expect(untitled(BOARD3D_PANE)).toEqual({ ...untitled(POINTS_PANE), maximizeButton: true });
    expect(options[POINTS_PANE]).not.toHaveProperty('maximizeButton');
  });

  it('has the 3D window of an enclosure only in a drawing that is one (multi-board PRD D23)', () => {
    const { tree } = own();
    expect([toolWindows(tree, false, t), toolWindows(tree, false, t, true)].some((windows) => windows.some((window) => window.pane === CASE3D_PANE))).toBe(false);
    const enclosure = toolWindows(tree, false, t, false, false, true);
    expect(enclosure.find((window) => window.pane === CASE3D_PANE)).toMatchObject({ title: 'app.windowCase3d' });
    expect(toolPaneOptions(enclosure, false, t)[CASE3D_PANE]).toMatchObject({ maximizeButton: true });
  });

  it('has the Assembly window in a design and in an enclosure\'s drawing, a list (multi-board PRD D50)', () => {
    const { tree } = own();
    expect(toolWindows(tree, false, t).some((window) => window.pane === ASSEMBLY_PANE)).toBe(false);
    for (const windows of [toolWindows(tree, false, t, true), toolWindows(tree, false, t, false, false, true)]) {
      expect(windows.find((window) => window.pane === ASSEMBLY_PANE)).toEqual({ pane: ASSEMBLY_PANE, title: 'app.windowAssembly', icon: 'tool-pcbAssembly' });
      const options = toolPaneOptions(windows, false, t);
      expect({ ...options[ASSEMBLY_PANE], title: '' }).toEqual({ ...options[POINTS_PANE], title: '' });
    }
  });

  it('has the Customize window only while customizing (D18)', () => {
    expect(dockOf().options[CUSTOMIZE_PANE]).toBeUndefined();
    expect(dockOf(ALL, { customizing: true }).options[CUSTOMIZE_PANE]?.title).toBe('app.windowCustomize');
  });
});

describe('the points window (surveying PRD D4)', () => {
  it('opens with room for its columns, beside the tools and the panels and inside the dock', () => {
    const shown = withToolPaneShown(defaultToolLayout(dockOf()), POINTS_PANE, dockOf());
    const { bounds } = windowOf(shown, POINTS_PANE)!;
    expect(bounds).toMatchObject({ width: 572, height: 440 });
    expect(bounds.left).toBeGreaterThan(229);
    expect(bounds.left + bounds.width!).toBeLessThanOrEqual(1600);
    const design = dockOf(ALL, { design: true });
    const beside = windowOf(withToolPaneShown(defaultToolLayout(design, 'board'), CHECKS_PANE, design), CHECKS_PANE)!.bounds;
    expect(beside.left + beside.width!).toBeLessThanOrEqual(1600 - 320);
    const small = dockOf(ALL, { width: 1000, height: 500 });
    const { bounds: fitted } = windowOf(withToolPaneShown(defaultToolLayout(small), POINTS_PANE, small), POINTS_PANE)!;
    expect(fitted.left).toBeGreaterThanOrEqual(0);
    expect(fitted.top + fitted.height!).toBeLessThanOrEqual(500);
  });

  it('is a tab below the drawing on a narrow screen', () => {
    const phone = dockOf(ALL, { width: 400, height: 800 });
    const shown = withToolPaneShown(defaultToolLayout(phone), POINTS_PANE, phone);
    expect(shown.floating).toEqual([]);
    expect(panesIn(shown.root)).toContain(POINTS_PANE);
  });

  it('has no size of its own when it is docked: it holds a list', () => {
    expect(dockOf().options[POINTS_PANE]).toEqual({ title: 'app.windowPoints', kind: 'tool', minWidth: 180, minHeight: 180 });
  });
});

describe('a drawing with sketches beside it (PRD §5.56)', () => {
  const PAPER = 'sketch:1B';
  const SKETCHES = [
    { pane: DRAWING_PANE, owner: '17', title: 'Model', sheet: false },
    { pane: PAPER, owner: '1B', title: 'Layout1', sheet: true },
  ];
  /** The dock's options once the drawing has opened, with these sketches open. */
  const withPaper = (dock: ToolDock, ...open: string[]): ToolDock => ({ ...dock, options: { ...dock.options, ...sketchPaneOptions(SKETCHES, new Set(open)) } });
  const only = (pane: string, floating: DockLayoutSnapshot['floating'] = []): DockLayoutSnapshot => ({ root: { kind: 'stack', panes: [pane], activePane: pane }, floating });

  it('knows a sketch by its pane', () => {
    expect([DRAWING_PANE, PAPER, STYLES_PANE, TOOLBAR_PANE].map(isSketchPane)).toEqual([true, true, false, false]);
  });

  it('keeps the windows where they are while a paper layout alone is shown, and opens none of the sketches itself', () => {
    const dock = withPaper(dockOf(), PAPER);
    const { layout } = arrangedLayout(withSketchInPlace(defaultToolLayout(dockOf()), PAPER, DRAWING_PANE), dock);
    expect(panesIn(layout.root)).toEqual(['draw', PAPER]);
    expect(layout.floating).toEqual([]);

    const { layout: first } = arrangedLayout(defaultToolLayout(dockOf()), withPaper(dockOf(), DRAWING_PANE));
    expect(dockOpenPanes(first)).not.toContain(PAPER);
  });

  it('docks a window below the sketch that is shown on a narrow screen', () => {
    const dock = withPaper(dockOf(ALL, { width: 390, height: 844 }), PAPER);
    const layout = withToolPaneShown(only(PAPER), 'draw', dock);
    expect(panesIn(layout.root)).toEqual([PAPER, 'draw']);
  });

  it('keeps no sketch: they are the drawing’s own (D88)', () => {
    const { options } = withPaper(dockOf(), DRAWING_PANE, PAPER);
    const kept = keptLayout(only(DRAWING_PANE), options);
    expect(panesIn(kept.root)).toEqual([DRAWING_PANE]);
    expect([...dockOpenPanes(kept), ...closed(kept)]).not.toContain(PAPER);
  });
});

describe('defaultToolLayout', () => {
  it('stands the tools beside the drawing, six buttons wide, and gives the drawing the rest (command UI PRD D11, D61)', () => {
    const layout = defaultToolLayout(dockOf());
    expect(columns(layout)).toEqual([[['draw'], 229], [[DRAWING_PANE], 1600 - 229 - 14]]);
    expect(layout.floating).toEqual([]);
    // The end-to-end tests' screen: 1520 px less the side menu.
    expect(columns(defaultToolLayout(dockOf(ALL, { width: 1280, height: 750 })))[1]).toEqual([[DRAWING_PANE], 1280 - 229 - 14]);
  });

  it('puts the panels of a design’s tab at the right: the parts, or what is left and the layers (D63)', () => {
    const design = dockOf(ALL, { design: true });
    expect(columns(defaultToolLayout(design, 'sheet'))).toEqual([[['draw'], 229], [[DRAWING_PANE], 1600 - 229 - 320 - 28], [[PARTS_PANE], 320]]);
    expect(columns(defaultToolLayout(design, 'board'))).toEqual([[['draw'], 229], [[DRAWING_PANE], 1600 - 229 - 320 - 28], [[BOARD_PANE, STYLES_PANE], 320]]);
    for (const situation of ['drawing', 'part'] as const) expect(columns(defaultToolLayout(dockOf(), situation)).map(([panes]) => panes), situation).toEqual([['draw'], [DRAWING_PANE]]);
  });

  it('has AutoCAD’s Modify across from its Draw, above a design’s panels (D12)', () => {
    expect(columns(defaultToolLayout(dockOf(AUTOCAD)))).toEqual([[['draw'], 229], [[DRAWING_PANE], 1600 - 2 * 229 - 28], [['modify'], 229]]);
    expect(columns(defaultToolLayout(dockOf(AUTOCAD, { design: true }), 'board')).at(-1)).toEqual([['modify', BOARD_PANE, STYLES_PANE], 320]);
  });

  it('leaves the drawing some room on the narrowest screen with columns', () => {
    const design = dockOf(AUTOCAD, { width: 992, design: true });
    expect(columns(defaultToolLayout(design, 'board'))[1][1]).toBeGreaterThanOrEqual(320);
  });

  it('leaves out a window the user removed, and gives one of their own a place', () => {
    const { tree, pane } = own(withoutWindow(ALL, 'draw'));
    const layout = defaultToolLayout(dockOf(tree));
    expect(panesIn(layout.root)).toEqual([DRAWING_PANE]);
    expect(stacks(layout)).toEqual([[pane]]);
  });

  it('docks them below the drawing on a phone, with the tools in front and the panels closed (D26, D64)', () => {
    const { tree, pane } = own();
    for (const situation of ['drawing', 'board'] as const) {
      const layout = defaultToolLayout(dockOf(tree, { width: 390, height: 700, design: true }), situation);
      const root = layout.root?.kind === 'split' ? layout.root : null;
      expect(root?.direction).toBe('vertical');
      // Without weights the dock fits the split to the row of tools.
      expect(root?.sizes).toBeUndefined();
      const stack = root?.children[1];
      expect(panesIn(stack)).toEqual(['draw', pane]);
      expect(stack?.kind === 'stack' ? stack.activePane : null).toBe('draw');
      expect(layout.floating).toEqual([]);
    }
  });

  it('is the drawing alone when the user removed every window', () => {
    for (const width of [390, 1600]) {
      const layout = defaultToolLayout(dockOf([], { width }));
      expect(dockOpenPanes(layout).sort()).toEqual([DRAWING_PANE, ...BARS].sort());
    }
  });
});

describe('withToolPaneShown (styles PRD D54)', () => {
  it('brings an open window to the front of its stack, and never closes it', () => {
    const docked: DockLayoutSnapshot = {
      root: {
        kind: 'split',
        direction: 'vertical',
        children: [
          { kind: 'stack', panes: [DRAWING_PANE] },
          { kind: 'stack', panes: [POINTS_PANE, STYLES_PANE, 'draw'], activePane: POINTS_PANE },
        ],
      },
      floating: [],
    };
    const shown = withToolPaneShown(docked, STYLES_PANE, dockOf());
    const stack = shown.root?.kind === 'split' ? shown.root.children[1] : null;
    expect(stack?.kind === 'stack' ? stack.activePane : null).toBe(STYLES_PANE);
    expect(dockOpenPanes(shown)).toContain(STYLES_PANE);
  });

  it('opens the layers beside the drawing on a wide screen, across from the tools (command UI PRD D63)', () => {
    const shown = withToolPaneShown(defaultToolLayout(dockOf()), STYLES_PANE, dockOf());
    // As wide as the default layout has a panel, and the tools as wide as they were: the drawing alone makes room.
    const widths = columns(shown);
    expect(widths.map(([panes]) => panes)).toEqual([['draw'], [DRAWING_PANE], [STYLES_PANE]]);
    expect(widths.map(([, width]) => Math.round(width))).toEqual([229, 1600 - 229 - 320 - 28, 320]);
    expect(shown.floating).toEqual([]);
  });
});

describe('withToolPane', () => {
  it('opens a window again where it stood', () => {
    const { tree, pane } = own();
    const dock = dockOf(tree);
    const start = defaultToolLayout(dock);
    const moved = { ...start, floating: start.floating.map((window) => ({ ...window, bounds: { left: 40, top: 90 } })) };
    expect(windowOf(withToolPane(closeDockPane(moved, pane, dock.options), pane, dock), pane)!.bounds).toMatchObject({ left: 40, top: 90 });
    const tools = withToolPane(closeDockPane(start, 'draw', dock.options), 'draw', dock);
    expect(panesIn(tools.root)).toEqual(['draw', DRAWING_PANE]);
  });

  it('gives a window that opens beside the drawing its own width, not a third of the screen, whatever else stands there', () => {
    const roundedColumns = (layout: DockLayoutSnapshot) => columns(layout).map(([panes, width]) => [panes, Math.round(width)]);
    // From the default set to AutoCAD's: Modify comes, and Draw stays six buttons wide.
    expect(roundedColumns(arrangedLayout(defaultToolLayout(dockOf()), dockOf(AUTOCAD)).layout)).toEqual(roundedColumns(defaultToolLayout(dockOf(AUTOCAD))));
    // The tools of a drawing that stood alone.
    const bare = { ...defaultToolLayout(dockOf([])), closed: [] };
    expect(roundedColumns(withToolPane(bare, 'draw', dockOf()))).toEqual([[['draw'], 229], [[DRAWING_PANE], 1600 - 229 - 14]]);
    // Two sketches beside each other make room in the ratio they have.
    const two: DockLayoutSnapshot = {
      root: {
        kind: 'split',
        direction: 'horizontal',
        children: ['draw', DRAWING_PANE, 'sketch:1B'].map((pane) => ({ kind: 'stack', panes: [pane], activePane: pane })),
        sizes: [229, 1029, 314],
      },
      floating: [],
    };
    expect(roundedColumns(withToolPane(two, STYLES_PANE, dockOf()))).toEqual([[['draw'], 229], [[DRAWING_PANE], 773], [['sketch:1B'], 236], [[STYLES_PANE], 320]]);
    // With a list docked below the drawing: in the drawing's column, or across the whole width.
    const column = (pane: string): DockLayoutNode => ({ kind: 'stack', panes: [pane], activePane: pane });
    const under = (node: DockLayoutNode): DockLayoutNode => ({ kind: 'split', direction: 'vertical', children: [node, column(POINTS_PANE)], sizes: [600, 250] });
    const row = (drawing: DockLayoutNode): DockLayoutNode => ({ kind: 'split', direction: 'horizontal', children: [column('draw'), drawing], sizes: [229, 1357] });
    const inColumn = withToolPane({ root: row(under(column(DRAWING_PANE))), floating: [] }, STYLES_PANE, dockOf());
    expect(roundedColumns(inColumn)).toEqual([[['draw'], 229], [[DRAWING_PANE, POINTS_PANE], 1357 - 320 - 14], [[STYLES_PANE], 320]]);
    const across = withToolPane({ root: under(row(column(DRAWING_PANE))), floating: [] }, STYLES_PANE, dockOf()).root;
    const above = { root: across?.kind === 'split' ? across.children[0] : null, floating: [] };
    expect(roundedColumns(above)).toEqual([[['draw'], 229], [[DRAWING_PANE], 1357 - 320 - 14], [[STYLES_PANE], 320]]);
    // Where the drawing would have less than a panel, the dock's shares stay.
    const small = dockOf(AUTOCAD, { width: 992, design: true });
    const tight: DockLayoutSnapshot = {
      root: {
        kind: 'split',
        direction: 'horizontal',
        children: ['draw', DRAWING_PANE].map((pane) => ({ kind: 'stack', panes: [pane], activePane: pane })),
        sizes: [600, 378],
      },
      floating: [],
    };
    expect(columns(withToolPane(tight, 'modify', small))[2][1]).toBeLessThan(1);
  });

  it('opens a panel that never stood anywhere under those at the right, or among the tabs of a phone', () => {
    const design = dockOf(ALL, { design: true });
    const wide = withToolPane(defaultToolLayout(design, 'board'), PARTS_PANE, design);
    expect(panesIn(wide.root)).toEqual(['draw', DRAWING_PANE, BOARD_PANE, STYLES_PANE, PARTS_PANE]);
    const phone = dockOf(ALL, { width: 390, height: 700, design: true });
    expect(panesIn(withToolPane(defaultToolLayout(phone, 'board'), PARTS_PANE, phone).root)).toEqual([DRAWING_PANE, 'draw', PARTS_PANE]);
  });

  it('shares the column of the one panel at the right, and gives a window its place in it back (multi-board PRD D7)', () => {
    const design = dockOf(ALL, { design: true });
    const sheet = defaultToolLayout(design, 'sheet');
    const column = (layout: DockLayoutSnapshot) => (layout.root?.kind === 'split' ? layout.root.children.at(-1) : undefined);
    const opened = withToolPane(sheet, BOARD_PANE, design);
    expect(columns(opened)).toEqual([...columns(sheet).slice(0, 2), [[PARTS_PANE, BOARD_PANE], 320]]);
    expect(column(opened)).toMatchObject({ kind: 'split', direction: 'vertical', sizes: [0.5, 0.5] });

    // Closed and opened again, with the share it had, also when it was the upper one.
    const board = defaultToolLayout(design, 'board');
    const again = (pane: string) => withToolPane(closeDockPane(board, pane, design.options), pane, design);
    expect(shares(again(STYLES_PANE))).toEqual(shares(board));
    expect(shares(again(BOARD_PANE))).toEqual(shares(board));
    expect(closed(again(STYLES_PANE))).not.toContain(STYLES_PANE);

    // One that the user docked under everything goes back there.
    const under: DockLayoutSnapshot = { root: { kind: 'split', direction: 'vertical', children: [sheet.root!, { kind: 'stack', panes: [STYLES_PANE] }], sizes: [0.7, 0.3] }, floating: [] };
    const back = withToolPane(closeDockPane(under, STYLES_PANE, design.options), STYLES_PANE, design);
    expect(back.root).toMatchObject({ kind: 'split', direction: 'vertical' });
    expect(back.root?.kind === 'split' && panesIn(back.root.children.at(-1))).toEqual([STYLES_PANE]);
  });

  it('shows a window of before again once the user put tools in it (command UI PRD D61)', () => {
    const [group] = ALL.find((window) => window.id === 'draw')!.children!;
    const tree = ALL.map((window) => (window.id === 'annotate' ? { ...window, children: [group] } : window));
    expect(usedWindows(tree).map((window) => window.id)).toEqual(['draw', 'annotate']);
    expect(dockOpenPanes(defaultToolLayout(dockOf(tree)))).toContain('annotate');
    expect(dockOpenPanes(defaultToolLayout(dockOf()))).not.toContain('annotate');
  });

  it('gives each window of the user’s own a place where its caption can be taken hold of', () => {
    const first = own();
    const second = own(first.tree);
    const layout = defaultToolLayout(dockOf(second.tree));
    const [a, b] = [windowOf(layout, first.pane)!.bounds, windowOf(layout, second.pane)!.bounds];
    expect(b.top).toBeGreaterThan(a.top);
    expect(a.left).toBeGreaterThanOrEqual(0);
  });
});

describe('arrangedLayout (tool windows PRD D14)', () => {
  it('keeps an arrangement as it was', () => {
    const { tree, pane } = own();
    const start = defaultToolLayout(dockOf(tree));
    const root = start.root?.kind === 'split' ? { ...start.root, sizes: [400, 1200] } : null;
    const moved = { ...start, root, floating: start.floating.map((window) => ({ ...window, bounds: { ...window.bounds, left: 40 } })) };
    const { layout, lost } = arrangedLayout(JSON.parse(JSON.stringify(moved)), dockOf(tree));
    const [[tools, narrow], [drawing, wide]] = columns(layout);
    expect([tools, drawing]).toEqual([['draw'], [DRAWING_PANE]]);
    expect(wide / narrow).toBeCloseTo(3);
    expect(windowOf(layout, pane)!.bounds.left).toBe(40);
    expect(lost).toEqual([]);
  });

  it('opens a window it does not know, and leaves one the user closed closed (SC19)', () => {
    const kept = closeDockPane(defaultToolLayout(dockOf()), 'draw', dockOf().options);
    const { tree, pane } = own();
    const { layout } = arrangedLayout(kept, dockOf(tree));
    expect(windowOf(layout, pane)).toBeDefined();
    expect(closed(layout)).toEqual(expect.arrayContaining(['draw', POINTS_PANE, STYLES_PANE]));
    expect(dockOpenPanes(layout)).not.toContain('draw');
  });

  it('keeps the Customize window in front on a phone when the user makes a window, whose name it asks', () => {
    const phone = (tree: ToolTree) => dockOf(tree, { width: 390, height: 700, customizing: true });
    const customizing = arrangedLayout(defaultToolLayout(dockOf(ALL, { width: 390, height: 700 })), phone(ALL)).layout;
    const front = (layout: DockLayoutSnapshot) => {
      const stack = layout.root?.kind === 'split' ? layout.root.children[1] : null;
      return stack?.kind === 'stack' ? [stack.panes, stack.activePane] : null;
    };
    expect(front(customizing)).toEqual([['draw', CUSTOMIZE_PANE], CUSTOMIZE_PANE]);
    const { tree, pane } = own();
    expect(front(arrangedLayout(customizing, phone(tree)).layout)).toEqual([['draw', CUSTOMIZE_PANE, pane], CUSTOMIZE_PANE]);
  });

  it('takes out a window that is gone, and says which were the user’s own', () => {
    const { tree, pane } = own();
    const { layout, lost } = arrangedLayout(defaultToolLayout(dockOf(tree)), dockOf(withoutWindow(ALL, 'draw')));
    expect(lost).toEqual([pane]);
    expect(dockOpenPanes(layout)).not.toContain(pane);
    expect(panesIn(layout.root)).toEqual([DRAWING_PANE]);
  });

  it('gives an arrangement from before §5.54 its new bars, and opens no list by itself', () => {
    const old: DockLayoutSnapshot = { ...defaultToolLayout(dockOf()), toolbars: { top: [{ panes: [TOOLBAR_PANE] }], bottom: [{ panes: [STATUS_PANE] }] } };
    for (const size of [{}, { width: 390, height: 700 }]) {
      const { layout } = arrangedLayout(old, dockOf(ALL, size));
      expect(tray(layout).sort()).toEqual([...BARS].sort());
      for (const pane of [TYPED_NUMBERS_PANE, POINTS_PANE, TIMELINE_PANE, LINKS_PANE]) expect(dockOpenPanes(layout)).not.toContain(pane);
    }
  });

  it('gives a tab of a design its own arrangement when nothing was kept for it (command UI PRD D14)', () => {
    const design = dockOf(ALL, { design: true });
    for (const situation of ['sheet', 'board'] as const) expect(arrangedLayout(undefined, design, situation).layout).toEqual(defaultToolLayout(design, situation));
    // Kept for the board, with the layers closed: they stay closed there.
    const kept = closeDockPane(defaultToolLayout(design, 'board'), STYLES_PANE, design.options);
    expect(dockOpenPanes(arrangedLayout(kept, design, 'board').layout)).not.toContain(STYLES_PANE);
  });

  it('moves the windows inside a smaller screen, as far as their bars are wide', () => {
    const { tree, pane } = own();
    const kept = defaultToolLayout(dockOf(tree, { width: 2400 }));
    expect(windowOf(kept, pane)!.bounds.left).toBeGreaterThan(1200);
    expect(windowOf(arrangedLayout(kept, dockOf(tree, { width: 1200 })).layout, pane)!.bounds.left).toBe(1200 - 213);
  });

  it('moves a window inside as far as its tabs are wide, when their titles need more than its bar (#833)', () => {
    const first = own();
    const second = own(first.tree);
    const dock = dockOf(second.tree, { width: 1200, letter: 40 });
    const start = defaultToolLayout(dock);
    const together: DockLayoutSnapshot = {
      ...start,
      floating: [{ id: 'both', bounds: { left: 1100, top: 60 }, root: { kind: 'stack', panes: [first.pane, second.pane], activePane: first.pane }, activePane: first.pane }],
    };
    // Each title 4 letters of 40 with 18 around it, 2 between the two, and 10 around both.
    expect(windowOf(arrangedLayout(together, dock).layout, first.pane)!.bounds.left).toBe(1200 - (2 * (160 + 18) + 2 + 10));
  });

  it('opens with the default when nothing usable was kept', () => {
    for (const kept of [null, 'x', 7, {}, { root: null, floating: 'x' }, { root: { kind: 'stack', panes: ['x'] }, floating: [] }]) {
      expect(arrangedLayout(kept, dockOf()).layout).toEqual(defaultToolLayout(dockOf()));
    }
  });
});

describe('keptLayout', () => {
  it('never holds the Customize window (D18)', () => {
    const dock = dockOf(ALL, { customizing: true });
    const { layout } = arrangedLayout(defaultToolLayout(dockOf()), dock);
    expect(dockOpenPanes(layout)).toContain(CUSTOMIZE_PANE);
    const kept = keptLayout(layout, dock.options);
    expect([...dockOpenPanes(kept), ...closed(kept)]).not.toContain(CUSTOMIZE_PANE);
    expect(stacks(kept)).toEqual([]);
    expect(panesIn(kept.root)).toEqual(['draw', DRAWING_PANE]);
    const shut = keptLayout(closeDockPane(layout, CUSTOMIZE_PANE, dock.options), dock.options);
    expect(closed(shut)).not.toContain(CUSTOMIZE_PANE);
  });
});

describe('snapshotOf', () => {
  it('keeps the windows a user auto-hid (ng-bootstrap#494)', () => {
    const layout = defaultToolLayout(dockOf());
    const hidden: DockLayoutSnapshot = {
      ...layout,
      root: { kind: 'stack', panes: [DRAWING_PANE] },
      autoHidden: [{ side: 'left', panes: ['draw'], activePane: 'draw', at: [{ kind: 'floating', bounds: { left: 40, top: 60 } }] }],
    };
    const snapshot = snapshotOf(hidden);
    expect(snapshot.autoHidden).toEqual(hidden.autoHidden);
    expect(dockOpenPanes(withToolPaneShown(snapshot, STYLES_PANE, dockOf()))).toContain('draw');
  });
});
