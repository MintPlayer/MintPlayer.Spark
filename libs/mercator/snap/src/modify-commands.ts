import type { CommandInfo } from '@mintplayer/mercator-core';
import type { CommandIo, CommandRun } from './command-session';

// The modify tools (docs/mercator_PRD.md §5.37): each takes the selection made before it, or asks for one, and changes
// the entities as one undoable step, as AutoCAD's prompts go.

/** A modify command in the registry: its id, group and aliases, and what it runs. */
export interface ModifyCommand extends CommandInfo {
  readonly run: CommandRun;
}

/** ERASE: the selection goes. */
async function erase(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length > 0) io.modify('erase', entities, { kind: 'erase' });
}

/** The modify commands, in the Modify menu's order, with AutoCAD's aliases. */
export const MODIFY_COMMANDS: readonly ModifyCommand[] = [{ id: 'erase', group: 'modify', aliases: ['E'], run: erase }];
