import { Flow } from '@mintplayer/circuit-solver/flowchart';
import { Recorder, type Measured } from '@mintplayer/circuit-solver/traces';
import {
  Bench,
  bode,
  GaugeKind,
  InstrumentKind,
  PlacedInstrument,
  PlacedPart,
  Plan,
  quantity,
  resistance,
  SweepFault,
  sweepSupply,
  type Built,
  type Sweep,
} from '@mintplayer/mercator-simulation';
import { PIN_SUPPLY_ID } from '@mintplayer/mercator-snap';
import { DIVISIONS } from './scope-screen';
import type {
  Analysis,
  CircuitReport,
  Curves,
  Look,
  Measure,
  PanelAnswer,
  PanelAsk,
  RunSettings,
  Samples,
  Seen,
  SimulationRequest,
  SimulationResponse,
  TraceOf,
  TracePicture,
} from './simulation.protocol';

// The simulation beside the page (docs/mercator_simulation_PRD.md D10, D26, D32): a bench that runs in slices, and what the page asks of it. The worker
// around it only passes messages on, so this can be tried without one.

/** The samples each channel keeps: with fifty a cycle, two thousand cycles. */
const SAMPLES = 100_000;
/** How long the circuit runs before it looks for messages, in ms. */
const SLICE = 12;
/** A circuit that is this far behind the clock, in ms, no longer tries to catch up: it goes on from where it is. */
const BEHIND = 100;
/** The steps between two looks at the clock. */
const STEPS = 20;
/** How often the speed is measured, in ms. */
const SPEED_EVERY = 500;
/** How many divisions of the screen stand before the trigger. */
const BEFORE_TRIGGER = 2;
/** The points of a picture of one channel against another. */
const XY_POINTS = 2000;
/** The points a decade of a Bode plot, and those of a supply's sweep. */
const EACH_DECADE = 40;
const SWEEP_POINTS = 201;
/** A meter looks back over this many of the samples there are, so its number does not follow what is long gone. */
const METER_SAMPLES = 4000;

const NOTHING = new Float64Array(0);

/** The plan with its functions back: what goes from worker to worker is bare data. */
export function revived(bare: Plan): Plan {
  const plan = Object.assign(new Plan(bare.nets, bare.ground), bare);
  plan.parts = bare.parts.map((part) => Object.assign(new PlacedPart(part.id, part.kind, part.value), part, { flow: part.flow === null ? null : Object.assign(new Flow(), part.flow) }));
  plan.instruments = bare.instruments.map((instrument) => Object.assign(new PlacedInstrument(instrument.id, instrument.kind), instrument));
  return plan;
}

const measureOf = ({ mean, rms, ripple, low, high, hertz }: Measured, now: number): Measure => ({ now, mean, rms, ripple, low, high, hertz });
const curvesOf = ({ fault, along, curves }: Sweep): Curves => ({ fault, along, curves });

/** The highest voltage any source of the plan gives, whatever its sign (D27). */
function highestVoltage(plan: Plan): number {
  const volt = (text: string | null): number => Math.abs((text === null ? null : quantity(text, 'V')) ?? 0);
  return Math.max(
    0,
    ...plan.supplies.map((supply) => Math.abs(supply.volt)),
    ...plan.instruments.map((instrument) => (instrument.kind === InstrumentKind.Oscilloscope ? 0 : volt(instrument.setting('volt')) + volt(instrument.setting('offset')))),
    // A battery's own voltage: its setting, or the value beside it.
    ...plan.parts.filter((part) => part.source === null && part.kind === 5).map((part) => volt(part.setting('volt') ?? part.value)),
  );
}

function reportOf(built: Built, plan: Plan): CircuitReport {
  return {
    ready: built.ready(),
    grounded: built.grounded,
    powered: built.powered,
    flaws: built.flaws.map(({ fault, part, instrument, subject, trouble, line }) => ({ fault, part, instrument, subject, trouble, line })),
    islands: built.islands.map(({ nets, pins, stuck }) => ({ nets, pins, stuck })),
    clashes: built.clashes.map(({ parts, supplies, meters, volt }) => ({
      parts,
      supplies: supplies.filter((id) => id >= PIN_SUPPLY_ID),
      instruments: [...supplies.filter((id) => id < PIN_SUPPLY_ID), ...meters],
      volt,
    })),
    highest: highestVoltage(plan),
  };
}

