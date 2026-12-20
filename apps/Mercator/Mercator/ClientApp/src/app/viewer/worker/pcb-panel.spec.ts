import type { PanelParting } from '@mintplayer/mercator-pcb';
import { panelOf } from '@mintplayer/mercator-snap';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PcbFabRequest, PcbPanelAsk, PcbPanelFacts } from '../annotate/annotation.protocol';
import { CHAIN, OpenDesign } from './pcb-design-test-kit';
import { pcbFab, pcbTotalBom } from './pcb-fab';
import { panelFacts } from './pcb-panel';

// A panel of a real design (docs/mercator_multi_board_PRD.md D33, D34, §8.6): what its form is told, what the design keeps, and the files that come of it.

/** Four resistors in a row over two boards of 40 × 30 and 20 × 10 mm. */
async function twoBoards(): Promise<OpenDesign> {
  const open = new OpenDesign(CHAIN);
  const ids = await open.ids('R1', 'R2', 'R3', 'R4');
  const board = (name: string, width: number, height: number, parts: number[]) => ({ name, width, height, parts });
  await open.boards({ do: 'split', name: 'Two boards', kept: [], boards: [board('Main', 40, 30, ids.slice(0, 2)), board('Sensor', 20, 20, ids.slice(2))] });
  return open;
}
type Ask = Omit<PcbPanelAsk, 'q'>;
const asked = (open: OpenDesign, sensors: number, over: Partial<Ask> = {}): Ask => ({
  width: 0, height: 0, parting: 'tabs', gap: 2, rail: 0, boards: [{ board: open.board('Main').id, count: 1 }, { board: open.board('Sensor').id, count: sensors }], places: null, ...over,
});
const facts = (open: OpenDesign, ask: Ask): Promise<PcbPanelFacts | null> => panelFacts(open.host, open.document, open.design, open.board('Main'), ask);
const troubles = (found: PcbPanelFacts | null): string[] => found!.cuts.problems.map(({ trouble }) => trouble);

const REQUEST: PcbFabRequest = {
  name: 'Case', fab: 'generic', date: '2026-12-20T00:00:00Z', version: '1', job: false, bom: true, cpl: true, ipcD356: false, gerberX3: false, ipc2581: false, rotationOffsets: {}, bottomParts: '', panel: true,
};
const files = (open: OpenDesign) => pcbFab(open.host, open.document, open.design, open.board('Main'), REQUEST);

afterEach(() => vi.unstubAllGlobals());

describe('the panel of a design', () => {
  it('has each board as often as it was asked, and what the fab mills', async () => {
    const open = await twoBoards();
    const found = (await facts(open, asked(open, 2)))!;
    const [main, sensor] = [open.board('Main').id, open.board('Sensor').id];
    expect(found.places.map(({ board }) => board).sort()).toEqual([main, sensor, sensor].sort());
    expect([found.left, found.designs, found.differs, found.cuts.problems]).toEqual([[], 2, [], []]);
    expect(found.cuts.holes.length).toBeGreaterThan(0);
    expect(found.shapes.map(({ board }) => board)).toEqual([main, sensor]);
    // To saw along printed lines, it is one design for a fab.
    const lines = (await facts(open, asked(open, 2, { parting: 'lines' })))!;
    expect([lines.designs, lines.cuts.holes, lines.cuts.lines.length > 0]).toEqual([1, [], true]);
  });

  it('leaves out a board of another implementation, and one that is wanted no times', async () => {
    const open = await twoBoards();
    const found = (await facts(open, asked(open, 0, { boards: [{ board: open.board('Main').id, count: 1 }, { board: open.design.boards[0].id, count: 3 }, { board: open.board('Sensor').id, count: 0 }] })))!;
    expect(found.places.map(({ board }) => board)).toEqual([open.board('Main').id]);
  });

  it('keeps the boards where they were dragged, and says what is wrong there', async () => {
    const open = await twoBoards();
    const [main, sensor] = [open.board('Main').id, open.board('Sensor').id];
    const at = (x: number, y: number) => [{ board: main, x: 0, y: 0, turns: 0 }, { board: sensor, x, y, turns: 0 }];
    const found = (await facts(open, asked(open, 1, { places: at(42, 3) })))!;
    expect([found.width, found.height, found.places, troubles(found)]).toEqual([62, 30, at(42, 3), []]);
    expect(troubles(await facts(open, asked(open, 1, { places: at(30, 3) })))).toEqual(['overlap']);
    // Two boards that share no side, across from each other: a V-cut for one goes through the other.
    expect(troubles(await facts(open, asked(open, 1, { places: at(40, 5), parting: 'vcuts', width: 100, height: 100 })))).toContain('through');
  });

  it('says a board without an edge, and one that is made in another way', async () => {
    const open = await twoBoards();
    open.board('Sensor').rules.maskColor = 'red';
    expect((await facts(open, asked(open, 1)))!.differs).toEqual([{ board: open.board('Sensor').id, differs: ['maskColor'] }]);
    const bare = new OpenDesign(CHAIN);
    const found = (await panelFacts(bare.host, bare.document, bare.design, bare.board(''), { ...asked(open, 0), boards: [{ board: bare.board('').id, count: 1 }] }))!;
    expect([found.places, found.shapes, troubles(found)]).toEqual([[], [], ['edge']]);
  });
});

