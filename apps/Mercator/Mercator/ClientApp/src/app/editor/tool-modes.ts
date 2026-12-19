/** The pointer's tools (docs/mercator_lasso_select_PRD.md D10). */
export type PointerTool = 'select' | 'lasso' | 'pan';

/** What a tool window shows of the viewer (`DrawingViewerComponent.toolState`). */
export interface ToolState {
  readonly ready: boolean;
  readonly editing: boolean;
  /** The drafting or measuring tool that runs, or the zoom window, by its command's id. */
  readonly active: string | null;
  /** The armed pointer tool, apart from `active` (D12, §5.53); null while another tool runs. */
  readonly pointer: PointerTool | null;
  /** Whether groups select whole. */
  readonly groups: boolean;
  /** The touch toggle that is on. */
  readonly touchSelect: 'add' | 'remove' | null;
  /** Styles PRD D30: the Navigate size toggle's state; absent before the viewer has one. */
  readonly sizeMode?: string;
  /** Whether the drawing is a PCB design, symbol or footprint, which refuses some commands (PCB PRD F7). */
  readonly pcb?: boolean;
  /** Whether the board in view is seen from below (docs/mercator_pcb_quality_PRD.md Q-D24). */
  readonly below?: boolean;
}

/** The tools that only a selecting pointer tool (Select or Lasso) makes sense with (D2). */
const SELECTING_MODES: ReadonlySet<string> = new Set(['toggleGroups', 'selectAdd', 'selectRemove']);
/** The tools that need a tab that edits (D10). */
const EDITING_POINTERS: ReadonlySet<string> = new Set(['select', 'lasso']);

/** Whether a tool is a mode, on or off, rather than something that runs. */
export const isMode = (id: string): boolean => id === 'pan' || id === 'cycleSize' || id === 'pcbBelow' || EDITING_POINTERS.has(id) || SELECTING_MODES.has(id);

/** Whether a tool shows pressed: the running tool, the armed pointer tool, or a mode that is on (D12). */
export function modePressed(id: string, state: ToolState): boolean {
  switch (id) {
    case 'select':
    case 'lasso':
    case 'pan':
      return state.pointer === id;
    case 'toggleGroups':
      return state.groups;
    case 'selectAdd':
      return state.touchSelect === 'add';
    case 'selectRemove':
      return state.touchSelect === 'remove';
    // Styles PRD D30: pressed once the toggle is not "as each item says".
    case 'cycleSize':
      return state.sizeMode !== undefined && state.sizeMode !== 'item';
    case 'pcbBelow':
      return state.below === true;
    default:
      return state.active === id;
  }
}

/** Whether a pointer tool or a selecting mode is off for now (D10, D2); for other tools, see `tool-commands.ts`. */
export function modeDisabled(id: string, state: ToolState): boolean {
  if (EDITING_POINTERS.has(id) || SELECTING_MODES.has(id)) {
    if (!state.editing) return true;
  }
  return SELECTING_MODES.has(id) && state.pointer !== 'select' && state.pointer !== 'lasso';
}
