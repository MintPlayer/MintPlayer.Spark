import { signal } from '@angular/core';
import { PcbRules } from '@mintplayer/mercator-cad';
import type { Panel } from '@mintplayer/mercator-pcb';
import type { LayoutTab } from '@mintplayer/mercator-render';
import { makerOf, PCB_BOARD_DIALOG, PCB_FOOTPRINT_DIALOG, PCB_PANEL_DIALOG, PCB_SEND_DIALOG, PCB_SIMULATION_DIALOG, PCB_SPLIT_DIALOG, PCB_TAKE_LAYOUT_DIALOG, sizesOf } from '@mintplayer/mercator-snap';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AnnotationHost } from '../annotate/annotation-host';
import type { PcbBoardRow, PcbBoardState, PcbPartPlace } from '../annotate/annotation.protocol';
import { boardRef, implementationRef } from './board-refs';
import { BOARD_COLORS, DesignBoards } from './design-boards';
import { designMenu, PcbBoardsPage, type SplitQuestion } from './pcb-boards-page';

// The rows, the marks on the sheets, and what the forms open with (docs/mercator_multi_board_PRD.md D2, D7, D8, D42, D43).

const TEXTS: Record<string, string> = {
  'app.pcbBoardNumber': 'Board {n}',
  'app.pcbImplementationNumber': 'Implementation {n}',
  'app.pcbLayoutTab': 'PCB layout',
  'app.pcbOnNoBoard': 'on no board',
  'app.pcbNoBoardYet': 'no board yet',
  'app.pcbNetMore': '+{n}',
};
const row = (id: number, owner: string, over: Partial<PcbBoardRow> = {}): PcbBoardRow => ({
  id, owner, name: '', layout: '', color: '', layers: ['Top', 'Bottom'], copperBottom: false, count: 1, maker: makerOf(new PcbRules()), sizes: sizesOf(new PcbRules()), frozen: false, pending: 0, parts: 0, waiting: 0, makerFrom: 'above', pinned: '', unplated: 0, ...over,
});
const place = (part: number, board: number | null, box: PcbPartPlace['box'], owner = 'S'): PcbPartPlace => ({ part, designator: `R${part}`, board, owner, box });
const tab = (owner: string, board: LayoutTab['board']): LayoutTab => ({ name: owner, owner, model: board !== null, board });

const STATE: PcbBoardState = {
  board: 2,
  boards: [row(2, 'M', { parts: 3, layers: ['1', '2', '3', '4'] }), row(5, 'D', { name: 'Display', waiting: 1, frozen: true, pending: 2, color: '#123456' }), row(8, 'P')],
  implementations: [
    { id: 1, name: '', boards: [2, 5], sheets: [{ sheet: 'Screen', board: 5 }], panel: null, maker: '', makerName: '' },
    { id: 7, name: 'Product', boards: [8], sheets: [], panel: null, maker: '', makerName: '' },
  ],
  frozen: false,
  pending: 0,
  unplaced: [],
  places: [place(1, 2, [0, 0, 10, 10]), place(2, 2, [20, 0, 24, 4]), place(3, 5, [2, 2, 4, 4]), place(4, -1, [40, 0, 44, 4]), place(5, null, [50, 0, 54, 4])],
  wiring: { connections: [], stacks: [], waiting: [], apart: [], nets: [] },
  grid: 1.27,
  gridUnit: 'mm',
  displayUnit: 'mm',
};

