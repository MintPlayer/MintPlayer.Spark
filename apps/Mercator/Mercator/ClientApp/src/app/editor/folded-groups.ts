import type { Situation, ToolNode } from './tool-presets';
import { isRecord } from './tool-windows';

/*
 * Which groups of tools the user folded under their names (docs/mercator_command_ui_PRD.md D10, D62), per situation: a set says where a
 * group starts folded, and the browser keeps what the user changed of that. Not the account: how much room there is, is the screen's.
 */

export type FoldedGroups = Readonly<Partial<Record<Situation, Readonly<Record<string, boolean>>>>>;

const SITUATIONS: readonly Situation[] = ['drawing', 'sheet', 'board', 'part'];

/** What the browser kept, whatever is in it: anything off is left out. */
export function foldedGroupsOf(kept: unknown): FoldedGroups {
  if (!isRecord(kept)) return {};
  return Object.fromEntries(
    SITUATIONS.flatMap((situation) => {
      const groups = kept[situation];
      return isRecord(groups) ? [[situation, Object.fromEntries(Object.entries(groups).filter(([, folded]) => typeof folded === 'boolean'))]] : [];
    }),
  );
}

const startsFolded = (group: ToolNode, situation: Situation): boolean => group.data.folded?.includes(situation) === true;

/** Whether a group is folded here, or undefined for one that shows no name. */
export const isFolded = (kept: FoldedGroups, situation: Situation, group: ToolNode): boolean | undefined =>
  group.data.plain === true ? undefined : (kept[situation]?.[group.id] ?? startsFolded(group, situation));

/** With a group folded or open. One that is as its set has it leaves no trace, so it keeps following the set. */
export function withFold(kept: FoldedGroups, situation: Situation, group: ToolNode, folded: boolean): FoldedGroups {
  const { [group.id]: _, ...others } = kept[situation] ?? {};
  return { ...kept, [situation]: folded === startsFolded(group, situation) ? others : { ...others, [group.id]: folded } };
}
