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

/** A window's icon (D21): its set's, or its first button's. */
export function toolIcon(window: ToolNode): string {
  const first = window.children?.flatMap((group) => group.children ?? []).find((button) => button.data.command !== undefined);
  return window.data.icon ?? (first === undefined ? 'window-stack' : `tool-${first.data.command}`);
}

/** A button as the bar draws it; `node` is missing on the one the bar just added. */
export interface ToolBarButton extends ButtonBarButton {
  readonly node?: ToolNode;
}

/** A group as the bar draws it; `node` is missing on the one the bar just added. */
export interface ToolBarGroup extends ButtonBarGroup {
  readonly node?: ToolNode;
  readonly buttons: readonly ToolBarButton[];
}

/** A window's groups for its bar. `shown` leaves buttons out (D12); while customizing the bar gets them all. */
export function barGroups(window: ToolNode, t: Translate, shown: (command: string) => boolean = () => true): readonly ToolBarGroup[] {
  return (window.children ?? []).map((node) => ({
    node,
    label: toolName(node.data, t),
    buttons: (node.children ?? []).flatMap((button) => {
      const command = button.data.command;
      return command !== undefined && shown(command) ? [{ node: button, command }] : [];
    }),
  }));
}

/**
 * The tree as a drawing shows it: each group keeps the buttons `shown` leaves. The dock lays the windows out by it, so a bar's height
 * is the one on the screen: a plain drawing never shows a PCB design's groups (PCB PRD §5.6), and a design never shows a part's.
 */
export function shownTree(tree: readonly ToolNode[], shown: (command: string) => boolean): ToolNode[] {
  const keep = (node: ToolNode): boolean => node.data.command === undefined || shown(node.data.command);
  return tree.map((window) =>
    window.children === undefined
      ? window
      : {
          ...window,
          children: window.children.filter(keep).map((group) => (group.children === undefined ? group : { ...group, children: group.children.filter(keep) })),
        },
  );
}

const isSame = <T>(a: readonly T[], b: readonly T[]): boolean => a.length === b.length && a.every((item, index) => item === b[index]);

function groupNode(group: ToolBarGroup, t: Translate, newId: () => string): ToolNode {
  const children = group.buttons.map((button) => button.node ?? { id: newId(), data: { command: button.command } });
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
    return after === before ? window : { ...window, children: after.map((group) => groupNode(group, t, newId)) };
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
