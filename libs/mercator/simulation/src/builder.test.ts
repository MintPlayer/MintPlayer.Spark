import { ModelKind } from '@mintplayer/circuit-models/proposal';
import { Trouble } from '@mintplayer/circuit-spice/problems';
import { build, Fault, PlacedMeter, PlacedPart, PlacedPin, PlacedSetting, PlacedSupply, PlacedText, Plan, type Built } from './index';

type Pin = readonly [node: string, net: number, unit?: number];

/** A part whose pins are numbered from its own number times a hundred. */
function part(id: number, kind: ModelKind, value: string, pins: readonly Pin[], more: { model?: string; source?: PlacedText; settings?: Record<string, string> } = {}): PlacedPart {
  const made = new PlacedPart(id, kind, value);
  made.model = more.model ?? '';
  made.source = more.source ?? null;
  made.settings = Object.entries(more.settings ?? {}).map(([name, text]) => new PlacedSetting(name, text));
  made.pins = pins.map(([node, net, unit = 0], i) => new PlacedPin(id * 100 + i, unit, node, net));
  return made;
}

function plan(nets: number, parts: PlacedPart[], supplies: PlacedSupply[] = [], meters: PlacedMeter[] = []): Plan {
  const made = new Plan(nets, 0);
  made.parts = parts;
  made.supplies = supplies;
  made.meters = meters;
  return made;
}

const settled = (built: Built): Built => {
  expect(built.flaws).toEqual([]);
  expect(built.engine.operatingPoint()).toBe(true);
  return built;
};
const flaws = (built: Built) => built.flaws.map(({ fault, part: owner, subject }) => [fault, owner, subject]);

const R = ModelKind.Resistor;
const GND = 0;

