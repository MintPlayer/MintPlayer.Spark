import { PcbComponent, PcbDesign, PcbFootprintChoice, PcbNet, PcbPinPads } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { boardSync, footprintPadNets, padKey, pinPads, pinsWithoutPad, planChanges, planNets, type BoardPartFacts, type NetFacts, type SchematicPartFacts, type SyncSide } from './pcb-board-sync';

// docs/mercator_pcb_PRD.md §5.6 B2 (D4): the board kept in step with the schematic.

/** A resistor with two footprints; the second maps pin 1 to pad 2 and pin 2 to pad 1. */
function design(nets: readonly [number, string][] = []): PcbDesign {
  const resistor = Object.assign(new PcbComponent(), { id: 1, name: 'R', prefix: 'R' });
  resistor.footprints = [
    Object.assign(new PcbFootprintChoice(), { block: 'R_0603' }),
    Object.assign(new PcbFootprintChoice(), {
      block: 'R_0805',
      pinPads: [
        Object.assign(new PcbPinPads(), { gate: 'A', pin: '1', pads: ['2'] }),
        Object.assign(new PcbPinPads(), { gate: 'A', pin: '2', pads: ['1'] }),
      ],
    }),
  ];
  const made = Object.assign(new PcbDesign(), { kind: 'Design' });
  made.components = [resistor];
  made.nets = nets.map(([id, name]) => Object.assign(new PcbNet(), { id, name }));
  return made;
}

const part = (id: number, footprint = 'R_0603', designator = `R${id}`): SchematicPartFacts => ({ id, component: 1, designator, footprint });
const pin = (part: number, number: string) => ({ part, gate: 'A', number });
const net = (name: string, ...pins: ReturnType<typeof pin>[]): NetFacts => ({ name, pins });
const onBoard = (handle: string, id: number, padNets: [string, number][], footprint = 'R_0603'): BoardPartFacts => ({ handle, id, footprint, padNets });

/** The plan of a design that is built in one way. */
function sync(design: PcbDesign, parts: readonly SchematicPartFacts[], board: readonly BoardPartFacts[], nets: readonly NetFacts[]) {
  const side: SyncSide = { parts, board, nets };
  const plan = planNets(design, [side]);
  return { ...plan, ...boardSync(design, side, plan) };
}

