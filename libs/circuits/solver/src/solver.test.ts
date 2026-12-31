import { Engine, Start } from '@mintplayer/circuit-solver/engine';
import { Gate, GateKind, InputPin, Logic, OutputPin, Signal } from '@mintplayer/circuit-solver/logic';
import { Capacitor, Resistor } from '@mintplayer/circuit-solver/passive';
import { Diode } from '@mintplayer/circuit-solver/semiconductors';
import { CurrentSource, Source } from '@mintplayer/circuit-solver/sources';
import { DcSweep } from '@mintplayer/circuit-solver/sweeps';

// What the fixtures of ../../fixtures, which are SPICE texts, cannot say. tests/MintPlayer.Circuits.Tests/SolverTests.cs does the same in C#.

const running = (engine: Engine, until: number): void => {
  while (engine.t < until * (1 - 1e-9)) expect(engine.step(until)).toBe(true);
};

it('tells what has a way to ground, and where a current is forced into what has none', () => {
  const engine = new Engine(6);
  engine.add(new Source(1, 0, 10));
  engine.add(new Resistor(1, 2, 1000));
  // Behind a capacitor.
  engine.add(new Capacitor(2, 3, 1e-9, 0));
  engine.add(new Diode(3, 4, 1e-14, 1, 0));
  engine.add(new CurrentSource(1, 5, 1e-3));
  // Round in what hangs together: nothing goes in or out.
  engine.add(new CurrentSource(3, 4, 1e-3));
  const paths = engine.paths(6);
  expect([1, 2, 3, 4, 5, 6].map((node) => paths.root(node))).toEqual([0, 0, 3, 3, 5, 6]);
  expect([3, 4, 5, 6].map((node) => paths.pushed(node))).toEqual([false, false, true, false]);
});

it('takes a knob that is turned while it runs', () => {
  const engine = new Engine(2);
  const knob = new Resistor(1, 2, 1000);
  engine.add(new Source(1, 0, 10));
  engine.add(knob);
  engine.add(new Resistor(2, 0, 1000));
  engine.add(new Capacitor(2, 0, 1e-9, 0));
  engine.setup();
  expect(engine.start()).toBe(Start.Rested);
  running(engine, 1e-5);
  expect(engine.x[2]).toBeCloseTo(5, 6);
  knob.ohm = 3000;
  engine.jump();
  running(engine, 1e-4);
  expect(engine.x[2]).toBeCloseTo(2.5, 4);
});

it('sweeps a source over a diode', () => {
  const engine = new Engine(2);
  const source = new Source(1, 0, 0);
  engine.add(source);
  engine.add(new Resistor(1, 2, 1000));
  engine.add(new Diode(2, 0, 1e-14, 1, 0));
  engine.setup();
  const sweep = new DcSweep(engine, source, 0, 5, 11);
  const volts: number[] = [];
  while (sweep.next()) volts.push(engine.x[2]);
  expect(volts).toHaveLength(11);
  expect(volts[0]).toBeCloseTo(0, 6);
  expect(volts[10]).toBeCloseTo(0.6931, 3);
  // The current through the resistor is the diode's own.
  expect((5 - volts[10]) / 1000 / (1e-14 * Math.exp(volts[10] / 0.025864925786328))).toBeCloseTo(1, 2);
});

