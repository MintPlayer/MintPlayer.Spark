import { PcbRules } from '@mintplayer/mercator-cad';
import { makerOf, sizesOf, type PcbMakerCopy } from '@mintplayer/mercator-snap';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PcbMarker } from '../annotate/annotation.protocol';
import type { BoardPadItem } from './pcb-board-items';
import { pcbBoardState } from './pcb-board';
import { pcbDrc } from './pcb-board-view';
import { CHAIN, LEADED, OpenDesign } from './pcb-design-test-kit';

// A hole with a component's lead in it (docs/mercator_pcb_quality_PRD.md §4.3): plated or not, the copper it has, what the check says of a track on the
// wrong side, and the repairs of the Checks window.

const [TOP, BOTTOM] = [1, 2];

const maker = (id: string, over: Partial<PcbMakerCopy>): PcbMakerCopy => {
  const none = makerOf(new PcbRules());
  return { ...none, id: `pcbmakers/${id}`, name: id, checked: '2026-12-01', ...over, minimums: { ...none.minimums, ...over.minimums } };
};
/** Plates every hole, and one that plates none and has two sizes of rivets. */
const FAB = maker('fab', { platesHoles: true });
const RIVETS = maker('rivets', { platesHoles: false, viaDrills: [0.6, 1], minimums: { ...makerOf(new PcbRules()).minimums, minViaDrill: 0.6, minViaAnnularRing: 0.5 } });

/** Two resistors with leads, 20 mm apart, on a board that this maker makes. */
async function leaded(madeBy: PcbMakerCopy, plated = true): Promise<OpenDesign> {
  const open = new OpenDesign(LEADED, '', plated);
  await open.placeAll(20);
  await make(open, madeBy);
  return open;
}
const make = (open: OpenDesign, madeBy: PcbMakerCopy): Promise<string[]> => {
  const board = open.board('').id;
  return open.change({ op: 'maker', choice: { level: 'board', board, own: true }, boards: [{ board, maker: madeBy }] });
};

async function pad(open: OpenDesign, name: string): Promise<BoardPadItem> {
  const found = (await open.read('')).pads.find(({ designator, number }) => `${designator}-${number}` === name);
  if (found === undefined) throw new Error(`There is no pad ${name}.`);
  return found;
}
const copperOf = async (open: OpenDesign, name: string): Promise<[layers: number, plated: boolean]> => {
  const { layers, plated } = await pad(open, name);
  return [layers, plated];
};
const netOf = (open: OpenDesign, name: string): number => open.design.nets.find((net) => net.name === name)!.id;
const markersOf = async (open: OpenDesign, code: string): Promise<PcbMarker[]> => (await pcbDrc(open.host, open.document, open.design, open.board(''))).filter((marker) => marker.code === code);
const trackLayers = async (open: OpenDesign, net: number): Promise<number[]> => (await open.read('')).tracks.filter((track) => track.net === net).map(({ layer }) => layer);

/** The net between the two parts, A, as one track on a copper layer. */
async function join(open: OpenDesign, copper: number): Promise<void> {
  const [from, to] = [await pad(open, 'R1-2'), await pad(open, 'R2-1')];
  await open.change({ op: 'route', net: netOf(open, 'A'), tracks: [{ copper, width: 0.6, points: [from.x, from.y, to.x, to.y] }], vias: [], moved: [] });
}

afterEach(() => vi.unstubAllGlobals());

describe("the hole of a component's lead", () => {
  it('has copper on every layer where the maker can plate it, and on the soldering side alone where they cannot', async () => {
    const open = await leaded(FAB);
    expect(await copperOf(open, 'R1-1')).toEqual([TOP | BOTTOM, true]);
    await make(open, RIVETS);
    expect(await copperOf(open, 'R1-1')).toEqual([BOTTOM, false]);
    // Opposite the part: on the top, for one on the bottom.
    const { handle } = (await open.read('')).footprints.find(({ part }) => part.designator === 'R1')!;
    await open.change({ op: 'flip', handles: [handle] }, '', [handle]);
    expect([await copperOf(open, 'R1-1'), await copperOf(open, 'R2-1')]).toEqual([[TOP, false], [BOTTOM, false]]);
  });

  it('has its part drawn again by a maker that changes the copper it has, and by no other', async () => {
    const open = await leaded(RIVETS);
    const parts = (await open.read('')).footprints.map(({ handle }) => handle).sort();
    const drawnBy = async (madeBy: PcbMakerCopy): Promise<string[]> => {
      const edits = vi.spyOn(open.host, 'applyEdit');
      await make(open, madeBy);
      const operations = edits.mock.lastCall?.[0] ?? [];
      edits.mockRestore();
      return operations.flatMap(({ op, handle }) => (op === 'put' && parts.includes(handle) ? [handle] : [])).sort();
    };
    expect(await drawnBy(maker('rivets-2', { platesHoles: false }))).toEqual([]);
    expect(await drawnBy(FAB)).toEqual(parts);
    expect(await drawnBy(RIVETS)).toEqual(parts);
  });

  it('is not plated when its footprint does not say so, whoever makes the board', async () => {
    const open = await leaded(FAB, false);
    expect(await copperOf(open, 'R1-1')).toEqual([BOTTOM, false]);
  });

  it('is soldered on the one side that has copper; a surface part on the other has none', async () => {
    const setup = { copper: 1, copperBottom: true, thickness: 1.6, finish: '', weights: [] };
    const open = await leaded(RIVETS);
    await open.change({ op: 'stack', setup });
    const { copperCount, copperBottom } = await open.read('');
    expect([copperCount, copperBottom]).toEqual([1, true]);
    expect((await copperOf(open, 'R1-1'))[0]).toBe(1);
    expect(await markersOf(open, 'padNoCopper')).toEqual([]);

    const surface = new OpenDesign(CHAIN);
    await surface.placeAll();
    await surface.change({ op: 'stack', setup });
    expect((await copperOf(surface, 'R1-1'))[0]).toBe(0);
    expect((await markersOf(surface, 'padNoCopper')).map(({ args }) => args[0]).sort()).toEqual(['R1', 'R2', 'R3', 'R4']);
  });
});

