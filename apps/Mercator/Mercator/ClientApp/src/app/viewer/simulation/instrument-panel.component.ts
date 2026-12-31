import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { METER_FUNCTIONS, PcbInstrumentKind } from '@mintplayer/mercator-cad';
import { quantity, SweepFault } from '@mintplayer/mercator-simulation';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { downloadFile } from '../images/image-export-delivery';
import { amount, knobSteps } from './amounts';
import { SimulationPlotComponent, type PlotScene, type PlotTick } from './plot.component';
import type { SimulationDesk } from './simulation-desk';
import { DIVISIONS } from './scope-screen';
import type { Curves, PanelAnswer } from './simulation.protocol';
import { filled, meterText } from './simulation-words';

/** A field of an instrument's panel: one of a list, or an amount the user types. */
interface Field {
  readonly name: string;
  /** What the list has, each with its text's key, or itself when it has none. */
  readonly choices?: readonly { readonly value: string; readonly key: string }[];
  /** Words, and not an amount. */
  readonly long?: boolean;
}

const plain = (values: readonly string[]): Field['choices'] => values.map((value) => ({ value, key: '' }));
const named = (name: string, values: readonly string[]): Field['choices'] => values.map((value) => ({ value, key: `app.simChoice_${name}_${value}` }));
const TIMES = plain(knobSteps(1e-8, 1, 's'));
const WAVES: readonly Field[] = [{ name: 'wave', choices: named('wave', ['sine', 'square', 'triangle']) }, { name: 'frequency' }, { name: 'volt' }, { name: 'offset' }, { name: 'duty' }];
const FIELDS: Readonly<Record<PcbInstrumentKind, readonly Field[]>> = {
  [PcbInstrumentKind.Supply]: [{ name: 'volt' }],
  [PcbInstrumentKind.Multimeter]: [{ name: 'function', choices: named('function', METER_FUNCTIONS) }],
  [PcbInstrumentKind.Probe]: [],
  [PcbInstrumentKind.Oscilloscope]: [
    { name: 'time', choices: TIMES },
    { name: 'mode', choices: named('mode', ['auto', 'normal', 'single']) },
    { name: 'level' },
    { name: 'slope', choices: named('slope', ['rising', 'falling']) },
    { name: 'view', choices: named('view', ['time', 'xy']) },
    { name: 'channels', choices: plain(['2', '4']) },
  ],
  [PcbInstrumentKind.Generator]: WAVES,
  [PcbInstrumentKind.Source]: WAVES,
  [PcbInstrumentKind.Bode]: [{ name: 'from' }, { name: 'to' }],
  [PcbInstrumentKind.Wattmeter]: [],
  [PcbInstrumentKind.LogicAnalyser]: [{ name: 'time', choices: TIMES }, { name: 'level' }],
  [PcbInstrumentKind.Clock]: [{ name: 'frequency' }, { name: 'volt' }, { name: 'duty' }],
  [PcbInstrumentKind.WordGenerator]: [{ name: 'frequency' }, { name: 'volt' }, { name: 'words', long: true }],
};
/** What changes the wiring or the kind of measurement stands still while the circuit runs (D4). */
const LOCKED = new Set(['function', 'channels']);
const VOLTS = knobSteps(1e-3, 100, 'V');
const LETTERS = ['A', 'B', 'C', 'D'];
const UPRIGHT = 8;
const COLUMNS = 400;
/** The moments the user reads: where they point, and two cursors. */
type Cursors = readonly [number, number];
const CSV_MOST = 200_000;

/**
 * An instrument's window (docs/mercator_simulation_PRD.md D8, D33, D36): its knobs, which are settings of the design with an undo step, and what it reads
 * while a circuit runs. It stands in the dock under the instrument's name.
 */
@Component({
  selector: 'app-instrument-panel',
  imports: [BsAlertComponent, BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, BsSelectComponent, BsSelectOption, FormsModule, SimulationPlotComponent, TranslateKeyPipe],
  templateUrl: './instrument-panel.component.html',
  styleUrl: './simulation-panels.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'data-own-keys': 'ArrowDown ArrowUp Enter Space' },
})
export class InstrumentPanelComponent {
  private readonly lang = inject(SparkLanguageService);
  readonly desk = input.required<SimulationDesk>();
  readonly handle = input.required<string>();
  /** The Simulation window is asked for. */
  readonly run = output<void>();

