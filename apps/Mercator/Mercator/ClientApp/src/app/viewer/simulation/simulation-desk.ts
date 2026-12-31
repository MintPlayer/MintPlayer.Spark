import { computed, signal } from '@angular/core';
import { GaugeKind, SweepFault } from '@mintplayer/mercator-simulation';
import type { Modification, SelectedEntity } from '@mintplayer/mercator-snap';
import type { AnnotationHost } from '../annotate/annotation-host';
import { circuitChange, withValuesOf } from './circuit-change';
import { circuitProblems, type CircuitProblem } from './circuit-problems';
import type { SimulatedInstrument, SimulatedPart, SimulationInput } from './simulation-input';
import type { Analysis, CircuitReport, Curves, PanelAnswer, PanelAsk, RunSettings, Samples, Seen, SimulationRequest, SimulationResponse, TraceOf } from './simulation.protocol';
import { wireCurrents, wireTrees } from './wire-currents';

// A run of a design's circuit, as the page has it (docs/mercator_simulation_PRD.md D9 to D15, D22 to D26): the engine's worker, what it was given, and
// what it says for the panels and the sheets. A run is the tab's own; only settings go into the design.

/** What the desk does. `paused` is every state in which the circuit stands still and can be looked at: the resting point and a finished run too. */
export type RunPhase = 'idle' | 'checking' | 'running' | 'paused';

/** Why a run ended without the user asking. */
export type RunEnd =
  /** The circuit was changed. */
  | { readonly why: 'changed' }
  /** D24: no answer at this moment. It can still be looked at. */
  | { readonly why: 'stuck'; readonly time: number; readonly name: string; readonly place: CircuitProblem['place'] }
  /** The worker did not answer, or failed. */
  | { readonly why: 'silent' }
  | { readonly why: 'failed'; readonly error: string };

/** A place the user measures by clicking (D11). */
export interface Mark {
  readonly id: number;
  readonly of: TraceOf;
  /** "OUT", "OUT − IN" or "R1.2". */
  readonly name: string;
  readonly unit: 'V' | 'A';
  readonly owner: string;
  readonly x: number;
  readonly y: number;
}

/** How the sheets show a run (D12), kept in the browser. */
export interface RunView {
  readonly volts: boolean;
  readonly colors: boolean;
  readonly dots: boolean;
}

export interface SimulationEngineLink {
  send(message: SimulationRequest): void;
  end(): void;
}

export interface SimulationDeskHost {
  readonly annotation: AnnotationHost;
  /** The drawing's key, for what is said once for each design. */
  drawing(): string | null;
  editing(): boolean;
  say(key: string, ...values: (string | number)[]): void;
  modify(name: string, entities: readonly SelectedEntity[], change: Modification): void;
  /** The engine beside the page, made at the first run (D30). */
  connect(hear: (message: SimulationResponse) => void, lost: () => void): SimulationEngineLink;
  /** What is drawn over the sheets changed. */
  drawn(): void;
}

const VIEW_KEY = 'mercator.simulationView';
const START_KEY = 'mercator.simulationStart';
const WARNED_KEY = 'mercator.simulationWarned';
const MOST_WARNED = 200;
/** The engine is asked at most this often, in ms: thirty pictures a second while it runs, and four while it stands still. */
const LOOK_EVERY = 33;
const LOOK_PAUSED = 250;
/** A net's lowest and highest are of this long, in ms, and of as long before it. */
const SWING = 400;
/** Without an answer for this long, in ms the page was there to see it, the engine is ended (D26). An analysis may take longer. */
const SILENT = 15_000;
/** Above this many volts the app says what a simulation is not (D27). */
const DANGEROUS = 50;
/** How far back the traces can go is the engine's to say; this is how much they show at first, in seconds. */
const SPAN = 0.01;

function stored<T>(key: string, usual: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? usual;
  } catch {
    return usual;
  }
}

function store(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // A browser that keeps nothing: the next visit has the usual.
  }
}

