import type { ButtonBarCommand } from '@mintplayer/ng-bootstrap/button-bar';
import { pcbUseOf } from '@mintplayer/mercator-core';
import { PCB_DESIGN_TOOLS, PCB_PART_TOOLS, PCB_PART_TOOL_IDS } from '@mintplayer/mercator-snap';
import { isPcbKind, STYLE_DRAWING_COMMANDS, type DrawingKind } from '../viewer/style-protocol';
import { READING_COMMAND_IDS, VIEWER_COMMANDS, type ViewerCommand } from '../viewer/viewer-commands';
import { TOOL_ICONS } from './tool-icons';
import { isMode, modeDisabled, modePressed, type ToolState } from './tool-modes';
import type { Translate } from './tool-tree';

/** The commands a window can show: those with an icon (docs/mercator_tool_customization_PRD.md D10). */
const TOOLS: ReadonlyMap<string, ViewerCommand> = new Map(VIEWER_COMMANDS.filter((command) => TOOL_ICONS[command.id] !== undefined).map((command) => [command.id, command]));

/** Whether a command needs the lease (§5.36), as `runCommand` decides: a drafting command, or one of the edit group. */
const needsEditing = (command: ViewerCommand): boolean => (command.run !== undefined || command.group === 'edit') && !READING_COMMAND_IDS.has(command.id);

/**
 * A tool that edits waits for the lease (§5.36); every tool waits for the drawing; a PCB drawing greys out the commands
 * it refuses (PCB PRD F7).
 */
const enabled = (command: ViewerCommand, state: ToolState | undefined): boolean =>
  state !== undefined &&
  state.ready &&
  (state.editing || !needsEditing(command)) &&
  !modeDisabled(command.id, state) &&
  !(state.pcb === true && pcbUseOf(command) === 'refuse');

/** A tool's name with what can be typed for it: "Line (L)". */
const withAliases = (text: string, { aliases }: ViewerCommand): string => (aliases.length > 0 ? `${text} (${aliases.join(', ')})` : text);

/**
 * The tools as the bars show them, and the list "Add a tool" offers: named, with the running one and the modes that are
 * on pressed (lasso PRD D12). A mode is a toggle, on or off. A tool that only runs is not: it shows pressed while it runs,
 * and from "More" it closes that menu, as a button does.
 */
export function toolCommands(state: ToolState | undefined, t: Translate): readonly ButtonBarCommand[] {
  return [...TOOLS.values()].map((command) => {
    const pressed = state !== undefined && modePressed(command.id, state);
    return {
      id: command.id,
      label: withAliases(t(command.name), command),
      title: withAliases(t(`${command.name}Title`), command),
      icon: `tool-${command.id}`,
      category: t(`app.shortcutsGroup${command.group.charAt(0).toUpperCase()}${command.group.slice(1)}`),
      pressed: pressed || isMode(command.id) ? pressed : null,
      disabled: !enabled(command, state),
    };
  });
}

/**
 * Whether a button shows here (D12). Left out are: what this version of the app does not know; Hotspot and Snap point
 * outside a style drawing (styles PRD D23); and Add and Remove, which stand for Shift and Ctrl, where the main pointer is
 * not a finger (lasso PRD D11).
 */
export function toolShown(command: string, styleDrawing: boolean, finger: boolean, kind: DrawingKind = 'Drawing'): boolean {
  const tool = TOOLS.get(command);
  if (tool === undefined || !(styleDrawing || !STYLE_DRAWING_COMMANDS.includes(command)) || !(finger || tool.touchOnly !== true)) return false;
  // PCB PRD §5.4 L6: a symbol and a footprint have their own tools, which no other drawing shows; the survey tools are of no use in them.
  if (PCB_PART_TOOL_IDS.has(command)) return (kind === 'PcbSymbol' || kind === 'PcbFootprint') && PCB_PART_TOOLS[kind].includes(command);
  // PCB PRD §5.5 C2: a design's schematic tools, which no other drawing shows.
  if (PCB_DESIGN_TOOLS.includes(command)) return kind === 'PcbDesign';
  return !(isPcbKind(kind) && tool.group === 'survey');
}
