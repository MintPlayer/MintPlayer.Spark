import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PcbInstrumentKind, PcbModelKind } from '@mintplayer/mercator-cad';
import { quantity, SweepFault } from '@mintplayer/mercator-simulation';
import { PIN_SUPPLY } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { amount, knobSteps } from './amounts';
import { ChipPinsComponent } from './chip-pins.component';
import type { CircuitProblem, ProblemAction } from './circuit-problems';
import { SimulationPlotComponent, type PlotDrag, type PlotScene, type PlotTick } from './plot.component';
import { cursorHandles, type PlotHandle } from './plot-handles';
import type { SimulationDesk } from './simulation-desk';
import { netsInUse, type SimulatedPart } from './simulation-input';
import type { Curves } from './simulation.protocol';
import { filled, markText } from './simulation-words';

const ACTIONS: Readonly<Record<ProblemAction, string>> = {
  model: 'app.simDoModel',
  leaveOut: 'app.simDoLeaveOut',
  ground: 'app.simDoGround',
  panel: 'app.simDoPanel',
  connector: 'app.simDoConnector',
};
const SPANS = knobSteps(1e-7, 10, 's');
const PANE = 'traces';
/** The paces besides "as fast as it goes": circuit seconds a real second. */
const PACES = [1, 0.1, 0.01, 0.001];

/**
 * The Simulation window (docs/mercator_simulation_PRD.md D5, D9 to D14, D18, D22 to D27): runs the circuit and stops it, says what keeps it from running
 * with what can be done about it, and shows as text and as traces what is measured on the sheets.
 */
@Component({
  selector: 'app-simulation-panel',
  imports: [BsAlertComponent, BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsFormControlDirective, BsSelectComponent, BsSelectOption, ChipPinsComponent, FormsModule, SimulationPlotComponent, TranslateKeyPipe],
  templateUrl: './simulation-panel.component.html',
  styleUrl: './simulation-panels.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'data-own-keys': 'ArrowDown ArrowUp Enter Space' },
})
export class SimulationPanelComponent {
  private readonly lang = inject(SparkLanguageService);
  readonly desk = input.required<SimulationDesk>();
  /** A place of the circuit on its sheet. */
  readonly show = output<NonNullable<CircuitProblem['place']>>();
  /** What a line offers, and the part or the instrument it is about. */
  readonly act = output<{ readonly action: ProblemAction; readonly problem: CircuitProblem }>();

