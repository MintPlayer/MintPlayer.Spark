import { PcbParameter } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import type { CommandIo, CommandRun } from './command-session';
import {
  boardFormCommand,
  boardSymbolRun,
  completeSymbolRun,
  footprintRun,
  simulationRun,
  PCB_BOARD_DIALOG,
  PCB_FOOTPRINT_DIALOG,
  PCB_SIMULATION_DIALOG,
  PCB_SEND_DIALOG,
  PCB_TAKE_LAYOUT_DIALOG,
  sendToBoardCommand,
  takeLayoutRun,
} from './pcb-boards-commands';
import type { PcbChange } from './pcb-place';
import { PCB_PANEL_DIALOG, panelRun } from './pcb-panel';
import { isCrystal, PCB_SPLIT_DIALOG, suggestSplitRun } from './pcb-split';

// The commands of a design with several boards (docs/mercator_multi_board_PRD.md D2, D8, D42, D43, D44): what each asks, and what it changes.

/** Runs a command whose user picks these shapes and gives this answer to its form. */
async function run(command: CommandRun, picks: readonly string[], answer: unknown = null, selected: readonly string[] = []) {
  const forms: [string, unknown][] = [];
  const changes: unknown[] = [];
  const asked: unknown[] = [];
  const io = new Proxy({} as CommandIo, {
    get: (_target, key) => {
      if (key === 'then') return undefined;
      if (key === 'selected') return () => selected.map((handle) => ({ handle, cell: null }));
      if (key === 'select')
        return async (request: unknown) => {
          asked.push(request);
          return picks.map((handle) => ({ handle, cell: null }));
        };
      if (key === 'dialog')
        return async (request: { dialog: string; data?: unknown }) => {
          forms.push([request.dialog, request.data]);
          return answer;
        };
      if (key === 'modify') return (name: string, entities: readonly { handle: string }[], change: PcbChange) => changes.push([name, entities.map(({ handle }) => handle), change.op]);
      throw new Error(`asked ${String(key)}`);
    },
  });
  await command(io);
  return { forms, changes, asked };
}

describe('SENDTOBOARD', () => {
  it('asks for the parts and the board, and sends them', async () => {
    const { forms, changes } = await run(sendToBoardCommand(), ['A1', 'A2'], { parts: [3, 4], board: 20, cut: true });
    expect(forms).toEqual([[PCB_SEND_DIALOG, { handles: ['A1', 'A2'] }]]);
    expect(changes).toEqual([['pcbSend', [], { op: 'send', parts: [3, 4], board: 20, cut: true }]]);
  });

  it('is about the tray’s parts without asking for them, and does nothing with none or without an answer', async () => {
    expect((await run(sendToBoardCommand([7]), [], { parts: [7], board: 20, cut: false })).forms).toEqual([[PCB_SEND_DIALOG, { handles: [], parts: [7] }]]);
    expect(await run(sendToBoardCommand(), [])).toMatchObject({ forms: [], changes: [] });
    expect((await run(sendToBoardCommand(), ['A1'])).changes).toEqual([]);
  });
});

describe('the board connection symbols', () => {
  it('go on the wires that are picked', async () => {
    expect((await run(boardSymbolRun, ['W1', 'W2'])).changes).toEqual([['pcbBoardSymbol', ['W1', 'W2'], { op: 'boardSymbol' }]]);
    expect((await run(boardSymbolRun, [])).changes).toEqual([]);
  });

  it('are completed one at a time: the one that was selected, or the one that is picked', async () => {
    const { asked, changes } = await run(completeSymbolRun, ['S1'], null, ['S1']);
    expect(asked).toEqual([{ prompt: 'pcbCompleteSymbol', single: false }]);
    expect(changes).toEqual([['pcbCompleteSymbol', ['S1'], { op: 'completeSymbol', handle: 'S1' }]]);
    expect((await run(completeSymbolRun, [])).asked).toEqual([{ prompt: 'pcbCompleteSymbol', single: true }]);
  });
});