describe('the board kept in step (§5.6 B2)', () => {
  it('puts a new part in the tray, gives its nets new ids, and changes nothing on the board', () => {
    const plan = sync(design(), [part(2, 'R_0603', 'R2'), part(1)], [], [net('VCC', pin(1, '1'), pin(2, '1')), net('GND', pin(1, '2'))]);
    expect(plan.unplaced).toEqual([1, 2]);
    expect(plan.nets.map((n) => [n.id, n.name])).toEqual([[1, 'VCC'], [2, 'GND']]);
    expect(plan.netsChanged).toBe(true);
    expect([plan.remove, plan.swap, plan.padNets]).toEqual([[], [], []]);
    expect(footprintPadNets(plan, 1, ['2', '1'])).toEqual([['1', 1], ['2', 2]]);
  });

  it('takes a deleted part off the board, and one that lost its footprint', () => {
    const plan = sync(design([[1, 'VCC']]), [part(2, '')], [onBoard('A1', 1, [['1', 1]]), onBoard('A2', 2, [['1', 0]])], []);
    expect(plan.remove).toEqual(['A1', 'A2']);
    expect(plan.unplaced).toEqual([]);
  });

  it('keeps a part placed on the board first while no sheet has it, and treats it as any part once one does (D26)', () => {
    const waiting = (handle: string, id: number): BoardPartFacts => ({ ...onBoard(handle, id, []), waiting: true });
    // The owner's report (2026-12-17): two parts placed on the board, none on a sheet; both stay, the second's place took nothing away.
    const first = sync(design(), [], [waiting('B1', 6), waiting('B2', 7)], []);
    expect([first.remove, first.swap, first.padNets, first.unplaced]).toEqual([[], [], [], []]);
    // Its gate placed on a sheet: its pads take the schematic's nets, as any part's do.
    const placed = sync(design(), [part(6)], [waiting('B1', 6)], [net('VCC', pin(6, '1'))]);
    expect(placed.remove).toEqual([]);
    expect(placed.padNets).toEqual([{ handle: 'B1', padNets: [['1', 1]] }]);
  });

  it('swaps a footprint for the one the part chose, and maps its pins to the new pads', () => {
    const plan = sync(design([[1, 'VCC']]), [part(1, 'R_0805')], [onBoard('A1', 1, [['1', 1], ['2', 0]])], [net('VCC', pin(1, '1'))]);
    expect(plan.swap).toEqual([{ handle: 'A1', footprint: 'R_0805' }]);
    // Pin 1 is pad 2 on the 0805: the net moves to it, and the old pad's id is kept, matched by the shared pad... none is shared,
    // so the name keeps it.
    expect(plan.nets.map((n) => [n.id, n.name])).toEqual([[1, 'VCC']]);
    expect(plan.netOfPad.get(padKey(1, '2'))).toBe(1);
    expect(plan.padNets).toEqual([{ handle: 'A1', padNets: [['1', 0], ['2', 1]] }]);
  });

  it('keeps a net\'s id when its label is renamed, and its class', () => {
    const before = design([[7, 'SDA']]);
    before.nets[0].netClass = 3;
    const plan = sync(before, [part(1), part(2)], [onBoard('A1', 1, [['1', 7], ['2', 0]]), onBoard('A2', 2, [['1', 7], ['2', 0]])], [net('I2C_SDA', pin(1, '1'), pin(2, '1'))]);
    expect(plan.nets.map((n) => [n.id, n.name, n.netClass])).toEqual([[7, 'I2C_SDA', 3]]);
    expect(plan.padNets).toEqual([]);
    expect([plan.netsChanged, planChanges(plan)]).toEqual([true, 0]);
  });

  it('gives a split net\'s larger half the old id, and the smaller a new one', () => {
    const pads: [string, number][] = [['1', 5], ['2', 0]];
    const board = [onBoard('A1', 1, pads), onBoard('A2', 2, pads), onBoard('A3', 3, pads)];
    const plan = sync(design([[5, 'N']]), [part(1), part(2), part(3)], board, [net('N', pin(1, '1'), pin(2, '1')), net('M', pin(3, '1'))]);
    expect(plan.nets.map((n) => [n.id, n.name])).toEqual([[5, 'N'], [6, 'M']]);
    expect(plan.padNets).toEqual([{ handle: 'A3', padNets: [['1', 6], ['2', 0]] }]);
  });

  it('keeps every net\'s id through a library update that leaves the pads as they were (followups PRD D1, #878)', () => {
    // The demo's board: two parts on two nets, routed. The update gives the same footprints again; the pads keep their nets.
    const pads = (one: number, two: number): [string, number][] => [['1', one], ['2', two]];
    const board = [onBoard('A1', 1, pads(55, 46)), onBoard('A2', 2, pads(55, 46))];
    const nets = [net('', pin(1, '1'), pin(2, '1')), net('GND', pin(1, '2'), pin(2, '2'))];
    const plan = sync(design([[46, 'GND'], [55, '']]), [part(1), part(2)], board, nets);
    expect(plan.nets.map((n) => [n.id, n.name])).toEqual([[46, 'GND'], [55, '']]);
    expect([plan.netsChanged, plan.padNets, plan.renumbered.size]).toEqual([false, [], 0]);
  });

  it('moves the copper of a net merged into another to the net that took its pads, and of a net that is gone to none (D1)', () => {
    // Nets 5 and 6 joined by a wire: 5 has more of the pads and keeps its id; 6's copper follows to 5. Net 9's part was deleted.
    const board = [onBoard('A1', 1, [['1', 5], ['2', 0]]), onBoard('A2', 2, [['1', 5], ['2', 0]]), onBoard('A3', 3, [['1', 6], ['2', 9]])];
    const plan = sync(design([[5, 'A'], [6, 'B'], [9, 'C']]), [part(1), part(2), part(3)], board, [net('A', pin(1, '1'), pin(2, '1'), pin(3, '1'))]);
    expect(plan.nets.map((n) => n.id)).toEqual([5]);
    expect([...plan.renumbered]).toEqual([
      [6, 5],
      [9, 0],
    ]);
  });

  it('gives an old net of the same name its id when two old nets share as many pads (D1)', () => {
    const board = [onBoard('A1', 1, [['1', 3], ['2', 0]]), onBoard('A2', 2, [['1', 4], ['2', 0]])];
    const plan = sync(design([[3, 'X'], [4, 'GND']]), [part(1), part(2)], board, [net('GND', pin(1, '1'), pin(2, '1'))]);
    expect(plan.nets.map((n) => [n.id, n.name])).toEqual([[4, 'GND']]);
    expect([...plan.renumbered]).toEqual([[3, 4]]);
  });

  it('gives a footprint the pads its block has now: a pad an update took away goes, a new one takes its net (D3)', () => {
    const now: BoardPartFacts = { ...onBoard('A1', 1, [['1', 1], ['2', 0], ['3', 0]]), pads: ['1', '2'] };
    const plan = sync(design([[1, 'VCC'], [2, 'GND']]), [part(1)], [now], [net('VCC', pin(1, '1')), net('GND', pin(1, '2'))]);
    expect(plan.padNets).toEqual([{ handle: 'A1', padNets: [['1', 1], ['2', 2]] }]);
  });

  it('counts what a plan changes on one board', () => {
    const plan = sync(design(), [part(2, 'R_0805')], [onBoard('A1', 1, []), onBoard('A2', 2, [])], [net('VCC', pin(2, '1'))]);
    expect([planChanges(plan), planChanges(plan, (handle) => handle === 'A1'), planChanges(plan, () => false)]).toEqual([3, 1, 0]);
  });

  it('reads a pin\'s pads from the footprint\'s map, else the pad of its number', () => {
    const component = design().components[0];
    expect(pinPads(component, 'R_0805', 'A', '1')).toEqual(['2']);
    expect(pinPads(component, 'R_0603', 'A', '1')).toEqual(['1']);
    expect(pinPads(undefined, 'X', 'A', '3')).toEqual(['3']);
  });
});

