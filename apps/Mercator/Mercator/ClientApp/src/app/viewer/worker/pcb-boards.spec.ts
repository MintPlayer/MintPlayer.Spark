import { boardSpace, Insert, PcbConnectionKind, PcbLayerRole, readDxf, TextMirrorFlag, Viewport, type PcbBoard } from '@mintplayer/mercator-cad';
import { connectorFootprint, footprintToDrawing, partTemplate } from '@mintplayer/mercator-pcb';
import { partBlockPayload } from '@mintplayer/mercator-snap';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newDrawingBytes } from '../../repo-files-test-kit';
import type { PcbConnectionsState } from '../annotate/annotation.protocol';
import { boardRef } from '../pcb/board-refs';
import { ON_NO_BOARD } from '../pcb/design-boards';
import { hexOf } from '../styles/styles-host';
import { designPlan, pcbBoardState } from './pcb-board';
import { copiesOf } from './pcb-board-edits';
import { pcbCheck } from './pcb-check';
import { netAbout } from './pcb-connection-state';
import { CHAIN, LADDER, NAMED, OpenDesign } from './pcb-design-test-kit';
import { pcbBom, pcbFab, pcbTotalBom } from './pcb-fab';

// A design with several boards (docs/mercator_multi_board_PRD.md M1, M2), changed as the page changes it: four resistors in a chain, R1 to R4, with
// the nets A, B and C between them. Sending a part to a board, the connectors between two boards, a copy of an implementation and the layout that one
// takes over from another are one undo step each, with everything that follows from them.

const rounded = (value: number): number => Math.round(value * 1000) / 1000 + 0;

/** The chain with all four on the first board, 10 mm apart. */
async function chain(): Promise<OpenDesign> {
  const open = new OpenDesign(CHAIN);
  await open.placeAll();
  return open;
}

/** The chain with R3 and R4 on a second board: B is all that crosses. */
async function divided(): Promise<OpenDesign> {
  const open = await chain();
  await open.send(['R3', 'R4'], { name: 'Display', copperLayers: 2 });
  return open;
}

const box = (x0: number, y0: number, x1: number, y1: number): [number, number, number][] => [[x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0]];

const places = async (open: OpenDesign, board: string | PcbBoard): Promise<Record<string, number[]>> =>
  Object.fromEntries((await open.read(board)).footprints.map(({ part, x, y, rotation }) => [part.designator, [x, y, rotation].map(rounded)]));

/** The names of the nets on a connector's pads. */
async function carried(open: OpenDesign, board: string | PcbBoard, designator: string): Promise<string[]> {
  const { pads } = await open.read(board);
  const names = new Map(open.design.nets.map(({ id, name }) => [id, name]));
  return [...new Set(pads.filter((pad) => pad.designator === designator && pad.net > 0).map(({ net }) => names.get(net)!))].sort();
}

afterEach(() => vi.unstubAllGlobals());

describe('the boards of a design', () => {
  it('are added, named, coloured and taken away, each as one step', async () => {
    const open = await chain();
    expect(open.design.boards.map(({ name, layout }) => [name, layout])).toEqual([['', '']]);

    expect(await open.boards({ do: 'new', board: { name: 'Display', copperLayers: 2 } })).toEqual([]);
    expect(open.design.boards.map(({ name, layout }) => [name, layout])).toEqual([['', ''], ['Display', 'Display']]);
    expect(open.design.implementations[0].boards).toEqual(open.design.boards.map(({ id }) => id));
    await open.boards({ do: 'rename', board: open.board('Display').id, name: 'Front' });
    await open.boards({ do: 'color', board: open.board('Front').id, color: '#ff8800' });
    expect(open.board('Front').color).toBe('#ff8800');

    await open.boards({ do: 'delete', board: open.board('Front').id });
    expect(open.design.boards.map(({ name }) => name)).toEqual(['']);
    // Back through all four.
    await open.undo();
    expect(open.board('Front').color).toBe('#ff8800');
    await open.undo();
    expect(open.board('Front').color).toBe('');
    await open.undo();
    await open.undo();
    expect(open.design.boards.map(({ name }) => name)).toEqual(['']);
    await open.redo();
    expect(open.design.boards.map(({ name }) => name)).toEqual(['', 'Display']);
  });

  it('gives a board with more copper the layers the drawing had not yet', async () => {
    const open = await chain();
    const copper = (): number => open.document.layers.entries().filter((layer) => layer.pcb?.role === PcbLayerRole.Copper).length;
    expect(copper()).toBe(2);
    await open.boards({ do: 'new', board: { name: 'Core', copperLayers: 4 } });
    expect([copper(), (await open.read('Core')).copperCount, (await open.read('')).copperCount]).toEqual([4, 4, 2]);
    await open.undo();
    expect([copper(), open.design.boards.length]).toEqual([2, 1]);
  });
});

