import { ModelKind } from '@mintplayer/circuit-models/proposal';
import { Flow, FlowLink, FlowNode, PinState } from '@mintplayer/circuit-solver/flowchart';
import { Bench, build, Fault, GaugeKind, PlacedPart, PlacedPin, PlacedSetting, PlacedSupply, Plan } from './index';

// Logic parts and chips whose pins are set, in a circuit (simulation PRD D34, step 5). Net 0 is ground.

type Leg = readonly [node: string, net: number, unit?: number];

/** A part with a model; its pins are numbered from its own number times a hundred, those of the supply once for all units. */
function part(id: number, model: string, legs: readonly Leg[], settings: Record<string, string> = {}): PlacedPart {
  const made = new PlacedPart(id, ModelKind.Part, '');
  made.model = model;
  const ids = new Map<string, number>();
  made.pins = legs.map(([node, net, unit = 0]) => {
    const key = node === 'vcc' || node === 'gnd' ? node : `${unit}${node}`;
    if (!ids.has(key)) ids.set(key, id * 100 + ids.size);
    return new PlacedPin(ids.get(key)!, unit, node, net);
  });
  made.settings = Object.entries(settings).map(([name, text]) => new PlacedSetting(name, text));
  return made;
}
function two(id: number, kind: ModelKind, value: string, a: number, b: number): PlacedPart {
  const made = new PlacedPart(id, kind, value);
  made.pins = [new PlacedPin(id * 100, 0, 'a', a), new PlacedPin(id * 100 + 1, 0, 'b', b)];
  return made;
}
function plan(nets: number, parts: PlacedPart[], supplies: readonly (readonly [net: number, volt: number])[] = []): Plan {
  const made = new Plan(nets, 0);
  made.parts = parts;
  made.supplies = supplies.map(([net, volt], i) => new PlacedSupply(900 + i, net, 0, volt));
  return made;
}
function until(bench: Bench, t: number): void {
  while (bench.time() < t - 1e-12) expect(bench.run(t, 5000)).toBe(true);
}
/** The mean time between the rising edges of a channel. */
function period(bench: Bench, channel: number, from: number, to: number): number {
  const edges: number[] = [];
  for (let end = to; ; ) {
    const edge = bench.recorder.trigger(channel, 2.5, true, from, end);
    if (edge === null || (edges.length > 0 && edge >= edges[0] - 1e-9)) break;
    edges.unshift(edge);
    end = edge - 2e-6;
  }
  return (edges[edges.length - 1] - edges[0]) / (edges.length - 1);
}

const node = (id: string, kind: string, settings: Partial<FlowNode> = {}): FlowNode => Object.assign(new FlowNode(id, kind), settings);
const flow = (nodes: FlowNode[], links: [string, string][]): Flow => Object.assign(new Flow(), { nodes, links: links.map(([from, to]) => new FlowLink(from, 'out', to)) });

describe('logic parts in a circuit', () => {
  it.each(['generic NAND', '74HC00', '74HCT00', '74LS00', 'CD4011'])('%s has the truth table of a NAND', (model) => {
    const table = [[0, 0], [0, 5], [5, 0], [5, 5]].map(([a, b]) => {
      const bench = new Bench(plan(5, [part(1, model, [['a', 2], ['b', 3], ['y', 4], ['vcc', 1], ['gnd', 0]])], [[1, 5], [2, a], [3, b]]), 2000);
      bench.start(false);
      until(bench, 2e-5);
      return Math.round(bench.built.volt(4));
    });
    expect(table).toEqual([5, 5, 5, 0]);
  });

  it('runs with a gate in the air, and names a supply pin that has no supply', () => {
    const gate: Leg[] = [['a', 2], ['b', 2], ['y', 3], ['gnd', 0]];
    const air = build(plan(4, [part(1, '74HC00', [...gate, ['vcc', 1], ['a', -1, 1], ['b', -1, 1], ['y', -1, 1], ['vcc', 1, 1], ['gnd', 0, 1]])], [[1, 5], [2, 5]]));
    expect([air.flaws, air.ready()]).toEqual([[], true]);
    const none = build(plan(4, [part(1, '74HC00', [...gate, ['vcc', -1]])], [[2, 5]]));
    expect(none.flaws.map(({ fault, subject }) => [fault, subject])).toEqual([[Fault.MissingPin, 'vcc']]);
    expect(none.ready()).toBe(true);
  });

  it.each([true, false])('halves a clock with a 74HC74, started from zero: %s', (zero) => {
    const half = part(1, '74HC74', [['d', 4], ['clk', 2], ['nset', 1], ['nclr', 1], ['q', 3], ['nq', 4], ['vcc', 1], ['gnd', 0]]);
    const clock = part(2, 'pins', [['1', 2], ['vcc', 1], ['gnd', 0]], { 'pin.1': 'pulse 1kHz 50%' });
    const bench = new Bench(plan(5, [half, clock], [[1, 5]]), 20_000);
    const q = bench.gauge(GaugeKind.Volt, 3, -1);
    bench.start(zero);
    until(bench, 0.0105);
    expect(period(bench, q, 0.0005, 0.0105)).toBeCloseTo(0.002, 6);
  });

  it('swings with a Schmitt inverter and an RC, as fast as its thresholds say', () => {
    const inverter = part(1, 'generic Schmitt inverter', [['a', 2], ['y', 3], ['vcc', 1], ['gnd', 0]]);
    const bench = new Bench(plan(4, [inverter, two(2, ModelKind.Resistor, '100k', 3, 2), two(3, ModelKind.Capacitor, '10n', 2, 0)], [[1, 5]]), 40_000);
    const out = bench.gauge(GaugeKind.Volt, 3, -1);
    bench.start(true);
    until(bench, 0.012);
    // Thresholds at a third and two thirds: RC ln 4.
    expect(period(bench, out, 0.003, 0.012) / (100_050 * 1e-8 * Math.log(4))).toBeCloseTo(1, 2);
  });
});

