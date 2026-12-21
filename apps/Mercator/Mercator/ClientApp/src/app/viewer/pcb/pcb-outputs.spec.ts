import type { Panel } from '@mintplayer/mercator-pcb';
import { describe, expect, it } from 'vitest';
import type { PcbBomPart, PcbConnectionRow, PcbFabFacts, PcbMarker, PcbPanelFacts } from '../annotate/annotation.protocol';
import { typedOffsets } from './pcb-fab-dialog.component';
import { bomColumns, bomGroups, bomParameters, fileStem, PcbOutputs, type OutputBoard, type OutputsHost } from './pcb-outputs';

// The board's outputs on the page (docs/mercator_pcb_PRD.md §5.7 F4, F5): the BOM's groups and columns, the zip's name, the turns typed
// in FAB's form, and FAB's run: the checks said without stopping the files, the fab and turns kept in the design.

const part = (id: number, designator: string, members: Partial<PcbBomPart> = {}): PcbBomPart => ({
  part: id,
  designator,
  component: 'R',
  footprint: 'R_0603',
  placed: true,
  parameters: {},
  defaults: { Value: '10k' },
  ...members,
});

describe('the BOM', () => {
  it('groups the parts with the same component, footprint and parameters, their designators in natural order', () => {
    const groups = bomGroups([
      part(1, 'R10'),
      part(2, 'R2'),
      part(3, 'R1', { parameters: { Value: '4k7' } }),
      part(4, 'C1', { component: 'C', footprint: 'C_0603', defaults: { Value: '100n' } }),
      part(5, 'R3', { footprint: 'R_0805' }),
    ]);
    expect(groups.map((group) => group.designators.join(','))).toEqual(['C1', 'R1', 'R2,R10', 'R3']);
    expect(groups.find((group) => group.designators[0] === 'R2')!.parts).toEqual([2, 1]);
    expect(groups.find((group) => group.designators[0] === 'R1')!.parameters).toEqual({ Value: '4k7' });
  });

  it('takes the component’s parameters, the part’s own over them, and the parameters in any order as the same', () => {
    expect(bomParameters(part(1, 'R1', { parameters: { LCSC: 'C25804' } }))).toEqual({ Value: '10k', LCSC: 'C25804' });
    const groups = bomGroups([part(1, 'R1', { parameters: { A: '1', B: '2' } }), part(2, 'R2', { parameters: { B: '2', A: '1' } })]);
    expect(groups).toHaveLength(1);
  });

  it('marks a group none of whose parts is on the board', () => {
    const groups = bomGroups([part(1, 'R1', { placed: false }), part(2, 'R2', { placed: false }), part(3, 'U1', { component: 'U', placed: false }), part(4, 'U2', { component: 'U' })]);
    expect(groups.map((group) => [group.designators.join(','), group.unplaced])).toEqual([
      ['R1,R2', true],
      ['U1,U2', false],
    ]);
  });

  it('shows Value first, then the other parameters in order', () => {
    const groups = bomGroups([part(1, 'R1', { parameters: { MPN: 'x', LCSC: 'C1' } }), part(2, 'C1', { defaults: { Voltage: '50V', Value: '1u' } })]);
    expect(bomColumns(groups)).toEqual(['Value', 'LCSC', 'MPN', 'Voltage']);
  });
});

describe('FAB’s form', () => {
  it('keeps the turns typed as a number, a comma as a point, and a 0 in place of the fab’s own', () => {
    expect(typedOffsets({ SOT23: '90', SOIC8: '-90', R_0603: '', QFN: '0', SOD: '12,5', bad: 'x' })).toEqual({ SOT23: 90, SOIC8: -90, QFN: 0, SOD: 12.5 });
  });

  it('names the files after the drawing, without what a file system refuses', () => {
    expect(fileStem('Amp board.dwg')).toBe('Amp board');
    expect(fileStem('a/b:c*?.dxf')).toBe('a_b_c_');
    expect(fileStem('  ')).toBe('board');
  });
});