describe('parts sent to another board', () => {
  it('stand there as they stood, with a connector on each board for the net that crosses', async () => {
    const open = await chain();
    const before = await places(open, '');
    const said = await open.send(['R3', 'R4'], { name: 'Display', copperLayers: 2 });
    expect(said).toContain('pcbSent:2');
    expect(await open.partsOn()).toEqual({ '': ['J1', 'R1', 'R2'], Display: ['J2', 'R3', 'R4'] });
    const there = await places(open, 'Display');
    expect(rounded(there['R4'][0] - there['R3'][0])).toBe(before['R4'][0] - before['R3'][0]);

    const [{ connections, stacks }] = open.design.implementations;
    expect(connections).toHaveLength(1);
    expect(connections[0].kind).toBe(PcbConnectionKind.Stacked);
    expect(stacks.map(({ boards }) => boards.length)).toEqual([2]);
    expect(await carried(open, '', 'J1')).toEqual(['B']);
    expect(await carried(open, 'Display', 'J2')).toEqual(['B']);
    // Nothing waits, and no net is in two pieces that nothing joins.
    for (const board of ['', 'Display']) expect((await pcbBoardState(open.host, open.board(board))).unplaced).toEqual([]);

    await open.undo();
    expect(await open.partsOn()).toEqual({ '': ['R1', 'R2', 'R3', 'R4'] });
    expect(await places(open, '')).toEqual(before);
    expect(open.design.implementations[0].connections).toEqual([]);
    await open.redo();
    expect(await open.partsOn()).toEqual({ '': ['J1', 'R1', 'R2'], Display: ['J2', 'R3', 'R4'] });
  });

  it('come back, and the connection that nothing needs any more goes', async () => {
    const open = await divided();
    await open.send(['R3', 'R4'], '', 'Display');
    expect(await open.partsOn()).toEqual({ '': ['R1', 'R2', 'R3', 'R4'], Display: [] });
    expect(open.design.implementations[0].connections).toEqual([]);
  });

  it('leave the board of a part that is taken off the schematic, and its connection with it', async () => {
    const open = await divided();
    await open.eraseGates('R3', 'R4');
    expect(await open.partsOn()).toEqual({ '': ['R1', 'R2'], Display: [] });
    await open.undo();
    expect(await open.partsOn()).toEqual({ '': ['J1', 'R1', 'R2'], Display: ['J2', 'R3', 'R4'] });
  });

  it('do not go to or from a board that is frozen', async () => {
    const open = await divided();
    await open.change({ op: 'freeze', frozen: true }, 'Display');
    expect(await open.send(['R2'], 'Display')).toEqual(['pcbSendFrozen']);
    expect(await open.partsOn()).toEqual({ '': ['J1', 'R1', 'R2'], Display: ['J2', 'R3', 'R4'] });
  });
});