describe('a track that ends where the lead is not soldered', () => {
  it('is an error at each pad, and none on the other side nor on a plated pad', async () => {
    const open = await leaded(RIVETS);
    await join(open, 0);
    const markers = await markersOf(open, 'padBodySide');
    expect(markers.map(({ args }) => args[0]).sort()).toEqual(['R1-2', 'R2-1']);
    await make(open, FAB);
    expect(await markersOf(open, 'padBodySide')).toEqual([]);
    const other = await leaded(RIVETS);
    await join(other, 1);
    expect(await markersOf(other, 'padBodySide')).toEqual([]);
  });

  it('goes to the other side as one step', async () => {
    const open = await leaded(RIVETS);
    await join(open, 0);
    const net = netOf(open, 'A');
    const [{ handles }] = await markersOf(open, 'padBodySide');
    expect(await open.change({ op: 'repair', repair: 'otherSide', handles })).toEqual([]);
    expect(await trackLayers(open, net)).toEqual([1]);
    expect(await markersOf(open, 'padBodySide')).toEqual([]);
    await open.undo();
    expect(await trackLayers(open, net)).toEqual([0]);
  });

  it('gets a via before the pad, and its last bit on the other side, as one step', async () => {
    const open = await leaded(RIVETS);
    await join(open, 0);
    for (const left of [1, 0]) {
      const [{ handles }] = await markersOf(open, 'padBodySide');
      expect(await open.change({ op: 'repair', repair: 'addVia', handles })).toEqual([]);
      expect(await markersOf(open, 'padBodySide')).toHaveLength(left);
    }
    const { vias } = await open.read('');
    // One of the rivets that there are.
    expect(vias.map(({ diameter, drill }) => [diameter, drill])).toEqual([[1.6, 0.6], [1.6, 0.6]]);
    expect(new Set(await trackLayers(open, netOf(open, 'A')))).toEqual(new Set([0, 1]));
    // A is joined; nobody routed B.
    expect((await markersOf(open, 'unroutedNet')).map(({ args }) => args[0])).toEqual(['B']);
    await open.undo();
    expect((await open.read('')).vias).toHaveLength(1);
  });

  it('stays where it is when something is in the way on the other side, and says so', async () => {
    const open = await leaded(RIVETS);
    const [from, to] = [await pad(open, 'R1-2'), await pad(open, 'R2-1')];
    const middle = (from.x + to.x) / 2;
    await open.change({ op: 'route', net: netOf(open, 'B'), tracks: [{ copper: 1, width: 0.6, points: [middle, from.y - 5, middle, from.y + 5] }], vias: [], moved: [] });
    await join(open, 0);
    const [{ handles }] = await markersOf(open, 'padBodySide');
    expect(await open.change({ op: 'repair', repair: 'otherSide', handles })).toEqual(['pcbOtherSideBlocked']);
    expect(await trackLayers(open, netOf(open, 'A'))).toEqual([0]);
  });

  it('is joined when the holes of the footprint are plated, for every part that has it', async () => {
    const open = await leaded(FAB, false);
    await join(open, 0);
    const [{ handles }] = await markersOf(open, 'padBodySide');
    await open.change({ op: 'repair', repair: 'plateHoles', handles });
    for (const name of ['R1-1', 'R1-2', 'R2-1', 'R2-2']) expect(await copperOf(open, name), name).toEqual([TOP | BOTTOM, true]);
    expect(await markersOf(open, 'padBodySide')).toEqual([]);
    await open.undo();
    expect(await copperOf(open, 'R2-2')).toEqual([BOTTOM, false]);
  });
});