describe('a panel that is kept', () => {
  const keep = async (open: OpenDesign, sensors: number, parting: PanelParting = 'tabs'): Promise<string[]> => {
    const { places } = (await facts(open, asked(open, sensors, { parting })))!;
    return open.boards({ do: 'panel', panel: { width: 0, height: 0, parting, gap: 2, rail: 0, places } }, 'Main');
  };
  const kept = (open: OpenDesign, at = 1) => panelOf(open.design.implementations[at]);

  it('gives one set of files, with the parts of each copy under names of their own', async () => {
    const open = await twoBoards();
    expect(await files(open)).toEqual([]);
    expect(await keep(open, 2)).toEqual(['pcbPanelKept:3']);
    const made = await files(open);
    expect(made.map(({ name }) => name)).toEqual(expect.arrayContaining(['Case-F_Cu.gbr', 'Case-Edge_Cuts.gbr', 'Case-NPTH.drl', 'Case-BOM.csv', 'Case-CPL.csv']));
    expect(made.find(({ name }) => name === 'Case-BOM.csv')!.text).toContain('"R1,R2,R3,R3_2,R4,R4_2"');
    await keep(open, 1, 'vcuts');
    expect((await files(open)).map(({ name }) => name)).toContain('Case-V_Cut.gbr');
  });

  it('gives no files once it would spoil a board', async () => {
    const open = await twoBoards();
    const [main, sensor] = [open.board('Main').id, open.board('Sensor').id];
    const places = [{ board: main, x: 0, y: 0, turns: 0 }, { board: sensor, x: 30, y: 3, turns: 0 }];
    await open.boards({ do: 'panel', panel: { width: 0, height: 0, parting: 'tabs', gap: 2, rail: 0, places } }, 'Main');
    expect(await files(open)).toEqual([]);
  });

  it('goes with a copy of the implementation, loses a board that is deleted, and can be undone and taken away', async () => {
    const open = await twoBoards();
    await keep(open, 2);
    const before = kept(open);
    await open.boards({ do: 'newImplementation', name: 'Copy', board: { name: '', copperLayers: 2 }, copyOf: open.design.implementations[1].id }, 'Main');
    const copy = open.design.implementations[2];
    expect(kept(open, 2)!.places.map(({ board }) => copy.boards.indexOf(board))).toEqual(before!.places.map(({ board }) => open.design.implementations[1].boards.indexOf(board)));
    await open.undo();
    await open.boards({ do: 'delete', board: open.board('Sensor').id }, 'Main');
    expect(kept(open)!.places.map(({ board }) => board)).toEqual([open.board('Main').id]);
    await open.undo();
    expect(kept(open)).toEqual(before);
    expect(await open.boards({ do: 'panel', panel: { ...before!, places: [] } }, 'Main')).toEqual(['pcbPanelGone']);
    expect(kept(open)).toBeNull();
  });
});

describe('a board that is made several times', () => {
  it('has its parts in the total list as often', async () => {
    const open = await twoBoards();
    await open.boards({ do: 'count', board: open.board('Sensor').id, count: 3 }, 'Main');
    expect(open.board('Sensor').count).toBe(3);
    const { text } = await pcbTotalBom(open.host, open.document, open.design, open.board('Main'), 'Case', 'generic');
    expect(text).toContain('"R1,R2,R3,R3_2,R3_3,R4,R4_2,R4_3"');
    await open.undo();
    expect(open.board('Sensor').count).toBe(1);
  });

  it('is made at least once', async () => {
    const open = await twoBoards();
    for (const count of [0, 1.5]) await open.boards({ do: 'count', board: open.board('Sensor').id, count }, 'Main');
    expect(open.board('Sensor').count).toBe(1);
  });
});