export class SimulationDesk {
  readonly phase = signal<RunPhase>('idle');
  readonly ended = signal<RunEnd | null>(null);
  /** The circuit that runs, or was checked last; null before the first run and once the run is stopped. */
  readonly input = signal<SimulationInput | null>(null);
  readonly report = signal<CircuitReport | null>(null);
  readonly seen = signal<Seen | null>(null);
  /** `Start` of engine.pg: at rest, at rest after the power went on, or from nothing with no rest at all. */
  readonly began = signal<number | null>(null);
  readonly marks = signal<readonly Mark[]>([]);
  readonly view = signal<RunView>({ volts: true, colors: false, dots: false, ...stored<Partial<RunView>>(VIEW_KEY, {}) });
  /** D10, D25: as fast as real time, or as fast as it goes; from zero, or at rest. */
  readonly pace = signal<number | null>(stored<{ pace: number | null; zero: boolean }>(START_KEY, { pace: 1, zero: false }).pace);
  readonly fromZero = signal(stored<{ pace: number | null; zero: boolean }>(START_KEY, { pace: 1, zero: false }).zero);
  /** What the traces show: how many seconds, and how long before now. */
  readonly span = signal(SPAN);
  readonly back = signal(0);
  /** The circuit as the sheets have it now, with or without a run. */
  readonly sheet = signal<SimulationInput | null>(null);
  readonly instruments = computed<readonly SimulatedInstrument[]>(() => this.sheet()?.instruments ?? []);
  readonly analysing = signal(false);
  /** Positions the user gave switches and sliders while it runs (D13): the run's own, and no edit. */
  readonly positions = signal<ReadonlyMap<number, number>>(new Map());

  readonly active = computed(() => this.phase() === 'running' || this.phase() === 'paused');
  readonly problems = computed<readonly CircuitProblem[]>(() => {
    const [input, report] = [this.input(), this.report()];
    return input === null || report === null ? [] : circuitProblems(input, report);
  });
  readonly blocked = computed(() => this.report()?.ready === false);
  readonly operable = computed<readonly SimulatedPart[]>(() => (this.input()?.parts ?? []).filter(({ operated }) => operated !== null));
  private readonly trees = computed(() => {
    const input = this.input();
    return input === null ? null : wireTrees(input);
  });
  /** The pieces of wire with their current, while the dots are shown (D12). */
  readonly flow = computed(() => {
    const [trees, seen] = [this.trees(), this.seen()];
    return trees === null || seen === null || seen.currents.length === 0 ? null : { pieces: trees.pieces, currents: wireCurrents(trees, seen.currents, seen.terminals) };
  });
  /** D27: said once for each design. */
  readonly danger = computed(() => (this.report()?.highest ?? 0) > DANGEROUS && !this.warned().includes(this.host.drawing() ?? ''));
  private readonly warned = signal<readonly string[]>(stored<string[]>(WARNED_KEY, []));

  private link: SimulationEngineLink | null = null;
  /** What each open panel shows, by its pane. */
  private readonly asks = new Map<string, PanelAsk>();
  /** The panes the last look was asked for, in its order. */
  private asked: readonly string[] = [];
  readonly answers = signal<ReadonlyMap<string, PanelAnswer>>(new Map());
  /** Between which voltages each net was a moment ago: a number that changes thirty times a second can't be read. */
  private swing: { readonly since: number; readonly low: Float64Array; readonly high: Float64Array }[] = [];
  /** The lowest and the highest voltage of a net of late; null for one that stands still. */
  range(net: number): readonly [low: number, high: number] | null {
    const low = Math.min(...this.swing.map((each) => each.low[net]));
    const high = Math.max(...this.swing.map((each) => each.high[net]));
    return high - low > Math.max(1e-3, 0.02 * Math.max(Math.abs(low), Math.abs(high))) ? [low, high] : null;
  }
  private follow({ low, high }: Seen, now: number): void {
    const newest = this.swing.at(-1);
    if (newest === undefined || newest.low.length !== low.length) this.swing = [{ since: now, low, high }];
    else if (now - newest.since > SWING) this.swing = [newest, { since: now, low, high }];
    else
      for (let net = 0; net < low.length; net++) {
        newest.low[net] = Math.min(newest.low[net], low[net]);
        newest.high[net] = Math.max(newest.high[net], high[net]);
      }
  }
  private readonly flows = new Set<number>();
  private seq = 0;
  private readonly waiting = new Map<number, (message: SimulationResponse) => void>();
  private looking = false;
  /** How long the look that runs has been waited for, and when the loop last came by. */
  private waited = 0;
  private lastTurn = 0;
  private lastLook = 0;
  private frame = 0;
  private settings: RunSettings = { zero: false, pace: 1, tolerant: false, until: null };
  private markId = 0;
  private checking = 0;