describe('a connection between two boards', () => {
  it('is a ribbon when the user wants one: a connector for a cable on each board, at a place of its own', async () => {
    const open = await divided();
    const [{ id }] = open.design.implementations[0].connections;
    await open.connection({ do: 'kind', connection: id, kind: PcbConnectionKind.Ribbon });
    const [{ connections, stacks }] = open.design.implementations;
    expect(connections[0].kind).toBe(PcbConnectionKind.Ribbon);
    expect(stacks).toEqual([]);
    for (const board of ['', 'Display']) {
      const connector = (await open.read(board)).footprints.find(({ part }) => part.designator.startsWith('J'))!;
      expect(connector.block).toMatch(/^Box_header_2x/);
      expect(connector.part.bottom).toBe(false);
    }
    await open.undo();
    expect(open.design.implementations[0].connections[0].kind).toBe(PcbConnectionKind.Stacked);
  });

  it('keeps its two connectors above each other: one that moves takes the other along, with its side', async () => {
    const open = await divided();
    const connector = async (board: string) => (await open.read(board)).footprints.find(({ part }) => part.designator.startsWith('J'))!;
    const [one, two] = [await connector(''), await connector('Display')];
    await open.change({ op: 'moveParts', parts: [one.handle], matrix: [1, 0, 0, 1, 7, 3], tracks: [], lost: [] });
    const [first, second] = [await connector(''), await connector('Display')];
    expect([first.x - one.x, first.y - one.y].map(rounded)).toEqual([7, 3]);
    expect([second.x - two.x, second.y - two.y].map(rounded)).toEqual([7, 3]);
    expect(first.part.bottom).not.toBe(second.part.bottom);
    await open.undo();
    expect([(await connector('Display')).x, (await connector('Display')).y].map(rounded)).toEqual([two.x, two.y].map(rounded));
  });

  it('stays where it is in the stack when a whole board moves with its edge, and the other board stays too', async () => {
    const open = await divided();
    await open.change({ op: 'outline', vertices: box(-50, -50, 100, 100) }, 'Display');
    const at = async (board: string): Promise<number[]> => (await places(open, board))[board === '' ? 'J1' : 'J2'].slice(0, 2);
    const [one, two] = [await at(''), await at('Display')];
    const [{ x, y }] = open.design.implementations[0].connections;
    await open.moveBoard('Display', 12, 4);
    expect(await at('')).toEqual(one);
    expect(await at('Display')).toEqual([two[0] + 12, two[1] + 4].map(rounded));
    expect(open.design.implementations[0].connections[0]).toMatchObject({ x, y });

    // They are above each other there: the one takes the other along as before.
    const connector = (await open.read('')).footprints.find(({ part }) => part.designator === 'J1')!;
    await open.change({ op: 'moveParts', parts: [connector.handle], matrix: [1, 0, 0, 1, 7, 3], tracks: [], lost: [] });
    expect(await at('Display')).toEqual([two[0] + 19, two[1] + 7].map(rounded));
  });

  it('has the side of a connector from the stack: FLIP turns the parts beside it over, and says so', async () => {
    const open = await divided();
    const sides = async (): Promise<Record<string, boolean>> => Object.fromEntries((await open.read('')).footprints.map(({ part }) => [part.designator, part.bottom]));
    const before = await sides();
    const handles = (await open.read('')).footprints.filter(({ part }) => ['J1', 'R1'].includes(part.designator)).map(({ handle }) => handle);
    expect(await open.change({ op: 'flip', handles }, '', handles)).toContain('pcbConnectorSide:J1');
    expect(await sides()).toEqual({ ...before, R1: !before['R1'] });
  });

  it('gets the supply as well when it is marked as one, with no symbol for it', async () => {
    const open = await divided();
    await open.change({ op: 'netMarks', nets: ['C'], supply: true });
    expect(open.design.nets.find(({ name }) => name === 'C')).toMatchObject({ supply: true });
    // C joins R3 and R4 alone, both on the second board: nothing new crosses.
    expect(await carried(open, '', 'J1')).toEqual(['B']);
    await open.send(['R4'], '', 'Display');
    expect(await carried(open, '', 'J1')).toEqual(['B', 'C']);
    expect(await carried(open, 'Display', 'J2')).toEqual(['B', 'C']);
    // B's, and none for C.
    expect((await open.symbols()).map(([, signals]) => signals)).toEqual([1]);
  });
});