  protected readonly colors = Color;
  protected readonly actions = ACTIONS;
  protected readonly paces = PACES;
  protected readonly spans = SPANS;
  protected readonly t = (key: string, ...args: (string | number)[]): string => filled((each) => this.lang.t(each), key, args);
  protected amount(value: number, unit: string, digits = 4): string {
    return amount(value, unit, digits, this.lang.language());
  }
  protected typed(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected readonly time = computed(() => {
    const seen = this.desk().seen();
    if (seen === null) return '';
    const time = this.t('app.simTime', this.amount(seen.time, 's'));
    return seen.speed > 0 ? `${time}, ${this.t('app.simSpeed', seen.speed.toLocaleString(this.lang.language(), { maximumSignificantDigits: 2 }))}` : time;
  });
  protected readonly starting = computed(() => (this.desk().began() === 2 && !this.desk().fromZero() ? 'app.simNeverRests' : null));

  protected readonly grounds = computed(() => {
    const input = this.desk().sheet();
    return input === null || input.grounds.length < 2 ? [] : input.grounds.map((net) => input.nets[net].name);
  });
  protected readonly ground = computed(() => {
    const input = this.desk().sheet();
    return input === null || input.plan.ground < 0 ? '' : (input.nets[input.plan.ground]?.name ?? '');
  });

  /** Every net with its voltage, for whoever can't see or read the sheets. */
  protected readonly nets = computed(() => {
    const [input, volts] = [this.desk().input(), this.desk().seen()?.volts];
    if (input === null || volts === undefined || volts.length === 0) return [];
    const used = netsInUse(input);
    return input.nets.flatMap(({ name }, net) => (used.has(net) ? [{ name, volt: this.amount(volts[net], 'V') }] : []));
  });

  // ---- Switches and sliders (D13) ----

  protected stateOf(part: SimulatedPart): string {
    const position = this.desk().positionOf(part);
    return this.lang.t(part.operated === 'change' ? (position > 0.5 ? 'app.simSecond' : 'app.simFirst') : position > 0.5 ? 'app.simClosed' : 'app.simOpen');
  }
  protected toggle(part: SimulatedPart): void {
    this.desk().operate(part, this.desk().positionOf(part) > 0.5 ? 0 : 1);
  }
  protected slide(part: SimulatedPart, event: Event): void {
    this.desk().operate(part, Number(this.typed(event)) / 100);
  }
  /** Where it stands at the start is a setting of the design. */
  protected keepPosition(part: SimulatedPart): void {
    const position = this.desk().positionOf(part);
    this.desk().setPart(part.id, part.operated === 'slider' ? { position: String(Math.round(position * 1000) / 1000) } : { closed: position > 0.5 ? '1' : '' });
  }
  protected setKey(part: SimulatedPart, event: Event): void {
    this.desk().setPart(part.id, { key: this.typed(event).trim().slice(0, 1).toUpperCase() });
  }

  // ---- Power through a connector (D5) ----

  protected readonly connectors = computed(() => {
    const input = this.desk().sheet();
    if (input === null) return [];
    return input.parts
      .filter(({ kind }) => kind === PcbModelKind.NotSimulated)
      .flatMap((part) => {
        const pins = [...new Map(input.pins.filter((pin) => pin.part === part.id && pin.net >= 0).map((pin) => [pin.number, pin])).values()];
        return pins.length === 0 ? [] : [{ part, pins: pins.map((pin) => ({ number: pin.number, net: input.nets[pin.net].name, volt: part.settings[PIN_SUPPLY + pin.number] ?? '' })) }];
      });
  });
  protected setSupply(part: SimulatedPart, pin: string, event: Event): void {
    this.desk().setPart(part.id, { [PIN_SUPPLY + pin]: this.typed(event) });
  }

  // ---- Chips the user drives (D34) ----

  protected readonly chips = computed(() => (this.desk().sheet()?.parts ?? []).filter(({ kind, model }) => kind === PcbModelKind.Part && model === 'pins'));

  // ---- What the user clicked, as traces (D11) ----

  protected readonly columns = signal(400);
  private readonly pointer = signal<number | null>(null);
  private readonly answer = computed(() => {
    const answer = this.desk().answers().get(PANE);
    return answer?.answer === 'traces' ? answer : null;
  });
  private readonly asks = effect((onCleanup) => {
    const desk = this.desk();
    const of = desk.marks().map((mark) => mark.of);
    if (of.length === 0) return;
    desk.watch(PANE, { ask: 'traces', of, columns: this.columns(), span: desk.span(), back: desk.back(), marks: [...(this.pointer() === null ? [] : [this.pointer()!]), ...(this.across() ?? [])] });
    onCleanup(() => desk.watch(PANE, null));
  });
  protected pointed(at: number | null): void {
    this.pointer.set(at);
  }
  /** Two moments to read, from 0 to 1; null for none. */
  protected readonly across = signal<readonly [number, number] | null>(null);
  /** The level cursors of each unit's picture, as values: its scale follows the traces. */
  private readonly heights = signal<Readonly<Record<string, readonly [number, number]>>>({});
  protected toggleCursors(): void {
    this.heights.set({});
    this.across.update((own) => (own === null ? [0.3, 0.7] : null));
  }
  protected dragged({ id, at }: PlotDrag, { unit, bottom, top, up }: { readonly unit: string; readonly bottom: number; readonly top: number; readonly up: readonly [number, number] }): void {
    const own = this.across();
    if (own === null || at === null) return;
    const moved = (pair: readonly [number, number], value: number): readonly [number, number] => (id.endsWith('1') ? [value, pair[1]] : [pair[0], value]);
    if (id.startsWith('x')) this.across.set(moved(own, at));
    else this.heights.update((heights) => ({ ...heights, [unit]: moved(up, bottom + at * (top - bottom)) }));
  }
  protected readonly between = computed(() => {
    const [answer, own] = [this.answer(), this.across()];
    if (answer === null || own === null) return null;
    const span = Math.abs(own[1] - own[0]) * (answer.to - answer.from);
    return span <= 0 ? null : `Δt ${this.amount(span, 's')}, 1/Δt ${this.amount(1 / span, 'Hz')}`;
  });
  protected readonly marks = computed(() => {
    const answer = this.answer();
    return this.desk().marks().map((mark, i) => {
      const trace = answer?.traces[i];
      return { mark, slot: i, text: trace === undefined ? '…' : markText(trace.measured, mark.unit, this.lang.language()), at: this.pointer() === null || trace?.marks[0] === undefined ? '' : this.amount(trace.marks[0], mark.unit), cursors: this.across() === null || trace === undefined ? '' : trace.marks.slice(-2).map((value, k) => `X${k + 1} ${this.amount(value, mark.unit)}`).join(', ') };
    });
  });
  protected readonly pointedTime = computed(() => {
    const [answer, at] = [this.answer(), this.pointer()];
    return answer === null || at === null ? '' : this.amount(at * (answer.to - answer.from), 's');
  });
  /** Volts and amperes each have a picture of their own. */
  protected readonly traces = computed(() => {
    const answer = this.answer();
    if (answer === null) return [];
    // Counted from the left, as a scope does: ten seconds into a run every moment of ten milliseconds is "10.5 s".
    const across = Array.from({ length: 6 }, (_, i): PlotTick => ({ at: i / 5, text: this.amount(((answer.to - answer.from) * i) / 5, 's', 3) }));
    const marks = this.desk().marks();
    return (['V', 'A'] as const).flatMap((unit) => {
      const own = answer.traces.flatMap((trace, i) => (marks[i]?.unit === unit ? [{ trace, slot: i }] : []));
      if (own.length === 0) return [];
      const [bottom, top] = roomFor(Math.min(...own.map(({ trace }) => trace.measured.low)), Math.max(...own.map(({ trace }) => trace.measured.high)));
      const up = Array.from({ length: 5 }, (_, i): PlotTick => ({ at: i / 4, text: this.amount(bottom + ((top - bottom) * i) / 4, unit, 3) }));
      const cursors = this.across();
      const heights: readonly [number, number] = this.heights()[unit] ?? [bottom + 0.75 * (top - bottom), bottom + 0.25 * (top - bottom)];
      const share = (value: number): number => (value - bottom) / (top - bottom);
      const handles: PlotHandle[] =
        cursors === null ? [] : cursorHandles(cursors, [share(heights[0]), share(heights[1])], null, (at) => this.amount(at * (answer.to - answer.from), 's'), (at) => this.amount(bottom + at * (top - bottom), unit));
      const scene: PlotScene = { across, up, bands: own.map(({ trace, slot }) => ({ slot, low: trace.low, high: trace.high, bottom, top })), lines: [], marks: this.pointer() === null ? [] : [this.pointer()!], handles };
      const read = cursors === null ? '' : `Y1 ${this.amount(heights[0], unit)}, Y2 ${this.amount(heights[1], unit)}, Δ${unit === 'A' ? 'I' : 'V'} ${this.amount(Math.abs(heights[0] - heights[1]), unit)}`;
      return [{ unit, scene, bottom, top, up: heights, read }];
    });
  });
  protected spanText(): string {
    return SPANS.find((span) => Math.abs((quantity(span, 's') ?? 0) - this.desk().span()) < 1e-12) ?? '10ms';
  }
  protected setSpan(text: string): void {
    this.desk().span.set(quantity(text, 's') ?? 0.01);
  }
  protected readonly past = computed(() => this.desk().seen()?.time ?? 0);
  protected lookBack(event: Event): void {
    this.desk().back.set((1 - Number(this.typed(event)) / 1000) * this.past());
  }

  // ---- The analyses (D9) ----

  protected readonly duration = signal('10ms');
  protected readonly durationWrong = signal(false);
  protected runFor(): void {
    const until = quantity(this.duration(), 's');
    this.durationWrong.set(until === null || until <= 0);
    if (until === null || until <= 0) return;
    this.desk().span.set(until);
    void this.desk().run({ until });
  }

  protected readonly supplies = computed(() => this.desk().instruments().flatMap(({ kind, designator, handle }) => (kind === PcbInstrumentKind.Supply ? [{ designator, handle }] : [])));
  protected readonly sweepOf = signal('');
  protected readonly sweepFrom = signal('0V');
  protected readonly sweepTo = signal('10V');
  protected readonly sweepNet = signal('');
  protected readonly sweepNets = computed(() => (this.desk().sheet()?.nets ?? []).map(({ name }) => name));
  protected readonly sweep = signal<{ readonly curves: Curves; readonly net: string; readonly supply: string } | null>(null);
  protected readonly sweepAt = signal<number | null>(null);
  protected readonly sweepFault = signal<string | null>(null);

  protected async runSweep(): Promise<void> {
    const desk = this.desk();
    this.sweep.set(null);
    this.sweepFault.set(null);
    const [from, to] = [quantity(this.sweepFrom(), 'V'), quantity(this.sweepTo(), 'V')];
    if (from === null || to === null || from === to) {
      this.sweepFault.set('app.simSweepRange');
      return;
    }
    if (!desk.active()) await desk.operatingPoint();
    const input = desk.input();
    if (!desk.active() || input === null) return;
    const handle = this.sweepOf() || this.supplies()[0]?.handle;
    const instrument = input.instruments.findIndex((each) => each.handle === handle);
    const net = Math.max(0, input.nets.findIndex(({ name }) => name === this.sweepNet()));
    if (instrument < 0) return;
    const curves = await desk.analyse({ kind: 'supply', instrument, from, to, nets: [net] });
    if (curves === null) return;
    if (curves.fault !== SweepFault.None) this.sweepFault.set(`app.simSweep_${curves.fault}`);
    else this.sweep.set({ curves, net: input.nets[net].name, supply: input.instruments[instrument].designator });
  }
  protected readonly sweepScene = computed(() => {
    const sweep = this.sweep();
    if (sweep === null) return null;
    const { along, curves } = sweep.curves;
    const values = curves[0];
    const [left, right] = [along[0], along[along.length - 1]];
    const [bottom, top] = roomFor(Math.min(...values), Math.max(...values));
    const ticks = (from: number, to: number): PlotTick[] => Array.from({ length: 5 }, (_, i) => ({ at: i / 4, text: this.amount(from + ((to - from) * i) / 4, 'V', 3) }));
    const at = this.sweepAt();
    const near = at === null ? -1 : Math.round(at * (along.length - 1));
    const scene: PlotScene = { across: ticks(left, right), up: ticks(bottom, top), bands: [], lines: [{ slot: 0, points: values.flatMap((v, i) => [(along[i] - left) / (right - left), (v - bottom) / (top - bottom)]) }], marks: near < 0 ? [] : [near / (along.length - 1)] };
    return { scene, read: near < 0 ? '' : `${sweep.supply} ${this.amount(along[near], 'V')}: ${sweep.net} ${this.amount(values[near], 'V')}` };
  });

  // ---- The list of what is wrong ----

  protected readonly checked = computed(() => this.desk().report() !== null && this.desk().problems().length === 0);

  /** The user's keys work here too, while the pointer is in this window. */
  protected keyed(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1 || (event.target as Element).closest('input, textarea, select, [role=combobox]') !== null) return;
    if (this.desk().key(event.key)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }
}

/** A little room above and below what a picture shows, and some around a line that is flat. */
function roomFor(low: number, high: number): readonly [bottom: number, top: number] {
  const size = Math.max(high - low, Math.abs(high) * 0.02, Math.abs(low) * 0.02, 1e-9);
  return [low - size * 0.1, high + size * 0.1];
}