const fabMarker = (severity: 'error' | 'warning', excluded: string | null = null, board: number | null = null): PcbMarker => ({
  code: 'clearance',
  severity,
  board,
  sheet: '',
  owner: null,
  x: 0,
  y: 0,
  args: [],
  handles: [],
  key: severity,
  excluded,
});

const fabChoice = { fab: 'jlcpcb' as const, job: false, bom: true, cpl: true, ipcD356: false, gerberX3: false, ipc2581: false, rotationOffsets: {}, bottomParts: '' as const };
const fabFacts = (over: Partial<PcbFabFacts> = {}): PcbFabFacts => ({ fab: 'jlcpcb', rotationOffsets: [], turns: {}, footprints: ['SOT23'], parts: 2, below: 0, bottomParts: '', unplated: 0, outlined: true, ...over }) as PcbFabFacts;

function fabHost(editing: boolean, markers: PcbMarker[], boards: readonly OutputBoard[] = [{ id: 3, name: 'PCB layout' }], factsOf: (board: number) => PcbFabFacts = () => fabFacts(), panel: Panel | null = null, found: PcbPanelFacts | null = null, connections: readonly PcbConnectionRow[] = []) {
  const said: [string, ...(string | number)[]][] = [];
  const modified: unknown[] = [];
  const asked: unknown[] = [];
  const downloaded: string[] = [];
  const outputs: OutputsHost = {
    annotation: {
      ask: async (query: { kind: string }, board?: number) => {
        if (query.kind === 'pcbFabFacts') return { kind: 'pcbFabFacts', facts: factsOf(board!) };
        asked.push({ ...query, board });
        if (query.kind === 'pcbAdvanced') return { kind: 'pcbAdvanced', answer: found };
        if (query.kind === 'pcbErc') return { kind: 'pcbErc', markers, drc: [] };
        if (query.kind === 'pcbCable') return { kind: 'pcbCable', parts: [new Uint8Array([1])] };
        if (query.kind === 'pcbTotalBom') return { kind: 'pcbTotalBom', file: { name: 'Amp-BOM.csv', text: '' } };
        return { kind: 'pcbFab', files: [{ name: 'Amp-F_Cu.gbr', text: 'G04*' }, { name: 'Amp-PTH.drl', text: 'M48' }] };
      },
    } as never,
    modify: (_name, _entities, change) => modified.push(change),
    editing: () => editing,
    say: (key, ...values) => said.push([key, ...values]),
    drawingName: () => 'Amp.dwg',
    download: (_file, name) => downloaded.push(name),
    boards: () => boards,
    board: () => boards.at(-1)?.id,
    panel: () => panel,
    connections: () => connections,
    text: (key) => key,
    language: () => 'en',
  };
  return { outputs: new PcbOutputs(outputs), said, modified, asked, downloaded };
}

describe('FAB’s run', () => {
  it('says what the checks found, makes the files all the same, and keeps the fab and the turns in the design', async () => {
    const { outputs, said, modified, asked, downloaded } = fabHost(true, [fabMarker('error'), fabMarker('warning'), fabMarker('error', 'accepted')]);
    await outputs.openFab();
    const files = await outputs.makeFab({ fab: 'jlcpcb', job: true, bom: true, cpl: true, ipcD356: true, gerberX3: false, ipc2581: true, rotationOffsets: { SOT23: 90 }, bottomParts: 'below' }, new Date('2026-12-17T10:00:00.123Z'));
    expect(files!.map((file) => file.name)).toEqual(['Amp-F_Cu.gbr', 'Amp-PTH.drl']);
    expect(outputs.fabChecks()).toEqual({ errors: 1, warnings: 1 });
    expect(said).toEqual([
      ['pcbFabChecks', 1, 1],
      ['pcbFabMade', 2, 'Amp-jlcpcb.zip'],
    ]);
    expect(asked[1]).toMatchObject({ kind: 'pcbFab', request: { fab: 'jlcpcb', name: 'Amp', date: '2026-12-17T10:00:00Z', ipcD356: true, gerberX3: false, ipc2581: true, rotationOffsets: { SOT23: 90 }, bottomParts: 'below' } });
    expect(modified).toEqual([{ kind: 'pcb', board: 3, op: { op: 'fab', fab: 'jlcpcb', boards: [3], rotationOffsets: [{ footprint: 'SOT23', degrees: 90 }], bottomParts: 'below' } }]);
    expect(downloaded).toEqual(['Amp-jlcpcb.zip']);
    expect(outputs.fabOpen()).toBe(false);
  });

  it('changes nothing in a design this tab does not edit, and says nothing of clean checks', async () => {
    const { outputs, said, modified } = fabHost(false, []);
    await outputs.openFab();
    await outputs.makeFab({ fab: 'generic', job: false, bom: false, cpl: false, ipcD356: false, gerberX3: false, ipc2581: false, rotationOffsets: {}, bottomParts: '' });
    expect(modified).toEqual([]);
    expect(said.map(([key]) => key)).toEqual(['pcbFabMade']);
  });
});

