import { closeDockPane, dockOpenPanes, type DockLayoutNode, type DockLayoutSnapshot, type DockSplitNode } from '@mintplayer/ng-bootstrap/dock';
import { describe, expect, it } from 'vitest';
import { sketchPaneOptions } from './sketch-panes';
import { toolSetOf, type ToolTree } from './tool-presets';
import { toolShown } from './tool-commands';
import { shownTree, withNewWindow, withoutWindow } from './tool-tree';
import {
  AIDS_PANE,
  arrangedLayout,
  BOARD_PANE,
  BOARD3D_PANE,
  CHECKS_PANE,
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
  repairedLayout,
  snapshotOf,
  STATUS_PANE,
  STYLES_PANE,
  TOOLBAR_PANE,
  toolPaneOptions,
  toolWindows,
  withToolPane,
  withToolPaneShown,
  withoutEvenWeights,
  type ToolDock,
} from './tool-windows';

const t = (key: string) => key;
const ALL = toolSetOf('all').tree;
const BARS = [TOOLBAR_PANE, STATUS_PANE, LAYOUTS_PANE, AIDS_PANE];

/** A letter's width in a tab: 0 gives windows as wide as their bars. */
function dockOf(tree: ToolTree = ALL, { width = 1600, height = 900, customizing = false, letter = 0 } = {}): ToolDock {
  return { tree, options: toolPaneOptions(toolWindows(tree, false, t), customizing, t), width, height, textWidth: (title) => title.length * letter };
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
    expect(toolWindows(tree, false, t).map((window) => window.pane)).toEqual([...ALL.map((window) => window.id), pane, TIMELINE_PANE, POINTS_PANE, TYPED_NUMBERS_PANE, LINKS_PANE, STYLES_PANE]);
    expect(toolWindows(tree, false, t).at(-1)?.title).toBe('app.layers');
    expect(toolWindows(tree, true, t).at(-1)?.title).toBe('app.windowStyles');
    // PCB PRD §5.8 J7: every drawing has the Links window, before the Styles window.
    expect(toolWindows(tree, false, t).at(-2)).toEqual({ pane: LINKS_PANE, title: 'app.windowLinks', icon: 'tool-links' });
    expect(toolWindows(tree, false, t).at(-4)?.title).toBe('app.windowPoints');
    expect(toolWindows(tree, false, t).at(-6)?.title).toBe('Mine');
  });

  it('has the Checks window in a PCB design only, after the points (PCB PRD §5.5 C7)', () => {
    const { tree } = own();
    expect(toolWindows(tree, false, t).some((window) => window.pane === CHECKS_PANE)).toBe(false);
    const design = toolWindows(tree, false, t, true);
    expect(design.find((window) => window.pane === CHECKS_PANE)).toEqual({ pane: CHECKS_PANE, title: 'app.windowChecks', icon: 'tool-pcbErc' });
    expect(design.map((window) => window.pane).slice(-7)).toEqual([TYPED_NUMBERS_PANE, PARTS_PANE, CHECKS_PANE, BOARD_PANE, BOARD3D_PANE, LINKS_PANE, STYLES_PANE]);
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
    expect(untitled(BOARD_PANE)).toEqual(untitled(POINTS_PANE));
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

  it('has the Customize window only while customizing (D18)', () => {
    expect(dockOf().options[CUSTOMIZE_PANE]).toBeUndefined();
    expect(dockOf(ALL, { customizing: true }).options[CUSTOMIZE_PANE]?.title).toBe('app.windowCustomize');
  });
});

describe('the points window (surveying PRD D4)', () => {
  it('opens with room for its columns, left of the tools and inside the dock', () => {
    const shown = withToolPaneShown(defaultToolLayout(dockOf()), POINTS_PANE, dockOf());
    const { bounds } = windowOf(shown, POINTS_PANE)!;
    expect(bounds).toMatchObject({ width: 572, height: 440 });
    expect(bounds.left + bounds.width!).toBeLessThan(windowOf(shown, 'draw')!.bounds.left);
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
    expect(dockOf().options[POINTS_PANE]).toEqual({ title: 'app.windowPoints', kind: 'tool', minSize: 180 });
  });
});