describe('the circuit of a schematic', () => {
  // The circuit of spike S1's first half: a divider, a follower with half an LM358, a supply and a voltmeter.
  const VCC = 1;
  const MID = 2;
  const REF = 3;
  const s1 = () =>
    plan(
      4,
      [
        part(1, R, '10k', [['a', VCC], ['b', MID]]),
        part(2, R, '10k', [['a', MID], ['b', GND]]),
        part(3, ModelKind.Capacitor, '100n', [['a', MID], ['b', GND]]),
        part(4, ModelKind.Part, 'LM358', [['p', MID], ['n', REF], ['o', REF], ['vcc', VCC], ['vee', GND]], { model: 'LM358' }),
        part(5, R, '1k', [['a', REF], ['b', GND]]),
      ],
      [new PlacedSupply(1, VCC, GND, 9)],
      [new PlacedMeter(1, REF, GND, false)],
    );

  it('gives the voltages of a divider and a follower', () => {
    const built = settled(build(s1()));
    expect(built.volt(VCC)).toBeCloseTo(9, 6);
    expect(built.volt(MID)).toBeCloseTo(4.5, 2);
    expect(built.volt(REF)).toBeCloseTo(4.5, 1);
    expect(built.reading(1)).toBeCloseTo(built.volt(REF), 9);
    expect(built.volt(GND)).toBe(0);
  });

  it('gives the current into a pin, and what the supply delivers', () => {
    const built = settled(build(s1()));
    expect(built.current(100)! * 10_000).toBeCloseTo(9 - built.volt(MID), 5);
    expect(built.current(101)).toBeCloseTo(-built.current(100)!, 12);
    expect(built.current(500)! * 1000).toBeCloseTo(built.volt(REF), 5);
    // Everything that leaves the supply goes into a pin on its net.
    expect(built.delivered(1)).toBeCloseTo(built.current(100)! + built.current(403)!, 9);
    expect(built.current(999)).toBeNull();
  });

  it('answers the same without the currents', () => {
    const without = s1();
    without.currents = false;
    const built = settled(build(without));
    expect(built.volt(REF)).toBeCloseTo(settled(build(s1())).volt(REF), 5);
    expect(built.current(100)).toBeNull();
    expect(built.engine.size).toBeLessThan(build(s1()).engine.size);
  });

  it('places a part with two amplifiers twice, on one pair of supply pins', () => {
    const OUT = 4;
    const amplifier = part(4, ModelKind.Part, '', [['p', MID], ['n', REF], ['o', REF], ['vcc', VCC], ['vee', GND], ['p', REF, 1], ['n', OUT, 1], ['o', OUT, 1]], { model: 'LM358' });
    amplifier.pins.push(new PlacedPin(403, 1, 'vcc', VCC), new PlacedPin(404, 1, 'vee', GND));
    const both = plan(5, [part(1, R, '10k', [['a', VCC], ['b', MID]]), part(2, R, '20k', [['a', MID], ['b', GND]]), amplifier], [new PlacedSupply(1, VCC, GND, 9)]);
    const built = settled(build(both));
    expect(built.volt(OUT)).toBeCloseTo(6, 1);
    expect(built.delivered(1)).toBeCloseTo(built.current(100)! + built.current(403)!, 9);
  });

  it('measures a current as a wire', () => {
    const measured = plan(3, [part(1, R, '1k', [['a', 2], ['b', GND]])], [new PlacedSupply(1, 1, GND, 5)], [new PlacedMeter(7, 1, 2, true)]);
    const built = settled(build(measured));
    expect(built.reading(7)).toBeCloseTo(0.005, 8);
    expect(built.volt(2)).toBeCloseTo(5, 6);
  });

  it('gives each part the model of its own text, and shares a text between parts', () => {
    const text = (id: number, ohm: string) => new PlacedText(id, 'Same', `.subckt same a b\nr1 a b ${ohm}\n.ends\n`);
    const one = text(1, '1k');
    const pair = (id: number, source: PlacedText, a: number, b: number) => part(id, ModelKind.Part, '', [['a', a], ['b', b]], { source });
    const built = settled(build(plan(4, [pair(1, one, 1, 2), pair(2, one, 2, 3), pair(3, text(2, '3k'), 3, GND)], [new PlacedSupply(1, 1, GND, 5)])));
    expect(built.volt(2)).toBeCloseTo(4, 5);
    expect(built.volt(3)).toBeCloseTo(3, 5);
  });

  it('joins two pins of one node, on one net and across two', () => {
    // Two chips whose two ground pins join the same two nets are no loop without an answer.
    const source = new PlacedText(1, 'x', '.subckt x v g\nr1 v g 1k\n.ends\n');
    const chip = (id: number) => part(id, ModelKind.Part, '', [['v', 1], ['g', GND], ['g', 2], ['g', 2]], { source });
    const built = settled(build(plan(3, [chip(1), chip(2)], [new PlacedSupply(1, 1, GND, 5)])));
    expect(built.volt(2)).toBeCloseTo(0, 6);
    expect(built.delivered(1)).toBeCloseTo(0.01, 7);
  });

  it.each([
    [{}, 0],
    [{ closed: '1' }, 5],
  ])('has a switch that stands as set: %o', (settings, volt) => {
    const built = settled(build(plan(3, [part(1, ModelKind.Switch, '', [['a', 1], ['b', 2]], { settings: settings as Record<string, string> }), part(2, R, '1k', [['a', 2], ['b', GND]])], [new PlacedSupply(1, 1, GND, 5)])));
    expect(built.volt(2)).toBeCloseTo(volt, 3);
  });

  it.each([
    ['com a b', {}, 5, 0],
    ['com a b', { closed: '1' }, 0, 5],
    ['a b c', {}, 5, 0],
    ['a b c', { closed: '1' }, 0, 5],
  ])('has a change-over switch with the nodes %s: %o', (names, settings, first, second) => {
    const [common, one, two] = names.split(' ');
    const change = part(1, ModelKind.Switch, '', [[common, 1], [one, 2], [two, 3]], { settings: settings as Record<string, string> });
    const built = settled(build(plan(4, [change, part(2, R, '1k', [['a', 2], ['b', GND]]), part(3, R, '1k', [['a', 3], ['b', GND]])], [new PlacedSupply(1, 1, GND, 5)])));
    expect(built.volt(2)).toBeCloseTo(first, 3);
    expect(built.volt(3)).toBeCloseTo(second, 3);
  });

  it('takes a battery, a coil, a wire of 0 ohm and a value of the settings', () => {
    const built = settled(
      build(
        plan(5, [
          part(1, ModelKind.Battery, '9V', [['p', 1], ['n', GND]]),
          part(2, ModelKind.Inductor, '10uH', [['a', 1], ['b', 2]]),
          part(3, R, '0R', [['a', 2], ['b', 3]]),
          part(4, R, 'fuse', [['a', 3], ['b', 4]], { settings: { ohm: '1k' } }),
          part(5, R, '2k', [['a', 4], ['b', GND]]),
        ]),
      ),
    );
    expect(built.volt(4)).toBeCloseTo(6, 5);
  });
});