/** One oscilloscope's memory between two looks: the trigger it holds. */
interface Held {
  trigger: number | null;
  /** The settings it was found with; with others it is looked for again. */
  key: string;
  /** Triggers before this moment don't count. */
  after: number;
  /** The samples of the picture it holds, a channel for each lead: the recorder writes over its own after a while. */
  kept: Recorder | null;
}

/** What a scope shows: from when, the trigger there, and the samples when it holds them itself. */
interface Shown {
  readonly from: number;
  readonly trigger: number | null;
  readonly kept: Recorder | null;
}

/** The samples of some channels over a stretch of time, with one at each side of it. */
export function copied(recorder: Recorder, channels: readonly number[], from: number, to: number): Recorder {
  const first = Math.max(0, recorder.before(from));
  const last = Math.min(recorder.count - 1, recorder.before(to) + 1);
  const copy = new Recorder(Math.max(1, last - first + 1));
  for (let i = 0; i < channels.length; i++) copy.channel();
  for (let i = first; i <= last; i++) {
    copy.sample(recorder.time(i));
    channels.forEach((channel, lead) => copy.put(lead, recorder.value(channel, i)));
  }
  return copy;
}

export class SimulationEngine {
  private bench: Bench | null = null;
  private pins: readonly number[] = [];
  private running = false;
  private pace: number | null = 1;
  private until: number | null = null;
  /** The clock and the circuit's time that belong together, for the pace. */
  private since = { real: 0, circuit: 0 };
  private measured = { real: 0, circuit: 0, speed: 0 };
  private readonly held = new Map<number, Held>();