describe('PcbBoardsPage', () => {
  let state: ReturnType<typeof signal<PcbBoardState | null>>;
  let sheet: ReturnType<typeof signal<string | null>>;
  let activeOwner: ReturnType<typeof signal<string | null>>;
  let editing: boolean;
  let said: unknown[][];
  let answers: unknown[];
  let changes: unknown[][];
  let shown: string[];
  let asked: unknown[];
  let found: unknown;
  let page: PcbBoardsPage;

  beforeEach(() => {
    state = signal<PcbBoardState | null>(STATE);
    sheet = signal<string | null>(null);
    activeOwner = signal<string | null>('M');
    editing = true;
    [said, answers, changes, shown, asked] = [[], [], [], [], []];
    found = null;
    const text = (key: string): string => TEXTS[key] ?? key;
    const layouts = signal([tab('M', { id: 2, implementation: 1, name: '' }), tab('D', { id: 5, implementation: 1, name: 'Display' }), tab('P', { id: 8, implementation: 7, name: '' }), tab('S', null)]);
    page = new PcbBoardsPage({
      annotation: { ask: async (request: { ask: unknown }) => (asked.push(request.ask), { answer: found }) } as unknown as AnnotationHost,
      boards: new DesignBoards({ layouts, activeOwner, text }),
      state,
      sheet,
      text,
      say: (...line) => said.push(line),
      answer: (value) => answers.push(value),
      editing: () => editing,
      modify: (name, _entities, change) => changes.push([name, (change as { op: unknown }).op]),
      light: () => undefined,
      lightNet: () => undefined,
      show: (owner) => shown.push(owner),
    });
  });
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

  it('lists the boards of the implementation in view, with their names, colours and what waits', () => {
    expect(page.rows()).toEqual([
      { id: 2, owner: 'M', implementation: 1, name: 'Board 1', color: BOARD_COLORS[0], copper: 4, copperBottom: false, count: 1, parts: 3, waiting: 0, frozen: false, pending: 0, active: true },
      { id: 5, owner: 'D', implementation: 1, name: 'Display', color: '#123456', copper: 2, copperBottom: false, count: 1, parts: 0, waiting: 1, frozen: true, pending: 2, active: false },
    ]);
    expect(page.implementations()).toEqual([{ id: 1, name: 'Implementation 1', active: true }, { id: 7, name: 'Product', active: false }]);
    expect(page.implementationInView()).toBe('Implementation 1');
    expect(page.others()).toEqual([{ id: 8, name: 'Product: PCB layout' }]);
    page.showImplementation(7);
    expect(shown).toEqual(['P']);
    // Before the worker said anything, the tabs are enough.
    state.set(null);
    expect(page.rows().map(({ name, copper }) => [name, copper])).toEqual([['Board 1', 2], ['Display', 2]]);
    expect(page.implementationInView()).toBeNull();
  });

  it('says which board a sheet’s parts go to, only where there is a choice', () => {
    expect(page.sheet()).toBeNull();
    sheet.set('SCREEN');
    expect(page.sheet()).toEqual({ name: 'SCREEN', board: 5 });
    sheet.set('Power');
    expect(page.sheet()).toEqual({ name: 'Power', board: null });
    activeOwner.set('P');
    expect(page.sheet()).toBeNull();
  });

  it('marks the parts on a sheet with their board’s colour, and names the one under the pointer', () => {
    expect(page.marks()).toEqual([
      { owner: 'S', color: BOARD_COLORS[0], boxes: [[-0.6, -0.6, 10.6, 10.6], [19.4, -0.6, 24.6, 4.6]] },
      { owner: 'S', color: '#123456', boxes: [[1.4, 1.4, 4.6, 4.6]] },
    ]);
    // R3 stands inside R1.
    expect([page.partAt('S', 3, 3), page.partAt('S', 8, 8)]).toEqual([{ designator: 'R3', board: 'Display' }, { designator: 'R1', board: 'Board 1' }]);
    expect([page.partAt('S', 41, 1)?.board, page.partAt('S', 51, 1)?.board]).toEqual(['on no board', 'no board yet']);
    expect([page.partAt('S', 30, 30), page.partAt('M', 3, 3)]).toEqual([null, null]);
    page.marked.set(false);
    expect(page.marks()).toEqual([]);
  });

  it('opens each form with what the worker says, and ends the command when there is nothing to show', async () => {
    page.opened({ dialog: PCB_BOARD_DIALOG, data: { form: 'newBoard' } });
    expect(page.about()).toEqual({ form: 'newBoard' });

    found = { from: 8 };
    page.opened({ dialog: PCB_TAKE_LAYOUT_DIALOG, data: undefined });
    await settle();
    expect(page.layout()).toEqual({ from: 8 });

    found = { block: [] };
    page.opened({ dialog: PCB_SEND_DIALOG, data: { handles: ['A'] } });
    await settle();
    expect(page.block()).toEqual({ block: [] });

    found = { of: [], footprints: ['R_0805'], libraryId: 'pcbcomponents/1', chosen: '' };
    page.opened({ dialog: PCB_FOOTPRINT_DIALOG, data: { handles: ['A'] } });
    await settle();
    expect(page.footprints()).toBe(found);
    expect(asked).toEqual([{ q: 'layout', from: null }, { q: 'block', handles: ['A'] }, { q: 'footprints', handles: ['A'] }]);
    expect([said, answers]).toEqual([[], []]);

    found = { of: [], footprints: ['R_0805'], libraryId: '', chosen: '' };
    page.opened({ dialog: PCB_FOOTPRINT_DIALOG, data: { handles: ['A'] } });
    await settle();
    found = null;
    page.opened({ dialog: PCB_FOOTPRINT_DIALOG, data: { handles: ['A'] } });
    await settle();
    page.opened({ dialog: PCB_SEND_DIALOG, data: { handles: [], parts: [3] } });
    await settle();
    expect(asked.at(-1)).toEqual({ q: 'block', handles: [], parts: [3] });
    expect(said).toEqual([['pcbFootprintOnly'], ['pcbFootprintMixed'], ['pcbSendNothing']]);
    expect(answers).toEqual([null, null, null]);
  });

  it('opens the form for a simulation model with what the part has, or says why not', async () => {
    found = { component: 1 };
    page.opened({ dialog: PCB_SIMULATION_DIALOG, data: { handles: ['A'] } });
    await settle();
    expect([page.simulation(), page.modelText.answer()]).toEqual([found, null]);
    found = { offers: [] };
    await page.modelText.put({ component: 1, text: '.model a d', entry: '' });
    expect(page.modelText.answer()).toEqual(found);
    expect(asked).toEqual([{ q: 'simulation', handles: ['A'] }, { q: 'simulationText', component: 1, text: '.model a d', entry: '' }]);
    found = null;
    page.opened({ dialog: PCB_SIMULATION_DIALOG, data: { handles: ['A'] } });
    await settle();
    expect([said, answers, page.simulation()]).toEqual([[['pcbSimulationMixed']], [null], null]);
  });

  it('asks for a new proposal only after the last one came, and then for the newest question', async () => {
    const question = (balance: SplitQuestion['balance']): SplitQuestion => ({ boards: [], balance, fixed: [], kept: null });
    found = { boards: ['old'] };
    page.opened({ dialog: PCB_SPLIT_DIALOG, data: undefined });
    expect(page.split.answer()).toBeNull();
    const first = page.split.put(question('few'));
    expect(page.split.busy()).toBe(true);
    void page.split.put(question('between'));
    void page.split.put(question('even'));
    await first;
    expect(asked).toEqual([{ q: 'split', ...question('few') }, { q: 'split', ...question('even') }]);
    expect([page.split.answer(), page.split.busy(), said, answers]).toEqual([found, false, [], []]);

    // Nothing to divide: the form closes with a line that says so.
    found = null;
    await page.split.put(question('few'));
    expect([said, answers, page.split.busy()]).toEqual([[['pcbSplitNothing']], [null], false]);
  });

  it('has the panel of the implementation in view, and asks for one as its form has it', async () => {
    const panel: Panel = { width: 160, height: 100, parting: 'tabs', gap: 2, rail: 0, places: [{ board: 8, x: 0, y: 0, turns: 0 }] };
    state.set({ ...STATE, implementations: [STATE.implementations[0], { ...STATE.implementations[1], panel }] });
    expect(page.storedPanel()).toBeNull();
    activeOwner.set('P');
    expect(page.storedPanel()).toEqual(panel);

    found = { places: [] };
    page.opened({ dialog: PCB_PANEL_DIALOG, data: undefined });
    expect(page.panel.answer()).toBeNull();
    const { places, ...size } = panel;
    const question = { ...size, boards: [{ board: 8, count: 1 }], places };
    await page.panel.put(question);
    expect([asked, page.panel.answer()]).toEqual([[{ q: 'panel', ...question }], found]);
    found = null;
    await page.panel.put(question);
    expect([said, answers]).toEqual([[['pcbPanelNothing']], [null]]);
  });

  it('has no layout to take over when the design has one implementation', () => {
    const only = { layouts: signal([tab('M', { id: 2, implementation: 1, name: '' })]), activeOwner, text: (key: string) => key };
    const lines: unknown[] = [];
    const alone = new PcbBoardsPage({ boards: new DesignBoards(only), state, say: (line: string) => lines.push(line), answer: (value: unknown) => lines.push(value), text: only.text } as unknown as ConstructorParameters<typeof PcbBoardsPage>[0]);
    alone.opened({ dialog: PCB_TAKE_LAYOUT_DIALOG, data: undefined });
    expect(lines).toEqual(['pcbTakeLayoutNone', null]);
  });

  it('changes the design only while it is being edited', () => {
    const all = (): void => {
      page.change('pcbBoardDelete', { do: 'delete', board: 5 });
      page.connection({ do: 'delete', connection: 4 });
      page.markNet('GND', { supply: true });
      page.splitOutline();
    };
    all();
    expect(changes).toEqual([
      ['pcbBoardDelete', { op: 'boards', change: { do: 'delete', board: 5 } }],
      ['pcbConnection', { op: 'connection', change: { do: 'delete', connection: 4 } }],
      ['pcbNetMarks', { op: 'netMarks', nets: ['GND'], supply: true }],
      ['pcbSplitOutline', { op: 'splitOutline', name: 'Board 3' }],
    ]);
    editing = false;
    changes.length = 0;
    all();
    expect(changes).toEqual([]);
    expect(said).toEqual(Array.from({ length: 4 }, () => ['pcbLibraryNotEditing']));
  });

  it('puts the names in what the worker says, and tells a check’s board apart', () => {
    expect(page.withNames(`J2: ${boardRef(5)} of ${implementationRef(7)}, ${boardRef(99)}`)).toBe('J2: Display of Product, no board yet');
    expect([page.markerBoard(5), page.markerBoard(8), page.markerBoard(null)]).toEqual(['Display (Implementation 1)', 'PCB layout (Product)', '']);
  });

  it('tells what a net joins by board', () => {
    const ends = [{ name: 'R1.2', board: 2, connector: false }, { name: 'J1.1', board: 2, connector: true }, { name: 'R3.1', board: 5, connector: false }];
    expect(page.netLines({ net: 'B', ends })).toEqual(['Board 1: R1.2, J1.1', 'Display: R3.1']);
  });
});

describe('the menu of a shape', () => {
  it('has the commands for what it is', () => {
    expect(designMenu(null)).toEqual([]);
    expect(designMenu({ pick: 'part', open: false })).toEqual(['pcbSend', 'pcbFootprint', 'pcbSimulation']);
    expect(designMenu({ pick: 'connector', open: false })).toEqual(['pcbConnections']);
    expect(designMenu({ pick: 'wire', open: false })).toEqual(['pcbBoardSymbol']);
    expect([designMenu({ pick: 'symbol', open: true }), designMenu({ pick: 'symbol', open: false })]).toEqual([['pcbCompleteSymbol'], []]);
  });
});