describe('a drawing with sketches beside it (PRD §5.56)', () => {
  const PAPER = 'sketch:1B';
  const SKETCHES = [
    { pane: DRAWING_PANE, owner: '17', title: 'Model' },
    { pane: PAPER, owner: '1B', title: 'Layout1' },
  ];
  /** The dock's options once the drawing has opened, with these sketches open. */
  const withPaper = (dock: ToolDock, ...open: string[]): ToolDock => ({ ...dock, options: { ...dock.options, ...sketchPaneOptions(SKETCHES, new Set(open)) } });
  const only = (pane: string, floating: DockLayoutSnapshot['floating'] = []): DockLayoutSnapshot => ({ root: { kind: 'stack', panes: [pane], activePane: pane }, floating });

  it('knows a sketch by its pane', () => {
    expect([DRAWING_PANE, PAPER, STYLES_PANE, TOOLBAR_PANE].map(isSketchPane)).toEqual([true, true, false, false]);
  });

  it('keeps the windows where they are while a paper layout alone is shown, and opens none of the sketches itself', () => {
    const dock = withPaper(dockOf(), PAPER);
    const shown = { ...defaultToolLayout(dockOf()), root: only(PAPER).root };
    const { layout } = arrangedLayout(shown, dock);
    expect(panesIn(layout.root)).toEqual([PAPER]);
    expect(stacks(layout)).toEqual(stacks(shown));

    const { layout: first } = arrangedLayout(defaultToolLayout(dockOf()), withPaper(dockOf(), DRAWING_PANE));
    expect(dockOpenPanes(first)).not.toContain(PAPER);
  });

  it('docks a window below the sketch that is shown on a narrow screen', () => {
    const dock = withPaper(dockOf(ALL, { width: 390, height: 844 }), PAPER);
    const pane = ALL[0].id;
    const layout = withToolPaneShown(only(PAPER), pane, dock);
    expect(panesIn(layout.root)).toEqual([PAPER, pane]);
  });

  it('keeps no sketch: they are the drawing’s own (D88)', () => {
    const { options } = withPaper(dockOf(), DRAWING_PANE, PAPER);
    const kept = keptLayout(only(DRAWING_PANE), options);
    expect(panesIn(kept.root)).toEqual([DRAWING_PANE]);
    expect([...dockOpenPanes(kept), ...closed(kept)]).not.toContain(PAPER);
  });
});

describe('defaultToolLayout', () => {
  it('stacks the windows as the map says (owner, 2026-12-08)', () => {
    expect(stacks(defaultToolLayout(dockOf()))).toEqual([['select', 'navigate', 'measure'], ['draw', 'annotate', 'survey'], ['modify', 'organise'], ['properties', 'ucs']]);
  });

  it('leaves out a window the user removed, and gives one of their own a place', () => {
    const { tree, pane } = own(['draw', 'annotate', 'survey'].reduce(withoutWindow, ALL));
    const layout = defaultToolLayout(dockOf(tree));
    expect(stacks(layout)).toEqual([['select', 'navigate', 'measure'], ['modify', 'organise'], ['properties', 'ucs'], [pane]]);
  });

  it('docks them below the drawing on a phone, with Select in front (lasso PRD D9)', () => {
    const { tree, pane } = own();
    const layout = defaultToolLayout(dockOf(tree, { width: 390, height: 700 }));
    const stack = layout.root?.kind === 'split' ? layout.root.children[1] : null;
    expect(panesIn(stack)).toEqual([...ALL.map((window) => window.id), pane]);
    expect(stack?.kind === 'stack' ? stack.activePane : null).toBe('select');
    expect(layout.floating).toEqual([]);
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
          { kind: 'stack', panes: ['navigate', STYLES_PANE, 'draw'], activePane: 'navigate' },
        ],
      },
      floating: [],
    };
    const shown = withToolPaneShown(docked, STYLES_PANE, dockOf());
    const stack = shown.root?.kind === 'split' ? shown.root.children[1] : null;
    expect(stack?.kind === 'stack' ? stack.activePane : null).toBe(STYLES_PANE);
    expect(dockOpenPanes(shown)).toContain(STYLES_PANE);
  });

  it('opens it left of the default windows on a wide screen, covering none of their tools', () => {
    const start = defaultToolLayout(dockOf());
    const shown = withToolPaneShown(start, STYLES_PANE, dockOf());
    const left = windowOf(shown, STYLES_PANE)!.bounds.left;
    expect(left).toBeGreaterThanOrEqual(0);
    expect(left + 290).toBeLessThanOrEqual(Math.min(...start.floating.map((window) => window.bounds.left)));
  });
});