// docs/mercator_multi_board_PRD.md D6, D42: a net is one net on the boards of every implementation.
describe('a wired pin without a pad', () => {
  const nets = [net('A', pin(1, '1'), pin(2, '1')), net('B', pin(1, '3'), pin(2, '2')), net('OPEN', pin(2, '4'))];
  const pads = (numbers: Record<string, string[]>) => (footprint: string): string[] | undefined => numbers[footprint];

  it('is named with its part and footprint, and one without a wire is not', () => {
    const found = pinsWithoutPad(design(), [part(1), part(2)], nets, pads({ R_0603: ['1', '2'] }));
    expect(found).toEqual([{ part: 1, gate: 'A', number: '3', designator: 'R1', footprint: 'R_0603' }]);
  });

  it('goes by the footprint\'s own map, and is content with one of a pin\'s pads', () => {
    const made = design();
    made.components[0].footprints[1].pinPads[0].pads = ['2', 'TAB'];
    made.components[0].footprints[1].pinPads[1].pads = ['K'];
    const found = pinsWithoutPad(made, [part(1, 'R_0805')], [net('A', pin(1, '1'), pin(1, '2'))], pads({ R_0805: ['1', '2'] }));
    expect(found.map(({ number }) => number)).toEqual(['2']);
  });

  it('is not looked for on a part without a footprint, or with one that is not in the drawing', () => {
    expect(pinsWithoutPad(design(), [part(1, ''), part(2, 'Gone')], nets, pads({}))).toEqual([]);
  });

  it('is named once when several gates share it', () => {
    const shared = ['A', 'B'].map((gate) => ({ part: 1, gate, number: '9' }));
    expect(pinsWithoutPad(design(), [part(1)], [{ name: 'GND', pins: shared }], pads({ R_0603: ['1', '2'] }))).toHaveLength(1);
  });
});