describe('what cannot be placed', () => {
  const alone = (made: PlacedPart) => flaws(build(plan(3, [made])));
  const two: Pin[] = [['a', 1], ['b', GND]];

  it.each([
    [R, 'BC547'],
    [R, ''],
    [R, '-10'],
    [R, '100nF'],
    [ModelKind.Capacitor, '10V'],
    // Nobody means a hundred farad.
    [ModelKind.Capacitor, '100'],
    [ModelKind.Inductor, '10'],
  ])('names an unreadable value: kind %i, "%s"', (kind, value) => {
    expect(alone(part(8, kind, value, two))).toEqual([[Fault.Unreadable, 8, value]]);
  });

  it('names a part without a model, and leaves out one that is not simulated', () => {
    expect(alone(part(8, ModelKind.Unknown, '', two))).toEqual([[Fault.NoModel, 8, '']]);
    expect(alone(part(8, ModelKind.Part, '', two, { model: 'gone' }))).toEqual([[Fault.NoModel, 8, 'gone']]);
    expect(alone(part(8, ModelKind.NotSimulated, '', two))).toEqual([]);
  });

  it('names a setting that is missing, and takes it from the value beside the part', () => {
    const zener = (value: string) => part(8, ModelKind.Part, value, [['a', GND], ['k', 1]], { model: 'generic Zener diode' });
    expect(alone(zener('BZX84'))).toEqual([[Fault.MissingSetting, 8, 'volt']]);
    expect(alone(zener('5V1'))).toEqual([]);
  });

  it('names a node without a pin', () => {
    expect(alone(part(8, ModelKind.Part, '', [['a', 1]], { model: '1N4148' }))).toEqual([[Fault.MissingPin, 8, 'k']]);
  });

  it('names what a text misses once, with its line, for a part with two units', () => {
    const source = new PlacedText(1, 'x', '.subckt x a b\nr1 a b 1k\nd1 a b nowhere\n.ends\n');
    const built = build(plan(3, [part(8, ModelKind.Part, '', [['a', 1], ['b', GND], ['a', 2, 1], ['b', GND, 1]], { source })]));
    expect(built.flaws).toMatchObject([{ fault: Fault.Text, part: 8, trouble: Trouble.MissingModel, subject: 'nowhere', line: 3 }]);
    expect(built.flaws[0].path).toMatch(/d1$/);
  });

  it('names a text that does not have the model, or that is encrypted', () => {
    const from = (text: string) => build(plan(3, [part(8, ModelKind.Part, '', two, { source: new PlacedText(1, 'x', text) })])).flaws;
    expect(from('.subckt y a b\n.ends\n')).toMatchObject([{ fault: Fault.Text, trouble: Trouble.MissingSubcircuit, subject: 'x' }]);
    expect(from('$CDNENCSTART\nabc\n')).toMatchObject([{ fault: Fault.Text, trouble: Trouble.Encrypted }]);
  });

  it('knows whose a name of the engine is', () => {
    const built = build(plan(2, [part(12, ModelKind.Part, '', [['a', 1], ['k', GND]], { model: '1N4148' }), part(13, R, '1k', two)]));
    const names = [...built.circuit.parts.keys()];
    expect(new Set(names.map((name) => built.partOf(name)))).toEqual(new Set([12, 13]));
    expect(built.partOf('supply1')).toBe(-1);
  });
});