describe('what the page shows of the connections', () => {
  const wiring = async (open: OpenDesign): Promise<PcbConnectionsState> => (await pcbBoardState(open.host, open.board(''))).wiring;
  const found = async (open: OpenDesign, ...codes: string[]): Promise<[string, ...string[]][]> =>
    (await pcbCheck(open.host)).filter(({ code }) => codes.includes(code)).map(({ code, args }) => [code, ...args]);

  it('is each with its connectors, its pins and the stack it is in', async () => {
    const open = await divided();
    const [main, display] = open.design.boards.map(({ id }) => id);
    const { connections, stacks, waiting, apart, nets } = await wiring(open);
    expect(connections).toHaveLength(1);
    expect(connections[0]).toMatchObject({ kind: 'stacked', own: false, ownCurrent: false, stack: stacks[0].id });
    expect(connections[0].plugs.map(({ board, designator, state }) => [board, designator, state])).toEqual([[main, 'J1', 'placed'], [display, 'J2', 'placed']]);
    const [contact] = connections[0].contacts.filter(({ net }) => net !== 0);
    expect(contact).toMatchObject({ name: 'B', supply: false, extra: false, users: [main, display], uses: ['used', 'used'] });
    expect(stacks[0].boards).toEqual([{ board: main, flipped: false }, { board: display, flipped: false }]);
    expect([waiting, apart]).toEqual([[], []]);
    // The two pins at the ends of the chain are nets of their own.
    expect(nets.map(({ name }) => name).sort()).toEqual(['A', 'B', 'C', 'Net-(R1-1)', 'Net-(R4-2)']);
    expect(await found(open, 'connectionFull', 'connectorMissing', 'connectorFrozen', 'supplyApart', 'netAcrossBoards', 'boardSymbolOpen')).toEqual([]);
  });

  it('is what a net joins as well: the parts on each board, and the connectors between them', async () => {
    const open = await divided();
    const [main, display] = open.design.boards.map(({ id }) => id);
    const all = await designPlan(open.host, open.document, open.design);
    const { ends } = netAbout(all, all.implementations[0], 'B');
    expect(ends.map(({ name, board, connector }) => [name.split('.')[0], board, connector]).sort()).toEqual([
      ['J1', main, true],
      ['J2', display, true],
      ['R2', main, false],
      ['R3', display, false],
    ]);
    expect(netAbout(all, all.implementations[0], 'Nothing')).toEqual({ net: 'Nothing', ends: [] });
  });

  it('is a supply that stands on two boards with nothing between them, until a connection of the user takes it', async () => {
    const open = await chain();
    await open.change({ op: 'netMarks', nets: ['B'], supply: true });
    await open.send(['R3', 'R4'], { name: 'Display', copperLayers: 2 });
    const [main, display] = open.design.boards.map(({ id }) => id);
    expect((await wiring(open)).apart).toEqual([{ name: 'B', boards: [main, display] }]);
    expect(await found(open, 'supplyApart')).toEqual([['supplyApart', 'B', boardRef(main), boardRef(display)]]);

    await open.connection({ do: 'new', boards: [main, display], kind: PcbConnectionKind.Stacked, nets: 1 });
    const { connections, apart } = await wiring(open);
    expect(apart).toEqual([]);
    expect(connections[0]).toMatchObject({ own: true, pins: 2 });
    expect(await carried(open, 'Display', 'J2')).toEqual(['B']);
    expect(await found(open, 'supplyApart')).toEqual([]);
  });

  it('is a supply that asks for more pins than its connector can have', async () => {
    const open = await divided();
    await open.change({ op: 'netMarks', nets: ['C'], supply: true, current: 100 });
    await open.send(['R4'], '', 'Display');
    const { connections, waiting } = await wiring(open);
    expect(waiting).toEqual(['C']);
    // Every pin but B's, at 1 A each.
    expect(connections[0].pins).toBe(40);
    expect(await found(open, 'connectionFull', 'connectionCurrent')).toEqual([['connectionCurrent', 'C', '39', '100']]);
  });

  it('is a connector that was taken off its board, and comes back when the user asks', async () => {
    const open = await divided();
    const [{ id }] = open.design.implementations[0].connections;
    await open.eraseFootprints('J2');
    expect((await wiring(open)).connections[0].plugs.map(({ state }) => state)).toEqual(['placed', 'missing']);
    expect(await found(open, 'connectorMissing')).toEqual([['connectorMissing', 'J2', boardRef(open.board('Display').id)]]);
    await open.connection({ do: 'again', connection: id });
    expect((await wiring(open)).connections[0].plugs.map(({ state }) => state)).toEqual(['placed', 'placed']);
  });

  it('is a connector on a frozen board that is not as its connection is now', async () => {
    const open = await divided();
    const [{ id }] = open.design.implementations[0].connections;
    await open.change({ op: 'freeze', frozen: true }, 'Display');
    await open.connection({ do: 'pins', connection: id, pins: 6 });
    expect((await wiring(open)).connections[0].plugs.map(({ state }) => state)).toEqual(['placed', 'differs']);
    expect(await found(open, 'connectorFrozen')).toEqual([['connectorFrozen', 'J2', boardRef(open.board('Display').id)]]);
    await open.change({ op: 'freeze', frozen: false }, 'Display');
    expect((await wiring(open)).connections[0].plugs.map(({ state }) => state)).toEqual(['placed', 'placed']);
  });
});