  /** `now` is a clock in ms. */
  constructor(
    private readonly post: (message: SimulationResponse) => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  take(message: SimulationRequest): void {
    if (message.type === 'load') {
      this.running = false;
      this.held.clear();
      this.pins = message.pins;
      this.bench = new Bench(revived(message.plan), SAMPLES);
      this.watchAll(this.bench);
      this.post({ type: 'loaded', report: reportOf(this.bench.built, this.bench.plan) });
      return;
    }
    const bench = this.bench;
    if (bench === null) return;
    switch (message.type) {
      case 'start':
        this.start(bench, message.run);
        return;
      case 'pause':
        this.running = false;
        this.measured.speed = 0;
        return;
      case 'resume':
        if (bench.stopped) return;
        this.until = null;
        this.go(bench);
        return;
      case 'pace':
        this.pace = message.pace;
        this.anchor(bench);
        return;
      case 'operate':
        bench.operate(message.part, message.position);
        return;
      case 'revalue':
        this.post({ type: 'changed', seq: message.seq, ok: bench.revalue(message.part, message.value) });
        return;
      case 'adjust':
        this.post({ type: 'changed', seq: message.seq, ok: this.adjusted(bench, message.instrument, message.name, message.value) });
        return;
      case 'pinSetting':
        this.post({ type: 'changed', seq: message.seq, ok: bench.adjustPart(message.part, message.name, message.value) });
        return;
      case 'arm':
        // Only what comes from now on can be the next one.
        this.held.set(message.instrument, { trigger: null, key: '', after: bench.time(), kept: null });
        return;
      case 'flip':
        bench.flip(message.part, message.pin, message.state);
        return;
      case 'look':
        this.post({ type: 'seen', seq: message.seq, seen: this.seen(bench, message.look) });
        return;
      case 'analyse':
        this.post({ type: 'analysed', seq: message.seq, curves: this.analysed(bench, message.analysis) });
        return;
      case 'samples':
        this.post({ type: 'samples', seq: message.seq, samples: this.samples(bench, message.instrument) });
        return;
    }
  }

  /** Runs one slice. The answer is how long to wait for the next one, in ms; null when it stands still. */
  slice(): number | null {
    const bench = this.bench;
    if (!this.running || bench === null) return null;
    const begun = this.now();
    if (this.pace !== null) {
      const behind = (begun - this.since.real) * this.pace - (bench.time() - this.since.circuit) * 1000;
      if (behind > BEHIND * this.pace) this.since = { real: begun - SLICE, circuit: bench.time() };
    }
    let ok = true;
    let wait = 0;
    do {
      const allowed = this.pace === null ? Infinity : this.since.circuit + ((this.now() - this.since.real) / 1000) * this.pace;
      const until = Math.min(allowed, this.until ?? Infinity);
      if (this.until !== null && bench.time() >= this.until) {
        this.running = false;
        this.measured.speed = 0;
        this.post({ type: 'done' });
        return null;
      }
      if (bench.time() >= until) {
        wait = SLICE;
        break;
      }
      // The engine lands on the moment it is given; an endless one is a second away, which no slice reaches with a step it can use.
      ok = bench.run(Number.isFinite(until) ? until : bench.time() + 1, STEPS);
    } while (ok && this.now() - begun < SLICE);
    if (!ok) {
      this.stuck(bench);
      return null;
    }
    this.clock(bench);
    return wait;
  }

  private start(bench: Bench, run: RunSettings): void {
    const engine = bench.built.engine;
    if (run.tolerant) {
      engine.relative = 0.01;
      engine.gearOnly = true;
    }
    this.pace = run.pace;
    this.until = run.until;
    this.held.clear();
    bench.start(run.zero);
    if (bench.stopped) {
      this.stuck(bench);
      return;
    }
    this.post({ type: 'started', how: bench.began });
    if (run.until === 0) this.post({ type: 'done' });
    else this.go(bench);
  }

  private go(bench: Bench): void {
    this.running = true;
    this.anchor(bench);
    this.measured = { real: this.now(), circuit: bench.time(), speed: 0 };
  }

  private anchor(bench: Bench): void {
    this.since = { real: this.now(), circuit: bench.time() };
  }

  private clock(bench: Bench): void {
    const real = this.now();
    if (real - this.measured.real < SPEED_EVERY) return;
    this.measured = { real, circuit: bench.time(), speed: ((bench.time() - this.measured.circuit) * 1000) / (real - this.measured.real) };
  }

  private stuck(bench: Bench): void {
    this.running = false;
    this.measured.speed = 0;
    const { built } = bench;
    const { unsettled, t } = built.engine;
    // The builder calls an instrument `x` and its place.
    const instrument = /^x(\d+)/.exec(unsettled);
    this.post({ type: 'stuck', time: t, part: built.partOf(unsettled), instrument: instrument === null ? -1 : Number(instrument[1]) });
  }

  /** Every instrument measures from the start, whether its panel is open or not (D36). */
  private watchAll(bench: Bench): void {
    for (const fitted of bench.built.instruments.values()) {
      const { id, kind } = fitted.placed;
      fitted.setup.leads.forEach((_, lead) => bench.gauge(GaugeKind.Lead, id, lead));
      if (kind === InstrumentKind.Wattmeter) bench.gauge(GaugeKind.Power, id, 0);
    }
  }

  private adjusted(bench: Bench, instrument: number, name: string, value: string): boolean {
    // What only says how it is shown needs nothing of the circuit.
    const placed = bench.plan.instruments.find(({ id }) => id === instrument);
    if (placed === undefined) return false;
    if (placed.kind === InstrumentKind.Oscilloscope && name !== 'channels') {
      placed.change(name, value);
      return true;
    }
    return bench.adjust(instrument, name, value);
  }

  // ---- What the page sees ----

  private seen(bench: Bench, look: Look): Seen {
    const { built, plan } = bench;
    const [low, high] = look.volts && bench.ranging ? [bench.low, bench.high] : [NOTHING, NOTHING];
    if (look.volts) bench.forgetRange();
    return {
      low,
      high,
      time: bench.time(),
      speed: this.running ? this.measured.speed : 0,
      volts: look.volts ? Float64Array.from({ length: plan.nets }, (_, net) => built.volt(net)) : NOTHING,
      currents: look.currents ? Float64Array.from(this.pins, (pin) => built.current(pin) ?? NaN) : NOTHING,
      terminals: look.currents ? plan.instruments.map((instrument) => this.intoTerminals(built, instrument)) : [],
      pins: look.pins.map(({ part, pin }) => bench.pinState(part, pin)),
      flows: look.flows.map((part) => bench.blocks(part)),
      panels: look.panels.map((ask) => this.panel(bench, ask)),
    };
  }

  /** The current that goes into an instrument at each of its terminals. What a voltmeter lets through is left out: it is next to nothing. */
  private intoTerminals(built: Built, { id, nets }: PlacedInstrument): number[] {
    const into = nets.map(() => 0);
    const { setup } = built.instruments.get(id)!;
    const add = (terminal: number, ampere: number): void => {
      if (terminal >= 0) into[terminal] += ampere;
    };
    setup.feeds.forEach(({ plus, minus }, i) => {
      const out = built.fed(id, i) ?? 0;
      add(plus, -out);
      add(minus, out);
    });
    setup.leads.forEach(({ plus, minus, ampere }, i) => {
      if (!ampere) return;
      const through = built.lead(id, i) ?? 0;
      add(plus, through);
      add(minus, -through);
    });
    return into;
  }

  private panel(bench: Bench, ask: PanelAsk): PanelAnswer {
    if (ask.ask === 'reading') return this.reading(bench, ask.instrument);
    if (ask.ask === 'scope') return this.scope(bench, ask);
    const to = Math.max(0, bench.time() - ask.back);
    const from = Math.max(0, to - ask.span);
    const end = from + ask.span;
    return { answer: 'traces', from, to: end, traces: ask.of.map((of) => this.picture(bench.recorder, bench.gauge(of.kind, of.a, of.b), from, end, ask.columns, ask.marks)) };
  }

  private measure(bench: Bench, of: TraceOf): Measure {
    const channel = bench.gauge(of.kind, of.a, of.b);
    const { recorder } = bench;
    const to = recorder.end();
    const from = recorder.count > METER_SAMPLES ? recorder.time(recorder.count - METER_SAMPLES) : recorder.begin();
    const measured = recorder.measure(channel, from, to);
    const now = recorder.at(channel, to);
    // Without cycles, such as while a capacitor fills, a meter says what is there now.
    return measured.hertz > 0 ? measureOf(measured, now) : { now, mean: now, rms: Math.abs(now), ripple: 0, low: measured.low, high: measured.high, hertz: 0 };
  }

  private reading(bench: Bench, instrument: number): PanelAnswer {
    const fitted = bench.built.instruments.get(instrument);
    if (fitted === undefined) return { answer: 'reading', leads: [], feeds: [], watt: null };
    const { setup, placed, sources } = fitted;
    const leads = setup.leads.map((_, lead) => (bench.built.lead(instrument, lead) === null ? null : this.measure(bench, { kind: GaugeKind.Lead, a: instrument, b: lead })));
    const watt = placed.kind === InstrumentKind.Wattmeter && leads.every((lead) => lead !== null) ? this.measure(bench, { kind: GaugeKind.Power, a: instrument, b: 0 }) : null;
    return { answer: 'reading', leads, feeds: sources.map((_, feed) => bench.built.fed(instrument, feed)), watt };
  }

  private picture(recorder: Recorder, channel: number, from: number, to: number, columns: number, marks: readonly number[]): TracePicture {
    const [low, high] = [new Float64Array(columns), new Float64Array(columns)];
    recorder.columns(channel, from, to, low, high);
    return {
      low,
      high,
      measured: measureOf(recorder.measure(channel, from, to), recorder.at(channel, Math.min(to, recorder.end()))),
      marks: marks.map((share) => recorder.at(channel, from + share * (to - from))),
    };
  }

  private scope(bench: Bench, { instrument, columns, back, marks }: Extract<PanelAsk, { ask: 'scope' }>): PanelAnswer {
    const { built } = bench;
    const fitted = built.instruments.get(instrument)!;
    const { placed, setup } = fitted;
    const division = quantity(placed.setting('time'), 's') ?? 0.001;
    const span = (division > 0 ? division : 0.001) * DIVISIONS;
    const { from, trigger, kept } = this.window(bench, placed, (lead) => bench.gauge(GaugeKind.Lead, instrument, lead), span, back);
    const recorder = kept ?? bench.recorder;
    const channelOf = (lead: number): number => (kept === null ? bench.gauge(GaugeKind.Lead, instrument, lead) : lead);
    const to = from + span;
    const wired = (lead: number): boolean => built.lead(instrument, lead) !== null;
    const channels = setup.leads.map((_, lead) => (wired(lead) ? this.picture(recorder, channelOf(lead), from, to, columns, marks) : null));
    let xy = NOTHING;
    if (placed.setting('view') === 'xy' && wired(0) && wired(1)) {
      const [a, b] = [channelOf(0), channelOf(1)];
      const [first, last] = [Math.max(from, recorder.begin()), Math.min(to, recorder.end())];
      xy = new Float64Array(2 * XY_POINTS);
      for (let i = 0; i < XY_POINTS; i++) {
        const t = first + ((last - first) * i) / (XY_POINTS - 1);
        xy[2 * i] = recorder.at(a, t);
        xy[2 * i + 1] = recorder.at(b, t);
      }
    }
    const level = quantity(placed.setting('level'), 'V') ?? 0;
    const lines = setup.leads.map((_, lead) => channelOf(lead));
    const words = placed.kind === InstrumentKind.LogicAnalyser ? marks.map((share) => recorder.word(lines, level, from + share * span)) : [];
    return { answer: 'scope', from, to, trigger, channels, xy, words };
  }

  /** The stretch of time a scope shows: with its trigger two divisions from the left, or the last there is. */
  private window(bench: Bench, placed: PlacedInstrument, channelOf: (lead: number) => number, span: number, back: number): Shown {
    const { recorder } = bench;
    const end = Math.max(0, bench.time() - back);
    const free: Shown = { from: Math.max(0, end - span), trigger: null, kept: null };
    const mode = placed.setting('mode');
    if (placed.kind !== InstrumentKind.Oscilloscope || mode === 'off') return free;
    const lead = 'ABCD'.indexOf(placed.setting('trigger'));
    if (lead < 0 || lead >= placed.nets.length - 1 || placed.nets[lead] < 0) return free;
    const level = quantity(placed.setting('level'), 'V') ?? 0;
    const rising = placed.setting('slope') !== 'falling';
    const before = (span * BEFORE_TRIGGER) / DIVISIONS;
    const key = [lead, level, rising, span, mode].join();
    let held = this.held.get(placed.id);
    if (held === undefined || held.key !== key) this.held.set(placed.id, (held = { trigger: null, key, after: held?.key === '' ? held.after : 0, kept: null }));
    const shown = (at: number, kept: Recorder | null): Shown => ({ from: Math.max(0, at - before), trigger: at, kept });
    // Once found, a single trigger stays until the scope is armed again, which is a change of its settings or a new run.
    if (mode === 'single' && held.trigger !== null) return shown(held.trigger, held.kept);
    // The latest one whose picture is whole; one that is far gone says nothing of now.
    const latest = end - (span - before);
    const found = latest <= 0 ? null : recorder.trigger(channelOf(lead), level, rising, Math.max(recorder.begin(), held.after, mode === 'auto' ? latest - 2 * span : 0), latest);
    if (found !== null) {
      held.trigger = found;
      held.kept = null;
    } else if (mode === 'auto') held.trigger = null;
    if (held.trigger === null) return free;
    // With no newer one the picture stays, longer than the recorder remembers it.
    if (held.kept === null && (mode === 'single' || found === null)) {
      if (held.trigger < recorder.begin()) {
        held.trigger = null;
        return free;
      }
      const from = Math.max(0, held.trigger - before);
      held.kept = copied(recorder, placed.nets.slice(0, -1).map((_, each) => channelOf(each)), from, from + span);
    }
    return shown(held.trigger, held.kept);
  }

  private analysed({ plan }: Bench, analysis: Analysis): Curves {
    if (analysis.kind === 'bode') return curvesOf(bode(plan, analysis.instrument, EACH_DECADE));
    if (analysis.kind === 'supply') return curvesOf(sweepSupply(plan, analysis.instrument, analysis.from, analysis.to, SWEEP_POINTS, [...analysis.nets]));
    const ohm = resistance(plan, analysis.instrument);
    return { fault: SweepFault.None, along: [], curves: ohm === null ? [] : [[ohm]] };
  }

  private samples(bench: Bench, instrument: number): Samples {
    const { recorder, built } = bench;
    const leads = built.instruments.get(instrument)?.setup.leads ?? [];
    const all = (pick: (i: number) => number): Float64Array => Float64Array.from({ length: recorder.count }, (_each, i) => pick(i));
    return {
      times: all((i) => recorder.time(i)),
      channels: leads.map((_lead, at) => {
        if (built.lead(instrument, at) === null) return null;
        const channel = bench.gauge(GaugeKind.Lead, instrument, at);
        return all((i) => recorder.value(channel, i));
      }),
    };
  }
}