  protected readonly colors = Color;
  protected readonly KIND = PcbInstrumentKind;
  protected readonly voltSteps = VOLTS;
  protected readonly instrument = computed(() => this.desk().instruments().find(({ handle }) => handle === this.handle()) ?? null);
  /** Its place in the plan that runs; -1 when it is not in it. */
  private readonly place = computed(() => this.desk().input()?.instruments.findIndex(({ handle }) => handle === this.handle()) ?? -1);
  protected readonly live = computed(() => this.desk().active() && this.place() >= 0);
  protected readonly fields = computed(() => FIELDS[this.instrument()?.kind ?? PcbInstrumentKind.Probe] ?? []);
  protected readonly isScope = computed(() => this.instrument()?.kind === PcbInstrumentKind.Oscilloscope);
  protected readonly isLogic = computed(() => this.instrument()?.kind === PcbInstrumentKind.LogicAnalyser);
  protected readonly plots = computed(() => this.isScope() || this.isLogic());
  protected readonly isXy = computed(() => this.isScope() && this.instrument()?.settings['view'] === 'xy');
  protected readonly channels = computed(() => (this.isScope() ? LETTERS.slice(0, Number(this.instrument()?.settings['channels'] ?? 2)) : []));

  protected readonly columns = signal(COLUMNS);
  protected readonly back = signal(0);
  protected readonly cursors = signal<Cursors | null>(null);
  private readonly pointer = signal<number | null>(null);
  private readonly marks = computed(() => [...(this.pointer() === null ? [] : [this.pointer()!]), ...(this.cursors() ?? [])]);
  protected readonly plot = viewChild(SimulationPlotComponent);

  private readonly answer = computed<PanelAnswer | null>(() => this.desk().answers().get(this.pane()) ?? null);
  private readonly pane = computed(() => `instrument:${this.handle()}`);
  /** The window's own question to the engine; none once it closes, though the instrument goes on measuring (D36). */
  private readonly asks = effect((onCleanup) => {
    const [desk, pane, instrument] = [this.desk(), this.pane(), this.place()];
    if (instrument < 0) return;
    desk.watch(pane, this.plots() ? { ask: 'scope', instrument, columns: this.columns(), back: this.back(), marks: this.marks() } : { ask: 'reading', instrument });
    onCleanup(() => desk.watch(pane, null));
  });

  protected readonly t = (key: string, ...args: (string | number)[]): string => filled((each) => this.lang.t(each), key, args);
  protected amount(value: number, unit: string, digits = 4): string {
    return amount(value, unit, digits, this.lang.language());
  }

  // ---- Settings ----

  protected locked(name: string): boolean {
    return this.desk().active() && LOCKED.has(name);
  }

  protected set(name: string, value: string): void {
    this.desk().setInstrument(this.handle(), { [name]: value.trim() });
  }

