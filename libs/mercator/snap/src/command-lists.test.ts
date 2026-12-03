import { CommandRegistry } from '@mintplayer/mercator-core';
import { describe, expect, it } from 'vitest';
import { DRAFTING_COMMANDS } from './drafting-commands';
import { MODIFY_COMMANDS } from './modify-commands';
import { NODE_COMMANDS } from './node-commands';
import { ORGANISE_COMMANDS } from './organise-commands';
import { SELECTION_COMMANDS } from './selection-commands';

// The lists the viewer registers together (D30). Milestones add to them apart, so one name given twice (an alias that
// is another command's, or its own id again) only shows when they meet: the registry throws and no viewer opens.
const lists = { DRAFTING_COMMANDS, MODIFY_COMMANDS, SELECTION_COMMANDS, ORGANISE_COMMANDS, NODE_COMMANDS };

describe("the viewer's command lists together", () => {
  it('give every name once', () => {
    expect(() => new CommandRegistry(Object.values(lists).flat())).not.toThrow();
  });

  it('give no alias that is the command id again', () => {
    const repeated = Object.values(lists)
      .flat()
      .filter((command) => command.aliases.some((alias) => alias.toUpperCase() === command.id.toUpperCase()))
      .map((command) => command.id);
    expect(repeated).toEqual([]);
  });
});
