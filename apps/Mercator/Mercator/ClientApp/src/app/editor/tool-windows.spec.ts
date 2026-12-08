import { dockOpenPanes, type DockLayoutSnapshot } from '@mintplayer/ng-bootstrap/dock';
import { describe, expect, it } from 'vitest';
import {
  defaultToolLayout,
  DRAWING_PANE,
  restoreToolLayout,
  STYLES_PANE,
  TOOL_PANES,
  toolPaneOptions,
  toolPaneTitle,
  withToolPaneShown,
} from './tool-windows';
import { DRAFTING_COMMANDS, MODIFY_COMMANDS, NODE_COMMANDS, ORGANISE_COMMANDS, UCS_COMMANDS } from '@mintplayer/mercator-snap';

const t = (key: string) => key;
const styles = TOOL_PANES.find((p) => p.pane === STYLES_PANE)!;
const navigate = TOOL_PANES.find((p) => p.pane === 'navigate')!;

describe('the Styles window (styles PRD D54)', () => {
  it('is the Layers window in a drawing that is not a style drawing', () => {
    expect(toolPaneTitle(styles, true)).toBe('app.windowStyles');
    expect(toolPaneTitle(styles, false)).toBe('app.layers');
    expect(toolPaneTitle(navigate, false)).toBe(navigate.title);
    expect(toolPaneOptions(t, false)[STYLES_PANE].title).toBe('app.layers');
    expect(toolPaneOptions(t, true)[STYLES_PANE].title).toBe('app.windowStyles');
  });
});

describe('withToolPaneShown', () => {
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

  it('brings an open window to the front of its stack, and never closes it', () => {
    const shown = withToolPaneShown(docked, STYLES_PANE, toolPaneOptions(t, false), 1600, 900);
    const stack = shown.root?.kind === 'split' ? shown.root.children[1] : null;
    expect(stack?.kind === 'stack' ? stack.activePane : null).toBe(STYLES_PANE);
    expect(dockOpenPanes(shown)).toContain(STYLES_PANE);
  });

  it('opens a closed window', () => {
    const closed: DockLayoutSnapshot = { root: { kind: 'stack', panes: [DRAWING_PANE] }, floating: [] };
    const shown = withToolPaneShown(closed, STYLES_PANE, toolPaneOptions(t, false), 1600, 900);
    expect(dockOpenPanes(shown)).toContain(STYLES_PANE);
  });

  it('opens it left of the default windows on a wide screen, covering none of their tools', () => {
    const start = defaultToolLayout(1600, 900);
    const shown = withToolPaneShown(start, STYLES_PANE, toolPaneOptions(t, false), 1600, 900);
    const window = shown.floating.find((w) => w.root?.kind === 'stack' && w.root.panes.includes(STYLES_PANE));
    const tools = Math.min(...start.floating.map((w) => w.bounds?.left ?? Infinity));
    expect(window?.bounds?.left).toBeGreaterThanOrEqual(0);
    expect((window?.bounds?.left ?? Infinity) + 290).toBeLessThanOrEqual(tools);
  });
});

const idsOf = (pane: string): string[] => TOOL_PANES.find((p) => p.pane === pane)!.tools.map((t) => t.id);