it('counts the clock of a Schmitt inverter and an RC', () => {
  const bits = 4;
  const supply = 3 + bits;
  const engine = new Engine(supply);
  const logic = new Logic(engine);
  engine.add(new Source(supply, 0, 5));
  const level = new Signal();
  const clock = new Signal();
  const reset = new Signal();
  reset.high = true;
  logic.reads(new InputPin(2, 0, supply, 1.6, 2.7, false, level));
  logic.gate(GateKind.Not, [level], clock, 1e-8);
  logic.drives(new OutputPin(1, 0, supply, 50, 6e-9), clock);
  engine.add(new Resistor(1, 2, 10_000));
  engine.add(new Capacitor(2, 0, 6.4e-8, 0));
  const counted: Signal[] = [];
  let from = clock;
  for (let i = 0; i < bits; i++) {
    const out = new Signal();
    const not = new Signal();
    logic.gate(GateKind.FlipFlop, [not, from, reset], out, 1.5e-8);
    logic.gate(GateKind.Not, [out], not, 8e-9);
    logic.drives(new OutputPin(3 + i, 0, supply, 50, 6e-9), out);
    engine.add(new Resistor(3 + i, 0, 330));
    counted.push(out);
    from = not;
  }
  engine.largestStep = 1e-5;
  engine.setup();
  logic.start();
  const rises: number[] = [];
  let was = clock.high;
  while (engine.t < 0.02 * (1 - 1e-9)) {
    expect(logic.step(0.02)).toBe(true);
    if (clock.high && !was) rises.push(engine.t);
    was = clock.high;
  }
  const period = 10_050 * 6.4e-8 * (Math.log(3.4 / 2.3) + Math.log(2.7 / 1.6));
  expect((rises[rises.length - 1] - rises[0]) / (rises.length - 1) / period).toBeCloseTo(1, 2);
  expect(counted.reduce((sum, bit, i) => sum + (bit.high ? 2 ** i : 0), 0)).toBe(rises.length % 16);
});

it.each([
  [5, 4, (5 * 1000) / 1050],
  [3.3, 2.5, (3.3 * 1000) / 1050],
  [5, 3, 0],
  [0, 4, 0],
])('an output from a supply of %s V, with %s V at the input', (volt, input, wanted) => {
  const engine = new Engine(3);
  const logic = new Logic(engine);
  const supply = new Source(1, 0, volt);
  const signal = new Signal();
  const out = new Signal();
  engine.add(supply);
  engine.add(new Source(2, 0, input));
  logic.reads(new InputPin(2, 0, 1, 0.3, 0.7, true, signal));
  logic.gate(GateKind.Buffer, [signal], out, 1e-8);
  logic.drives(new OutputPin(3, 0, 1, 50, 5e-9), out);
  engine.add(new Resistor(3, 0, 1000));
  engine.setup();
  logic.start();
  expect(engine.x[3]).toBeCloseTo(wanted, 5);
  // What the load takes comes out of the supply.
  expect(-engine.x[supply.branch]).toBeCloseTo(wanted / 1000, 7);
});

// Each output of a flip-flop or a counter is a gate of its own with the same inputs.
const inputs = (count: number): Signal[] => Array.from({ length: count }, () => new Signal());
const pulse = (gate: Gate, clock: Signal): boolean => {
  clock.high = false;
  gate.value();
  clock.high = true;
  return gate.value();
};

it('counts, shifts and toggles', () => {
  const [clock, clear, hold] = inputs(3);
  const tenth = new Gate(GateKind.OneOf, [clock, clear, hold], new Signal(), 1e-9);
  tenth.modulo = 10;
  tenth.tap = 2;
  expect([1, 2, 3].map(() => pulse(tenth, clock))).toEqual([false, true, false]);
  const [data, gate, shifted, reset] = inputs(4);
  data.high = true;
  gate.high = true;
  const second = new Gate(GateKind.Shift, [data, gate, shifted, reset], new Signal(), 1e-9);
  second.tap = 1;
  expect([1, 2].map(() => pulse(second, shifted))).toEqual([false, true]);
  const [j, k, tick, set, clr] = inputs(5);
  j.high = true;
  k.high = true;
  const toggle = new Gate(GateKind.JkFlipFlop, [j, k, tick, set, clr], new Signal(), 1e-9);
  expect([1, 2, 3].map(() => pulse(toggle, tick))).toEqual([true, false, true]);
  set.high = true;
  clr.high = true;
  expect(toggle.value()).toBe(true);
});
