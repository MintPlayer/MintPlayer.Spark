import type { ButtonBarChange } from '@mintplayer/ng-bootstrap/button-bar';
import { diffTree, resolveTree } from '@mintplayer/preset-diff';
import { describe, expect, it } from 'vitest';
import { toolSetOf, type ToolNode, type ToolTree } from './tool-presets';
import {
  barGroups,
  cleanName,
  freeName,
  isOwn,
  newToolId,
  ownWindows,
  toolIcon,
  toolName,
  withBarChange,
  withNewWindow,
  withoutWindow,
  withWindowName,
  type ToolBarGroup,
} from './tool-tree';

const t = (key: string) => `<${key}>`;
const ALL = toolSetOf('all').tree;
const counter = () => {
  let n = 0;
  return () => `u-${++n}`;
};
const windowOf = (tree: ToolTree, pane: string): ToolNode => tree.find((window) => window.id === pane)!;
const commands = (tree: ToolTree, group: string): (string | undefined)[] =>
  tree.flatMap((window) => window.children ?? []).find((node) => node.id === group)!.children!.map((button) => button.data.command);
const barsOf = (tree: ToolTree): Map<string, readonly ToolBarGroup[]> => new Map(tree.map((window) => [window.id, barGroups(window, t)]));
const groupOf = (bars: Map<string, readonly ToolBarGroup[]>, pane: string, id: string): ToolBarGroup => bars.get(pane)!.find((group) => group.node?.id === id)!;

describe('what a bar draws', () => {
  it('names the groups and leaves out what is not shown', () => {
    // A survey drawing: no style-drawing tools, and none of a PCB part's (PCB PRD §5.4 L6) or a design's (§5.5 C2), whose groups
    // then draw empty.
    const groups = barGroups(windowOf(ALL, 'draw'), t, (command) => command !== 'hotspot' && command !== 'snapPoint' && !command.startsWith('pcb'));
    expect(groups.map((group) => group.label)).toEqual([
      '<app.toolGroupLines>',
      '<app.toolGroupCircles>',
      '<app.toolGroupConstructions>',
      '<app.toolGroupShapes>',
      '<app.toolGroupPoints>',
      '<app.toolGroupPcb>',
      '<app.toolGroupPcbSchematic>',
      '<app.toolGroupPcbBoard>',
      '<app.toolGroupPcbOutputs>',
    ]);
    expect(groups[4].buttons.map((button) => button.command)).toEqual(['point', 'insertSymbol']);
    expect(groups[5].buttons).toEqual([]);
    expect(groups[6].buttons).toEqual([]);
    expect(groups[7].buttons).toEqual([]);
    expect(groups[8].buttons).toEqual([]);
  });
});

