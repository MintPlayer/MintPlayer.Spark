import { PcbInstrumentKind, PcbModelKind, PcbPinType, PcbSimulation } from '@mintplayer/mercator-cad';
import { build, Fault } from '@mintplayer/mercator-simulation';
import { describe, expect, it } from 'vitest';
import { proposedSimulation, storedSimulation } from './pcb-simulation';
import { simulationPlan } from './pcb-simulation-plan';
import { Drawing, follower, LM358, TWO, type Pin } from './pcb-simulation-test-kit';

describe('a schematic as the circuit builder takes it (simulation PRD §8.3)', () => {
  it('gives the right voltages, and the currents by the pins of the sheets', () => {
    const { d, vcc, mid, out } = follower('AC');
    const { plan, grounds } = simulationPlan(d.design, d.sheets);
    expect([grounds, plan.ground, plan.nets]).toEqual([[3], 3, 4]);
    const built = build(plan);
    expect(built.flaws).toEqual([]);
    expect(built.engine.operatingPoint()).toBe(true);
    expect([vcc, mid, out].map((net) => Math.round(built.volt(net) * 100) / 100)).toEqual([9, 4.5, 4.5]);
    expect(built.current(d.pin('R1.A.1'))! * 10_000).toBeCloseTo(9 - built.volt(mid), 5);
  });

  it('leaves out the half of a double amplifier that is not connected, and says so', () => {
    // With its inputs in the air, the whole circuit would have no answer.
    const { d, mid } = follower('ABC');
    const { plan, unwired } = simulationPlan(d.design, d.sheets);
    expect([new Set(plan.parts[3].pins.map(({ unit }) => unit)), unwired]).toEqual([new Set([0]), [4]]);
    const built = build(plan);
    expect(built.engine.operatingPoint()).toBe(true);
    expect(built.volt(mid)).toBeCloseTo(4.5, 2);
    // Not drawn at all is what the ERC reports.
    const other = follower('AC').d;
    expect(simulationPlan(other.design, other.sheets).unwired).toEqual([]);
  });

  it('places both halves when both are connected', () => {
    const { d, out } = follower('ABC');
    d.nets[out].pins.push(d.pin('U1.B.5'));
    const { plan, unwired } = simulationPlan(d.design, d.sheets);
    expect([new Set(plan.parts[3].pins.map(({ unit }) => unit)), unwired]).toEqual([new Set([0, 1]), []]);
  });

  it('takes the instruments with it, with their usual settings and without a net where nothing is wired', () => {
    const { d, vcc, mid } = follower('AC');
    d.instrument(PcbInstrumentKind.Multimeter, [mid, 3]);
    d.instrument(PcbInstrumentKind.Oscilloscope, [mid, null, 3], { time: '5ms' });
    const { plan } = simulationPlan(d.design, d.sheets);
    expect(plan.instruments.map(({ id, nets }) => [id, nets])).toEqual([[0, [mid, 3]], [1, [mid, -1, 3]]]);
    expect([plan.instruments[0].setting('function'), plan.instruments[1].setting('time'), plan.instruments[1].setting('voltA')]).toEqual(['voltDc', '5ms', '1V']);
    const built = build(plan);
    expect([built.flaws, built.engine.operatingPoint()]).toEqual([[], true]);
    expect(built.lead(0, 0)).toBeCloseTo(4.5, 2);
    expect(built.lead(1, 1)).toBeNull();
    expect(vcc).toBe(0);
  });

  it('takes a part that only an instrument is on', () => {
    const d = new Drawing();
    d.part('R1', d.component('R', 'R', 'Resistor', TWO), '1k');
    const a = d.net('A', 'R1.A.1');
    const gnd = d.net('GND', 'R1.A.2', true);
    d.instrument(PcbInstrumentKind.Supply, [a, gnd], { volt: '3V' });
    const { plan, unwired } = simulationPlan(d.design, d.sheets);
    expect([plan.parts.length, unwired]).toEqual([1, []]);
    const built = build(plan);
    expect(built.engine.operatingPoint()).toBe(true);
    expect(built.current(d.pin('R1.A.1'))).toBeCloseTo(0.003, 6);
  });

  it('leaves out a part of which nothing is connected, and says so', () => {
    const d = new Drawing();
    d.part('R1', d.component('R', 'R', 'Resistor', TWO), '1k');
    expect(simulationPlan(d.design, d.sheets)).toMatchObject({ plan: { parts: [] }, unwired: [1] });
  });

  it('gives a pin that is not drawn no net, and a number that no other pin has', () => {
    const d = new Drawing();
    d.part('U1', d.component('LM358', 'U', 'Dual Operational Amplifiers', ...LM358), '', 'A');
    d.net('OUT', 'U1.A.1 U1.A.2');
    const { pins } = simulationPlan(d.design, d.sheets).plan.parts[0];
    expect(pins.filter(({ node }) => node.startsWith('v')).map(({ net }) => net)).toEqual([-1, -1]);
    expect(new Set(pins.map(({ id }) => id)).size).toBe(pins.length);
  });

  it('takes a pin that all gates share where it is drawn, and joins it when it is drawn twice', () => {
    const d = new Drawing();
    const shared: Pin[] = [['1', 'A'], ['9', 'COM']];
    const chip = d.component('Chip', 'U', '', shared, [['2', 'B'], ['9', 'COM']]);
    chip.simulation = storedSimulation(d.design, {
      kind: PcbModelKind.Text,
      part: '',
      settings: [],
      pins: [{ unit: 0, node: 'b', gate: 'B', pin: '2' }, { unit: 0, node: 'com', gate: 'A', pin: '9' }],
      text: { name: 'Chip', entry: 'chip', text: '.subckt chip b com\nr1 b com 1k\n.ends' },
    });
    d.part('U1', chip, '', 'B');
    d.part('U2', chip);
    const com = d.net('COM', 'U1.B.9 U2.A.9', true);
    d.net('B', 'U1.B.2 U2.B.2');
    const plan = simulationPlan(d.design, d.sheets).plan;
    const on = (at: number) => plan.parts[at].pins.filter(({ node }) => node === 'com').map(({ id, net }) => [id, net]);
    expect(on(0)).toEqual([[d.pin('U1.B.9'), com]]);
    expect(on(1)).toEqual([[d.pin('U2.A.9'), com], [d.pin('U2.B.9'), -1]]);
  });

  it.each(['as it is proposed now', 'as older designs keep it, without a gate'])("takes KiCad's potentiometer as a variable resistor, %s", (how) => {
    const d = new Drawing();
    const component = d.component('R_Potentiometer', 'RV', 'Potentiometer', [['1', '1'], ['2', '2'], ['3', '3']]);
    if (how.includes('without')) {
      component.simulation = proposedSimulation(component, d.sheets.blocks);
      for (const pin of component.simulation.pins) pin.gate = '';
    }
    d.part('RV1', component, '200');
    d.part('R1', d.component('R', 'R', 'Resistor', TWO), '100');
    const input = d.net('IN', 'RV1.A.1');
    const wiper = d.net('OUT', 'RV1.A.2 R1.A.1');
    d.net('OPEN', 'RV1.A.3');
    const gnd = d.net('GND', 'R1.A.2', true);
    d.instrument(PcbInstrumentKind.Supply, [input, gnd], { volt: '5V' });
    const { plan, unwired } = simulationPlan(d.design, d.sheets);
    expect([plan.parts.length, unwired]).toEqual([2, []]);
    const built = build(plan);
    expect([built.flaws, built.islands, built.engine.operatingPoint()]).toEqual([[], [], true]);
    // Half of the 200 ohm above 100 ohm.
    expect(built.volt(wiper)).toBeCloseTo(2.5, 3);
  });

  it('names a part on the sheet of whose model no pin is there', () => {
    const d = new Drawing();
    const component = d.component('R', 'R', 'Resistor', TWO);
    component.simulation = proposedSimulation(component, d.sheets.blocks);
    for (const pin of component.simulation.pins) pin.pin = `9${pin.pin}`;
    d.part('R1', component, '1k');
    d.part('R2', d.component('R', 'R', 'Resistor', TWO), '1k');
    d.net('A', 'R1.A.1 R2.A.1');
    d.net('GND', 'R1.A.2 R2.A.2', true);
    const { plan, unwired, lost } = simulationPlan(d.design, d.sheets);
    expect([plan.parts.map(({ id }) => id), unwired, lost]).toEqual([[2], [], [1]]);
  });

  it("keeps EAGLE's pins of the same name in two gates apart", () => {
    const d = new Drawing();
    const half: Pin[] = [['+', '+'], ['-', '-'], ['OUT', 'OUT', PcbPinType.Output]];
    d.part('IC1', d.component('LM358', 'IC', 'Dual op-amp', half, half, [['V+', 'V+'], ['V-', 'V-']]));
    d.net('A', 'IC1.A.- IC1.A.OUT');
    d.net('B', 'IC1.B.- IC1.B.OUT');
    const { pins } = simulationPlan(d.design, d.sheets).plan.parts[0];
    expect(pins.filter(({ node }) => node === 'p').map(({ unit, id }) => [unit, id])).toEqual([[0, d.pin('IC1.A.+')], [1, d.pin('IC1.B.+')]]);
  });

  it("takes a part's own model over its component's, with its text once for all", () => {
    const d = new Drawing();
    const r = d.component('R', 'R', 'Resistor', TWO);
    const own = d.part('R1', r, '1k');
    d.part('R2', r, '1k');
    d.net('A', 'R1.A.1 R2.A.1');
    const pins = [{ unit: 0, node: 'a', gate: 'A', pin: '1' }, { unit: 0, node: 'b', gate: 'A', pin: '2' }];
    own.simulation = storedSimulation(d.design, { kind: PcbModelKind.Text, part: '', settings: [], pins, text: { name: 'x', entry: 'x', text: '.subckt x a b\n.ends' } });
    const [first, second] = simulationPlan(d.design, d.sheets).plan.parts;
    expect([first.source?.entry, second.source, second.kind]).toEqual(['x', null, PcbModelKind.Resistor]);
    d.design.models = [];
    // A text that is gone is a part without a model, and not a part that is left out.
    expect(build(simulationPlan(d.design, d.sheets).plan).flaws).toMatchObject([{ fault: Fault.NoModel, part: own.id }]);
  });

  it('leaves out a part that the variant does not have', () => {
    const { d } = follower('AC');
    d.left.add(3);
    expect(simulationPlan(d.design, d.sheets).plan.parts.map(({ id }) => id)).toEqual([1, 2, 4]);
  });

  it('has no ground when there is none, or when nobody said which of several it is', () => {
    const { d } = follower('AC');
    d.nets[3].ground = false;
    expect(simulationPlan(d.design, d.sheets)).toMatchObject({ grounds: [], plan: { ground: -1 } });
    d.nets[2].ground = d.nets[3].ground = true;
    expect(simulationPlan(d.design, d.sheets)).toMatchObject({ grounds: [2, 3], plan: { ground: -1 } });
    expect(simulationPlan(d.design, d.sheets, 'GND').plan.ground).toBe(3);
  });

  it('names a part whose component has no model', () => {
    const d = new Drawing();
    const chip = d.component('XY1', 'U', 'A chip', TWO);
    chip.simulation = new PcbSimulation();
    d.part('U1', chip);
    expect(build(simulationPlan(d.design, d.sheets).plan).flaws).toMatchObject([{ fault: Fault.NoModel, part: 1 }]);
  });
});