describe('a chip whose pins are set (simulation PRD D34)', () => {
  it('blinks a pin by its flowchart', () => {
    const chip = part(1, 'pins', [['3', 1]]);
    chip.flow = flow(
      [node('s', 'start'), node('h', 'set', { pin: '3', mode: 'high' }), node('a', 'wait', { duration: '1ms' }), node('l', 'set', { pin: '3', mode: 'low' }), node('b', 'wait', { duration: '2ms' })],
      [['s', 'h'], ['h', 'a'], ['a', 'l'], ['l', 'b'], ['b', 'h']],
    );
    const bench = new Bench(plan(2, [chip, two(2, ModelKind.Resistor, '1k', 1, 0)]), 20_000);
    const volt = bench.gauge(GaugeKind.Volt, 1, -1);
    bench.start(false);
    until(bench, 0.0101);
    expect(period(bench, volt, 0.0001, 0.0101)).toBeCloseTo(0.003, 6);
    expect([bench.recorder.at(volt, 0.0005), bench.recorder.at(volt, 0.002)]).toEqual([expect.closeTo((5 * 1000) / 1050, 2), expect.closeTo(0, 2)]);
    expect([bench.blocks(1), bench.pinState(1, '3')]).toEqual([['b'], PinState.Low]);
  });

  it('waits for a pin that the user turns on another chip', () => {
    const chip = part(1, 'pins', [['2', 1], ['3', 2], ['vcc', 3], ['gnd', 0]]);
    chip.flow = flow([node('s', 'start'), node('w', 'waitFor', { pin: '2', mode: 'high' }), node('h', 'set', { pin: '3', mode: 'high' })], [['s', 'w'], ['w', 'h']]);
    const other = part(2, 'pins', [['7', 1]], { 'pin.7': 'low' });
    const bench = new Bench(plan(4, [chip, other, two(3, ModelKind.Resistor, '10k', 2, 0)], [[3, 3.3]]), 5000);
    bench.start(false);
    until(bench, 0.001);
    expect([bench.blocks(1), bench.built.volt(2)]).toEqual([['w'], expect.closeTo(0, 3)]);
    expect([bench.flip(2, '7', PinState.High), bench.flip(2, '8', PinState.High)]).toEqual([true, false]);
    until(bench, 0.002);
    expect([bench.blocks(1), bench.built.volt(2)]).toEqual([[], expect.closeTo(3.28, 2)]);
    expect([bench.adjustPart(2, 'pin.7', 'pulse 2kHz 25%'), bench.adjustPart(2, 'pin.7', 'nonsense')]).toEqual([true, false]);
  });

  it('names a setting that it cannot read', () => {
    const built = build(plan(2, [part(1, 'pins', [['1', 1]], { 'pin.1': 'sometimes' })]));
    expect(built.flaws.map(({ fault, subject }) => [fault, subject])).toEqual([[Fault.Unreadable, 'sometimes']]);
  });
});
