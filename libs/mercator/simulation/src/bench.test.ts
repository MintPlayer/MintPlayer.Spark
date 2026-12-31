import { ModelKind } from '@mintplayer/circuit-models/proposal';
import { Bench, bode, Fault, GaugeKind, InstrumentKind, PlacedInstrument, PlacedPart, PlacedPin, PlacedSetting, Plan, resistance, SweepFault, sweepSupply } from './index';

const R = ModelKind.Resistor;
const GND = 0;

function part(id: number, kind: ModelKind, value: string, pins: readonly (readonly [node: string, net: number])[], model = ''): PlacedPart {
  const made = new PlacedPart(id, kind, value);
  made.model = model;
  made.pins = pins.map(([node, net], i) => new PlacedPin(id * 100 + i, 0, node, net));
  return made;
}
function instrument(id: number, kind: InstrumentKind, nets: number[], settings: Record<string, string> = {}): PlacedInstrument {
  const made = new PlacedInstrument(id, kind);
  made.nets = nets;
  made.settings = Object.entries(settings).map(([name, text]) => new PlacedSetting(name, text));
  return made;
}
function plan(nets: number, parts: PlacedPart[], instruments: PlacedInstrument[]): Plan {
  const made = new Plan(nets, GND);
  made.parts = parts;
  made.instruments = instruments;
  return made;
}
/** 1 kΩ from net 1 to net 2, and a capacitor from there to ground. */
const rc = (farad = '1u') => [part(1, R, '1k', [['a', 1], ['b', 2]]), part(2, ModelKind.Capacitor, farad, [['a', 2], ['b', GND]])];
const supply = (volt = '5V') => instrument(9, InstrumentKind.Supply, [1, GND], { volt });
const generator = (frequency: string, wave = 'sine') => instrument(9, InstrumentKind.Generator, [1, GND, -1], { wave, frequency, volt: '1V', offset: '0V', duty: '50' });

function until(bench: Bench, t: number): void {
  while (bench.time() < t - 1e-12) expect(bench.run(t, 5000)).toBe(true);
}