  constructor(private readonly host: SimulationDeskHost) {}

  // ---- Starting and stopping ----

  /** Runs the circuit until it is stopped, or until a time (D9). */
  async run({ until = null, tolerant = false }: { until?: number | null; tolerant?: boolean } = {}): Promise<void> {
    await this.begin({ zero: this.fromZero(), pace: until === null ? this.pace() : null, tolerant, until });
  }

  /** The voltages and currents at rest. */
  async operatingPoint(tolerant = false): Promise<void> {
    await this.begin({ zero: false, pace: null, tolerant, until: 0 });
  }

  /** The same run once more, less exact (D24). */
  async tolerantRun(): Promise<void> {
    await this.begin({ ...this.settings, tolerant: true });
  }

  /** Only the check (D23), for the list of what is wrong. */
  async check(): Promise<boolean> {
    this.close();
    const run = ++this.checking;
    this.phase.set('checking');
    this.ended.set(null);
    const input = await this.circuit();
    if (run !== this.checking) return false;
    if (input === null) {
      this.phase.set('idle');
      return false;
    }
    this.input.set(input);
    this.report.set(null);
    this.connect();
    const loaded = new Promise<boolean>((resolve) => (this.loaded = resolve));
    this.link?.send({ type: 'load', plan: input.plan, pins: input.pins.map(({ id }) => id) });
    this.startLoop();
    const ready = await loaded;
    if (run !== this.checking) return false;
    if (!ready) {
      this.close();
      this.phase.set('idle');
    }
    return ready;
  }

  private loaded: ((ready: boolean) => void) | null = null;

  private async begin(settings: RunSettings): Promise<void> {
    this.settings = settings;
    if (!(await this.check())) return;
    // An edit while the engine was made ready: what was loaded is of before it.
    const [loaded, now] = [this.input(), this.sheet()];
    if (loaded !== null && now !== null && loaded !== now && circuitChange(loaded, now).change !== 'none') return this.begin(settings);
    this.positions.set(new Map());
    this.began.set(null);
    this.phase.set(settings.until === 0 ? 'paused' : 'running');
    this.link?.send({ type: 'start', run: settings });
    this.host.drawn();
  }

  stop(): void {
    this.checking++;
    this.close();
    this.phase.set('idle');
    this.ended.set(null);
    this.input.set(null);
    this.report.set(null);
    this.marks.set([]);
    this.host.drawn();
  }

  pause(): void {
    if (this.phase() !== 'running') return;
    this.link?.send({ type: 'pause' });
    this.phase.set('paused');
  }

  resume(): void {
    if (this.phase() !== 'paused' || this.ended() !== null) return;
    this.back.set(0);
    this.link?.send({ type: 'resume' });
    this.phase.set('running');
  }

  setPace(pace: number | null): void {
    this.pace.set(pace);
    store(START_KEY, { pace, zero: this.fromZero() });
    this.link?.send({ type: 'pace', pace });
  }

  setFromZero(zero: boolean): void {
    this.fromZero.set(zero);
    store(START_KEY, { pace: this.pace(), zero });
  }

  setView(view: Partial<RunView>): void {
    this.view.update((before) => ({ ...before, ...view }));
    store(VIEW_KEY, this.view());
    this.host.drawn();
  }

  dangerRead(): void {
    const drawing = this.host.drawing();
    if (drawing === null) return;
    this.warned.update((before) => [drawing, ...before.filter((each) => each !== drawing)].slice(0, MOST_WARNED));
    store(WARNED_KEY, this.warned());
  }

  /** Another drawing, or the page goes. */
  reset(): void {
    this.stop();
    this.sheet.set(null);
    this.asks.clear();
    this.answers.set(new Map());
  }

  // ---- The design changes ----