describe('withToolPane', () => {
  it('opens a window again where it stood', () => {
    const start = defaultToolLayout(dockOf());
    const moved = { ...start, floating: start.floating.map((window) => (window.id === 'modify' ? { ...window, bounds: { left: 40, top: 90 } } : window)) };
    const without = ['modify', 'organise'].reduce((layout, pane) => closeDockPane(layout, pane, dockOf().options), moved);
    expect(windowOf(withToolPane(without, 'modify', dockOf()), 'modify')!.bounds).toMatchObject({ left: 40, top: 90 });
  });

  it('opens one that never stood anywhere with the windows it belongs to, or among the tabs of a phone', () => {
    const tree = withoutWindow(ALL, 'organise');
    const wide = withToolPane(defaultToolLayout(dockOf(tree)), 'organise', dockOf());
    expect(panesIn(windowOf(wide, 'organise')!.root)).toEqual(['modify', 'organise']);
    const phone = dockOf(tree, { width: 390, height: 700 });
    expect(panesIn(withToolPane(defaultToolLayout(phone), 'organise', dockOf(ALL, { width: 390, height: 700 })).root)).toContain('organise');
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
    const start = defaultToolLayout(dockOf());
    const moved = { ...start, floating: start.floating.map((window) => ({ ...window, bounds: { ...window.bounds, left: 40 } })) };
    const { layout, lost } = arrangedLayout(JSON.parse(JSON.stringify(moved)), dockOf());
    expect(layout.floating.map((window) => window.bounds.left)).toEqual([40, 40, 40, 40]);
    expect(stacks(layout)).toEqual(stacks(start));
    expect(lost).toEqual([]);
  });

  it('opens a window it does not know, and leaves one the user closed closed (SC19)', () => {
    const kept = closeDockPane(defaultToolLayout(dockOf()), 'ucs', dockOf().options);
    const { tree, pane } = own();
    const { layout } = arrangedLayout(kept, dockOf(tree));
    expect(windowOf(layout, pane)).toBeDefined();
    expect(closed(layout)).toEqual(expect.arrayContaining(['ucs', POINTS_PANE, STYLES_PANE]));
    expect(dockOpenPanes(layout)).not.toContain('ucs');
  });

  it('takes out a window that is gone, and says which were the user’s own', () => {
    const { tree, pane } = own();
    const kept = defaultToolLayout(dockOf(tree));
    const { layout, lost } = arrangedLayout(kept, dockOf(withoutWindow(ALL, 'draw')));
    expect(lost).toEqual([pane]);
    expect(dockOpenPanes(layout)).not.toContain(pane);
    expect(stacks(layout)).toContainEqual(['annotate', 'survey']);
  });

  it('gives an arrangement from before §5.54 and the re-group its new bars and windows', () => {
    const start = defaultToolLayout(dockOf());
    const old: DockLayoutSnapshot = {
      ...start,
      toolbars: { top: [{ panes: [TOOLBAR_PANE] }], bottom: [{ panes: [STATUS_PANE] }] },
      floating: [
        { id: 'navigate', bounds: { left: 100, top: 60 }, root: { kind: 'stack', panes: ['navigate', 'measure'], activePane: 'navigate' }, activePane: 'navigate' },
        { id: 'modify', bounds: { left: 500, top: 60 }, root: { kind: 'stack', panes: ['modify', 'organise'], activePane: 'modify' }, activePane: 'modify' },
      ],
    };
    const { layout } = arrangedLayout(old, dockOf());
    expect(tray(layout).sort()).toEqual([...BARS].sort());
    expect([...dockOpenPanes(layout), POINTS_PANE, TYPED_NUMBERS_PANE, TIMELINE_PANE, LINKS_PANE, STYLES_PANE, 'sheets', 'insert'].sort()).toEqual(Object.keys(dockOf().options).sort());
    expect(windowOf(layout, 'navigate')!.bounds).toMatchObject({ left: 100, top: 60 });
  });

  it('leaves the windows no default stack has closed in an arrangement kept from before them (annotation PRD D30)', () => {
    const before = ['sheets', 'insert'].reduce(withoutWindow, ALL);
    const wide = arrangedLayout(defaultToolLayout(dockOf(before)), dockOf()).layout;
    for (const pane of ['sheets', 'insert', TYPED_NUMBERS_PANE, POINTS_PANE, TIMELINE_PANE, LINKS_PANE]) expect(dockOpenPanes(wide)).not.toContain(pane);
    expect(dockOpenPanes(wide)).toEqual(dockOpenPanes(defaultToolLayout(dockOf())));
    // A narrow screen has every window of the set among its tabs, so there they join them; the lists still open by hand.
    const phone = { width: 390, height: 700 };
    const narrow = arrangedLayout(defaultToolLayout(dockOf(before, phone)), dockOf(ALL, phone)).layout;
    expect(dockOpenPanes(narrow)).toEqual(expect.arrayContaining(['sheets', 'insert']));
    expect(dockOpenPanes(narrow)).not.toContain(TYPED_NUMBERS_PANE);
  });

  it('opens the windows in two columns on the end-to-end tests’ screen, as before the stage’s tools (annotation PRD D30)', () => {
    // 1520 × 860 less the side menu and the header. The Annotate window with every tool of the stage was 820 px high, and pushed
    // the windows into three columns over the drawing. The tests' drawings are plain ones: the dock counts the buttons they show
    // (PCB PRD §5.6), never a PCB design's groups.
    const plain = shownTree(ALL, (command) => toolShown(command, false, false, 'Drawing'));
    const windows = defaultToolLayout(dockOf(plain, { width: 1280, height: 750 })).floating;
    expect(new Set(windows.map((window) => window.bounds.left)).size).toBe(2);
    expect(stacks(defaultToolLayout(dockOf(plain, { width: 1280, height: 750 })))).toEqual([
      ['select', 'navigate', 'measure'],
      ['draw', 'annotate', 'survey'],
      ['modify', 'organise'],
      ['properties', 'ucs'],
    ]);
  });

  it('moves the windows inside a smaller screen, as far as their bars are wide', () => {
    const { layout } = arrangedLayout(defaultToolLayout(dockOf(ALL, { width: 2400 })), dockOf(ALL, { width: 1200 }));
    for (const window of layout.floating) expect(window.bounds.left).toBeLessThanOrEqual(1200 - 200);
  });

  it('opens with the default when nothing usable was kept', () => {
    for (const kept of [null, 'x', 7, {}, { root: null, floating: 'x' }, { root: { kind: 'stack', panes: ['x'] }, floating: [] }]) {
      expect(arrangedLayout(kept, dockOf()).layout).toEqual(defaultToolLayout(dockOf()));
    }
  });
});