describe('holes that a maker could plate, and that are not', () => {
  it('are counted, and plated all at once', async () => {
    const open = await leaded(RIVETS, false);
    const unplated = async () => (await pcbBoardState(open.host, open.board(''))).boards[0].unplated;
    // Nothing to offer while they can't.
    expect(await unplated()).toBe(0);
    await make(open, FAB);
    expect(await unplated()).toBe(4);
    await open.change({ op: 'repair', repair: 'plateAll', handles: [] });
    expect([await unplated(), await copperOf(open, 'R1-1'), await copperOf(open, 'R2-2')]).toEqual([0, [TOP | BOTTOM, true], [TOP | BOTTOM, true]]);
    await open.undo();
    expect(await unplated()).toBe(4);
  });
});

describe('a via under a part', () => {
  it("is an error where the maker can't have one, also without a courtyard", async () => {
    const open = await leaded(maker('wires', { viasUnderParts: false }));
    const via = (x: number, y: number) => ({ at: [x, y] as const, diameter: 0.8, drill: 0.4, from: 0, to: 1 });
    await open.change({ op: 'route', net: 0, tracks: [], vias: [via(20, 20), via(20, 30)], moved: [] });
    expect((await markersOf(open, 'viaUnderPart')).map(({ args }) => args)).toEqual([['R1']]);
    await make(open, FAB);
    expect(await markersOf(open, 'viaUnderPart')).toEqual([]);
  });
});

describe('a via without a rivet for it', () => {
  it('gets the nearest size that there is, and the others keep theirs', async () => {
    const open = await leaded(RIVETS);
    const at = async () => (await open.read('')).vias.map(({ diameter, drill }) => [diameter, drill]);
    const via = (x: number, diameter: number, drill: number) => ({ at: [x, 60] as const, diameter, drill, from: 0, to: 1 });
    await open.change({ op: 'route', net: 0, tracks: [], vias: [via(10, 0.6, 0.3), via(20, 3, 1)], moved: [] });
    expect((await markersOf(open, 'viaSize')).map(({ args }) => args)).toEqual([['0.3', '0.6, 1']]);
    expect(await open.change({ op: 'repair', repair: 'viaSizes', handles: [] })).toEqual(['pcbViasSized:1']);
    expect((await at()).sort()).toEqual([[1.6, 0.6], [3, 1]]);
    expect(await markersOf(open, 'viaSize')).toEqual([]);
    await open.undo();
    expect((await at()).sort()).toEqual([[0.6, 0.3], [3, 1]]);
  });
});

describe('another maker', () => {
  it('changes nothing that is drawn, is one step, and takes the errors of the one before with it', async () => {
    const open = await leaded(FAB);
    await join(open, 0);
    const drawn = async () => {
      const { tracks, vias, footprints } = await open.read('');
      return JSON.stringify([tracks, vias, footprints.map(({ x, y, rotation, part }) => [x, y, rotation, part.bottom])]);
    };
    const before = await drawn();
    await make(open, RIVETS);
    expect([await drawn(), open.board('').rules.maker, (await markersOf(open, 'padBodySide')).length]).toEqual([before, RIVETS.id, 2]);
    await open.undo();
    expect([open.board('').rules.maker, (await markersOf(open, 'padBodySide')).length]).toEqual([FAB.id, 0]);
    await open.redo();
    await make(open, FAB);
    expect(await markersOf(open, 'padBodySide')).toEqual([]);
  });

  it('leaves the net classes as the user wants them (docs/mercator_pcb_capabilities_PRD.md C-D12)', async () => {
    const open = await leaded(FAB);
    const thin = { id: 1, name: 'Thin', clearance: 0.2, trackWidth: 0.2, viaDiameter: 0.6, viaDrill: 0.3 };
    await open.change({ op: 'rules', rules: { sizes: sizesOf(open.board('').rules), netClass: {}, classes: [thin] } });
    const mine = open.board('').rules.maker;
    expect(await make(open, RIVETS)).toEqual([]);
    expect([mine, sizesOf(open.design.netClasses.find(({ id }) => id === 1)!)]).toEqual([FAB.id, sizesOf(thin)]);
  });

  it('comes to every board that follows, as one step', async () => {
    const open = await leaded(RIVETS);
    await open.boards({ do: 'new', board: { name: 'Display', copperLayers: 2 } });
    const [implementation] = open.design.implementations;
    const boards = open.design.boards.map(({ id }) => ({ board: id, maker: FAB }));
    await open.change({ op: 'maker', choice: { level: 'implementation', implementation: implementation.id, maker: FAB }, boards });
    expect(open.design.boards.map(({ rules }) => rules.maker)).toEqual([FAB.id, FAB.id]);
    expect(open.design.implementations[0].maker).toBe(FAB.id);
    await open.undo();
    expect(open.board('').rules.maker).toBe(RIVETS.id);
    expect(open.design.implementations[0].maker).toBe('');
  });
});