// docs/mercator_multi_board_PRD.md D32: the files of one board, or of every board, each in a folder of its own.
describe('FAB’s run with several boards', () => {
  const boards: readonly OutputBoard[] = [{ id: 3, name: 'Main' }, { id: 5, name: 'Display' }];

  it('opens with the board in view chosen, and names its files with it', async () => {
    const { outputs, asked, modified, downloaded } = fabHost(true, [], boards);
    await outputs.openFab();
    expect([outputs.fabBoards(), outputs.fabBoard()]).toEqual([boards, 5]);
    await outputs.makeFab(fabChoice);
    expect(asked).toMatchObject([{ kind: 'pcbErc' }, { kind: 'pcbFab', board: 5, request: { name: 'Amp-Display' } }]);
    expect(modified).toMatchObject([{ board: 5, op: { op: 'fab', boards: [5] } }]);
    expect(downloaded).toEqual(['Amp-Display-jlcpcb.zip']);
  });

  it('makes every board’s files in a folder each, with the parts list of them all beside those', async () => {
    const { outputs, modified, downloaded } = fabHost(true, [], boards);
    await outputs.openFab();
    outputs.fabBoard.set(null);
    const files = await outputs.makeFab(fabChoice);
    expect(files!.map(({ name }) => name)).toEqual(['Main/Amp-F_Cu.gbr', 'Main/Amp-PTH.drl', 'Display/Amp-F_Cu.gbr', 'Display/Amp-PTH.drl', 'Amp-BOM.csv']);
    expect(modified).toMatchObject([{ op: { op: 'fab', boards: [3, 5] } }]);
    expect(downloaded).toEqual(['Amp-jlcpcb.zip']);
  });

  // D35: what the boards are joined with.
  const cable = (id: number, name: string, over: Partial<PcbConnectionRow> = {}): PcbConnectionRow => ({
    id, name, kind: 'ribbon', family: 'idc254', rows: 2, pins: 10, current: 1, ownCurrent: false, length: 80, oppositeSides: false, stack: null, own: false, contacts: [],
    plugs: [3, 5].map((board) => ({ part: id * 10 + board, board, designator: `J${board}`, connector: '', state: 'placed' as const })),
    ...over,
  });

  it('adds a drawing of every cable and what they are made of, when it makes every board', async () => {
    const connections = [cable(1, ''), cable(2, 'Front'), cable(3, 'Front'), cable(4, '', { kind: 'stacked', family: 'p254', stack: 1 })];
    const { outputs, said, asked } = fabHost(true, [], boards, undefined, null, null, connections);
    await outputs.openFab();
    await outputs.makeFab(fabChoice);
    expect([asked.filter((query) => (query as { kind: string }).kind === 'pcbCable').length, said.at(-1)]).toEqual([0, ['pcbFabMade', 2, 'Amp-Display-jlcpcb.zip']]);
    outputs.fabBoard.set(null);
    await outputs.makeFab(fabChoice);
    const sheets = asked.flatMap((query) => ('sheet' in (query as object) ? [(query as { sheet: { title: string; plugs: { title: string }[] } }).sheet] : []));
    expect(sheets.map(({ title }) => title)).toEqual(['Amp: J3 – J5', 'Amp: Front', 'Amp: Front']);
    expect(sheets[0].plugs.map(({ title }) => title)).toEqual(['J3, Main', 'J5, Display']);
    // Two boards' files and the total list, three drawings and the list of the cables.
    expect(said.at(-1)).toEqual(['pcbFabMade', 9, 'Amp-jlcpcb.zip']);
  });

  it('draws one cable from its window', async () => {
    const { outputs, said, downloaded } = fabHost(false, [], boards);
    await outputs.drawCable(cable(2, 'Front/left'));
    expect(downloaded).toEqual(['Amp-Front_left.pdf']);
    expect(said).toEqual([['pcbCableDrawn', 'Amp-Front_left.pdf']]);
    expect(outputs.busy()).toBe(false);
  });

  it('counts the checks of the boards it makes, and of the sheets', async () => {
    const { outputs, said } = fabHost(true, [fabMarker('error', null, 3), fabMarker('error', null, 5), fabMarker('warning')], boards);
    await outputs.openFab();
    await outputs.makeFab(fabChoice);
    expect(outputs.fabChecks()).toEqual({ errors: 1, warnings: 1 });
    expect(said[0]).toEqual(['pcbFabChecks', 1, 1]);
  });

  it('names the boards that have no outline, and shows the footprints of them all', async () => {
    const { outputs } = fabHost(true, [], boards, (board) => fabFacts(board === 3 ? { outlined: false, footprints: ['SOT23', 'R_0603'], parts: 4, turns: { R_0603: { jlcpcb: 0 } } } : { turns: { SOT23: { jlcpcb: 180 } } }));
    await outputs.openFab();
    expect([outputs.fabBare(), outputs.fabFacts()!.outlined, outputs.fabFacts()!.parts]).toEqual([[], true, 2]);
    outputs.fabBoard.set(null);
    expect([outputs.fabBare(), outputs.fabFacts()!.outlined, outputs.fabFacts()!.parts]).toEqual([['Main'], false, 6]);
    expect(outputs.fabFacts()!.footprints).toEqual(['R_0603', 'SOT23']);
    expect(outputs.fabFacts()!.turns).toEqual({ R_0603: { jlcpcb: 0 }, SOT23: { jlcpcb: 180 } });
  });
});