describe('a circuit that runs (simulation PRD D9 to D14)', () => {
  it('charges a capacitor from zero, and stands still when it starts at rest', () => {
    const zero = new Bench(plan(3, rc(), [supply()]), 20_000);
    const volt = zero.gauge(GaugeKind.Volt, 2, -1);
    expect(zero.built.flaws).toEqual([]);
    zero.start(true);
    until(zero, 1e-3);
    expect(zero.recorder.at(volt, 1e-3)).toBeCloseTo(5 * (1 - Math.exp(-1)), 2);
    zero.start(false);
    expect(zero.recorder.at(volt, 0)).toBeCloseTo(5, 6);
  });

  it('goes on with another setting or value, and refuses one it cannot read', () => {
    const bench = new Bench(plan(3, rc(), [supply()]), 20_000);
    const volt = bench.gauge(GaugeKind.Volt, 2, -1);
    bench.start(false);
    expect([bench.adjust(9, 'volt', 'abc'), bench.adjust(9, 'volt', '10V')]).toEqual([false, true]);
    until(bench, 0.02);
    expect(bench.recorder.at(volt, 0.02)).toBeCloseTo(10, 5);
    // A capacitor keeps its voltage when it is given another value.
    expect(bench.revalue(2, '10u')).toBe(true);
    until(bench, 0.0201);
    expect(bench.recorder.at(volt, 0.0201)).toBeCloseTo(10, 5);
  });

  it('operates a switch', () => {
    const bench = new Bench(plan(3, [part(1, ModelKind.Switch, '', [['a', 1], ['b', 2]]), part(2, R, '1k', [['a', 2], ['b', GND]])], [supply()]), 5000);
    const volt = bench.gauge(GaugeKind.Volt, 2, -1);
    bench.start(false);
    expect(bench.recorder.at(volt, 0)).toBeCloseTo(0, 3);
    expect([bench.operate(1, 1), bench.operate(2, 1)]).toEqual([true, false]);
    until(bench, 1e-3);
    expect(bench.recorder.at(volt, 1e-3)).toBeCloseTo(5, 3);
  });

  it('turns a potentiometer', () => {
    const slider = part(1, ModelKind.Part, '10k', [['a', 1], ['w', 2], ['b', GND]], 'generic potentiometer');
    const bench = new Bench(plan(3, [slider, part(2, R, '10k', [['a', 2], ['b', GND]])], [supply()]), 5000);
    const volt = bench.gauge(GaugeKind.Volt, 2, -1);
    bench.start(false);
    // Half of it stands beside the 10k that it feeds.
    expect(bench.recorder.at(volt, 0)).toBeCloseTo(2, 5);
    const at = [0, 0.25, 1].map((position, i) => {
      expect(bench.operate(1, position)).toBe(true);
      until(bench, (i + 1) * 1e-3);
      return bench.recorder.at(volt, (i + 1) * 1e-3);
    });
    // A quarter down: 7.5k beside 10k, under 2.5k.
    expect(at).toEqual([expect.closeTo(5, 3), expect.closeTo(60 / 19, 3), expect.closeTo(0, 3)]);
  });

  it('measures a sine over whole cycles', () => {
    const bench = new Bench(plan(3, rc(), [generator('159.1549Hz')]), 50_000);
    const [input, output] = [1, 2].map((net) => bench.gauge(GaugeKind.Volt, net, -1));
    bench.start(true);
    until(bench, 0.1);
    const measured = bench.recorder.measure(input, 0.05, 0.1);
    expect([measured.rms, measured.hertz / 159.1549]).toEqual([expect.closeTo(Math.SQRT1_2, 2), expect.closeTo(1, 4)]);
    // Its corner frequency.
    expect(bench.recorder.measure(output, 0.05, 0.1).rms).toBeCloseTo(0.5, 2);
  });

  it.each(['50', '50%'])('gives a square wave, with a duty of "%s"', (duty) => {
    const square = generator('1kHz', 'square');
    square.change('duty', duty);
    const bench = new Bench(plan(3, rc('1p'), [square]), 50_000);
    const input = bench.gauge(GaugeKind.Volt, 1, -1);
    bench.start(true);
    until(bench, 0.02);
    const { mean, rms, hertz } = bench.recorder.measure(input, 0.01, 0.02);
    expect([mean, rms, hertz]).toEqual([expect.closeTo(0, 3), expect.closeTo(1, 2), expect.closeTo(1000, 2)]);
    const edge = bench.recorder.trigger(input, 0, true, 0, 0.0195)! * 1000;
    expect(edge - Math.round(edge)).toBeCloseTo(0, 2);
  });

  it('measures power, and what a supply delivers', () => {
    const bench = new Bench(plan(3, [part(1, R, '100', [['a', 2], ['b', GND]])], [supply('10V'), instrument(5, InstrumentKind.Wattmeter, [1, GND, 1, 2])]), 100);
    const watt = bench.gauge(GaugeKind.Power, 5, 0);
    bench.start(false);
    expect(bench.recorder.at(watt, 0)).toBeCloseTo(1, 5);
    expect(bench.built.fed(9, 0)).toBeCloseTo(0.1, 5);
  });

  it('gives the words of a word generator by turns', () => {
    const words = instrument(4, InstrumentKind.WordGenerator, [1, 2, 3, 4, 5, 6, 7, 8], { frequency: '1kHz', volt: '5V', words: '01 02 A5' });
    const bench = new Bench(plan(9, [], [words]), 5000);
    const lines = words.nets.map((net) => bench.gauge(GaugeKind.Volt, net, -1));
    bench.start(true);
    until(bench, 0.0045);
    expect([0.5e-3, 1.5e-3, 2.5e-3, 3.5e-3].map((t) => bench.recorder.word(lines, 2.5, t))).toEqual([1, 2, 0xa5, 1]);
  });

  it('lets an oscillator of two equal halves begin', () => {
    const npn = (id: number, c: number, b: number) => part(id, ModelKind.Part, '', [['c', c], ['b', b], ['e', GND]], 'BC547B');
    const load = (id: number, ohm: string, net: number) => part(id, R, ohm, [['a', 1], ['b', net]]);
    const cap = (id: number, a: number, b: number) => part(id, ModelKind.Capacitor, '10n', [['a', a], ['b', b]]);
    const made = plan(6, [load(1, '1k', 2), load(2, '1k', 3), load(3, '47k', 4), load(4, '47k', 5), cap(5, 2, 5), cap(6, 3, 4), npn(7, 2, 4), npn(8, 3, 5)], [supply()]);
    made.nudge = true;
    const bench = new Bench(made, 100_000);
    const collector = bench.gauge(GaugeKind.Volt, 2, -1);
    bench.start(true);
    until(bench, 0.02);
    const { hertz } = bench.recorder.measure(collector, 0.01, 0.02);
    // 1 / (2 ln 2 RC) is 1535 Hz with a supply far above the voltage of a base.
    expect(hertz).toBeGreaterThan(1350);
    expect(hertz).toBeLessThan(1600);
  });
});