describe('the re-group (owner, 2026-12-08, PRD D12)', () => {
  it('lists the windows in the Windows menu order', () => {
    expect(TOOL_PANES.map((p) => p.pane)).toEqual(['select', 'navigate', 'measure', 'draw', 'annotate', 'modify', 'organise', 'properties', 'ucs', STYLES_PANE]);
  });

  it('places the map: Select, View, Properties, Coordinate systems, Annotate', () => {
    expect(idsOf('select')).toEqual(['select', 'lasso', 'selectAdd', 'selectRemove', 'toggleGroups', 'quickSelect']);
    expect(idsOf('navigate').slice(0, 6)).toEqual(['pan', 'zoomIn', 'zoomOut', 'zoomWindow', 'zoomExtents', 'planView']);
    expect(idsOf('navigate')).toEqual(expect.arrayContaining(['hideobjects', 'isolateobjects', 'unisolateobjects']));
    expect(idsOf('properties')).toEqual(['layers', 'properties', 'matchProperties', 'updateFromLibrary']);
    expect(idsOf('ucs')).toEqual([...UCS_COMMANDS.map((c) => c.id), 'ucsPanel']);
    expect(idsOf('annotate')).toEqual(['text', 'mtext']);
    expect(TOOL_PANES.find((p) => p.title === 'app.windowView')?.pane).toBe('navigate');
  });

  it('draws in five groups, modifies in three', () => {
    expect(TOOL_PANES.find((p) => p.pane === 'draw')!.groups).toHaveLength(5);
    expect(TOOL_PANES.find((p) => p.pane === 'modify')!.groups).toHaveLength(3);
  });

  it('holds every command a window shows in exactly one window', () => {
    const shown = TOOL_PANES.flatMap((p) => p.tools.map((t) => t.id));
    expect(new Set(shown).size).toBe(shown.length);
    const expected = [
      ...DRAFTING_COMMANDS.map((c) => c.id),
      ...MODIFY_COMMANDS.map((c) => c.id),
      ...ORGANISE_COMMANDS.map((c) => c.id),
      ...NODE_COMMANDS.map((c) => c.id),
      ...UCS_COMMANDS.map((c) => c.id),
      'ucsPanel', 'planView', 'zoomIn', 'zoomOut', 'zoomWindow', 'zoomExtents', 'pan', 'select', 'lasso', 'selectAdd', 'selectRemove',
      'toggleGroups', 'quickSelect', 'matchProperties', 'updateFromLibrary', 'layers', 'properties',
      'measureDistance', 'measureArea', 'measureAngle', 'measurePoint',
    ];
    expect([...shown].sort()).toEqual([...expected].sort());
    // The size toggle and Import into live in the bars, not a window.
    expect(shown).not.toContain('cycleSize');
    expect(shown).not.toContain('importInto');
  });

  it('opens a phone on Select', () => {
    const layout = defaultToolLayout(500, 800);
    const stack = layout.root?.kind === 'split' ? layout.root.children[1] : null;
    expect(stack?.kind === 'stack' ? stack.activePane : null).toBe('select');
  });

  it('stacks the default windows as the map says', () => {
    const stacks = defaultToolLayout(1600, 900).floating.map((w) => (w.root?.kind === 'stack' ? w.root.panes : []));
    expect(stacks).toEqual([['select', 'navigate', 'measure'], ['draw', 'annotate'], ['modify', 'organise'], ['properties', 'ucs']]);
  });
});

describe('a layout kept before the re-group', () => {
  const current = defaultToolLayout(1600, 900);

  it('is restored when it holds every window', () => {
    expect(restoreToolLayout(current, 1600, 900)).not.toBeNull();
  });

  it('falls back to the default (null) when it lacks a new window, never a broken dock', () => {
    const old: DockLayoutSnapshot = {
      ...current,
      floating: [
        { id: 'navigate', bounds: { left: 100, top: 60 }, root: { kind: 'stack', panes: ['navigate', 'measure'], activePane: 'navigate' }, activePane: 'navigate' },
        { id: 'draw', bounds: { left: 300, top: 60 }, root: { kind: 'stack', panes: ['draw'], activePane: 'draw' }, activePane: 'draw' },
        { id: 'modify', bounds: { left: 500, top: 60 }, root: { kind: 'stack', panes: ['modify', 'organise'], activePane: 'modify' }, activePane: 'modify' },
      ],
    };
    expect(restoreToolLayout(old, 1600, 900)).toBeNull();
  });

  it('is restored when the new window was closed by the user (it is listed as closed)', () => {
    const withClosed = defaultToolLayout(1600, 900);
    const kept: DockLayoutSnapshot = {
      ...withClosed,
      floating: withClosed.floating.map((w) =>
        w.root?.kind === 'stack' && w.root.panes.includes('ucs') ? { ...w, root: { ...w.root, panes: ['properties'], activePane: 'properties' } } : w,
      ),
      closed: [{ pane: 'ucs' } as never],
    };
    expect(restoreToolLayout(kept, 1600, 900)).not.toBeNull();
  });
});