describe('the boards of several implementations', () => {
  const nets = [net('VCC', pin(1, '1'), pin(2, '1')), net('GND', pin(1, '2'), pin(2, '2'))];
  const pads = (one: number, two: number): [string, number][] => [['1', one], ['2', two]];

  it('have one id for a net, and a tray each', () => {
    const first: SyncSide = { parts: [part(1), part(2)], board: [onBoard('A1', 1, pads(4, 5))], nets };
    // The second is built with another footprint, whose pads are the other way round.
    const second: SyncSide = { parts: [part(1, 'R_0805'), part(2, 'R_0805')], board: [onBoard('B2', 2, pads(0, 0), 'R_0805')], nets };
    const made = design([[4, 'VCC'], [5, 'GND']]);
    const plan = planNets(made, [first, second]);
    expect([plan.nets.map(({ id, name }) => [id, name]), plan.netsChanged, plan.ids]).toEqual([[[4, 'VCC'], [5, 'GND']], false, [4, 5]]);
    const [one, two] = [first, second].map((side) => boardSync(made, side, plan));
    expect([one.unplaced, one.padNets]).toEqual([[2], []]);
    expect([two.unplaced, two.padNets]).toEqual([[1], [{ handle: 'B2', padNets: [['1', 5], ['2', 4]] }]]);
  });

  it('agree on the net that takes another\'s place: the pads of all of them count', () => {
    // Two nets become one. On the first implementation's board they share two pads each; the second has only net 9's.
    const merged = [net('N', pin(1, '1'), pin(1, '2'), pin(2, '1'), pin(2, '2'))];
    const first: SyncSide = { parts: [part(1), part(2)], board: [onBoard('A1', 1, pads(3, 9)), onBoard('A2', 2, pads(3, 9))], nets: merged };
    const second: SyncSide = { parts: [part(1), part(2)], board: [onBoard('B1', 1, pads(0, 9))], nets: merged };
    const plan = planNets(design([[3, 'A'], [9, 'B']]), [first, second]);
    expect(plan.nets.map(({ id, name }) => [id, name])).toEqual([[9, 'N']]);
    expect([...plan.renumbered]).toEqual([[3, 9]]);
  });

  it('leave a net a frozen board still has copper on, while the other boards\' copper moves on', () => {
    const merged = [net('N', pin(1, '1'), pin(1, '2'))];
    const side: SyncSide = { parts: [part(1)], board: [onBoard('A1', 1, pads(3, 9))], nets: merged };
    const plan = planNets(design([[3, 'A'], [9, 'B']]), [side], new Set([9]));
    expect(plan.nets.map(({ id, name }) => [id, name])).toEqual([[3, 'N'], [9, 'B']]);
    expect([...plan.renumbered]).toEqual([[9, 3]]);
    // Its own pads change all the same once it is no longer frozen: the sync's plan is the whole one, and the worker leaves the frozen out.
    expect(boardSync(design(), side, plan).padNets).toEqual([{ handle: 'A1', padNets: [['1', 3], ['2', 3]] }]);
  });

  it('give a net that a board keeps another name once a new net has its name: a net goes by its name in another tab', () => {
    // VCC's wires are called GND now, and the board that is left alone still has copper on the old GND.
    const side: SyncSide = { parts: [part(1)], board: [onBoard('A1', 1, pads(5, 5))], nets: [net('GND', pin(1, '1'), pin(1, '2'))] };
    const plan = planNets(design([[3, 'GND'], [5, 'VCC']]), [side], new Set([3]));
    expect(plan.nets.map(({ id, name }) => [id, name])).toEqual([[3, 'GND (2)'], [5, 'GND']]);
  });

  it('take the nets by name from the tab that has the schematic, and change none of them', () => {
    const nets = [net('SDA', pin(1, '1'), pin(2, '1')), net('NEW', pin(1, '2')), net('GND', pin(2, '2'))];
    const side: SyncSide = { parts: [part(1), part(2)], board: [onBoard('A1', 1, pads(3, 9)), onBoard('A2', 2, pads(3, 5))], nets };
    // 3 was SCL until the other tab gave it another name, and NEW has no id yet: that save is still on its way.
    const made = design([[3, 'SDA'], [5, 'GND'], [9, 'SCL']]);
    const plan = planNets(made, [side], new Set(), true);
    expect([plan.ids, plan.netsChanged]).toEqual([[3, 0, 5], false]);
    expect(plan.nets).toBe(made.nets);
    expect(boardSync(made, side, plan).padNets).toEqual([{ handle: 'A1', padNets: [['1', 3], ['2', 0]] }]);
  });

  it('give no id to a net that no board has a pad for', () => {
    const side: SyncSide = { parts: [part(1, ''), part(2)], board: [], nets: [net('LOOSE', pin(1, '1')), net('VCC', pin(2, '1'))] };
    const plan = planNets(design(), [side]);
    expect([plan.ids, plan.nets.map(({ name }) => name)]).toEqual([[0, 1], ['VCC']]);
    expect(planNets(design(), []).nets).toEqual([]);
  });
});