// D34: the boards of the panel as one.
describe('FAB’s run with a panel', () => {
  const boards: readonly OutputBoard[] = [{ id: 3, name: 'Main' }, { id: 5, name: 'Display' }, { id: 6, name: 'Power' }];
  const places = [{ board: 3, x: 0, y: 0, turns: 0 }, { board: 5, x: 52, y: 0, turns: 0 }, { board: 5, x: 52, y: 32, turns: 0 }];
  const panel: Panel = { width: 0, height: 0, parting: 'tabs', gap: 2, rail: 0, places };
  const facts = (problems: PcbPanelFacts['cuts']['problems'] = []): PcbPanelFacts => ({ width: 100, height: 62, places, left: [], shapes: [], designs: 2, differs: [], cuts: { outlines: [], vcuts: [], lines: [], holes: [], problems } });

  it('opens with the panel chosen, and makes one set of files for it', async () => {
    const { outputs, asked, modified, downloaded } = fabHost(true, [], boards, undefined, panel, facts());
    await outputs.openFab();
    expect([outputs.fabPanelled(), outputs.fabBoard(), outputs.fabNotes(), outputs.fabFacts()!.parts]).toEqual([true, 'panel', [], 4]);
    expect(asked).toEqual([{ kind: 'pcbAdvanced', ask: { q: 'panel', ...panel, boards: [{ board: 3, count: 1 }, { board: 5, count: 2 }] }, board: undefined }]);
    const files = await outputs.makeFab(fabChoice);
    expect(files!.map(({ name }) => name)).toEqual(['Amp-F_Cu.gbr', 'Amp-PTH.drl']);
    expect(asked.slice(1)).toMatchObject([{ kind: 'pcbErc' }, { kind: 'pcbFab', board: 3, request: { name: 'Amp-panel', panel: true } }]);
    expect(modified).toMatchObject([{ op: { op: 'fab', boards: [3, 5] } }]);
    expect(downloaded).toEqual(['Amp-panel-jlcpcb.zip']);
  });

  it('says what is wrong with it, only while the files are for it', async () => {
    const { outputs } = fabHost(true, [], boards, undefined, panel, facts([{ trouble: 'overlap', boards: [3, 5] }]));
    await outputs.openFab();
    expect(outputs.fabNotes()).toEqual([{ text: 'app.pcbPanelOverlap', about: 'Main, Display', stops: true }]);
    outputs.fabBoard.set(6);
    expect(outputs.fabNotes()).toEqual([]);
  });

  it('makes a board’s own files as before', async () => {
    const { outputs, asked, downloaded } = fabHost(true, [], boards, undefined, panel, facts());
    await outputs.openFab();
    outputs.fabBoard.set(6);
    await outputs.makeFab(fabChoice);
    expect(asked.at(-1)).toMatchObject({ kind: 'pcbFab', board: 6, request: { name: 'Amp-Power', panel: false } });
    expect(downloaded).toEqual(['Amp-Power-jlcpcb.zip']);
  });
});