  protected typed(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected rename(event: Event): void {
    const name = this.typed(event).trim();
    if (name !== '') this.desk().setInstrument(this.handle(), {}, name);
  }

  /** Another trigger, or a scope that waits for one again. */
  protected arm(): void {
    this.desk().arm(this.handle());
  }

  /** The knobs' step above or below one that was typed between them is in the list too. */
  protected steps(steps: readonly string[], value: string): readonly string[] {
    return steps.includes(value) ? steps : [value, ...steps];
  }

  protected choicesOf(field: Field, value: string): NonNullable<Field['choices']> {
    const choices = field.choices ?? [];
    return choices.some((choice) => choice.value === value) ? choices : [{ value, key: '' }, ...choices];
  }

  // ---- What it reads ----

  protected readonly reading = computed<string | null>(() => {
    const [answer, instrument] = [this.answer(), this.instrument()];
    if (answer?.answer !== 'reading' || instrument === null) return null;
    const lead = answer.leads[0];
    if (instrument.kind === PcbInstrumentKind.Multimeter) {
      const meter = instrument.settings['function'];
      if (meter === 'ohm') return null;
      return lead ? meterText(lead, meter, this.lang.language()) : null;
    }
    if (instrument.kind === PcbInstrumentKind.Probe) return lead ? this.amount(lead.hertz > 0 ? lead.mean : lead.now, 'V') : null;
    if (instrument.kind === PcbInstrumentKind.Wattmeter) return answer.watt === null ? null : this.amount(answer.watt.mean, 'W');
    const feed = answer.feeds[0];
    return feed === null || feed === undefined ? null : this.amount(feed, 'A');
  });
  /** What else a meter knows, under its number. */
  protected readonly details = computed<readonly { readonly key: string; readonly text: string }[]>(() => {
    const [answer, instrument] = [this.answer(), this.instrument()];
    if (answer?.answer !== 'reading' || instrument === null) return [];
    if (instrument.kind === PcbInstrumentKind.Wattmeter) {
      const [volt, ampere] = answer.leads;
      if (!volt || !ampere || answer.watt === null) return [];
      const apparent = volt.rms * ampere.rms;
      return [
        { key: 'app.simVoltRms', text: this.amount(volt.rms, 'V') },
        { key: 'app.simAmpereRms', text: this.amount(ampere.rms, 'A') },
        { key: 'app.simPowerFactor', text: apparent > 1e-12 ? (answer.watt.mean / apparent).toLocaleString(this.lang.language(), { maximumFractionDigits: 3 }) : '—' },
      ];
    }
    const lead = answer.leads[0];
    if (!lead || lead.hertz <= 0) return [];
    const unit = instrument.settings['function']?.startsWith('ampere') ? 'A' : 'V';
    return [
      { key: 'app.simFrequency', text: this.amount(lead.hertz, 'Hz') },
      { key: 'app.simLowest', text: this.amount(lead.low, unit) },
      { key: 'app.simHighest', text: this.amount(lead.high, unit) },
    ];
  });

  /** D4: a meter for a current joins two nets, on the board too. */
  protected readonly joins = computed(() => {
    const [input, instrument] = [this.desk().input(), this.instrument()];
    if (instrument?.kind !== PcbInstrumentKind.Multimeter || !instrument.settings['function']?.startsWith('ampere') || input === null) return null;
    const [plus, minus] = instrument.terminals.map(({ net }) => input.nets[net]?.name ?? '');
    return plus && minus ? this.t('app.simMeterJoins', plus, minus) : null;
  });

  protected readonly isOhm = computed(() => this.instrument()?.kind === PcbInstrumentKind.Multimeter && this.instrument()?.settings['function'] === 'ohm');
  protected readonly resistance = signal<string | null>(null);
  /** The number is of the circuit as it was. */
  private readonly outdated = effect(() => {
    this.desk().input();
    this.resistance.set(null);
    this.curves.set(null);
  });

  protected async measureOhm(): Promise<void> {
    const instrument = await this.placed();
    if (instrument < 0) return;
    const curves = await this.desk().analyse({ kind: 'ohm', instrument });
    if (curves === null) return;
    const ohm = curves.curves[0]?.[0];
    this.resistance.set(ohm === undefined ? this.lang.t('app.simOhmOpen') : this.amount(ohm, 'Ω'));
  }

  /** The instrument's place needs a circuit: without one it is read first. When that one can't run, the Simulation window says why. */
  private async placed(): Promise<number> {
    if (!this.desk().active()) await this.desk().operatingPoint();
    if (this.desk().active()) return this.place();
    this.run.emit();
    return -1;
  }

  // ---- The screen of a scope and of a logic analyser ----

  protected readonly scene = computed<PlotScene>(() => {
    const [answer, instrument] = [this.answer(), this.instrument()];
    const settings = instrument?.settings ?? {};
    const division = quantity(settings['time'] ?? '', 's') ?? 0.001;
    const ticks = (text: (i: number) => string): PlotTick[] => Array.from({ length: DIVISIONS + 1 }, (_, i) => ({ at: i / DIVISIONS, text: text(i) }));
    const empty = { bands: [], lines: [], marks: [], trigger: null };
    if (this.isLogic()) {
      const lanes = instrument?.terminals.length ?? 8;
      const up = Array.from({ length: lanes }, (_, i) => ({ at: 1 - (i + 0.5) / lanes, text: `${i}` }));
      const across = ticks((i) => this.amount(i * division, 's', 3));
      if (answer?.answer !== 'scope') return { ...empty, across, up };
      const level = quantity(settings['level'] ?? '', 'V') ?? 2.5;
      // A line is low or high here, whatever its voltage is: that is what the instrument is for.
      const bands = answer.channels.flatMap((channel, i) =>
        channel === null
          ? []
          : [{ slot: 0, low: channel.low.map((v, k) => (v > channel.high[k] ? 1 : v >= level ? 1 : 0)), high: channel.high.map((v, k) => (channel.low[k] > v ? 0 : v >= level ? 1 : 0)), bottom: 0, top: 1, lane: [1 - (i + 0.85) / lanes, 1 - (i + 0.15) / lanes] as const }],
      );
      return { ...empty, across, up, bands, marks: this.marks() };
    }
    const scale = (letter: string): readonly [bottom: number, top: number] => {
      const volt = quantity(settings[`volt${letter}`] ?? '', 'V') ?? 1;
      const offset = quantity(settings[`offset${letter}`] ?? '', 'V') ?? 0;
      return [-(UPRIGHT / 2) * volt - offset, (UPRIGHT / 2) * volt - offset];
    };
    const [bottomA, topA] = scale('A');
    const [bottomB, topB] = scale('B');
    const upright = (bottom: number, top: number): PlotTick[] => Array.from({ length: UPRIGHT + 1 }, (_, i) => ({ at: i / UPRIGHT, text: i % 2 === 0 ? this.amount(bottom + ((top - bottom) * i) / UPRIGHT, 'V', 2) : '' }));
    if (this.isXy()) {
      const across = Array.from({ length: UPRIGHT + 1 }, (_, i) => ({ at: i / UPRIGHT, text: this.amount(bottomA + ((topA - bottomA) * i) / UPRIGHT, 'V', 2) }));
      const points = answer?.answer === 'scope' ? answer.xy.map((v, i) => (i % 2 === 0 ? (v - bottomA) / (topA - bottomA) : (v - bottomB) / (topB - bottomB))) : [];
      return { ...empty, across, up: upright(bottomB, topB), lines: [{ slot: 0, points }] };
    }
    // The scale of the first channel is written at the side; every channel's own is beside its name.
    const across = ticks((i) => this.amount(i * division, 's', 3));
    if (answer?.answer !== 'scope') return { ...empty, across, up: upright(bottomA, topA) };
    const bands = answer.channels.flatMap((channel, i) => {
      if (channel === null) return [];
      const [bottom, top] = scale(LETTERS[i]);
      return [{ slot: i, low: channel.low, high: channel.high, bottom, top }];
    });
    const [bottom, top] = scale(settings['trigger'] ?? 'A');
    const level = quantity(settings['level'] ?? '', 'V') ?? 0;
    const trigger = answer.trigger === null ? null : { x: (answer.trigger - answer.from) / (answer.to - answer.from), y: (level - bottom) / (top - bottom) };
    return { across, up: upright(bottomA, topA), bands, lines: [], marks: this.marks(), trigger };
  });

  /** Whether the screen waits for a trigger that does not come. */
  protected readonly waits = computed(() => {
    const answer = this.answer();
    return answer?.answer === 'scope' && this.isScope() && !this.isXy() && answer.trigger === null && this.instrument()?.settings['mode'] !== 'auto';
  });

  /** Each channel's numbers as text (D33). */
  protected readonly measured = computed(() => {
    const answer = this.answer();
    if (answer?.answer !== 'scope') return [];
    return answer.channels.map((channel) =>
      channel === null
        ? null
        : { mean: this.amount(channel.measured.mean, 'V'), rms: this.amount(channel.measured.rms, 'V'), peak: this.amount(channel.measured.high - channel.measured.low, 'V'), hertz: channel.measured.hertz > 0 ? this.amount(channel.measured.hertz, 'Hz') : '—' },
    );
  });

  /** What the pointer and the cursors read: a line for each moment, its time from the left, and every channel there. */
  protected readonly moments = computed(() => {
    const answer = this.answer();
    if (answer?.answer !== 'scope') return [];
    const own = this.cursors();
    const names = [...(this.pointer() === null ? [] : [this.lang.t('app.simPointer')]), ...(own === null ? [] : ['1', '2'])];
    const span = answer.to - answer.from;
    return names.map((name, i) => {
      const at = this.marks()[i] ?? 0;
      const values = this.isLogic() ? [answer.words[i] === undefined ? '' : `0x${answer.words[i].toString(16).toUpperCase().padStart(2, '0')}`] : answer.channels.map((channel) => (channel?.marks[i] === undefined ? '' : this.amount(channel.marks[i], 'V')));
      return { name, time: this.amount(at * span, 's'), values };
    });
  });
  protected readonly between = computed(() => {
    const [answer, own] = [this.answer(), this.cursors()];
    if (answer?.answer !== 'scope' || own === null) return null;
    const span = Math.abs(own[1] - own[0]) * (answer.to - answer.from);
    return span <= 0 ? null : `Δt ${this.amount(span, 's')}, 1/Δt ${this.amount(1 / span, 'Hz')}`;
  });

  protected toggleCursors(): void {
    this.cursors.update((own) => (own === null ? [0.3, 0.7] : null));
  }

  protected pointed({ at, pressed }: { readonly at: number | null; readonly pressed: boolean }): void {
    const own = this.cursors();
    if (own === null || !pressed || at === null) {
      this.pointer.set(at);
      return;
    }
    // The cursor that is nearest comes along.
    this.pointer.set(null);
    this.cursors.set(Math.abs(at - own[0]) <= Math.abs(at - own[1]) ? [at, own[1]] : [own[0], at]);
  }

  /** How far the past can be looked into: as far as there is a run behind it. */
  protected readonly past = computed(() => this.desk().seen()?.time ?? 0);
  protected lookBack(event: Event): void {
    const share = Number(this.typed(event));
    this.back.set((1 - share / 1000) * this.past());
  }

  // ---- Files ----

  protected async savePicture(): Promise<void> {
    const picture = await this.plot()?.picture();
    if (picture) downloadFile(picture, `${this.instrument()?.designator ?? 'scope'}.png`);
  }

  protected async saveTable(): Promise<void> {
    const instrument = this.instrument();
    const samples = await this.desk().samples(this.place());
    if (samples === null || instrument === null) return;
    const shown = samples.channels.flatMap((values, i) => (values === null ? [] : [{ name: instrument.terminals[i]?.name || `${i}`, values }]));
    const first = Math.max(0, samples.times.length - CSV_MOST);
    const lines = [['s', ...shown.map(({ name }) => name)].join(',')];
    for (let i = first; i < samples.times.length; i++) lines.push([samples.times[i], ...shown.map(({ values }) => values[i])].join(','));
    downloadFile(new Blob([lines.join('\r\n')], { type: 'text/csv' }), `${instrument.designator}.csv`);
  }

  // ---- Bode ----

  protected readonly curves = signal<Curves | null>(null);
  protected readonly bodeAt = signal<number | null>(null);
  protected readonly bodeFault = computed(() => {
    const fault = this.curves()?.fault ?? SweepFault.None;
    return fault === SweepFault.None ? null : `app.simSweep_${fault}`;
  });

  protected async measureBode(): Promise<void> {
    this.curves.set(null);
    const instrument = await this.placed();
    if (instrument >= 0) this.curves.set(await this.desk().analyse({ kind: 'bode', instrument }));
  }

  /** Gain and phase each have a picture of their own: one picture with two scales misleads. */
  protected readonly bode = computed(() => {
    const curves = this.curves();
    if (curves === null || curves.along.length < 2) return [];
    const logs = curves.along.map((hertz) => Math.log10(hertz));
    const [from, to] = [logs[0], logs[logs.length - 1]];
    const across: PlotTick[] = [];
    for (let decade = Math.ceil(from - 1e-9); decade <= to + 1e-9; decade++) across.push({ at: (decade - from) / (to - from), text: this.amount(10 ** decade, 'Hz', 1) });
    const at = this.bodeAt();
    return curves.curves.map((curve, i) => {
      const step = i === 0 ? 20 : 45;
      const bottom = Math.floor(Math.min(...curve) / step - 0.1) * step;
      const top = Math.ceil(Math.max(...curve) / step + 0.1) * step;
      const unit = i === 0 ? 'dB' : '°';
      // At most some eight lines, on whole steps.
      const every = Math.max(1, Math.ceil((top - bottom) / step / 8)) * step;
      const up: PlotTick[] = [];
      for (let value = Math.ceil(bottom / every) * every; value <= top; value += every) up.push({ at: (value - bottom) / (top - bottom), text: `${value} ${unit}` });
      const points = curve.flatMap((value, k) => [(logs[k] - from) / (to - from), (value - bottom) / (top - bottom)]);
      const near = at === null ? -1 : logs.reduce((best, log, k) => (Math.abs((log - from) / (to - from) - at) < Math.abs((logs[best] - from) / (to - from) - at) ? k : best), 0);
      return {
        key: i === 0 ? 'app.simGain' : 'app.simPhase',
        scene: { across, up, bands: [], lines: [{ slot: 0, points }], marks: near < 0 ? [] : [(logs[near] - from) / (to - from)] } satisfies PlotScene,
        read: near < 0 ? '' : `${this.amount(curves.along[near], 'Hz')}: ${curve[near].toLocaleString(this.lang.language(), { maximumFractionDigits: 2 })} ${unit}`,
      };
    });
  });
}
