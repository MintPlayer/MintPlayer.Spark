import { applyButtonBarChange, type ButtonBarButton, type ButtonBarChange, type ButtonBarGroup } from '@mintplayer/ng-bootstrap/button-bar';
import type { ToolData, ToolNode, ToolTree } from './tool-presets';

/*
 * A user's tool windows as a tree (docs/mercator_tool_customization_PRD.md §5.2): what the button bars draw of it, and
 * the tree after a change. Pure: the service keeps the tree as a diff over its set.
 */

/** The longest name of a window or a group, as the server takes it (D13). */
export const MAX_TOOL_NAME = 40;
/** The most windows of a user's own (D13). */
export const MAX_OWN_WINDOWS = 20;

/** Whether the user made this window, group or button: its id is theirs, and no set has one like it (D8). */
export const isOwn = (id: string): boolean => id.startsWith('u-');

/** An id for something the user makes. */
export function newToolId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `u-${[...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** Turns a translation key into the page's language. */
export type Translate = (key: string) => string;

/** What a window or a group is called: the user's name, or its title. */
export const toolName = (data: ToolData, t: Translate): string => data.name ?? (data.title === undefined ? '' : t(data.title));

/** A name as it is stored: trimmed and cut, or null when nothing is left. */
export function cleanName(name: string): string | null {
  const text = name.trim().slice(0, MAX_TOOL_NAME).trim();
  return text === '' ? null : text;
}

/** The data with another name. The name it has without one of the user's is no change, so it takes the user's away. */
export function renamed(data: ToolData, name: string, t: Translate): ToolData {
  const text = cleanName(name);
  if (text === null || text === toolName(data, t)) return data;
  const { name: _, ...preset } = data;
  return text === toolName(preset, t) ? preset : { ...preset, name: text };
}

/** The commands of the buttons in a node, however deep they stand, in their order. */
export const commandsIn = (node: ToolNode): string[] => (node.data.command === undefined ? (node.children ?? []).flatMap(commandsIn) : [node.data.command]);

/** A window's icon (D21): its set's, or its first button's. */
export function toolIcon(window: ToolNode): string {
  const [first] = commandsIn(window);
  return window.data.icon ?? (first === undefined ? 'window-stack' : `tool-${first}`);
}

/** A spare group or window of a set (command UI PRD D61) that the user put nothing in: it does not show, and stays in the tree. */
const isUnused = (node: ToolNode): boolean => node.data.spare === true && (node.children ?? []).every(isUnused);

/** The windows there are for the user: all but the set's spare ones that hold nothing. */
export const usedWindows = (tree: ToolTree): ToolTree => tree.filter((window) => !isUnused(window));

/** A button as the bar draws it, or a flyout; `node` is missing on the one the bar just added. */
export interface ToolBarButton extends ButtonBarButton {
  readonly node?: ToolNode;
  readonly flyout?: readonly ToolBarButton[];
}

/** A group as the bar draws it; `node` is missing on the one the bar just added. */
export interface ToolBarGroup extends ButtonBarGroup {
  readonly node?: ToolNode;
  readonly buttons: readonly ToolBarButton[];
}

/**
 * A window's groups for its bar. `shown` leaves buttons out (D12), and the flyouts with none that shows; while customizing the bar gets
 * them all, also a flyout without a button. `folded` says of a group whether it is folded under its name (command UI PRD D10), or
 * undefined for one that shows no name.
 */
export function barGroups(
  window: ToolNode,
  t: Translate,
  shown?: (command: string) => boolean,
  folded: (group: ToolNode) => boolean | undefined = () => undefined,
): readonly ToolBarGroup[] {
  const buttonsOf = (node: ToolNode): ToolBarButton[] =>
    (node.children ?? []).flatMap((button): ToolBarButton[] => {
      const command = button.data.command;
      if (command !== undefined) return shown?.(command) === false ? [] : [{ node: button, command }];
      if (button.data.flyout !== true) return [];
      const flyout = buttonsOf(button);
      return flyout.length === 0 && shown !== undefined ? [] : [{ node: button, command: flyout[0]?.command ?? '', flyout }];
    });
  return (window.children ?? []).filter((node) => !isUnused(node)).map((node) => ({ node, label: toolName(node.data, t), buttons: buttonsOf(node), folded: folded(node) }));
}

/**
 * The tree as a drawing shows it: each group keeps the buttons `shown` leaves. The dock lays the windows out by it, so a bar's height
 * is the one on the screen: a plain drawing never shows a PCB design's groups (PCB PRD §5.6), and a design never shows a part's.
 */
export function shownTree(tree: readonly ToolNode[], shown: (command: string) => boolean): ToolNode[] {
  const keep = (node: ToolNode): boolean => (node.data.command === undefined ? node.data.flyout !== true || commandsIn(node).some(shown) : shown(node.data.command));
  return tree.filter(keep).map((node) => (node.children === undefined ? node : { ...node, children: shownTree(node.children, shown) }));
}

const isSame = <T>(a: readonly T[], b: readonly T[]): boolean => a.length === b.length && a.every((item, index) => item === b[index]);

/** A button's node, or a flyout's with what the user left in it. */
function buttonNode(button: ToolBarButton, newId: () => string): ToolNode {
  const node = button.node;
  if (button.flyout === undefined) return node ?? { id: newId(), data: { command: button.command } };
  const children = button.flyout.map((item) => buttonNode(item, newId));
  if (node === undefined) return { id: newId(), data: { flyout: true }, children };
  return isSame(children, node.children ?? []) ? node : { ...node, children };
}

function groupNode(group: ToolBarGroup, t: Translate, newId: () => string): ToolNode {
  const children = group.buttons.map((button) => buttonNode(button, newId));
  const node = group.node;
  if (node === undefined) return { id: newId(), data: { name: cleanName(group.label) ?? '' }, children };
  const data = renamed(node.data, group.label, t);
  return data === node.data && isSame(children, node.children ?? []) ? node : { ...node, data, children };
}

/**
 * The tree after a change in a bar. `bars` are the groups the bars had, each window's by its pane: a change names them by
 * identity, and a move between two windows changes both. A reset is the caller's (`resetNode`).
 */
export function withBarChange(
  tree: ToolTree,
  bars: ReadonlyMap<string, readonly ToolBarGroup[]>,
  change: ButtonBarChange,
  t: Translate,
  newId: () => string = newToolId,
): ToolTree {
  return tree.map((window) => {
    const before = bars.get(window.id);
    if (before === undefined) return window;
    const after = applyButtonBarChange<ToolBarGroup>(before, change, (label) => ({ label, buttons: [] }));
    // The set's spare groups show in no bar, and stay behind the others.
    return after === before ? window : { ...window, children: [...after.map((group) => groupNode(group, t, newId)), ...(window.children ?? []).filter(isUnused)] };
  });
}

/** The tree with a window of the user's own at its end, with one empty group to put buttons in. */
export function withNewWindow(tree: ToolTree, name: string, groupName: string, newId: () => string = newToolId): { readonly tree: ToolTree; readonly pane: string } {
  const pane = newId();
  return { tree: [...tree, { id: pane, data: { name }, children: [{ id: newId(), data: { name: groupName }, children: [] }] }], pane };
}

/** A name that no window has yet: the one given, or the first of "My tools 2", "My tools 3", ... */
export function freeName(tree: ToolTree, name: string, t: Translate): string {
  const taken = new Set(tree.map((window) => toolName(window.data, t)));
  let free = name;
  for (let n = 2; taken.has(free); n++) free = `${name} ${n}`;
  return free;
}

export const withoutWindow = (tree: ToolTree, pane: string): ToolTree => tree.filter((window) => window.id !== pane);

export const withWindowName = (tree: ToolTree, pane: string, name: string, t: Translate): ToolTree =>
  tree.map((window) => {
    if (window.id !== pane) return window;
    const data = renamed(window.data, name, t);
    return data === window.data ? window : { ...window, data };
  });

/** How many windows of the user's own the tree has. */
export const ownWindows = (tree: ToolTree): number => tree.filter((window) => isOwn(window.id)).length;
