import type { CommandRun } from './command-session';
import type { NewBoard } from './pcb-board-plans';
import type { BoardsChange, LibraryFootprint, PcbSimulationOp, TakenLayout } from './pcb-place';

// The commands of a design with several boards (docs/mercator_multi_board_PRD.md D2, D8, D42, D43, D44): a board, or another way to build the
// design; parts to another board; a layout taken over; the symbol that says where a signal may lead to another board. What only the worker
// can read is in their forms, which the page fills.

/** The forms, as the page names them. */
export const PCB_SEND_DIALOG = 'pcbSend';
export const PCB_BOARD_DIALOG = 'pcbBoardForm';
export const PCB_TAKE_LAYOUT_DIALOG = 'pcbTakeLayout';
export const PCB_FOOTPRINT_DIALOG = 'pcbFootprint';
export const PCB_SIMULATION_DIALOG = 'pcbSimulation';

/** What SENDTOBOARD's form is about: the selected gates or footprints by handle, or parts by id (the tray's). */
export interface SendRequest {
  readonly handles: readonly string[];
  readonly parts?: readonly number[];
}

/** What it answers: the parts that go, where to, and whether nets have to be cut for it. */
export interface SendAnswer {
  readonly parts: readonly number[];
  readonly board: number | NewBoard;
  readonly cut: boolean;
}

/** What the form of a board or an implementation is about: a new one, or the name and colour of one that is there. */
export type BoardFormRequest =
  | { readonly form: 'newBoard' }
  | { readonly form: 'board'; readonly board: number }
  | { readonly form: 'newImplementation' }
  | { readonly form: 'implementation'; readonly implementation: number };

/** What TAKELAYOUT's form answers: the board whose layout it is, and what comes along. */
export type TakeLayoutAnswer = TakenLayout & { readonly from: number };

/** What CHOOSEFOOTPRINT's form answers. */
export interface FootprintAnswer {
  readonly parts: readonly number[];
  readonly footprint: string;
  /** The footprint itself, when it comes from the library and not from the design. */
  readonly library?: LibraryFootprint;
}

/** What SIMULATIONMODEL's form answers. */
export type SimulationAnswer = Omit<PcbSimulationOp, 'op'>;

/** SENDTOBOARD (D8): the selected parts, or `parts`, with what belongs to them, to another board. */
export const sendToBoardCommand =
  (parts?: readonly number[]): CommandRun =>
  async (io) => {
    const handles = parts === undefined ? (await io.select({ prompt: 'pcbSendSelect' })).map(({ handle }) => handle) : [];
    if (parts === undefined && handles.length === 0) return;
    const data: SendRequest = { handles, ...(parts === undefined ? {} : { parts }) };
    const answer = await io.dialog<SendAnswer>({ prompt: 'pcbSend', dialog: PCB_SEND_DIALOG, data });
    if (answer !== null) io.modify('pcbSend', [], { kind: 'pcb', op: { op: 'send', parts: answer.parts, board: answer.board, cut: answer.cut } });
  };

/** BOARDSYMBOL (D44): the selected wires get a board connection symbol, one signal for each wire. */
export const boardSymbolRun: CommandRun = async (io) => {
  const wires = await io.select({ prompt: 'pcbBoardSymbol' });
  if (wires.length > 0) io.modify('pcbBoardSymbol', wires, { kind: 'pcb', op: { op: 'boardSymbol' } });
};

/** COMPLETESYMBOL (D44): the wires that still lead round a symbol get one too. The one shape that was selected, as from its menu, is not asked for again. */
export const completeSymbolRun: CommandRun = async (io) => {
  const [symbol] = await io.select({ prompt: 'pcbCompleteSymbol', single: io.selected?.().length !== 1 });
  if (symbol !== undefined) io.modify('pcbCompleteSymbol', [symbol], { kind: 'pcb', op: { op: 'completeSymbol', handle: symbol.handle } });
};

/** NEWBOARD, IMPLEMENTATION (D2, D42), and the name of one that is there. */
export const boardFormCommand =
  (about: BoardFormRequest): CommandRun =>
  async (io) => {
    const name = about.form === 'newBoard' ? 'pcbNewBoard' : about.form === 'newImplementation' ? 'pcbNewImplementation' : 'pcbBoardForm';
    const changes = await io.dialog<readonly BoardsChange[]>({ prompt: name, dialog: PCB_BOARD_DIALOG, data: about });
    for (const change of changes ?? []) io.modify(name, [], { kind: 'pcb', op: { op: 'boards', change } });
  };

/** TAKELAYOUT (D43): the board in view gets the places its parts have on a board of another implementation. */
export const takeLayoutRun: CommandRun = async (io) => {
  const answer = await io.dialog<TakeLayoutAnswer>({ prompt: 'pcbTakeLayout', dialog: PCB_TAKE_LAYOUT_DIALOG });
  if (answer !== null) io.modify('pcbTakeLayout', [], { kind: 'pcb', op: { op: 'boards', change: { do: 'takeLayout', ...answer } } });
};

/** CHOOSEFOOTPRINT (D42): another footprint for the selected parts, in this implementation: one of their component, or one of the library. */
export const footprintRun: CommandRun = async (io) => {
  const handles = (await io.select({ prompt: 'pcbFootprintSelect' })).map(({ handle }) => handle);
  if (handles.length === 0) return;
  const answer = await io.dialog<FootprintAnswer>({ prompt: 'pcbFootprint', dialog: PCB_FOOTPRINT_DIALOG, data: { handles } satisfies SendRequest });
  if (answer !== null) io.modify('pcbFootprint', [], { kind: 'pcb', op: { op: 'boards', change: { do: 'footprint', ...answer } } });
};

/** SIMULATIONMODEL (simulation PRD D16): what the selected parts are in a simulation. */
export const simulationRun: CommandRun = async (io) => {
  const handles = (await io.select({ prompt: 'pcbSimulationSelect' })).map(({ handle }) => handle);
  if (handles.length === 0) return;
  const answer = await io.dialog<SimulationAnswer>({ prompt: 'pcbSimulation', dialog: PCB_SIMULATION_DIALOG, data: { handles } satisfies SendRequest });
  if (answer !== null) io.modify('pcbSimulation', [], { kind: 'pcb', op: { op: 'simulation', ...answer } });
};
