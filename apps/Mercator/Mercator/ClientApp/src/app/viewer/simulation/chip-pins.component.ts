import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { readChart, writeChart, type FlowChart } from './flow/flow-chart';
import { FlowEditorComponent } from './flow/flow-editor.component';
import type { SimulationDesk } from './simulation-desk';
import type { SimulatedPart } from './simulation-input';

/** What a pin does at the start of a run, as its setting begins. */
const BEHAVIOURS = ['input', 'high', 'low', 'open', 'pulse'] as const;
/** PinState of flowchart.pg, with the key of its text. */
const STATES = [
  { state: 1, key: 'app.simPin_high' },
  { state: 2, key: 'app.simPin_low' },
  { state: 0, key: 'app.simPin_open' },
] as const;

/**
 * A chip without a model (docs/mercator_simulation_PRD.md D34): what each of its pins does, a button to turn a pin while the circuit runs, and a flowchart
 * for what comes after what. The chip's own program does not run, and the window says so.
 */
@Component({
  selector: 'app-chip-pins',
  imports: [BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, BsSelectComponent, BsSelectOption, FlowEditorComponent, FormsModule, TranslateKeyPipe],
  templateUrl: './chip-pins.component.html',
  styleUrl: './simulation-panels.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChipPinsComponent {
  private readonly lang = inject(SparkLanguageService);
  readonly desk = input.required<SimulationDesk>();
  readonly part = input.required<SimulatedPart>();

  protected readonly colors = Color;
  protected readonly behaviours = BEHAVIOURS;
  protected readonly states = STATES;
  protected readonly opened = signal(false);
  protected readonly drawing = signal(false);

  /** The pins that are no supply, each once. */
  protected readonly pins = computed(() => {
    const sheet = this.desk().sheet();
    const planned = sheet?.plan.parts.find(({ id }) => id === this.part().id)?.pins ?? [];
    const names = new Map((sheet?.pins ?? []).filter(({ part }) => part === this.part().id).map(({ number, name }) => [number, name]));
    const numbers = [...new Set(planned.map(({ node }) => node))].filter((node) => node !== 'vcc' && node !== 'gnd');
    return numbers.map((number) => ({ number, name: names.get(number) ?? '' }));
  });
  protected readonly rows = computed(() =>
    this.pins().map((pin) => {
      const setting = this.part().settings[`pin.${pin.number}`] ?? 'input';
      const [behaviour, frequency = '1kHz', duty = '50%'] = setting.split(/\s+/);
      return { ...pin, behaviour, frequency, duty };
    }),
  );
  protected readonly chart = computed(() => readChart(this.part().settings['flow'] ?? ''));
  protected readonly hasChart = computed(() => this.chart().blocks.length > 1);
  /** The blocks the run stands at. */
  protected readonly at = computed(() => {
    this.desk().seen();
    return this.desk().flowOf(this.part().id);
  });

  private readonly watched = effect((onCleanup) => {
    if (!this.opened()) return;
    const [desk, part] = [this.desk(), this.part().id];
    desk.watchFlow(part, true);
    onCleanup(() => desk.watchFlow(part, false));
  });

  protected stateOf(pin: string): number | null {
    this.desk().seen();
    return this.desk().pinState(this.part().id, pin);
  }

  protected behave(pin: string, behaviour: string, frequency: string, duty: string): void {
    this.desk().setPart(this.part().id, { [`pin.${pin}`]: behaviour === 'pulse' ? `pulse ${frequency.trim()} ${duty.trim()}` : behaviour === 'input' ? '' : behaviour });
  }

  protected typed(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected setChart(chart: FlowChart): void {
    this.desk().setPart(this.part().id, { flow: chart.blocks.length <= 1 && chart.arrows.length === 0 ? '' : writeChart(chart) });
  }

  protected toggled(event: Event): void {
    this.opened.set((event.target as HTMLDetailsElement).open);
  }

  protected labelOf(number: string, name: string): string {
    return name === '' || name === '~' || name === number ? number : `${number} (${name})`;
  }

  protected turnTitle(pin: string, key: string): string {
    return `${pin}: ${this.lang.t(key)}`;
  }
}
