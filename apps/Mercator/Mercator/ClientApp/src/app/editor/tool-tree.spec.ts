import type { ButtonBarChange } from '@mintplayer/ng-bootstrap/button-bar';
import { diffTree, resolveTree } from '@mintplayer/preset-diff';
import { describe, expect, it } from 'vitest';
import { toolSetOf, type ToolNode, type ToolTree } from './tool-presets';
import {
  barGroups,
  commandsIn,
  cleanName,
  freeName,
  isOwn,
  newToolId,
  ownWindows,
  shownTree,
  toolIcon,
  toolName,
  usedWindows,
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
const groupIn = (tree: ToolTree, group: string): ToolNode => tree.flatMap((window) => window.children ?? []).find((node) => node.id === group)!;
/** A group's buttons, a flyout as its buttons in brackets. */
const commands = (tree: ToolTree, group: string): string[] =>
  (groupIn(tree, group).children ?? []).map((button) => (button.data.flyout === true ? `[${commandsIn(button).join(' ')}]` : button.data.command!));
const barsOf = (tree: ToolTree): Map<string, readonly ToolBarGroup[]> => new Map(tree.map((window) => [window.id, barGroups(window, t)]));
const groupOf = (bars: Map<string, readonly ToolBarGroup[]>, pane: string, id: string): ToolBarGroup => bars.get(pane)!.find((group) => group.node?.id === id)!;

describe('what a bar draws', () => {
  it('names the groups and leaves out what is not shown', () => {
    // A survey drawing: no style-drawing tools, and none of a PCB part's (PCB PRD §5.4 L6) or a design's (§5.5 C2), whose groups
    // then draw empty. The spare groups of before are not there (command UI PRD D61).
    const groups = barGroups(windowOf(ALL, 'draw'), t, (command) => command !== 'hotspot' && command !== 'snapPoint' && !command.startsWith('pcb'));
    expect(groups.map((group) => group.label)).toEqual([
      '<app.toolGroupNavigate>',
      '<app.toolGroupPcb>',
      '<app.toolGroupPcbPlace>',
      '<app.toolGroupPcbSimulation>',
      '<app.toolGroupPcbBoard>',
      '<app.toolGroupPcbCopper>',
      '<app.toolGroupPcbCheck>',
      '<app.toolGroupPcbOutputs>',
      '<app.draw>',
      '<app.toolGroupEdit>',
      '<app.toolGroupEdges>',
      '<app.toolGroupDimensions>',
      '<app.windowSurvey>',
      '<app.windowInsert>',
      '<app.toolGroupSheetsPlot>',
      '<app.windowOrganise>',
      '<app.windowCoordinateSystems>',
    ]);
    const draw = groups[8].buttons.map((button) => button.command);
    expect(draw.slice(0, 4)).toEqual(['line', 'polyline', 'xline', 'parallel']);
    expect(draw.at(-1)).toBe('text');
    expect(groups[1].buttons).toEqual([]);
    // With all its tools, a flyout too, when none of them shows; while customizing also a flyout without any.
    expect(groups[2].buttons).toEqual([]);
    const emptied = [{ ...windowOf(ALL, 'draw'), children: [{ ...groupIn(ALL, 'draw/lines'), children: [{ id: 'fly:circle', data: { flyout: true as const } }] }] }];
    expect(barGroups(emptied[0], t)[0].buttons).toEqual([expect.objectContaining({ command: '', flyout: [] })]);
    expect(barGroups(emptied[0], t, () => true)[0].buttons).toEqual([]);
  });

  it('gives a flyout its buttons, and the command of the first one that shows (command UI PRD D9)', () => {
    const [, , , , circle] = barGroups(windowOf(ALL, 'draw'), t, (command) => command !== 'circle')[8].buttons;
    expect(circle.command).toBe('circle2p');
    expect(circle.flyout!.map((button) => button.command)).toEqual(['circle2p', 'circle3p', 'circleTtr', 'circleTtt']);
  });

  it('says of each group whether it is folded (command UI PRD D10)', () => {
    const groups = barGroups(windowOf(ALL, 'draw'), t, undefined, (group) => (group.id === 'navigate/main' ? undefined : group.id === 'survey/main'));
    expect(groups[0].folded).toBeUndefined();
    expect(groups.filter((group) => group.folded === true).map((group) => group.node?.id)).toEqual(['survey/main']);
  });
});

describe('a window of before (command UI PRD D61)', () => {
  it('shows once the user puts a tool in it, and not before', () => {
    expect(usedWindows(ALL).map((window) => window.id)).toEqual(['draw']);
    const filled = ALL.map((window) =>
      window.id !== 'annotate' ? window : { ...window, children: window.children!.map((group) => (group.id === 'annotate/main' ? { ...group, children: [{ id: 'cmd:text', data: { command: 'text' } }] } : group)) },
    );
    expect(usedWindows(filled).map((window) => window.id)).toEqual(['draw', 'annotate']);
    expect(barGroups(windowOf(filled, 'annotate'), t).map((group) => group.node?.id)).toEqual(['annotate/main']);
  });
});

describe('shownTree', () => {
  it('leaves out the buttons that do not show, and a flyout without any', () => {
    const tree = shownTree(ALL, (command) => !command.startsWith('pcb') && command !== 'trim' && command !== 'trimSelected');
    expect(commands(tree, 'draw/pcbSchematic')).toEqual([]);
    expect(commands(tree, 'modify/edges').slice(0, 3)).toEqual(['offset', '[connectTrim]', '[extend extendSelected lengthen lengthenLine]']);
  });
});

describe('withBarChange', () => {
  it('moves a button within its group and to another one, as one stored change each', () => {
    let bars = barsOf(ALL);
    const edges = groupOf(bars, 'draw', 'modify/edges');
    const join = edges.buttons.findIndex((button) => button.command === 'join');
    const first = withBarChange(ALL, bars, { type: 'move', kind: 'button', item: edges.buttons[join], from: { list: edges, index: join }, to: { list: edges, index: 0 } }, t);
    expect(commands(first, 'modify/edges').slice(0, 2)).toEqual(['join', 'offset']);
    expect(diffTree(ALL, first)).toEqual([{ op: 'place', id: 'cmd:join', parent: 'modify/edges', after: null, before: 'cmd:offset' }]);

    bars = barsOf(first);
    const from = groupOf(bars, 'draw', 'modify/edges');
    const to = groupOf(bars, 'draw', 'draw/lines');
    const second = withBarChange(first, bars, { type: 'move', kind: 'button', item: from.buttons[0], from: { list: from, index: 0 }, to: { list: to, index: 1 } }, t);
    expect(commands(second, 'draw/lines').slice(0, 3)).toEqual(['line', 'join', 'polyline']);
    expect(commands(second, 'modify/edges')).not.toContain('join');
    expect(diffTree(ALL, second)).toEqual([{ op: 'place', id: 'cmd:join', parent: 'draw/lines', after: 'cmd:line', before: 'cmd:polyline' }]);
    // What didn't change is the same object, so its bar is not drawn again.
    expect(windowOf(second, 'measure')).toBe(windowOf(ALL, 'measure'));
    expect(groupIn(second, 'modify/transform')).toBe(groupIn(ALL, 'modify/transform'));
    expect(groupIn(second, 'draw/circles')).toBe(groupIn(ALL, 'draw/circles'));
  });

  it('moves a button out of a flyout and into another one, and stores the place alone (command UI PRD D9)', () => {
    const bars = barsOf(ALL);
    const draw = groupOf(bars, 'draw', 'draw/lines');
    const circle = draw.buttons.find((button) => button.node?.id === 'fly:circle')!;
    const out = withBarChange(ALL, bars, { type: 'move', kind: 'button', item: circle.flyout![2], from: { list: circle, index: 2 }, to: { list: draw, index: 0 } }, t);
    expect(commands(out, 'draw/lines')[0]).toBe('circle3p');
    expect(commands(out, 'draw/lines')).toContain('[circle circle2p circleTtr circleTtt]');
    expect(diffTree(ALL, out)).toEqual([{ op: 'place', id: 'cmd:circle3p', parent: 'draw/lines', after: null, before: 'cmd:line' }]);

    const arc = draw.buttons.find((button) => button.node?.id === 'fly:arc')!;
    const into = withBarChange(ALL, bars, { type: 'move', kind: 'button', item: circle.flyout![2], from: { list: circle, index: 2 }, to: { list: arc, index: 1 } }, t);
    expect(diffTree(ALL, into)).toEqual([{ op: 'place', id: 'cmd:circle3p', parent: 'fly:arc', after: 'cmd:arc', before: 'cmd:arcSce' }]);
    expect(commandsIn(windowOf(resolveTree(ALL, diffTree(ALL, into)).tree, 'draw'))).toEqual(commandsIn(windowOf(into, 'draw')));
  });

  it('makes a flyout of a button, and takes one apart (command UI PRD D9)', () => {
    const bars = barsOf(ALL);
    const draw = groupOf(bars, 'draw', 'draw/lines');
    const made = withBarChange(ALL, bars, { type: 'flyout-add', item: draw.buttons[0], from: { list: draw, index: 0 } }, t, counter());
    expect(groupIn(made, 'draw/lines').children![0]).toEqual({ id: 'u-1', data: { flyout: true }, children: [{ id: 'cmd:line', data: { command: 'line' } }] });
    const changes = diffTree(ALL, made);
    expect(changes).toContainEqual(expect.objectContaining({ op: 'place', id: 'u-1', parent: 'draw/lines', data: { flyout: true } }));
    expect(resolveTree(ALL, changes).tree).toEqual(made);

    const at = draw.buttons.findIndex((button) => button.node?.id === 'fly:circle');
    const apart = withBarChange(ALL, bars, { type: 'flyout-remove', item: draw.buttons[at], from: { list: draw, index: at } }, t);
    expect(commands(apart, 'draw/lines').slice(at, at + 5)).toEqual(['circle', 'circle2p', 'circle3p', 'circleTtr', 'circleTtt']);
    expect(diffTree(ALL, apart)).toContainEqual({ op: 'remove', id: 'fly:circle' });
    expect(commandsIn(windowOf(resolveTree(ALL, diffTree(ALL, apart)).tree, 'draw'))).toEqual(commandsIn(windowOf(apart, 'draw')));
  });

  it('removes a button, and adds one as the user’s own, also of a command that has a button already (D25)', () => {
    const bars = barsOf(ALL);
    const edges = groupOf(bars, 'draw', 'modify/edges');
    const at = edges.buttons.findIndex((button) => button.command === 'join');
    const removed = withBarChange(ALL, bars, { type: 'button-remove', item: edges.buttons[at], from: { list: edges, index: at } }, t);
    expect(diffTree(ALL, removed)).toEqual([{ op: 'remove', id: 'cmd:join' }]);

    const part = groupOf(bars, 'draw', 'draw/pcb');
    const added = withBarChange(ALL, bars, { type: 'button-add', command: 'line', to: { list: part, index: part.buttons.length } }, t, counter());
    expect(commands(added, 'draw/pcb').at(-1)).toBe('line');
    expect(commands(added, 'draw/lines')).toContain('line');
    expect(diffTree(ALL, added)).toEqual([{ op: 'place', id: 'u-1', parent: 'draw/pcb', after: 'cmd:pcbBody3d', before: null, data: { command: 'line' } }]);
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
    // Last of those that show: the set's spare ones stay behind it.
    expect(list(named).groups.at(-1)!.node).toEqual({ id: 'u-1', data: { name: 'Daily' }, children: [] });
    expect(diffTree(ALL, named)).toEqual([{ op: 'place', id: 'u-1', parent: 'draw', after: 'ucs/main', before: 'draw/circles', data: { name: 'Daily' } }]);

    const other = apply(named, (groups) => ({ type: 'group-rename', item: groups[8], label: 'Straight ones' }));
    expect(diffTree(ALL, other)).toContainEqual({ op: 'set', id: 'draw/lines', data: { name: 'Straight ones' } });
    // Its own title again is no change.
    const back = apply(other, (groups) => ({ type: 'group-rename', item: groups[8], label: '<app.draw>' }));
    expect(diffTree(ALL, back).filter((change) => change.op === 'set')).toEqual([]);

    const moved = apply(back, (groups) => ({ type: 'move', kind: 'group', item: groups.at(-1)!, from: { list: groups, index: groups.length - 1 }, to: { list: groups, index: 0 } }));
    expect(windowOf(moved, 'draw').children![0].id).toBe('u-1');
    const gone = apply(moved, (groups) => ({ type: 'group-remove', item: groups[2], from: { list: groups, index: 2 } }));
    expect(diffTree(ALL, gone)).toContainEqual({ op: 'remove', id: 'draw/pcb' });
    const ids = (tree: ToolTree): string[] => tree.flatMap((node) => [node.id, ...ids(node.children ?? [])]);
    expect(ids(resolveTree(ALL, diffTree(ALL, gone)).tree)).toEqual(ids(gone));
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
    expect(toolIcon(windowOf(ALL, 'draw'))).toBe('tools');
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
