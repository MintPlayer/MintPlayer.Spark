import { dockOpenPanes, type DockLayoutSnapshot } from '@mintplayer/ng-bootstrap/dock';
import { describe, expect, it } from 'vitest';
import { defaultToolLayout, DRAWING_PANE, STYLES_PANE, TOOL_PANES, toolPaneOptions, toolPaneTitle, withToolPaneShown } from './tool-windows';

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