describe('a board connection symbol', () => {
  const ladder = async (): Promise<OpenDesign> => {
    const open = new OpenDesign(LADDER);
    await open.placeAll();
    return open;
  };
  const joins = async (open: OpenDesign): Promise<(readonly string[])[]> => (await pcbCheck(open.host)).filter(({ code }) => code === 'boardSymbolOpen').map(({ args }) => args);

  it('goes in the wires that are selected, and says what still joins its sides', async () => {
    const open = await ladder();
    expect(await open.change({ op: 'boardSymbol' }, '', ['FFFFFF'])).toEqual(['pcbBoardSymbolNoWires']);
    await open.change({ op: 'boardSymbol' }, '', await open.wires('A'));
    expect((await open.symbols()).map(([, signals]) => signals)).toEqual([1]);
    const [marker, ...more] = await joins(open);
    expect(more).toEqual([]);
    expect([marker[0], ...marker.slice(1).sort()]).toEqual(['B', 'R1', 'R2']);
    await open.undo();
    expect(await open.symbols()).toEqual([]);
    expect(await joins(open)).toEqual([]);
  });

  it('is completed with the nets that are left, and the parts on its sides can go to two boards', async () => {
    const open = await ladder();
    await open.change({ op: 'boardSymbol' }, '', await open.wires('A'));
    const [[handle]] = await open.symbols();
    expect(await open.change({ op: 'completeSymbol', handle: 'FFFFFF' })).toEqual(['pcbCompleteSymbolNone']);
    await open.change({ op: 'completeSymbol', handle });
    expect(await joins(open)).toEqual([]);
    expect((await open.symbols()).reduce((sum, [, signals]) => sum + signals, 0)).toBe(2);
    expect(await open.change({ op: 'completeSymbol', handle: (await open.symbols())[0][0] })).toEqual(['pcbCompleteSymbolDone']);

    await open.send(['R2'], { name: 'Display', copperLayers: 2 }, '', false);
    expect(await carried(open, 'Display', 'J2')).toEqual(['A', 'B']);
  });

  it('stands beside the sheet\'s drawing where only a name joins the parts, with a name for each side', async () => {
    const open = new OpenDesign(NAMED);
    await open.placeAll();
    await open.send(['R3', 'R4'], { name: 'Display', copperLayers: 2 });
    expect((await open.symbols()).map(([, signals]) => signals)).toEqual([1]);
    expect(await open.signalNames()).toEqual(['SIG']);
    expect(await open.partsOn()).toEqual({ '': ['J1', 'R1', 'R2'], Display: ['J2', 'R3', 'R4'] });
    expect([await carried(open, '', 'J1'), await carried(open, 'Display', 'J2')]).toEqual([['SIG'], ['SIG']]);
    // The two names are what the symbol is for.
    const codes = (await pcbCheck(open.host)).map(({ code }) => code);
    expect(['netAcrossBoards', 'boardSymbolOpen', 'multipleNames'].filter((code) => codes.includes(code))).toEqual([]);
    await open.undo();
    expect([await open.symbols(), await open.partsOn()]).toEqual([[], { '': ['R1', 'R2', 'R3', 'R4'] }]);
  });

  it('has the name of its net beside each signal, also after the net gets another', async () => {
    const open = await ladder();
    await open.change({ op: 'boardSymbol' }, '', await open.wires('A'));
    expect(await open.signalNames()).toEqual(['A']);
    await open.relabel('A', 'CLK');
    expect(await open.signalNames()).toEqual(['CLK']);
    await open.undo();
    expect(await open.signalNames()).toEqual(['A']);
  });

  it('is asked for where a signal goes from one board to another without one', async () => {
    const open = new OpenDesign(CHAIN);
    await open.boards({ do: 'new', board: { name: 'Display', copperLayers: 2 } });
    // Placed on the boards instead of sent to them: nothing cuts the net between R2 and R3.
    const put = async (board: string, ...designators: string[]): Promise<string[]> =>
      open.change({ op: 'arrange', place: (await open.ids(...designators)).map((part, at) => ({ part, at: [10 * (at + 1), 10], rotation: 0, bottom: false })), move: [] }, board);
    await put('', 'R1', 'R2');
    await put('Display', 'R3', 'R4');
    expect(await open.partsOn()).toEqual({ '': ['R1', 'R2'], Display: ['R3', 'R4'] });
    const across = (await pcbCheck(open.host)).filter(({ code }) => code === 'netAcrossBoards').map(({ args }) => args[0]);
    expect(across).toEqual(['B']);
    expect(open.design.implementations[0].connections).toEqual([]);
  });
});

