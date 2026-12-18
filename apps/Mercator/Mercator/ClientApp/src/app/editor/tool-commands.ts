import type { ButtonBarCommand } from '@mintplayer/ng-bootstrap/button-bar';
import { pcbUseOf } from '@mintplayer/mercator-core';
import { PCB_DESIGN_TOOLS, PCB_PART_TOOLS, PCB_PART_TOOL_IDS } from '@mintplayer/mercator-snap';
import { isPcbKind, STYLE_DRAWING_COMMANDS, type DrawingKind } from '../viewer/style-protocol';
import { READING_COMMAND_IDS, VIEWER_COMMANDS, type ViewerCommand } from '../viewer/viewer-commands';
import type { LayerSpace } from '../viewer/pcb/pcb-layers';
import { TOOL_ICONS } from './tool-icons';
import { isMode, modeDisabled, modePressed, type ToolState } from './tool-modes';
import type { Situation } from './tool-presets';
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
 * Why a command is of no use in this drawing, as a text's key; null for one that is:
 * - Hotspot and Snap point work in a style drawing (styles PRD D23);
 * - a symbol and a footprint have tools of their own, which no other drawing has (PCB PRD §5.4 L6);
 * - a design has its schematic's and its board's (PCB PRD §5.5 C2);
 * - the survey tools are of no use in a PCB drawing.
 */
export function wrongDrawing(command: ViewerCommand, styleDrawing: boolean, kind: DrawingKind): string | null {
  if (STYLE_DRAWING_COMMANDS.includes(command.id)) return styleDrawing ? null : 'app.toolInStyle';
  if (PCB_PART_TOOL_IDS.has(command.id)) return (kind === 'PcbSymbol' || kind === 'PcbFootprint') && PCB_PART_TOOLS[kind].includes(command.id) ? null : 'app.toolInPart';
  if (PCB_DESIGN_TOOLS.includes(command.id)) return kind === 'PcbDesign' ? null : 'app.toolInDesign';
  return isPcbKind(kind) && command.group === 'survey' ? 'app.toolNotInPcb' : null;
}

/** What the user works on, by the kind of drawing and the tab: a style drawing is worked on as any drawing. */
export const situationOf = (kind: DrawingKind, space: LayerSpace | undefined): Situation =>
  kind === 'PcbDesign' ? (space === 'sheet' ? 'sheet' : 'board') : isPcbKind(kind) ? 'part' : 'drawing';

/**
 * A design's tools that are of use on one of its tabs only, though the page opens none for them (`pcbSpace`): they run
 * anywhere, as their dialogs and checks need no tab (docs/mercator_command_ui_PRD.md D8).
 */
const ONE_TAB: ReadonlyMap<string, LayerSpace> = new Map<string, LayerSpace>([
  ...['pcbAnnotate', 'pcbErc'].map((id) => [id, 'sheet'] as const),
  ...['pcbBoardSetup', 'pcbStackup', 'pcbRules', 'pcbDrc', 'pcbPlaceBoard', 'pcbDiffPair', 'pcbLengthGroup', 'pcbLengths', 'pcbTeardrops'].map((id) => [id, 'board'] as const),
]);

/**
 * Whether a button shows here (D12). Left out are: what this version of the app does not know; what belongs to another
 * kind of drawing (`wrongDrawing`); Add and Remove, which stand for Shift and Ctrl, where the main pointer is not a finger
 * (lasso PRD D11); and in a design, the schematic's tools on the board and the board's on a sheet (command UI PRD D8). The
 * search still finds those, and the page goes to their tab.
 */
export function toolShown(command: string, styleDrawing: boolean, finger: boolean, kind: DrawingKind = 'Drawing', space: LayerSpace = 'drawing'): boolean {
  const tool = TOOLS.get(command);
  if (tool === undefined || (!finger && tool.touchOnly === true) || wrongDrawing(tool, styleDrawing, kind) !== null) return false;
  const tab = tool.pcbSpace ?? ONE_TAB.get(command);
  return space === 'drawing' || tab === undefined || tab === space;
}
