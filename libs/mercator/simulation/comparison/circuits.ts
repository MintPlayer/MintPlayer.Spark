// The instruments' readings in twelve circuits, beside theory or ngspice (docs/mercator_simulation_comparison.md). It prints the part of that file after
// its introduction, which also says how to run it. The instruments are asked as the app asks them.
import { ModelKind } from '@mintplayer/circuit-models/proposal';
import { Bench, bode, GaugeKind, InstrumentKind, PlacedInstrument, PlacedPart, PlacedPin, PlacedSetting, PlacedText, Plan, resistance, type Sweep } from '../src/index';
import ngspice from './ngspice.json';

const { Resistor, Capacitor, Inductor, Part } = ModelKind;

type Pins = Record<string, string>;
interface PartLine { name: string; kind: ModelKind; value: string; pins: Pins; model?: string; source?: PlacedText }
interface InstrumentLine { name: string; kind: InstrumentKind; nets: string[]; settings: Record<string, string>; told: string }
/** What to read off, our answer, and that of theory or of ngspice. */
type Reading = [what: string, ours: string, other?: string];

const amount = (value: number, unit: string): string => {
  if (Math.abs(value) < 1e-13) return `0 ${unit}`;
  const steps: [number, string][] = [[1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']];
  const [size, prefix] = steps.find(([least]) => Math.abs(value) >= least * 0.99995) ?? steps[steps.length - 1];
  return `${Number((value / size).toPrecision(4))} ${prefix}${unit}`;
};
const plain = (value: number, digits = 2) => value.toFixed(digits);

const DIODE = new PlacedText(1, 'DCMP', '.model DCMP D(IS=1e-14 N=1 RS=0.1 CJO=10p TT=5n)');
const NPN = new PlacedText(2, 'QCMP', '.model QCMP NPN(IS=1e-14 BF=200 VAF=100 CJE=10p CJC=4p TF=0.4n)');
const NMOS = new PlacedText(3, 'MCMP', '.model MCMP NMOS(LEVEL=1 VTO=2 KP=0.5 LAMBDA=0.01)');
const AMPLIFIER = new PlacedText(4, 'ACMP', ['.subckt ACMP p n out', 'e1 x 0 p n 100k', 'r1 x y 1k', 'c1 y 0 15.91549u', 'e2 out 0 y 0 1', '.ends'].join('\n'));

class Circuit {
  private readonly nets = ['0'];
  private readonly parts: PartLine[] = [];
  private readonly instruments: InstrumentLine[] = [];
  private readonly models = new Set<PlacedText>();
  constructor(readonly title: string, readonly why: string) {}

  net(name: string): number {
    if (!this.nets.includes(name)) this.nets.push(name);
    return this.nets.indexOf(name);
  }
  r(name: string, value: string, a: string, b: string) { return this.part({ name, kind: Resistor, value, pins: { a, b } }); }
  c(name: string, value: string, a: string, b: string) { return this.part({ name, kind: Capacitor, value, pins: { a, b } }); }
  l(name: string, value: string, a: string, b: string) { return this.part({ name, kind: Inductor, value, pins: { a, b } }); }
  modelled(name: string, source: PlacedText, pins: Pins) {
    this.models.add(source);
    return this.part({ name, kind: Part, value: source.entry, pins, source });
  }
  part(line: PartLine) { this.parts.push(line); return this; }
  instrument(name: string, kind: InstrumentKind, nets: string[], settings: Record<string, string>, told: string) {
    this.instruments.push({ name, kind, nets, settings, told });
    return this;
  }
  supply(name: string, volt: string, plus: string, minus = '0') { return this.instrument(name, InstrumentKind.Supply, [plus, minus], { volt }, `DC supply, ${volt}`); }
  generator(wave: string, volt: string, frequency: string, plus: string, offset = '0V') {
    return this.instrument('XFG1', InstrumentKind.Generator, [plus, '0', ''], { wave, volt, frequency, offset, duty: '50' },
      `function generator, ${wave}, ${frequency}, amplitude ${volt} (peak), offset ${offset}`);
  }
  meter(name: string, what: string, plus: string, minus = '0') {
    const names: Record<string, string> = { volt: 'DC voltage', voltAc: 'AC voltage', ampere: 'DC current', ampereAc: 'AC current', ohm: 'resistance' };
    return this.instrument(name, InstrumentKind.Multimeter, [plus, minus], { function: what }, `multimeter, ${names[what]}`);
  }
  plotter(from: string, to: string, input: string, output: string) {
    return this.instrument('XBP1', InstrumentKind.Bode, [input, '0', output, '0'], { from, to }, `Bode plotter, ${from} to ${to}`);
  }

  id(name: string): number { return this.instruments.findIndex((each) => each.name === name) + 1000; }

  /** Without an instrument that is only there for one reading, the others are as they are. */
  plan(): Plan {
    const parts = this.parts.map((line, i) => {
      const made = new PlacedPart(i + 1, line.kind, line.value);
      made.model = line.model ?? '';
      made.source = line.source ?? null;
      made.pins = Object.entries(line.pins).map(([node, net], j) => new PlacedPin((i + 1) * 100 + j, 0, node, this.net(net)));
      return made;
    });
    const instruments = this.instruments.map((line) => {
      const made = new PlacedInstrument(this.id(line.name), line.kind);
      made.nets = line.nets.map((net) => (net === '' ? -1 : this.net(net)));
      made.settings = Object.entries(line.settings).map(([name, text]) => new PlacedSetting(name, text));
      return made;
    });
    const plan = new Plan(this.nets.length, 0);
    plan.parts = parts;
    plan.instruments = instruments;
    return plan;
  }

  bode(each = 400): Sweep {
    const sweep = bode(this.plan(), this.id('XBP1'), each);
    if (sweep.fault !== 0) throw new Error(`${this.title}: Bode fault ${sweep.fault}`);
    return sweep;
  }

  run(until: number, zero = false): Run { return new Run(this, until, zero); }

  text(number: number, readings: Reading[], other: string): string {
    const legs = (pins: Pins) => Object.entries(pins).map(([pin, net]) => `${pin}: ${net}`).join(', ');
    return [
      `### ${number}. ${this.title}`, '', this.why, '',
      '| Part or instrument | Value or setting | Nets |', '|---|---|---|',
      ...this.parts.map((line) => `| ${line.name} | ${line.value} | ${legs(line.pins)} |`),
      ...this.instruments.map((line) => `| ${line.name} | ${line.told} | ${line.nets.map((net) => net || 'open').join(', ')} |`), '',
      ...[...this.models].flatMap((model) => ['```spice', model.text, '```', '']),
      `| Read off | Ours | ${other} |`, '|---|---|---|',
      ...readings.map(([what, ours, answer]) => `| ${what} | ${ours} | ${answer ?? ''} |`), '',
    ].join('\n');
  }
}

class Run {
  private readonly bench: Bench;
  constructor(private readonly of: Circuit, private readonly until: number, zero: boolean) {
    this.bench = new Bench(of.plan(), 400_000);
    if (this.bench.built.flaws.length > 0) throw new Error(`${of.title}: ${JSON.stringify(this.bench.built.flaws)}`);
    for (let i = 0; i < this.bench.plan.nets; i++) this.bench.gauge(GaugeKind.Volt, i, -1);
    for (const each of this.bench.plan.instruments) {
      if (each.kind === InstrumentKind.Multimeter) this.bench.gauge(GaugeKind.Lead, each.id, 0);
      if (each.kind !== InstrumentKind.Wattmeter) continue;
      this.bench.gauge(GaugeKind.Lead, each.id, 0);
      this.bench.gauge(GaugeKind.Lead, each.id, 1);
      this.bench.gauge(GaugeKind.Power, each.id, 0);
    }
    this.bench.start(zero);
    while (this.bench.time() < until - 1e-12) {
      if (!this.bench.run(until, 5000)) throw new Error(`${of.title}: stuck at ${this.bench.time()}`);
    }
  }
  private measure(channel: number, from: number) { return this.bench.recorder.measure(channel, from, this.until); }
  net(name: string, from: number) { return this.measure(this.bench.gauge(GaugeKind.Volt, this.of.net(name), -1), from); }
  lead(name: string, from: number, index = 0) { return this.measure(this.bench.gauge(GaugeKind.Lead, this.of.id(name), index), from); }
  power(name: string, from: number) { return this.measure(this.bench.gauge(GaugeKind.Power, this.of.id(name), 0), from); }
  at(net: string, t: number) { return this.bench.recorder.at(this.bench.gauge(GaugeKind.Volt, this.of.net(net), -1), t); }
  /** When a net first comes past a voltage after a moment. */
  crosses(net: string, volt: number, from: number, up = true): number {
    const step = 1e-8;
    for (let t = from; t < this.until; t += step) {
      const [a, b] = [this.at(net, t), this.at(net, t + step)];
      if (up ? a < volt && b >= volt : a > volt && b <= volt) return t + (step * (volt - a)) / (b - a);
    }
    throw new Error(`${this.of.title}: ${net} never crosses ${volt}`);
  }
}

/** Where a curve comes down past a level, going up in frequency; with `up`, where it first comes up past it. */
function passes(sweep: Sweep, level: number, up = false): number {
  const gain = sweep.curves[0];
  for (let i = 1; i < gain.length; i++) {
    if (up ? gain[i - 1] < level && gain[i] >= level : gain[i - 1] > level && gain[i] <= level) {
      return sweep.along[i - 1] * (sweep.along[i] / sweep.along[i - 1]) ** ((level - gain[i - 1]) / (gain[i] - gain[i - 1]));
    }
  }
  throw new Error(`no crossing of ${level} dB`);
}
const top = (sweep: Sweep) => sweep.curves[0].reduce((best, gain, i, all) => (gain > all[best] ? i : best), 0);

const chapters: [Circuit, (circuit: Circuit) => Reading[], other: string][] = [];
const chapter = (circuit: Circuit, readings: (circuit: Circuit) => Reading[], other = 'Theory') => chapters.push([circuit, readings, other]);

chapter(new Circuit('A loaded divider', 'The multimeter on DC voltage and DC current.')
  .supply('V1', '12V', 'in').r('R1', '10k', 'in', 'a').r('R2', '4.7k', 'out', '0').meter('XMM1', 'volt', 'out').meter('XMM2', 'ampere', 'a', 'out'),
(circuit) => {
  const run = circuit.run(1e-3);
  return [
    ['XMM1', amount(run.lead('XMM1', 0).mean, 'V'), amount((12 * 4.7) / 14.7, 'V')],
    ['XMM2', amount(run.lead('XMM2', 0).mean, 'A'), amount(12 / 14700, 'A')],
  ];
});

chapter(new Circuit('Resistance of a network', 'The multimeter on resistance, with no supply in the circuit.')
  .r('R1', '1k', 'a', 'b').r('R2', '2.2k', 'b', '0').r('R3', '4.7k', 'a', '0').meter('XMM1', 'ohm', 'a'),
(circuit) => [['XMM1', amount(resistance(circuit.plan(), circuit.id('XMM1')) ?? NaN, 'Ω'), amount(1 / (1 / 3200 + 1 / 4700), 'Ω')]]);

chapter(new Circuit('RC low-pass on a sine', 'AC voltage, the delay between two oscilloscope channels, and the Bode plotter.')
  .generator('sine', '1V', '1kHz', 'in').r('R1', '1k', 'in', 'out').c('C1', '100n', 'out', '0').meter('XMM1', 'voltAc', 'out').plotter('10Hz', '1MHz', 'in', 'out'),
(circuit) => {
  const run = circuit.run(0.02);
  const sweep = circuit.bode();
  const w = 2 * Math.PI * 1000 * 1e-4;
  return [
    ['XMM1', amount(run.lead('XMM1', 0.01).ripple, 'V'), amount(Math.SQRT1_2 / Math.hypot(1, w), 'V')],
    ['Oscilloscope: how much later `out` rises through 0 than `in`', amount(run.crosses('out', 0, 0.01505) - run.crosses('in', 0, 0.0149), 's'), amount(Math.atan(w) / (2 * Math.PI * 1000), 's')],
    ['XBP1: where the gain is −3.01 dB', amount(passes(sweep, -3.0103), 'Hz'), amount(1 / (2 * Math.PI * 1e-4), 'Hz')],
    ['XBP1: gain at 100 kHz', `${plain(sweep.curves[0][sweep.along.findIndex((hertz) => hertz >= 99_999)])} dB`, `${plain(-10 * Math.log10(1 + (2 * Math.PI * 10) ** 2))} dB`],
  ];
});

chapter(new Circuit('RC on a square wave', 'The oscilloscope: the lowest and highest points of a triangle-like wave.')
  .generator('square', '2.5V', '1kHz', 'in', '2.5V').r('R1', '1k', 'in', 'out').c('C1', '1u', 'out', '0'),
(circuit) => {
  const out = circuit.run(0.03).net('out', 0.02);
  const high = 5 / (1 + Math.exp(-0.5));
  return [
    ['Oscilloscope: highest of `out`', amount(out.high, 'V'), amount(high, 'V')],
    ['Oscilloscope: lowest of `out`', amount(out.low, 'V'), amount(5 - high, 'V')],
    ['Oscilloscope: frequency', amount(out.hertz, 'Hz'), '1 kHz'],
  ];
});

chapter(new Circuit('Series resonance', 'A narrow peak in the Bode plotter, and its phase.')
  .generator('sine', '1V', '5kHz', 'in').l('L1', '10m', 'in', 'x').c('C1', '100n', 'x', 'out').r('R1', '100', 'out', '0').plotter('100Hz', '1MHz', 'in', 'out'),
(circuit) => {
  const sweep = circuit.bode(2000);
  const wide = 100 / (2 * Math.PI * 0.01);
  const middle = 1 / (2 * Math.PI * Math.sqrt(0.01 * 1e-7));
  return [
    ['XBP1: frequency of the top', amount(sweep.along[top(sweep)], 'Hz'), amount(middle, 'Hz')],
    ['XBP1: lower −3.01 dB point', amount(passes(sweep, -3.0103, true), 'Hz'), amount(Math.hypot(middle, wide / 2) - wide / 2, 'Hz')],
    ['XBP1: upper −3.01 dB point', amount(passes(sweep, -3.0103), 'Hz'), amount(Math.hypot(middle, wide / 2) + wide / 2, 'Hz')],
  ];
});

chapter(new Circuit('Power in an inductive load', 'The wattmeter: real power and the power factor.')
  .generator('sine', '10V', '50Hz', 'in').r('R1', '10', 'x', 'y').l('L1', '47m', 'y', '0')
  .instrument('XWM1', InstrumentKind.Wattmeter, ['in', '0', 'in', 'x'], {}, 'wattmeter: voltage +, voltage −, current +, current −'),
(circuit) => {
  const run = circuit.run(0.4);
  const [volt, ampere, watt] = [run.lead('XWM1', 0.2), run.lead('XWM1', 0.2, 1), run.power('XWM1', 0.2)];
  const x = 2 * Math.PI * 50 * 0.047;
  const real = 50 * 10 / (100 + x * x);
  return [
    ['XWM1: power', amount(watt.mean, 'W'), amount(real, 'W')],
    ['XWM1: power factor', plain(watt.mean / (volt.rms * ampere.rms), 4), plain(10 / Math.hypot(10, x), 4)],
  ];
});

chapter(new Circuit('Rectifier with a capacitor', 'A diode, and the ripple that is left. Read off after 0.5 s.')
  .generator('sine', '10V', '50Hz', 'in').modelled('D1', DIODE, { a: 'in', k: 'out' }).c('C1', '100u', 'out', '0').r('R1', '1k', 'out', '0')
  .meter('XMM1', 'volt', 'out').meter('XMM2', 'voltAc', 'out'),
(circuit) => {
  const run = circuit.run(0.7);
  const out = run.net('out', 0.5);
  return [
    ['XMM1 (DC)', amount(run.lead('XMM1', 0.5).mean, 'V'), amount(ngspice.rectifier[0], 'V')],
    ['XMM2 (AC)', amount(run.lead('XMM2', 0.5).ripple, 'V'), amount(ngspice.rectifier[1], 'V')],
    ['Oscilloscope: highest of `out`', amount(out.high, 'V'), amount(ngspice.rectifier[2], 'V')],
    ['Oscilloscope: lowest of `out`', amount(out.low, 'V'), amount(ngspice.rectifier[3], 'V')],
  ];
}, 'ngspice');

chapter(new Circuit('Transistor amplifier', 'A bias point, a small gain and its two corner frequencies.')
  .supply('V1', '12V', 'vcc').generator('sine', '10mV', '1kHz', 'in').c('C1', '10u', 'in', 'b').r('R1', '47k', 'vcc', 'b').r('R2', '10k', 'b', '0')
  .r('RC', '4.7k', 'vcc', 'c').r('RE', '1k', 'e', '0').c('CE', '100u', 'e', '0').modelled('Q1', NPN, { c: 'c', b: 'b', e: 'e' })
  .plotter('1Hz', '100MHz', 'in', 'c'),
(circuit) => {
  const run = circuit.run(1e-6);
  const sweep = circuit.bode(200);
  const best = sweep.curves[0][top(sweep)];
  return [
    ['DC voltage of `c`, before the wave starts', amount(run.at('c', 0), 'V'), amount(ngspice.amplifier[0], 'V')],
    ['DC voltage of `b`', amount(run.at('b', 0), 'V'), amount(ngspice.amplifier[1], 'V')],
    ['DC voltage of `e`', amount(run.at('e', 0), 'V'), amount(ngspice.amplifier[2], 'V')],
    ['XBP1: gain of the flat part', `${plain(best)} dB`, `${plain(ngspice.amplifier[3])} dB`],
    ['XBP1: lower −3.01 dB point', amount(passes(sweep, best - 3.0103, true), 'Hz'), amount(ngspice.amplifier[4], 'Hz')],
    ['XBP1: upper −3.01 dB point', amount(passes(sweep, best - 3.0103), 'Hz'), amount(ngspice.amplifier[5], 'Hz')],
  ];
}, 'ngspice');

chapter(new Circuit('Amplifier with feedback', 'An operational amplifier written out as a sub-circuit (gain 100 000, 1 MHz), ten times and inverting.')
  .generator('sine', '100mV', '1kHz', 'in').r('R1', '1k', 'in', 'n').r('R2', '10k', 'n', 'out').modelled('U1', AMPLIFIER, { p: '0', n: 'n', out: 'out' })
  .meter('XMM1', 'voltAc', 'out').plotter('10Hz', '10MHz', 'in', 'out'),
(circuit) => {
  const sweep = circuit.bode();
  const flat = sweep.curves[0][0];
  return [
    ['XMM1', amount(circuit.run(0.02).lead('XMM1', 0.01).ripple, 'V'), amount(Math.SQRT1_2, 'V')],
    ['XBP1: gain at 10 Hz', `${plain(flat)} dB`, '20.00 dB'],
    ['XBP1: −3.01 dB point', amount(passes(sweep, flat - 3.0103), 'Hz'), amount(1e6 / 11, 'Hz')],
  ];
});

chapter(new Circuit('MOSFET with an inductive load', 'Switching, with a diode over the load. Read off after 10 ms.')
  .supply('V1', '12V', 'vdd').generator('square', '5V', '10kHz', 'g', '5V').r('R1', '10', 'vdd', 'x').l('L1', '1m', 'x', 'd')
  .modelled('D1', DIODE, { a: 'd', k: 'vdd' }).modelled('M1', NMOS, { d: 'd', g: 'g', s: '0' }),
(circuit) => {
  const run = circuit.run(0.012);
  const [drain, x] = [run.net('d', 0.01), run.net('x', 0.01)];
  return [
    ['Oscilloscope: highest of `d`', amount(drain.high, 'V'), amount(ngspice.mosfet[0], 'V')],
    ['Oscilloscope: lowest of `x`', amount(x.low, 'V'), amount(ngspice.mosfet[1], 'V')],
    ['Oscilloscope: highest of `x`', amount(x.high, 'V'), amount(ngspice.mosfet[2], 'V')],
    ['DC voltage of `x`', amount(x.mean, 'V'), amount(ngspice.mosfet[3], 'V')],
  ];
}, 'ngspice');

chapter(new Circuit('Two transistors that oscillate', 'An astable multivibrator: whether it starts, and its frequency. Read off after 50 ms.')
  .supply('V1', '5V', 'vcc').r('R1', '1k', 'vcc', 'c1').r('R2', '47k', 'vcc', 'b2').r('R3', '47k', 'vcc', 'b1').r('R4', '1k', 'vcc', 'c2')
  .c('C1', '10n', 'c1', 'b2').c('C2', '15n', 'c2', 'b1').modelled('Q1', NPN, { c: 'c1', b: 'b1', e: '0' }).modelled('Q2', NPN, { c: 'c2', b: 'b2', e: '0' }),
(circuit) => {
  const run = circuit.run(0.1, true);
  const [c1, b1] = [run.net('c1', 0.05), run.net('b1', 0.05)];
  return [
    ['Oscilloscope: frequency of `c1`', amount(c1.hertz, 'Hz'), amount(ngspice.oscillator[0], 'Hz')],
    ['Oscilloscope: highest of `c1`', amount(c1.high, 'V'), amount(ngspice.oscillator[1], 'V')],
    ['Oscilloscope: lowest of `b1`', amount(b1.low, 'V'), amount(ngspice.oscillator[2], 'V')],
  ];
}, 'ngspice');

chapter(new Circuit('A counter and a filter', 'Digital beside analogue: a CD4017 (pins by their function), and its carry output through an RC.')
  .supply('V1', '5V', 'vdd').instrument('XCK1', InstrumentKind.Clock, ['clk'], { frequency: '10kHz', volt: '5V', duty: '50' }, 'clock, 10kHz, 5V, 50 %')
  .part({ name: 'U1', kind: Part, value: 'CD4017', model: 'CD4017', pins: { clk: 'clk', inh: '0', clr: '0', q0: 'q0', q3: 'q3', co: 'co', vcc: 'vdd', gnd: '0' } })
  .r('R1', '10k', 'co', 'out').c('C1', '100n', 'out', '0').meter('XMM1', 'volt', 'out').meter('XMM2', 'voltAc', 'out'),
(circuit) => {
  const run = circuit.run(0.03);
  const q0 = run.crosses('q0', 2.5, 0.0201);
  return [
    ['Logic analyser: frequency of `q0`', amount(run.net('q0', 0.02).hertz, 'Hz'), '1 kHz'],
    ['Logic analyser: how long `q0` is high', amount(run.crosses('q0', 2.5, q0 + 1e-6, false) - q0, 's'), '100 µs'],
    ['Logic analyser: from `q0` going high to `q3` going high', amount(run.crosses('q3', 2.5, q0) - q0, 's'), '300 µs'],
    ['XMM1 (DC)', amount(run.lead('XMM1', 0.02).mean, 'V'), '2.5 V'],
    ['XMM2 (AC)', amount(run.lead('XMM2', 0.02).ripple, 'V')],
  ];
});

console.log(chapters.map(([circuit, readings, other], i) => circuit.text(i + 1, readings(circuit), other)).join('\n'));