describe('an implementation copied from another', () => {
  const copied = async (): Promise<OpenDesign> => {
    const open = await divided();
    await open.boards({ do: 'newImplementation', name: 'Product', board: { name: '', copperLayers: 2 }, copyOf: open.design.implementations[0].id });
    return open;
  };
  const boardsOfIt = (open: OpenDesign, at: number): PcbBoard[] => open.design.implementations[at].boards.map((id) => open.design.boards.find((board) => board.id === id)!);

  it('has the same boards with the same parts in the same places, and connectors of its own', async () => {
    const open = await copied();
    expect(open.design.implementations.map(({ name }) => name)[1]).toBe('Product');
    const [was, is] = [boardsOfIt(open, 0), boardsOfIt(open, 1)];
    expect(is.map(({ name }) => name)).toEqual(was.map(({ name }) => name));
    expect(new Set([...was, ...is].map(({ layout }) => layout)).size).toBe(4);
    for (const [at, board] of was.entries()) expect(await places(open, is[at])).toEqual(await places(open, board));
    const plugs = open.design.implementations.map(({ connections }) => connections.flatMap((connection) => connection.plugs.map(({ part }) => part)));
    expect(plugs.map(({ length }) => length)).toEqual([2, 2]);
    expect(new Set(plugs.flat()).size).toBe(4);
    await open.undo();
    expect([open.design.implementations.length, open.design.boards.length]).toEqual([1, 2]);
  });

  it('is renamed, and taken away with its boards and their layouts; the last one stays', async () => {
    const open = await copied();
    const [first, second] = open.design.implementations.map(({ id }) => id);
    const parts = [await open.partsOn(0), await open.partsOn(1)];
    const layouts = open.document.layouts().length;
    await open.boards({ do: 'renameImplementation', implementation: second, name: 'Series' });
    expect(open.design.implementations[1].name).toBe('Series');

    await open.boards({ do: 'deleteImplementation', implementation: second });
    expect([open.design.implementations.length, open.design.boards.length, open.document.layouts().length]).toEqual([1, 2, layouts - 2]);
    expect(await open.partsOn(0)).toEqual(parts[0]);
    expect(await open.boards({ do: 'deleteImplementation', implementation: first })).toEqual(['pcbBoardLast']);

    await open.undo();
    expect([await open.partsOn(0), await open.partsOn(1)]).toEqual(parts);
  });

  it('has one viewport of the paper in each layout, as every layout has', async () => {
    const open = await copied();
    const [was, is] = open.design.implementations.map(({ boards }) => boards.map((id) => open.design.boards.find((board) => board.id === id)!));
    const papers = async (board: PcbBoard): Promise<number> => {
      const space = boardSpace(open.document, board)!;
      const { blockRecords } = await open.host.freshDocument!(hexOf(space.handle), []);
      return blockRecords.entries().find(({ handle }) => handle === space.handle)!.entities.filter((entity) => entity instanceof Viewport && entity.representsPaper).length;
    };
    // The second board of each stands in a layout of its own.
    expect(await papers(is[1])).toBe(await papers(was[1]));
    expect(await papers(is[0])).toBeLessThanOrEqual(1);
  });

  it('counts its own connectors in its parts list, and those of no other', async () => {
    const open = await copied();
    const [first, second] = [boardsOfIt(open, 0)[0], boardsOfIt(open, 1)[0]];
    for (const board of [first, second]) {
      const parts = await pcbBom(open.host, open.document, open.design, board);
      expect(parts.map(({ designator }) => designator)).toEqual(['J1', 'J2', 'R1', 'R2', 'R3', 'R4']);
      expect(parts.every(({ placed }) => placed)).toBe(true);
    }
  });

  it('may have another footprint for a part, which the other keeps', async () => {
    const open = await copied();
    const [r1] = await open.ids('R1');
    const [component] = open.design.components.filter(({ prefix }) => prefix === 'R');
    const [{ block }] = component.footprints;
    // A component with one footprint has no other to choose: the same again changes nothing.
    await open.boards({ do: 'footprint', parts: [r1], footprint: block }, boardsOfIt(open, 1)[0]);
    expect(open.design.implementations.map(({ footprints }) => footprints.length)).toEqual([0, 0]);
  });

  it('takes a footprint of the library, with its block, for one implementation', async () => {
    const open = await copied();
    const drawing = footprintToDrawing(partTemplate(readDxf(newDrawingBytes()).document, 'Footprint'), connectorFootprint({ family: 'p254', rows: 1, pins: 2, mount: 'pins' }), { source: 'mercator' });
    const library = { block: 'R_Axial', pinPads: ['1', '2'].map((pin) => ({ gate: 'G$1', pin, pads: [pin] })), body: null, payload: partBlockPayload(drawing, 'R_Axial', 'axial') };
    const [first, second] = [boardsOfIt(open, 0)[0], boardsOfIt(open, 1)[0]];
    const blockOf = async (board: PcbBoard): Promise<string> => (await open.read(board)).footprints.find(({ part }) => part.designator === 'R1')!.block;
    const before = [await blockOf(first), (await places(open, second))['R1']];
    await open.boards({ do: 'footprint', parts: await open.ids('R1'), footprint: 'R_Axial', library }, second);
    expect([await blockOf(first), await blockOf(second)]).toEqual([before[0], 'R_Axial']);
    expect((await places(open, second))['R1']).toEqual(before[1]);
    expect((await open.read(second)).pads.filter(({ designator }) => designator === 'R1').map(({ net }) => open.design.nets.find(({ id }) => id === net)?.name ?? '')).toContain('A');
    await open.undo();
    expect([await blockOf(second), open.document.blockRecords.get('R_Axial')]).toEqual([before[0], null]);
  });

  it('names a wired pin that the footprint chosen for its part has no pad for, when it is chosen and in the electrical check', async () => {
    const open = await copied();
    const drawing = footprintToDrawing(partTemplate(readDxf(newDrawingBytes()).document, 'Footprint'), connectorFootprint({ family: 'p254', rows: 1, pins: 2, mount: 'pins' }), { source: 'mercator' });
    const library = { block: 'R_Axial', pinPads: [['1', '1'], ['2', 'K']].map(([number, pad]) => ({ gate: 'G$1', pin: number, pads: [pad] })), body: null, payload: partBlockPayload(drawing, 'R_Axial', 'axial') };
    const found = async () => (await pcbCheck(open.host)).filter(({ code }) => code === 'pinNoPad').map(({ severity, args }) => [severity, ...args]);
    expect(await found()).toEqual([]);
    const said = vi.spyOn(open.host, 'post');
    await open.boards({ do: 'footprint', parts: await open.ids('R1'), footprint: 'R_Axial', library }, boardsOfIt(open, 1)[0]);
    expect(said).toHaveBeenCalledWith({ type: 'said', message: 'pcbPinNoPad:R1:2:R_Axial' });
    expect(await found()).toEqual([['error', 'R1', '2', 'R_Axial']]);
  });

  it('keeps the texts of a part on the bottom readable from there, when it gets another footprint and when a layout is taken over onto it', async () => {
    const open = await copied();
    const drawing = footprintToDrawing(partTemplate(readDxf(newDrawingBytes()).document, 'Footprint'), connectorFootprint({ family: 'p254', rows: 1, pins: 2, mount: 'pins' }), { source: 'mercator' });
    const library = { block: 'R_Axial', pinPads: ['1', '2'].map((pin) => ({ gate: 'G$1', pin, pads: [pin] })), body: null, payload: partBlockPayload(drawing, 'R_Axial', 'axial') };
    const [first, second] = [boardsOfIt(open, 0)[0], boardsOfIt(open, 1)[0]];
    const r1Of = async (board: PcbBoard) => {
      const { footprints, cellOf } = await open.read(board);
      const { handle, block, part } = footprints.find((footprint) => footprint.part.designator === 'R1')!;
      const [{ entity }] = await copiesOf(open.host, [{ handle, cell: cellOf.get(handle) ?? null }]);
      const texts = (entity as Insert).attributes.filter(({ value }) => value !== '');
      return { handle, block, bottom: part.bottom, backward: texts.map(({ mirror }) => (mirror & TextMirrorFlag.Backward) !== 0) };
    };
    const flip = async (board: PcbBoard): Promise<void> => {
      const { handle } = await r1Of(board);
      await open.change({ op: 'flip', handles: [handle] }, board, [handle]);
    };
    await flip(second);
    await open.boards({ do: 'footprint', parts: await open.ids('R1'), footprint: 'R_Axial', library }, second);
    const swapped = await r1Of(second);
    expect([swapped.block, swapped.bottom]).toEqual(['R_Axial', true]);
    expect(swapped.backward.length).toBeGreaterThan(0);
    expect(swapped.backward).not.toContain(false);
    // Back to the top there, on the bottom in the first, and that layout taken over.
    await flip(second);
    expect((await r1Of(second)).backward).not.toContain(true);
    await flip(first);
    await open.boards({ do: 'takeLayout', from: first.id, copper: false, outline: false, rules: false }, second);
    const taken = await r1Of(second);
    expect([taken.block, taken.bottom]).toEqual(['R_Axial', true]);
    expect(taken.backward).not.toContain(false);
  });

  it('takes the layout of the other over: what moved there, and no more', async () => {
    const open = await copied();
    const [[from], [to]] = [boardsOfIt(open, 0), boardsOfIt(open, 1)];
    // The same on both: nothing to take.
    expect(await open.layout(to, null)).toMatchObject({ from: from.id, moves: [], same: 2, stays: [] });
    expect(await open.boards({ do: 'takeLayout', from: from.id, copper: true, outline: true, rules: false }, to)).toEqual(['pcbTakeLayoutSame']);

    const r1 = (await open.read(from)).footprints.find(({ part }) => part.designator === 'R1')!;
    await open.change({ op: 'moveParts', parts: [r1.handle], matrix: [0, 1, -1, 0, 30, 5], tracks: [], lost: [] }, from);
    expect((await open.layout(to, from))!.moves).toEqual(['R1']);
    expect((await places(open, to))['R1']).not.toEqual((await places(open, from))['R1']);
    await open.boards({ do: 'takeLayout', from: from.id, copper: true, outline: true, rules: false }, to);
    expect(await places(open, to)).toEqual(await places(open, from));
    await open.undo();
    expect((await open.layout(to, from))!.moves).toEqual(['R1']);
  });

  it('takes the tracks and vias between the parts over, to a connector that stands alike too', async () => {
    const open = await copied();
    const [[from], [to]] = [boardsOfIt(open, 0), boardsOfIt(open, 1)];
    const { pads } = await open.read(from);
    const net = open.design.nets.find(({ name }) => name === 'B')!.id;
    const [r2, j1] = ['R2', 'J1'].map((designator) => pads.find((pad) => pad.designator === designator && pad.net === net)!);
    // Down to the other side, up again and down on the way: the connector's pin is soldered on the bottom.
    const stops = [0, 1 / 4, 1 / 2, 3 / 4, 1].map((part): [number, number] => [r2.x + (j1.x - r2.x) * part, r2.y + (j1.y - r2.y) * part]);
    const tracks = [0, 1, 2, 3].map((at) => ({ copper: at % 2, width: 0.25, points: [...stops[at], ...stops[at + 1]] }));
    const vias = [stops[1], stops[2], stops[3]].map((at) => ({ at, diameter: 0.6, drill: 0.3, from: 0, to: 1 }));
    await open.change({ op: 'route', net, tracks, vias, moved: [] }, from);
    const copper = async (board: PcbBoard): Promise<string[][]> => {
      const model = await open.read(board);
      return [model.tracks.map((track) => [track.net, track.layer, ...track.points.map(rounded)].join()).sort(), model.vias.map((via) => [via.net, via.diameter, ...[via.x, via.y].map(rounded)].join()).sort()];
    };
    const drawn = await copper(from);
    expect(drawn.map(({ length }) => length)).toEqual([4, 3]);
    expect(await copper(to)).toEqual([[], []]);
    await open.boards({ do: 'takeLayout', from: from.id, copper: true, outline: false, rules: false }, to);
    expect(await copper(to)).toEqual(drawn);
    // Once is enough.
    expect(await open.boards({ do: 'takeLayout', from: from.id, copper: true, outline: false, rules: false }, to)).toEqual(['pcbTakeLayoutSame']);
  });
});