describe('default windows with long titles (#833)', () => {
  /** As wide as the dock draws a window: its titles, each with 18 px around it and 2 between two, and 10 around all. */
  const drawn = (dock: ToolDock, panes: string[]): number =>
    panes.length < 2 ? 0 : panes.reduce((sum, pane) => sum + dock.textWidth(dock.options[pane]?.title ?? '') + 18, 10 + (panes.length - 1) * 2);

  it('gives each column the room its widest tabs need, so no window reaches into the next or past the edge', () => {
    const dock = dockOf(ALL, { width: 1280, height: 560, letter: 7 });
    const windows = defaultToolLayout(dock).floating;
    const columns = [...new Set(windows.map((window) => window.bounds.left))].sort((a, b) => b - a);
    expect(columns.length).toBeGreaterThan(1);
    for (const window of windows) {
      const right = columns[columns.indexOf(window.bounds.left) - 1] ?? dock.width;
      expect(window.bounds.left + Math.max(213, drawn(dock, panesIn(window.root)))).toBeLessThan(right);
    }
    // Wider than a bar, or this says nothing.
    expect(Math.max(...windows.map((window) => drawn(dock, panesIn(window.root))))).toBeGreaterThan(213);
  });
});

describe('repairedLayout: defaults made while the side menu slid open (library update PRD D14, #833)', () => {
  const lefts = (layout: DockLayoutSnapshot) => layout.floating.map((window) => window.bounds.left);
  const roundTrip = (layout: DockLayoutSnapshot): DockLayoutSnapshot => JSON.parse(JSON.stringify(layout));

  it('puts the defaults right that were made before the tabs counted, for this dock or a wider one', () => {
    const now = dockOf(ALL, { width: 1280, height: 560, letter: 7 });
    for (const width of [1280, 1520]) {
      const { layout } = arrangedLayout(roundTrip(defaultToolLayout(dockOf(ALL, { width, height: 560 }))), now);
      expect(layout.floating.map((window) => window.bounds)).toEqual(defaultToolLayout(now).floating.map((window) => window.bounds));
    }
    const wider = roundTrip(defaultToolLayout(dockOf(ALL, { width: 1520, height: 560, letter: 7 })));
    expect(arrangedLayout(wider, now).layout.floating.map((window) => window.bounds)).toEqual(defaultToolLayout(now).floating.map((window) => window.bounds));
    const here = defaultToolLayout(now);
    expect(repairedLayout(here, now)).toBe(here);
  });

  it('puts the defaults for 1520 px right at 1280 px: two distinct columns, as made for 1280', () => {
    const kept = roundTrip(defaultToolLayout(dockOf(ALL, { width: 1520, height: 560 })));
    expect(new Set(lefts(kept)).size).toBeGreaterThan(1);
    const { layout } = arrangedLayout(kept, dockOf(ALL, { width: 1280, height: 560 }));
    expect(new Set(lefts(layout)).size).toBeGreaterThan(1);
    expect(layout.floating.map((window) => window.bounds)).toEqual(defaultToolLayout(dockOf(ALL, { width: 1280, height: 560 })).floating.map((window) => window.bounds));
  });

  it('puts the capped variant right: the columns lie on each other at the default tops', () => {
    const wide = defaultToolLayout(dockOf(ALL, { width: 1520, height: 560 }));
    const capped = roundTrip({ ...wide, floating: wide.floating.map((window) => ({ ...window, bounds: { ...window.bounds, left: 1280 - 200 } })) });
    expect(new Set(lefts(capped)).size).toBe(1);
    const { layout } = arrangedLayout(capped, dockOf(ALL, { width: 1280, height: 560 }));
    expect(new Set(lefts(layout)).size).toBeGreaterThan(1);
  });

  it('ignores the z order and the active panes', () => {
    const wide = defaultToolLayout(dockOf(ALL, { width: 1520, height: 560 }));
    const kept = roundTrip({ ...wide, floating: wide.floating.map((window, i) => ({ ...window, zIndex: 9 - i, activePane: window.activePane })).reverse() });
    const { layout } = arrangedLayout(kept, dockOf(ALL, { width: 1280, height: 560 }));
    expect(new Set(lefts(layout)).size).toBeGreaterThan(1);
  });

  it('touches nothing when one window was moved', () => {
    const wide = defaultToolLayout(dockOf(ALL, { width: 1520, height: 560 }));
    const kept = roundTrip({ ...wide, floating: wide.floating.map((window, i) => (i === 0 ? { ...window, bounds: { ...window.bounds, top: window.bounds.top + 5 } } : window)) });
    expect(repairedLayout(kept, dockOf(ALL, { width: 1280, height: 560 }))).toBe(kept);
  });

  it('touches nothing when a window was resized, closed or added', () => {
    const dock = dockOf(ALL, { width: 1280, height: 560 });
    const wide = defaultToolLayout(dockOf(ALL, { width: 1520, height: 560 }));
    const resized = { ...wide, floating: wide.floating.map((window, i) => (i === 0 ? { ...window, bounds: { ...window.bounds, width: 300 } } : window)) };
    expect(repairedLayout(resized, dock)).toBe(resized);
    const shut = closeDockPane(wide, 'ucs', dockOf(ALL, { width: 1520, height: 560 }).options);
    expect(repairedLayout(shut, dock)).toBe(shut);
    const { tree } = own();
    const added = defaultToolLayout(dockOf(tree, { width: 1520, height: 560 }));
    expect(repairedLayout(added, dockOf(tree, { width: 1280, height: 560 }))).toBe(added);
  });

  it('touches nothing when the defaults are for this dock, or a narrower one, or a narrow dock', () => {
    const here = defaultToolLayout(dockOf(ALL, { width: 1280, height: 560 }));
    expect(repairedLayout(here, dockOf(ALL, { width: 1280, height: 560 }))).toBe(here);
    expect(repairedLayout(here, dockOf(ALL, { width: 1600, height: 560 }))).toBe(here);
    const wide = defaultToolLayout(dockOf(ALL, { width: 1520, height: 560 }));
    expect(repairedLayout(wide, dockOf(ALL, { width: 800, height: 560 }))).toBe(wide);
  });

  it('does not repair the arrangement on the screen', () => {
    const wide = defaultToolLayout(dockOf(ALL, { width: 1520, height: 560 }));
    expect(arrangedLayout(wide, dockOf(ALL, { width: 1280, height: 560 }), false).layout.floating.map((window) => window.bounds.left).every((left) => left <= 1280 - 200)).toBe(true);
  });
});

