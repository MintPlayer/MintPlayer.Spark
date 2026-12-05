import type { CommandInfo } from '@mintplayer/mercator-core';
import {
  DRAFTING_COMMANDS,
  MODIFY_COMMANDS,
  NODE_COMMANDS,
  ORGANISE_COMMANDS,
  SELECTION_COMMANDS,
  type CommandRun,
} from '@mintplayer/mercator-snap';

// The viewer's command catalogue, apart from the viewer so that the shortcuts page and the keymap service
// (docs/mercator_shortcuts_PRD.md §4.7) can list the commands without loading the viewer.

/**
 * A command of the viewer's registry (D30, §5.34): its name's translation key, and either a drafting command's run or
 * one of the page's own actions.
 */
export interface ViewerCommand extends CommandInfo {
  readonly name: string;
  readonly run?: CommandRun;
}

/**
 * The libraries' keys as translation keys (§5.35): a command's name is `app.cmd<Id>`, a prompt `app.prompt<Key>`, an
 * option `app.option<Key>`, a command's message `app.message<Key>`.
 */
export const keyOf = (prefix: string, key: string): string => `app.${prefix}${key.charAt(0).toUpperCase()}${key.slice(1)}`;

/**
 * The registry: the drafting and modify commands, then the page's own, which the command line, the palette and the tool
 * windows (§5.50) reach too.
 */
export const VIEWER_COMMANDS: readonly ViewerCommand[] = [
  ...DRAFTING_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  ...MODIFY_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  ...SELECTION_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  ...ORGANISE_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  ...NODE_COMMANDS.map((command) => ({ ...command, name: keyOf('cmd', command.id) })),
  { id: 'properties', group: 'view', aliases: ['PR'], name: 'app.properties' },
  { id: 'undo', group: 'edit', aliases: ['U'], name: 'app.cmdUndo' },
  { id: 'redo', group: 'edit', aliases: [], name: 'app.cmdRedo' },
  { id: 'zoomExtents', group: 'view', aliases: ['ZE'], name: 'app.zoomExtents' },
  { id: 'zoomWindow', group: 'view', aliases: [], name: 'app.zoomWindow' },
  { id: 'zoomIn', group: 'view', aliases: [], name: 'app.zoomIn' },
  { id: 'zoomOut', group: 'view', aliases: [], name: 'app.zoomOut' },
  { id: 'layers', group: 'view', aliases: ['LA'], name: 'app.layers' },
  { id: 'measureDistance', group: 'measure', aliases: ['DI', 'DIST'], name: 'app.measureDistance' },
  { id: 'measureArea', group: 'measure', aliases: ['AA', 'AREA'], name: 'app.measureArea' },
  { id: 'measureAngle', group: 'measure', aliases: [], name: 'app.measureAngle' },
  { id: 'measurePoint', group: 'measure', aliases: ['ID'], name: 'app.measurePoint' },
];