  /** After every edit of a design: the instruments' names and settings, and whether the run can go on (D14). */
  async edited(): Promise<void> {
    const run = this.checking;
    const input = await this.circuit();
    if (input === null) return;
    const running = this.input();
    if (run !== this.checking || running === null) return;
    if (!this.active()) {
      // The list is of a circuit that is no more: it is made again, and stays when that finds the same.
      if (this.report() !== null && this.phase() === 'idle') await this.check().then((ready) => ready && this.settle());
      return;
    }
    const change = circuitChange(running, input);
    if (change.change === 'none') {
      this.input.set(withValuesOf(running, input));
      return;
    }
    if (change.change === 'values') {
      const taken = await Promise.all([
        ...change.values.map(({ part, value }) => this.changed({ type: 'revalue', seq: ++this.seq, part, value })),
        ...change.settings.map(({ instrument, name, value }) => this.changed({ type: 'adjust', seq: ++this.seq, instrument, name, value })),
        ...change.pins.map(({ part, name, value }) => this.changed({ type: 'pinSetting', seq: ++this.seq, part, name, value })),
      ]);
      if (run !== this.checking) return;
      if (taken.every((ok) => ok)) {
        this.input.set(withValuesOf(running, input));
        return;
      }
    }
    this.close();
    this.checking++;
    this.phase.set('idle');
    this.report.set(null);
    this.input.set(null);
    this.marks.set([]);
    this.ended.set({ why: 'changed' });
    this.host.drawn();
  }

  /** A check that was only for the list leaves nothing running. */
  private settle(): void {
    this.close();
    this.phase.set('idle');
  }

  private changed(message: Extract<SimulationRequest, { seq: number }>): Promise<boolean> {
    return this.ask(message).then((answer) => answer.type === 'changed' && answer.ok);
  }

  private async circuit(): Promise<SimulationInput | null> {
    const { answer } = await this.host.annotation.ask({ kind: 'pcbAdvanced', ask: { q: 'circuit' } });
    const circuit = answer as SimulationInput | null;
    if (circuit !== null) this.sheet.set(circuit);
    return circuit;
  }

  /** One of an instrument's settings, as an edit with an undo step (D8). False when the drawing can't be edited. */
  setInstrument(handle: string, settings: Readonly<Record<string, string>>, designator?: string): boolean {
    if (!this.host.editing()) {
      this.host.say('pcbLibraryNotEditing');
      return false;
    }
    const op = { op: 'instrument', settings: Object.entries(settings).map(([name, value]) => ({ name, value })), ...(designator === undefined ? {} : { designator }) } as const;
    this.host.modify('pcbInstrumentSettings', [{ handle, cell: null }], { kind: 'pcb', op });
    return true;
  }

  setPart(part: number, settings: Readonly<Record<string, string>>): void {
    if (!this.host.editing()) this.host.say('pcbLibraryNotEditing');
    else this.host.modify('pcbPartSettings', [], { kind: 'pcb', op: { op: 'partSettings', part, settings: Object.entries(settings).map(([name, value]) => ({ name, value })) } });
  }

  /** D22: which ground counts as 0 volt. */
  setGround(net: string): void {
    if (!this.host.editing()) this.host.say('pcbLibraryNotEditing');
    else this.host.modify('pcbSimulationGround', [], { kind: 'pcb', op: { op: 'simulationGround', net } });
  }

  /** D18: the part takes no part in the simulation, which the design keeps. */
  leaveOut(part: number): void {
    if (!this.host.editing()) this.host.say('pcbLibraryNotEditing');
    else this.host.modify('pcbSimulation', [], { kind: 'pcb', op: { op: 'simulation', parts: [part], all: false, model: { kind: 1, part: '', settings: [], pins: [], text: null } } });
  }

  // ---- While it runs ----

  positionOf(part: SimulatedPart): number {
    const set = this.positions().get(part.id);
    if (set !== undefined) return set;
    if (part.operated === 'slider') {
      const position = Number((part.settings['position'] ?? '').replace('%', ''));
      const share = (part.settings['position'] ?? '').includes('%') ? position / 100 : position;
      return (part.settings['position'] ?? '') === '' || !Number.isFinite(share) ? 0.5 : Math.min(1, Math.max(0, share));
    }
    return Number(part.settings['closed'] ?? '0') > 0 ? 1 : 0;
  }

  /** D13: no edit, so no undo step. */
  operate(part: SimulatedPart, position: number): void {
    if (!this.active()) return;
    this.positions.update((before) => new Map(before).set(part.id, position));
    this.link?.send({ type: 'operate', part: part.id, position });
    this.host.drawn();
  }