describe('KICADEXPORT’s run', () => {
  function host(files: { name: string; text: string }[], boards: readonly OutputBoard[] = [{ id: 3, name: 'PCB layout' }]) {
    const said: [string, ...(string | number)[]][] = [];
    const asked: unknown[] = [];
    const downloaded: string[] = [];
    const outputs: OutputsHost = {
      annotation: {
        ask: async (query: { kind: string }, board?: number) => {
          asked.push({ ...query, board });
          return { kind: 'pcbKicad', files };
        },
      } as never,
      modify: () => undefined,
      editing: () => true,
      say: (key, ...values) => said.push([key, ...values]),
      drawingName: () => 'Amp.dwg',
      download: (_file, name) => downloaded.push(name),
      boards: () => boards,
      board: () => boards[0]?.id,
      panel: () => null,
      connections: () => [],
      text: (key) => key,
      language: () => 'en',
    };
    return { outputs: new PcbOutputs(outputs), said, asked, downloaded };
  }

  it('asks for the project by the drawing’s stem and downloads it as one zip', async () => {
    const { outputs, said, asked, downloaded } = host([
      { name: 'Amp.kicad_pro', text: '{}' },
      { name: 'Amp.kicad_sch', text: '(kicad_sch)' },
    ]);
    const files = await outputs.exportKicad();
    expect(files!.length).toBe(2);
    expect(asked).toEqual([{ kind: 'pcbKicad', name: 'Amp', board: 3 }]);
    expect(files!.map(({ name }) => name)).toEqual(['Amp/Amp.kicad_pro', 'Amp/Amp.kicad_sch']);
    expect(downloaded).toEqual(['Amp-kicad.zip']);
    expect(said).toEqual([['pcbKicadMade', 2, 'Amp-kicad.zip']]);
  });

  it('makes a project for each board, for a KiCad project has one', async () => {
    const { outputs, asked, downloaded } = host([{ name: 'x.kicad_pro', text: '{}' }], [{ id: 3, name: 'Main' }, { id: 5, name: 'Display' }]);
    const files = await outputs.exportKicad();
    expect(asked).toEqual([{ kind: 'pcbKicad', name: 'Amp-Main', board: 3 }, { kind: 'pcbKicad', name: 'Amp-Display', board: 5 }]);
    expect(files!.map(({ name }) => name)).toEqual(['Amp-Main/x.kicad_pro', 'Amp-Display/x.kicad_pro']);
    expect(downloaded).toEqual(['Amp-kicad.zip']);
  });

  it('says the board is empty and downloads nothing when the drawing is no design', async () => {
    const { outputs, said, downloaded } = host([], []);
    await outputs.exportKicad();
    expect(downloaded).toEqual([]);
    expect(said).toEqual([['pcbFabEmpty']]);
  });
});