describe('withBarChange', () => {
  it('moves a button within its group and to another window, as one stored change each', () => {
    let bars = barsOf(ALL);
    const edges = groupOf(bars, 'modify', 'modify/edges');
    const trim = edges.buttons.findIndex((button) => button.command === 'trim');
    const first = withBarChange(ALL, bars, { type: 'move', kind: 'button', item: edges.buttons[trim], from: { list: edges, index: trim }, to: { list: edges, index: 0 } }, t);
    expect(commands(first, 'modify/edges').slice(0, 3)).toEqual(['trim', 'offset', 'extend']);
    expect(diffTree(ALL, first)).toEqual([{ op: 'place', id: 'cmd:trim', parent: 'modify/edges', after: null, before: 'cmd:offset' }]);

    bars = barsOf(first);
    const from = groupOf(bars, 'modify', 'modify/edges');
    const to = groupOf(bars, 'draw', 'draw/lines');
    const second = withBarChange(first, bars, { type: 'move', kind: 'button', item: from.buttons[0], from: { list: from, index: 0 }, to: { list: to, index: 1 } }, t);
    expect(commands(second, 'draw/lines')).toEqual(['line', 'trim', 'polyline', 'xline', 'ray']);
    expect(commands(second, 'modify/edges')).not.toContain('trim');
    expect(diffTree(ALL, second)).toEqual([{ op: 'place', id: 'cmd:trim', parent: 'draw/lines', after: 'cmd:line', before: 'cmd:polyline' }]);
    // What didn't change is the same object, so its bar is not drawn again.
    expect(windowOf(second, 'measure')).toBe(windowOf(ALL, 'measure'));
  });

  it('removes a button, and adds one as the user’s own, also of a command that has a button already (D25)', () => {
    const bars = barsOf(ALL);
    const edges = groupOf(bars, 'modify', 'modify/edges');
    const at = edges.buttons.findIndex((button) => button.command === 'break');
    const removed = withBarChange(ALL, bars, { type: 'button-remove', item: edges.buttons[at], from: { list: edges, index: at } }, t);
    expect(diffTree(ALL, removed)).toEqual([{ op: 'remove', id: 'cmd:break' }]);

    const shapes = groupOf(bars, 'draw', 'draw/shapes');
    const added = withBarChange(ALL, bars, { type: 'button-add', command: 'line', to: { list: shapes, index: 3 } }, t, counter());
    expect(commands(added, 'draw/shapes')).toEqual(['rectangle', 'polygon', 'plane', 'line']);
    expect(commands(added, 'draw/lines')).toContain('line');
    expect(diffTree(ALL, added)).toEqual([{ op: 'place', id: 'u-1', parent: 'draw/shapes', after: 'cmd:plane', before: null, data: { command: 'line' } }]);
  });

  it('adds, renames, moves and removes groups', () => {
    const list = (tree: ToolTree) => {
      const bars = barsOf(tree);
      return { bars, groups: bars.get('draw')! };
    };
    const apply = (tree: ToolTree, change: (groups: readonly ToolBarGroup[]) => ButtonBarChange, ids = counter()): ToolTree => {
      const { bars, groups } = list(tree);
      return withBarChange(tree, bars, change(groups), t, ids);
    };
    const named = apply(ALL, (groups) => ({ type: 'group-add', label: '  Daily  ', to: { list: groups, index: groups.length } }));
    expect(windowOf(named, 'draw').children!.at(-1)).toEqual({ id: 'u-1', data: { name: 'Daily' }, children: [] });

    const other = apply(named, (groups) => ({ type: 'group-rename', item: groups[0], label: 'Straight ones' }));
    expect(diffTree(ALL, other)).toContainEqual({ op: 'set', id: 'draw/lines', data: { name: 'Straight ones' } });
    // Its own title again is no change.
    const back = apply(other, (groups) => ({ type: 'group-rename', item: groups[0], label: '<app.toolGroupLines>' }));
    expect(diffTree(ALL, back).filter((change) => change.op === 'set')).toEqual([]);

    const moved = apply(back, (groups) => ({ type: 'move', kind: 'group', item: groups.at(-1)!, from: { list: groups, index: groups.length - 1 }, to: { list: groups, index: 0 } }));
    expect(windowOf(moved, 'draw').children![0].id).toBe('u-1');
    const gone = apply(moved, (groups) => ({ type: 'group-remove', item: groups[2], from: { list: groups, index: 2 } }));
    expect(diffTree(ALL, gone)).toContainEqual({ op: 'remove', id: 'draw/circles' });
    expect(resolveTree(ALL, diffTree(ALL, gone)).tree).toEqual(gone.map((window) => ({ ...window, children: window.children!.map(({ children, ...group }) => (children?.length ? { ...group, children } : group)) })));
  });
});

describe('the user’s own windows', () => {
  it('makes one with a group to put buttons in, under a free name', () => {
    const { tree, pane } = withNewWindow(ALL, freeName(ALL, 'My tools', t), 'Tools', counter());
    expect(pane).toBe('u-1');
    expect(tree.at(-1)).toEqual({ id: 'u-1', data: { name: 'My tools' }, children: [{ id: 'u-2', data: { name: 'Tools' }, children: [] }] });
    expect(freeName(tree, 'My tools', t)).toBe('My tools 2');
    expect(ownWindows(tree)).toBe(1);
    expect(ownWindows(ALL)).toBe(0);
    expect(withoutWindow(tree, pane)).toEqual(ALL);
  });

  it('takes its icon from its first button (D21)', () => {
    const { tree, pane } = withNewWindow(ALL, 'Mine', 'Tools', counter());
    expect(toolIcon(windowOf(tree, pane))).toBe('window-stack');
    const bars = barsOf(tree);
    const filled = withBarChange(tree, bars, { type: 'button-add', command: 'arc', to: { list: bars.get(pane)![0], index: 0 } }, t, counter());
    expect(toolIcon(windowOf(filled, pane))).toBe('tool-arc');
    expect(toolIcon(windowOf(ALL, 'draw'))).toBe('tool-line');
  });

  it('renames any window, and back', () => {
    const renamed = withWindowName(ALL, 'annotate', 'Texts', t);
    expect(toolName(windowOf(renamed, 'annotate').data, t)).toBe('Texts');
    expect(diffTree(ALL, renamed)).toEqual([{ op: 'set', id: 'annotate', data: { name: 'Texts' } }]);
    expect(diffTree(ALL, withWindowName(renamed, 'annotate', '<app.windowAnnotate>', t))).toEqual([]);
    expect(withWindowName(ALL, 'annotate', '   ', t)[4]).toBe(ALL[4]);
  });

  it('keeps names and ids as the server takes them (D13)', () => {
    expect(cleanName(` ${'x'.repeat(60)} `)).toHaveLength(40);
    expect(cleanName('  ')).toBeNull();
    const id = newToolId();
    expect(id).toMatch(/^u-[0-9a-f]{16}$/);
    expect(isOwn(id)).toBe(true);
    expect(isOwn('ucs')).toBe(false);
  });
});
