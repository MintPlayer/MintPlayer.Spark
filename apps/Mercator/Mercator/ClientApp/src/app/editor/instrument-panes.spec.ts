import { describe, expect, it } from 'vitest';
import { instrumentOf, instrumentPane, keepInstruments, keptInstruments, openInstruments, withInstruments, type KeptInstrument } from './instrument-panes';
import { TOOLS_PANE, toolSetOf } from './tool-presets';
import { defaultToolLayout, SIMULATION_PANE, toolPaneOptions, toolWindows, withToolPane, withToolPaneShown, type ToolDock } from './tool-windows';

// The instruments' windows of each drawing (docs/mercator_simulation_PRD.md D36).

const t = (key: string) => key;
const SCOPE = instrumentPane('1A');
const METER = instrumentPane('2B');

function dockOf(width = 1600, height = 900): ToolDock {
  const { tree } = toolSetOf('all');
  const options = toolPaneOptions(toolWindows(tree, false, t, true), false, t);
  const like = Object.values(options)[0];
  return { tree, options: { ...options, [SCOPE]: like, [METER]: like }, width, height, textWidth: () => 0 };
}

describe('the windows of the instruments', () => {
  it('take half of the room below the drawing on a phone, and keep a height that the user made larger', () => {
    const dock = dockOf(390, 700);
    const shown = withToolPaneShown(defaultToolLayout(dock), SCOPE, dock);
    const root = shown.root;
    if (root?.kind !== 'split') throw new Error('the drawing alone');
    const share = (sizes: readonly number[] | undefined) => (sizes ? sizes[1] / sizes[0] : null);
    expect([root.direction, share(root.sizes)]).toEqual(['vertical', 1]);
    expect(root.children[1]).toMatchObject({ kind: 'stack', activePane: SCOPE });
    const higher = { ...defaultToolLayout(dock), root: { ...root, children: [root.children[0], { kind: 'stack' as const, panes: [TOOLS_PANE] }], sizes: [1, 3] } };
    const kept = withToolPaneShown(higher, SCOPE, dock).root;
    expect(kept?.kind === 'split' ? share(kept.sizes) : null).toBeCloseTo(3);
  });

  it('are known by the handle of their instrument', () => {
    expect(instrumentOf(SCOPE)).toBe('1A');
  });

  it('come back where they were, without those that are gone', () => {
    const dock = dockOf();
    const bounds = { left: 100, top: 120, width: 380, height: 300 };
    const layout = withInstruments(defaultToolLayout(dock), [{ pane: SCOPE, bounds }, { pane: instrumentPane('FF'), bounds }], dock);
    expect(openInstruments(layout)).toEqual([{ pane: SCOPE, bounds }]);
  });

  it('take another place on a smaller screen', () => {
    const dock = dockOf(1000, 700);
    const layout = withInstruments(defaultToolLayout(dock), [{ pane: METER, bounds: { left: 1200, top: 100, width: 380, height: 300 } }], dock);
    const [open] = openInstruments(layout);
    expect(open.pane).toBe(METER);
    expect(open.bounds?.left).not.toBe(1200);
  });

  it('leave the Simulation window free, however many there are', () => {
    const dock = dockOf();
    const three = [SCOPE, METER, instrumentPane('3C')];
    const options = { ...dock.options, [three[2]]: dock.options[SCOPE] };
    const layout = [SIMULATION_PANE, ...three].reduce((arranged, pane) => withToolPane(arranged, pane, { ...dock, options }), defaultToolLayout(dock));
    const boundsOf = (pane: string) => layout.floating.find(({ root }) => JSON.stringify(root).includes(`"${pane}"`))!.bounds;
    const { left } = boundsOf(SIMULATION_PANE);
    for (const pane of three) expect(boundsOf(pane).left + boundsOf(pane).width!).toBeLessThanOrEqual(left);
  });

  it('are kept for each drawing, and one without any takes no room', () => {
    const kept: KeptInstrument[] = [{ pane: SCOPE, bounds: null }];
    const stored = keepInstruments(keepInstruments({}, 'd/1', kept), 'd/2', [{ pane: METER, bounds: null }]);
    expect(keptInstruments(stored, 'd/1')).toEqual(kept);
    expect(Object.keys(keepInstruments(stored, 'd/1', []))).toEqual(['d/2']);
    const many = Array.from({ length: 60 }, (_, i) => `d/${i}`).reduce<unknown>((all, drawing) => keepInstruments(all, drawing, kept), {});
    expect(Object.keys(many as object)).toHaveLength(50);
    expect([keptInstruments(many, 'd/0'), keptInstruments(many, 'd/59')]).toEqual([[], kept]);
  });

  it('read nothing that the browser should not hold', () => {
    const stored = { d: [null, { pane: 5 }, { pane: 'tools' }, { pane: SCOPE, bounds: { left: -5, top: 0, width: 10, height: 10 } }] };
    expect(keptInstruments(stored, 'd')).toEqual([{ pane: SCOPE, bounds: null }]);
    expect([keptInstruments(null, 'd'), keptInstruments(stored, 'constructor'), keptInstruments('x', 'd')]).toEqual([[], [], []]);
  });
});