describe('withoutEvenWeights (library update PRD D23, ng-bootstrap#498)', () => {
  const phone = { width: 390, height: 700 };
  const roundTrip = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  /** The phone's default with these weights in its split, the drawing over its tools. */
  const keptWith = (sizes: number[]): DockLayoutSnapshot => {
    const fresh = defaultToolLayout(dockOf(ALL, phone));
    return roundTrip({ ...fresh, root: { ...(fresh.root as DockSplitNode), sizes } });
  };
  const sizesOf = (layout: DockLayoutSnapshot) => (layout.root?.kind === 'split' ? layout.root.sizes : 'no split');

  it('lets the dock fit a phone’s tools that an earlier version kept at half the screen', () => {
    expect(sizesOf(defaultToolLayout(dockOf(ALL, phone)))).toBeUndefined();
    for (const sizes of [[0.5, 0.5], [1, 1]]) {
      const { layout } = arrangedLayout(keptWith(sizes), dockOf(ALL, phone));
      expect(sizesOf(layout)).toBeUndefined();
      expect(layout.root).toEqual(arrangedLayout(roundTrip(defaultToolLayout(dockOf(ALL, phone))), dockOf(ALL, phone)).layout.root);
    }
  });

  it('keeps the weights the dock fitted or the user dragged, and the arrangement on the screen as it is', () => {
    expect(sizesOf(arrangedLayout(keptWith([0.8, 0.2]), dockOf(ALL, phone)).layout)).toEqual([0.8, 0.2]);
    expect(sizesOf(arrangedLayout(keptWith([0.5, 0.5]), dockOf(ALL, phone), false).layout)).toEqual([0.5, 0.5]);
  });

  it('drops them in a floating window too, and leaves what is no arrangement as it is', () => {
    const split: DockSplitNode = { kind: 'split', direction: 'horizontal', children: [{ kind: 'stack', panes: ['draw'] }, { kind: 'stack', panes: ['modify'] }], sizes: [1, 1] };
    const kept = withoutEvenWeights({ root: null, floating: [{ id: 'w', root: split, bounds: { left: 0, top: 0 } }] }) as DockLayoutSnapshot;
    expect(kept.floating[0].root).toEqual({ kind: 'split', direction: 'horizontal', children: split.children });
    for (const other of [null, 'x', 7, {}, { root: null, floating: 'x' }]) expect(withoutEvenWeights(other)).toEqual(other);
  });
});