describe('a layout with a pour, taken over', () => {
  it('has what leads from its parts to the pour', async () => {
    const open = await divided();
    await open.boards({ do: 'newImplementation', name: 'Product', board: { name: '', copperLayers: 2 }, copyOf: open.design.implementations[0].id });
    const [from, to] = open.design.implementations.map(({ boards: [first] }) => open.design.boards.find(({ id }) => id === first)!);
    const net = open.design.nets.find(({ name }) => name === 'A')!.id;
    const pad = (await open.read(from)).pads.find(({ designator, net: own }) => designator === 'R1' && own === net)!;
    const end: [number, number] = [pad.x, pad.y + 3];
    await open.change({ op: 'zone', vertices: [[-20, -20], [80, -20], [80, 60], [-20, 60]], zone: { net, copper: 1, priority: 0, clearance: 0.2, minWidth: 0.2, connection: 2, removeIslands: true } }, from);
    await open.change({ op: 'route', net, tracks: [{ copper: 0, width: 0.25, points: [pad.x, pad.y, ...end] }], vias: [{ at: end, diameter: 0.6, drill: 0.3, from: 0, to: 1 }], moved: [] }, from);
    await open.boards({ do: 'takeLayout', from: from.id, copper: true, outline: false, rules: false }, to);
    const { zones, tracks, vias } = await open.read(to);
    expect([zones.length, tracks.length, vias.length]).toEqual([1, 1, 1]);
    expect(await open.boards({ do: 'takeLayout', from: from.id, copper: true, outline: false, rules: false }, to)).toEqual(['pcbTakeLayoutSame']);
  });
});