describe('the form of a board or an implementation', () => {
  it('is one step for each change it answers', async () => {
    const answer = [{ do: 'rename', board: 20, name: 'Front' }, { do: 'color', board: 20, color: '#ff0000' }];
    const { forms, changes } = await run(boardFormCommand({ form: 'board', board: 20 }), [], answer);
    expect(forms).toEqual([[PCB_BOARD_DIALOG, { form: 'board', board: 20 }]]);
    expect(changes).toEqual(answer.map((change) => ['pcbBoardForm', [], { op: 'boards', change }]));
  });

  it('is named after what it makes, and closed without a change does nothing', async () => {
    const made = (form: 'newBoard' | 'newImplementation') => run(boardFormCommand({ form }), [], [{ do: 'x' }]).then(({ changes }) => (changes[0] as unknown[])[0]);
    expect([await made('newBoard'), await made('newImplementation')]).toEqual(['pcbNewBoard', 'pcbNewImplementation']);
    expect((await run(boardFormCommand({ form: 'newBoard' }), [])).changes).toEqual([]);
  });
});

describe('PCBPANEL', () => {
  it('keeps what its form answers, and nothing when that is closed', async () => {
    const panel = { width: 0, height: 0, parting: 'lines' as const, gap: 2, rail: 0, places: [{ board: 2, x: 0, y: 0, turns: 0 }] };
    const { forms, changes } = await run(panelRun, [], panel);
    expect([forms, changes]).toEqual([[[PCB_PANEL_DIALOG, undefined]], [['pcbPanel', [], { op: 'boards', change: { do: 'panel', panel } }]]]);
    expect((await run(panelRun, [])).changes).toEqual([]);
  });
});

describe('SUGGESTSPLIT', () => {
  it('makes what its form answers, and nothing when that is closed', async () => {
    const answer = { name: 'Proposal', kept: ['CLK'], boards: [{ name: 'Main', width: 40, height: 30, parts: [3] }] };
    const { forms, changes } = await run(suggestSplitRun, [], answer);
    expect([forms, changes]).toEqual([[[PCB_SPLIT_DIALOG, undefined]], [['pcbSplit', [], { op: 'boards', change: { do: 'split', ...answer } }]]]);
    expect((await run(suggestSplitRun, [])).changes).toEqual([]);
  });

  it('knows a crystal by its letter or by what it is called, and a connector X1 for none', () => {
    const named = (name: string, ...values: string[]) => ({ name, description: '', parameters: values.map((value) => Object.assign(new PcbParameter(), { name: 'Value', value })) });
    expect([isCrystal('Y1', undefined), isCrystal('X1', undefined), isCrystal('X1', named('Screw_Terminal'))]).toEqual([true, false, false]);
    expect([isCrystal('X2', named('Crystal_GND24')), isCrystal('X2', named('HC49', '16 MHz')), isCrystal('U3', named('Resonator')), isCrystal('U1', named('ATmega328P', '16 MHz'))]).toEqual([true, true, true, false]);
  });
});

describe('a layout and a footprint', () => {
  it('are taken as their forms answer', async () => {
    const taken = { from: 30, copper: true, outline: false, rules: false };
    const layout = await run(takeLayoutRun, [], taken);
    expect([layout.forms, layout.changes]).toEqual([[[PCB_TAKE_LAYOUT_DIALOG, undefined]], [['pcbTakeLayout', [], { op: 'boards', change: { do: 'takeLayout', ...taken } }]]]);
    const chosen = { parts: [3], footprint: 'R_Axial' };
    const footprint = await run(footprintRun, ['A1'], chosen);
    expect([footprint.forms, footprint.changes]).toEqual([[[PCB_FOOTPRINT_DIALOG, { handles: ['A1'] }]], [['pcbFootprint', [], { op: 'boards', change: { do: 'footprint', ...chosen } }]]]);
    expect((await run(footprintRun, [])).forms).toEqual([]);
    const model = { parts: [3], all: true, model: null };
    const simulation = await run(simulationRun, ['A1'], model);
    expect([simulation.forms, simulation.changes]).toEqual([[[PCB_SIMULATION_DIALOG, { handles: ['A1'] }]], [['pcbSimulation', [], { op: 'simulation', ...model }]]]);
    expect([(await run(simulationRun, [])).forms, (await run(simulationRun, ['A1'])).changes]).toEqual([[], []]);
    expect((await run(takeLayoutRun, [])).changes).toEqual([]);
  });
});