  /** The user's own key of a switch (D13). True when one has it. */
  key(key: string): boolean {
    if (!this.active()) return false;
    const pressed = this.operable().filter((part) => part.operated !== 'slider' && (part.settings['key'] ?? '').toLowerCase() === key.toLowerCase());
    for (const part of pressed) this.operate(part, this.positionOf(part) > 0.5 ? 0 : 1);
    return pressed.length > 0;
  }

  arm(handle: string): void {
    const instrument = this.input()?.instruments.findIndex((each) => each.handle === handle) ?? -1;
    if (instrument >= 0) this.link?.send({ type: 'arm', instrument });
  }

  flip(part: number, pin: string, state: number): void {
    this.link?.send({ type: 'flip', part, pin, state });
  }

  /** The state of a chip's pins, and the blocks its flowchart is at, are asked for while something shows them. */
  watchFlow(part: number, on: boolean): void {
    if (on) this.flows.add(part);
    else this.flows.delete(part);
  }

  flowOf(part: number): readonly string[] {
    const at = this.askedFlows.indexOf(part);
    return at < 0 ? [] : (this.seen()?.flows[at] ?? []);
  }

  pinState(part: number, pin: string): number | null {
    const at = this.askedPins.findIndex((each) => each.part === part && each.pin === pin);
    return at < 0 ? null : (this.seen()?.pins[at] ?? null);
  }

  private askedFlows: readonly number[] = [];
  private askedPins: readonly { readonly part: number; readonly pin: string }[] = [];

  // ---- What is measured ----

  /** A mark of its own for each place; the one that is there already goes again (D11). */
  mark(of: TraceOf, at: Pick<Mark, 'owner' | 'x' | 'y'>): void {
    const input = this.input();
    if (input === null) return;
    const same = this.marks().find((mark) => mark.of.kind === of.kind && mark.of.a === of.a && mark.of.b === of.b);
    if (same !== undefined) {
      this.unmark(same.id);
      return;
    }
    const netName = (net: number): string => input.nets[net]?.name ?? '';
    const pin = of.kind === GaugeKind.Pin ? input.pins.find(({ id }) => id === of.a) : undefined;
    const name = pin !== undefined ? `${input.parts.find(({ id }) => id === pin.part)?.designator ?? ''}.${pin.number}` : of.b >= 0 ? `${netName(of.a)} − ${netName(of.b)}` : netName(of.a);
    this.marks.update((marks) => [...marks, { id: ++this.markId, of, name, unit: pin === undefined ? 'V' : 'A', ...at }]);
    this.host.drawn();
  }

  unmark(id: number): void {
    this.marks.update((marks) => marks.filter((mark) => mark.id !== id));
    this.host.drawn();
  }

  /** What a panel shows, until `null`; its answers come in `answers` under the same name. */
  watch(pane: string, ask: PanelAsk | null): void {
    if (ask === null) this.asks.delete(pane);
    else this.asks.set(pane, ask);
  }

  async analyse(analysis: Analysis): Promise<Curves | null> {
    // An analysis needs a circuit, and no run: it is loaded and rests.
    if (!this.active()) await this.operatingPoint();
    if (!this.active()) return null;
    this.analysing.set(true);
    try {
      const answer = await this.ask({ type: 'analyse', seq: ++this.seq, analysis });
      return answer.type === 'analysed' ? answer.curves : { fault: SweepFault.NoRest, along: [], curves: [] };
    } finally {
      this.analysing.set(false);
    }
  }

  async samples(instrument: number): Promise<Samples | null> {
    if (!this.active()) return null;
    const answer = await this.ask({ type: 'samples', seq: ++this.seq, instrument });
    return answer.type === 'samples' ? answer.samples : null;
  }

  // ---- The worker ----

  private connect(): void {
    this.link = this.host.connect(
      (message) => this.heard(message),
      () => this.lost({ why: 'silent' }),
    );
  }

  private close(): void {
    this.link?.end();
    this.link = null;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.looking = false;
    this.seen.set(null);
    this.swing = [];
    this.answers.set(new Map());
    // Whoever waits for an answer gets none.
    const waiting = [...this.waiting.values()];
    this.waiting.clear();
    for (const resolve of waiting) resolve({ type: 'failed', error: '' });
    this.loaded?.(false);
    this.loaded = null;
  }