describe('the check before a run (simulation PRD D23)', () => {
  const nine = () => new PlacedSupply(1, 1, GND, 9);
  const load = () => part(1, R, '1k', [['a', 1], ['b', GND]]);
  const battery = (id: number, volt: string, plus: number, minus: number) => part(id, ModelKind.Battery, volt, [['p', plus], ['n', minus]]);

  it('lets a sound circuit run', () => {
    const built = build(plan(2, [load()], [nine()]));
    expect([built.ready(), built.grounded, built.powered, built.islands, built.clashes]).toEqual([true, true, true, [], []]);
  });

  it('misses the ground, and a source', () => {
    const loose = plan(2, [load()], [nine()]);
    loose.ground = -1;
    expect([build(loose).grounded, build(loose).ready(), build(loose).islands]).toEqual([false, false, []]);
    expect([build(plan(2, [load()])).powered, build(plan(2, [battery(2, '9V', 1, GND)])).powered]).toEqual([false, true]);
  });

  it('stops at an input in the air, into which its own current has nowhere to go', () => {
    const amplifier = part(4, ModelKind.Part, '', [['p', -1], ['n', 2], ['o', 2], ['vcc', 1], ['vee', GND]], { model: 'LM358' });
    const built = build(plan(3, [amplifier], [nine()]));
    expect(built.islands).toMatchObject([{ stuck: true, nets: [], pins: [400] }]);
    expect(built.ready()).toBe(false);
  });

  it('runs the far side of a transformer, whose voltages are right among themselves', () => {
    const source = new PlacedText(1, 'link', '.subckt link a b c d\nr1 a b 1k\ne1 c x a b 0.5\nr2 x d 1\n.ends\n');
    const link = part(4, ModelKind.Part, '', [['a', 1], ['b', GND], ['c', 2], ['d', 3]], { source });
    const built = build(plan(4, [link, part(5, R, '1k', [['a', 2], ['b', 3]])], [new PlacedSupply(1, 1, GND, 10)], [new PlacedMeter(1, 2, 3, false)]));
    expect(built.islands).toMatchObject([{ stuck: false, nets: [2, 3], pins: [402, 403, 500, 501] }]);
    expect(built.ready()).toBe(true);
    expect(built.engine.operatingPoint()).toBe(true);
    expect(built.reading(1)).toBeCloseTo((5 * 1000) / 1001, 3);
  });

  it('names what hangs on capacitors or on a gate alone, and runs it', () => {
    const c = (id: number, a: number, b: number) => part(id, ModelKind.Capacitor, '100n', [['a', a], ['b', b]]);
    const mosfet = part(4, ModelKind.Part, '', [['d', 1], ['g', 2], ['s', GND]], { model: 'IRF540' });
    const built = build(plan(3, [mosfet, c(5, 1, 2)], [nine()]));
    expect(built.islands).toMatchObject([{ stuck: false, nets: [2] }]);
    expect([built.ready(), built.engine.operatingPoint()]).toEqual([true, true]);
  });

  it('names the supplies that contradict each other', () => {
    const built = build(plan(3, [battery(2, '5V', 1, 2), part(3, ModelKind.Inductor, '1mH', [['a', 2], ['b', GND]])], [nine()]));
    expect(built.clashes).toMatchObject([{ parts: [3, 2], supplies: [1], meters: [], volt: 4 }]);
    expect(built.ready()).toBe(false);
  });

  it('names a supply that is shorted, by a wire, a resistor of nothing or a current meter', () => {
    expect(build(plan(1, [], [new PlacedSupply(1, GND, GND, 9)])).clashes).toMatchObject([{ supplies: [1], volt: 9 }]);
    expect(build(plan(2, [part(2, R, '0R', [['a', 1], ['b', GND]])], [nine()])).clashes).toMatchObject([{ parts: [2], supplies: [1] }]);
    expect(build(plan(2, [], [nine()], [new PlacedMeter(7, 1, GND, true)])).clashes).toMatchObject([{ supplies: [1], meters: [7] }]);
  });

  it('lets two equal supplies share the current, and batteries stand in a row', () => {
    const both = settled(build(plan(2, [load()], [nine(), new PlacedSupply(2, 1, GND, 9)])));
    expect(both.clashes).toEqual([]);
    for (const id of [1, 2]) expect(both.delivered(id)).toBeCloseTo(0.0045, 7);
    const row = settled(build(plan(3, [battery(2, '1.5V', 1, 2), battery(3, '1.5V', 2, GND), load()])));
    expect([row.clashes, Math.round(row.volt(1) * 1e6) / 1e6]).toEqual([[], 3]);
  });
});