describe('keptLayout', () => {
  it('never holds the Customize window (D18)', () => {
    const dock = dockOf(ALL, { customizing: true });
    const { layout } = arrangedLayout(defaultToolLayout(dockOf()), dock);
    expect(dockOpenPanes(layout)).toContain(CUSTOMIZE_PANE);
    const kept = keptLayout(layout, dock.options);
    expect([...dockOpenPanes(kept), ...closed(kept)]).not.toContain(CUSTOMIZE_PANE);
    expect(stacks(kept)).toEqual(stacks(defaultToolLayout(dockOf())));
    const shut = keptLayout(closeDockPane(layout, CUSTOMIZE_PANE, dock.options), dock.options);
    expect(closed(shut)).not.toContain(CUSTOMIZE_PANE);
  });
});

describe('snapshotOf', () => {
  it('keeps the windows a user auto-hid (ng-bootstrap#494)', () => {
    const layout = defaultToolLayout(dockOf());
    const [first] = stacks(layout);
    const hidden: DockLayoutSnapshot = {
      ...layout,
      floating: layout.floating.slice(1),
      autoHidden: [{ side: 'left', panes: first, activePane: first[0], at: [{ kind: 'floating', bounds: layout.floating[0].bounds }] }],
    };
    const snapshot = snapshotOf(hidden);
    expect(snapshot.autoHidden).toEqual(hidden.autoHidden);
    expect(dockOpenPanes(withToolPaneShown(snapshot, STYLES_PANE, dockOf()))).toEqual(expect.arrayContaining(first));
  });
});