  private lost(end: RunEnd): void {
    this.checking++;
    this.close();
    this.phase.set('idle');
    this.ended.set(end);
    this.host.drawn();
  }

  private ask(message: Extract<SimulationRequest, { seq: number }>): Promise<SimulationResponse> {
    return new Promise((resolve) => {
      if (this.link === null) {
        resolve({ type: 'failed', error: '' });
        return;
      }
      this.waiting.set(message.seq, resolve);
      this.link.send(message);
    });
  }

  private heard(message: SimulationResponse): void {
    switch (message.type) {
      case 'loaded':
        this.waited = 0;
        this.report.set(message.report);
        this.loaded?.(message.report.ready);
        this.loaded = null;
        return;
      case 'started':
        this.began.set(message.how);
        return;
      case 'done':
        this.phase.set('paused');
        return;
      case 'stuck': {
        this.phase.set('paused');
        const input = this.input();
        const part = input?.parts.find(({ id }) => id === message.part);
        const instrument = input?.instruments[message.instrument];
        const at = part?.places[0] ?? instrument;
        const place = at === undefined ? null : { owner: at.owner, x: (at.box[0] + at.box[2]) / 2, y: (at.box[1] + at.box[3]) / 2 };
        this.ended.set({ why: 'stuck', time: message.time, name: part?.designator ?? instrument?.designator ?? '', place });
        return;
      }
      case 'failed':
        this.lost({ why: 'failed', error: message.error });
        return;
      case 'seen':
        this.looking = false;
        this.waited = 0;
        this.seen.set(message.seen);
        if (this.phase() === 'running') this.follow(message.seen, performance.now());
        else this.swing = [];
        this.answers.set(new Map(this.asked.map((pane, i) => [pane, message.seen.panels[i]])));
        this.host.drawn();
        return;
      default:
        this.waited = 0;
        this.waiting.get(message.seq)?.(message);
        this.waiting.delete(message.seq);
    }
  }

  private startLoop(): void {
    cancelAnimationFrame(this.frame);
    this.waited = 0;
    this.lastTurn = performance.now();
    const turn = (now: number): void => {
      if (this.link === null) return;
      this.frame = requestAnimationFrame(turn);
      // A hidden tab gets no frames, so its time does not count against the engine.
      const passed = Math.min(now - this.lastTurn, 1000);
      this.lastTurn = now;
      const waitsFor = this.looking || this.loaded !== null || this.waiting.size > 0;
      this.waited = waitsFor ? this.waited + passed : 0;
      if (this.waited > (this.analysing() ? 4 * SILENT : SILENT)) {
        this.lost({ why: 'silent' });
        return;
      }
      if (!this.active() || this.looking || now - this.lastLook < (this.phase() === 'running' ? LOOK_EVERY : LOOK_PAUSED)) return;
      this.look(now);
    };
    this.frame = requestAnimationFrame(turn);
  }

  private look(now: number): void {
    this.lastLook = now;
    this.looking = true;
    const { volts, colors, dots } = this.view();
    const panes = [...this.asks];
    // What the user clicked has its value on the sheet, whatever window is open.
    const marks = this.marks();
    if (marks.length > 0) panes.push(['marks', { ask: 'traces', of: marks.map((mark) => mark.of), columns: 1, span: this.span(), back: 0, marks: [] }]);
    this.asked = panes.map(([pane]) => pane);
    this.askedFlows = [...this.flows];
    this.askedPins = (this.input()?.parts ?? []).filter(({ id }) => this.flows.has(id)).flatMap(({ id }) => this.pinsOf(id).map((pin) => ({ part: id, pin })));
    this.link?.send({ type: 'look', seq: ++this.seq, look: { volts: volts || colors, currents: dots, pins: this.askedPins, flows: this.askedFlows, panels: panes.map(([, ask]) => ask) } });
  }

  private pinsOf(part: number): string[] {
    return (this.input()?.plan.parts.find(({ id }) => id === part)?.pins ?? []).map(({ node }) => node).filter((node) => node !== 'vcc' && node !== 'gnd');
  }
}
