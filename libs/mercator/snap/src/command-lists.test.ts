import { CommandRegistry } from '@mintplayer/mercator-core';
import { describe, expect, it } from 'vitest';
import { BLOCK_COMMANDS } from './block-commands';
import { DRAFTING_COMMANDS } from './drafting-commands';
import { MODIFY_COMMANDS } from './modify-commands';
import { NODE_COMMANDS } from './node-commands';
import { ORGANISE_COMMANDS } from './organise-commands';
import { PARCEL_COMMANDS } from './parcel-commands';
import { POINT_COMMANDS } from './point-commands';
import { SELECTION_COMMANDS } from './selection-commands';
import { SURVEY_COMMANDS } from './survey-commands';
import { TEXT_STYLE_COMMANDS } from './text-style-commands';

// The lists the viewer registers together (D30). Milestones add to them apart, so an alias that is another command's
// name only shows when they meet: the registry throws and no viewer opens.
const lists = [DRAFTING_COMMANDS, MODIFY_COMMANDS, SELECTION_COMMANDS, ORGANISE_COMMANDS, NODE_COMMANDS, POINT_COMMANDS, SURVEY_COMMANDS, PARCEL_COMMANDS, BLOCK_COMMANDS, TEXT_STYLE_COMMANDS];

describe("the viewer's command lists together", () => {
  it('give every name to one command', () => {
    expect(() => new CommandRegistry(lists.flat())).not.toThrow();
  });
});
