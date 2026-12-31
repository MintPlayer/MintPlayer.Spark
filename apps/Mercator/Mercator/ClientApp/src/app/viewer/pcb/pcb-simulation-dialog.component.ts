import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { ComponentPin, ModelChoice, ModelTextFacts, SimulationAnswer, SimulationSource } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { PartPreviewComponent } from '../../pcb/part-preview.component';
import type { PcbSimulationFacts } from '../annotate/annotation.protocol';
import { KIND, keyOf, NOTHING, pickOf, pinIds, pinRows, pinsOfRows, PROPOSED, TEXT, withRow, type PinRow } from './pcb-model-form';
import { modelName, PcbModelFactsComponent } from './pcb-model-facts.component';

/** The question for a text: which of its models is on which pins. */
export interface ModelTextQuestion {
  readonly component: number;
  readonly text: string;
  readonly entry: string;
}

/**
 * SIMULATIONMODEL's form (docs/mercator_simulation_PRD.md D16, D20): what the selected parts are in a simulation. Mercator proposes a model;
 * the user can take another of ours, or add the maker's SPICE text, and confirms which pin is which node on the drawn symbol.
 */
@Component({
  selector: 'app-pcb-simulation-dialog',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsFormComponent,
    BsFormControlDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    PartPreviewComponent,
    PcbModelFactsComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-simulation-dialog.component.html',
  styleUrls: ['./pcb-boards-dialogs.scss', './pcb-simulation-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbSimulationDialogComponent {
  readonly open = input.required<boolean>();
  readonly facts = input<PcbSimulationFacts | null>(null);
  /** What the worker read in the text, and whether it is still reading. */
  readonly read = input<ModelTextFacts | null>(null);
  readonly reading = input(false);
  readonly asked = output<ModelTextQuestion>();
  readonly submitted = output<SimulationAnswer>();
  readonly dismissed = output<void>();

  private readonly lang = inject(SparkLanguageService);

  protected readonly colors = Color;
  protected readonly PROPOSED = PROPOSED;
  protected readonly NOTHING = NOTHING;
  protected readonly TEXT = TEXT;

  protected readonly pick = signal<string>(PROPOSED);
  protected readonly settings = signal<Readonly<Record<string, string>>>({});
  protected readonly rows = signal<readonly PinRow[]>([]);
  /** The pin whose row the user is in, marked on the symbol. */
  private readonly marked = signal<ComponentPin | null>(null);
  protected readonly all = signal(true);
  protected readonly text = signal('');
  private readonly textName = signal('');
  /** The text whose pins the rows are of: an answer that only repeats it keeps what the user changed. */
  private fittedTo = '';

  protected readonly choice = computed(() => this.facts()?.choices.find((choice) => keyOf(choice) === this.pick()) ?? null);
  protected readonly picked = computed(() => (this.pick() === TEXT ? (this.read()?.picked ?? null) : null));
  /** The model whose nodes the rows are of. */
  private readonly model = computed(() => this.choice() ?? this.picked());
  protected readonly units = computed(() => Math.max(1, ...this.rows().map(({ unit }) => unit + 1)));
  /** Nodes without a pin: it may be so, but the user should know. */
  protected readonly unmapped = computed(() => this.rows().filter(({ pin }) => pin === '').length);
  protected readonly unused = computed(() => {
    const used = new Set(this.rows().map(({ pin }) => pin));
    return (this.facts()?.pins ?? []).filter(({ id, unconnected }) => !unconnected && !used.has(id)).map((pin) => this.pinLabel(pin));
  });
  protected readonly ready = computed(() => {
    if (this.facts() === null) return false;
    if (this.pick() !== TEXT) return true;
    const picked = this.picked();
    return !this.reading() && picked !== null && picked.problems.length === 0;
  });

  protected readonly basics = computed(() => (this.facts()?.choices ?? []).filter(({ kind }) => kind !== KIND.part).map((choice) => this.named(choice)));
  protected readonly withSheet = computed(() => (this.facts()?.choices ?? []).filter(({ link }) => link !== '').map((choice) => this.named(choice)));
  protected readonly generic = computed(() => (this.facts()?.choices ?? []).filter(({ kind, link }) => kind === KIND.part && link === '').map((choice) => this.named(choice)));

  private readonly reset = effect(() => {
    const facts = this.facts();
    if (facts === null) return;
    untracked(() => {
      const { current } = facts;
      const pick = pickOf(facts);
      this.pick.set(pick);
      this.settings.set(Object.fromEntries(current.settings.map(({ name, value }) => [name, value])));
      this.marked.set(null);
      this.all.set(!facts.own);
      this.text.set(current.text?.text ?? '');
      this.textName.set(current.text?.name ?? '');
      this.rows.set(pinRows(this.choice()?.nodes ?? [], pinIds(facts.pins, current.pins)));
      this.fittedTo = '';
      if (pick === TEXT) this.ask(current.text!.entry);
    });
  });

  /** A text that was read: its model's pins, as the design has them when it is that one, and otherwise as they are proposed. */
  private readonly arrived = effect(() => {
    const picked = this.read()?.picked ?? null;
    untracked(() => {
      if (this.pick() !== TEXT) return;
      const key = picked === null ? '' : `${picked.name}\n${this.text()}`;
      if (key === this.fittedTo) return;
      const first = this.fittedTo === '';
      this.fittedTo = key;
      const current = this.facts()?.current;
      const same = first && current?.text?.entry.toLowerCase() === picked?.name && current?.text?.text === this.text();
      this.rows.set(picked === null || picked.problems.length > 0 ? [] : pinRows(picked.nodes, pinIds(this.facts()?.pins ?? [], same ? current!.pins : picked.pins)));
    });
  });

  protected names(): string {
    return this.facts()?.of.map(({ designator }) => designator).join(', ') ?? '';
  }

  private named(choice: ModelChoice): { readonly key: string; readonly label: string } {
    const key = keyOf(choice);
    const basic = Object.entries(KIND).find(([, kind]) => kind === choice.kind)?.[0] ?? '';
    return { key, label: choice.kind === KIND.part ? modelName(choice.part, this.lang) : this.lang.t(`app.simKind_${basic}${choice.nodes.length > 2 ? 'Over' : ''}`) };
  }

  protected choose(pick: string): void {
    this.pick.set(pick);
    this.settings.set({});
    this.marked.set(null);
    this.fittedTo = '';
    const choice = this.choice();
    this.rows.set(choice === null ? [] : pinRows(choice.nodes, pinIds(this.facts()?.pins ?? [], choice.pins)));
    if (pick === TEXT && this.text().trim() !== '') this.ask('');
  }

  protected set(name: string, value: string): void {
    this.settings.update((settings) => ({ ...settings, [name]: value }));
  }

  /** A node by its name in the user's language, or as the text names it. */
  protected nodeLabel(node: string): string {
    const model = this.model();
    const label = model?.labels[model.nodes.indexOf(node)] ?? '';
    return label === '' ? node : this.lang.t(`app.simNode_${label}`);
  }

  /** A pin's number with its name; its gate in front where only that tells it from another. */
  protected pinLabel({ id, gate, number, name }: ComponentPin): string {
    if (id !== number) return this.facts()?.pins.some((other) => other.id !== id && other.number === number) ? `${gate}: ${number}` : number;
    return name === '' || name === '~' ? number : `${number} (${name})`;
  }

  protected setPin(at: number, pin: string): void {
    this.rows.update((rows) => rows.map((row, i) => (i === at ? { ...row, pin } : row)));
    this.mark(pin);
  }

  protected mark(pin: string): void {
    this.marked.set(this.facts()?.pins.find(({ id }) => id === pin) ?? null);
  }

  /** The pin to mark on a gate's symbol. One that all gates share is on each of them. */
  protected markedOn(gate: string): readonly string[] {
    const pin = this.marked();
    return pin === null || (pin.id !== pin.number && pin.gate !== gate) ? [] : [pin.number];
  }

  protected addPin(at: number): void {
    this.rows.update((rows) => withRow(rows, at));
  }

  protected setUnits(value: string): void {
    const model = this.model();
    const units = Math.round(Number(value));
    if (model === null || !(units >= 1 && units <= 50)) return;
    this.rows.set(pinRows(model.nodes, this.rows().filter(({ pin }) => pin !== ''), units));
  }

  /** Whether a row starts a unit, for its heading. */
  protected startsUnit(at: number): boolean {
    const rows = this.rows();
    return this.units() > 1 && (at === 0 || rows[at - 1].unit !== rows[at].unit);
  }

  protected typed(text: string): void {
    this.text.set(text);
    this.textName.set('');
    this.ask('');
  }

  protected async load(event: Event): Promise<void> {
    const field = event.target as HTMLInputElement;
    const file = field.files?.[0];
    // The same file can be taken again after it was changed.
    field.value = '';
    if (file === undefined) return;
    const text = await file.text();
    this.text.set(text);
    this.textName.set(file.name);
    this.ask('');
  }

  protected ask(entry: string): void {
    const facts = this.facts();
    if (facts !== null) this.asked.emit({ component: facts.component, text: this.text(), entry });
  }

  protected apply(): void {
    const facts = this.facts();
    if (facts === null || !this.ready()) return;
    this.submitted.emit({ parts: facts.of.map(({ part }) => part), all: this.all(), model: this.source(facts) });
  }

  private source(facts: PcbSimulationFacts): SimulationSource | null {
    const none = { part: '', settings: [], pins: [], text: null };
    if (this.pick() === NOTHING) return { ...none, kind: KIND.notSimulated };
    const pins = pinsOfRows(this.rows(), facts.pins);
    const picked = this.picked();
    // The name in the file, and not the lower-case one the reader works with, is what the user knows it by.
    if (picked !== null) return { ...none, kind: KIND.text, pins, text: { name: this.textName() === '' ? picked.name.toUpperCase() : this.textName(), entry: picked.name, text: this.text() } };
    const choice = this.choice();
    if (choice === null) return null;
    const settings = choice.settings.flatMap((name) => {
      const value = (this.settings()[name] ?? '').trim();
      return value === '' ? [] : [{ name, value }];
    });
    return { ...none, kind: choice.kind, part: choice.part, settings, pins };
  }
}