describe('a second outline beside the board', () => {
  it('becomes a board of its own with what stands in it, as one step', async () => {
    const open = await chain();
    await open.change({ op: 'outline', vertices: box(0, 0, 25, 40) });
    await open.change({ op: 'outline', vertices: box(26, 4, 50, 20) });
    const said = await open.change({ op: 'splitOutline', name: 'Board 2' });
    expect(said).toContain('pcbSent:2');
    expect(await open.partsOn()).toEqual({ '': ['J1', 'R1', 'R2'], 'Board 2': ['J2', 'R3', 'R4'] });
    for (const board of ['', 'Board 2']) expect((await open.read(board)).outlines).toHaveLength(1);
    await open.undo();
    expect(open.design.boards).toHaveLength(1);
    expect((await open.read('')).outlines).toHaveLength(2);
  });

  it('is refused when there is none', async () => {
    const open = await chain();
    await open.change({ op: 'outline', vertices: box(0, 0, 50, 40) });
    expect(await open.change({ op: 'splitOutline', name: 'Board 2' })).toEqual(['pcbNoOutlineBeside']);
  });
});

describe('the files of one board', () => {
  it('have its own parts only', async () => {
    const open = await divided();
    const choice = { fab: 'jlcpcb' as const, name: 'Test', date: '2026-12-19T10:00:00Z', version: '1', job: false, bom: true, cpl: true, ipcD356: false, gerberX3: false, ipc2581: false, rotationOffsets: {}, bottomParts: '' as const };
    const files = await pcbFab(open.host, open.document, open.design, open.board('Display'), choice);
    const bom = files.find(({ name }) => /bom/i.test(name))!.text;
    expect(['R1', 'R2', 'R3', 'R4', 'J1', 'J2'].filter((designator) => bom.includes(designator))).toEqual(['R3', 'R4', 'J2']);
  });

  it('are totalled over the boards, with the parts that are sent to none of them', async () => {
    const open = await divided();
    const listed = async (): Promise<string[]> => {
      const { text } = await pcbTotalBom(open.host, open.document, open.design, open.board(''), 'Test', 'jlcpcb');
      return ['R1', 'R2', 'R3', 'R4', 'J1', 'J2'].filter((designator) => text.includes(designator));
    };
    expect(await listed()).toEqual(['R1', 'R2', 'R3', 'R4', 'J1', 'J2']);
    await open.change({ op: 'send', parts: await open.ids('R4'), board: ON_NO_BOARD, cut: true }, 'Display');
    expect(await open.partsOn()).toEqual({ '': ['J1', 'R1', 'R2'], Display: ['J2', 'R3'] });
    expect(await listed()).toEqual(['R1', 'R2', 'R3', 'R4', 'J1', 'J2']);
  });
});