describe('the instruments of a circuit', () => {
  it('names a setting that cannot be read', () => {
    const { flaws } = new Bench(plan(3, rc(), [supply('five')]), 10).built;
    expect(flaws).toMatchObject([{ fault: Fault.Unreadable, part: -1, instrument: 9, subject: 'volt' }]);
  });

  it('names two supplies on one net that differ', () => {
    const other = instrument(8, InstrumentKind.Supply, [1, GND], { volt: '9V' });
    const same = instrument(8, InstrumentKind.Supply, [1, GND], { volt: '5V' });
    const clashes = (second: PlacedInstrument) => new Bench(plan(3, rc(), [supply(), second]), 10).built.clashes.length;
    expect([clashes(other), clashes(same)]).toEqual([1, 0]);
  });

  it('measures a resistance without the supplies, and without opening a diode beside it', () => {
    const parts = [part(1, R, '1k', [['a', 1], ['b', 2]]), part(2, R, '3k', [['a', 2], ['b', GND]]), part(3, ModelKind.Part, '', [['a', 1], ['k', GND]], '1N4148')];
    const meter = (id: number, plus: number, minus = GND) => instrument(id, InstrumentKind.Multimeter, [plus, minus], { function: 'ohm' });
    const made = plan(4, parts, [supply(), meter(7, 1), meter(6, 2), meter(5, 3), meter(4, 2, 2)]);
    expect([7, 6, 4].map((id) => Math.round(resistance(made, id)! / 10) * 10)).toEqual([4000, 3000, 0]);
    // Nothing is connected there.
    expect(resistance(made, 5)).toBeNull();
  });
});

describe('the analyses', () => {
  it('plots gain and phase', () => {
    const plotter = instrument(8, InstrumentKind.Bode, [1, GND, 2, GND], { from: '1.591549Hz', to: '15915.49Hz' });
    const { fault, along, curves } = bode(plan(3, rc(), [generator('1kHz'), plotter]), 8, 10);
    const corner = along.findIndex((hertz) => Math.abs(hertz - 159.1549) < 0.01);
    expect(fault).toBe(SweepFault.None);
    expect([curves[0][corner], curves[1][corner]]).toEqual([expect.closeTo(-3.0103, 2), expect.closeTo(-45, 1)]);
    expect(curves[0].at(-1)).toBeCloseTo(-40, 1);
  });

  it('says why it cannot plot', () => {
    const plotter = (nets: number[]) => instrument(8, InstrumentKind.Bode, nets, { from: '1Hz', to: '1kHz' });
    expect(bode(plan(3, rc(), [supply(), plotter([1, GND, 2, GND])]), 8, 10).fault).toBe(SweepFault.NoSource);
    expect(bode(plan(3, rc(), [generator('1kHz'), plotter([1, GND, -1, GND])]), 8, 10).fault).toBe(SweepFault.Unconnected);
  });

  it('sweeps a supply', () => {
    const divider = [part(1, R, '1k', [['a', 1], ['b', 2]]), part(2, R, '3k', [['a', 2], ['b', GND]])];
    const { along, curves } = sweepSupply(plan(3, divider, [supply()]), 9, 0, 4, 5, [2]);
    expect([along, curves[0]]).toEqual([[0, 1, 2, 3, 4], [0, 0.75, 1.5, 2.25, 3].map((volt) => expect.closeTo(volt, 5))]);
  });
});
