import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, input, linkedSignal, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { checkFlow, flowExits, flowIsLevel, FlowTrouble, type FlowFault } from '@mintplayer/circuit-solver/flowchart';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import {
  BsFlowchartComponent,
  BsFlowchartPaletteComponent,
  FlowEditor,
  type FlowChart as LibraryChart,
  type FlowEdit,
  type FlowKind,
  type FlowSelection,
} from '@mintplayer/ng-bootstrap/flowchart';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import {
  FLOW_KINDS,
  flowOf,
  isFlowKind,
  MAX_FLOW_BLOCKS,
  NO_SETTINGS,
  settingsOf,
  writeChart,
  type FlowBlock,
  type FlowChart,
  type FlowKindName,
  type FlowSetting,
  type FlowSettings,
} from './flow-chart';
import { flowMessagesOf } from './flow-messages';

export interface FlowPinChoice {
  readonly number: string;
  readonly name: string;
}

const SHAPES: Readonly<Record<FlowKindName, NonNullable<FlowKind['shape']>>> = {
  start: 'terminator',
  set: 'process',
  wait: 'manual-operation',
  waitFor: 'data',
  decision: 'decision',
  counter: 'process',
  loop: 'preparation',
  pwm: 'predefined-process',
  end: 'terminator',
};

/** What a new block says before the user touches it; the pin is theirs to choose. */
const DEFAULTS: Readonly<Record<FlowKindName, Partial<FlowSettings>>> = {
  start: {},
  set: { mode: 'high' },
  wait: { duration: '1 s' },
  waitFor: { mode: 'high' },
  decision: { mode: 'high' },
  counter: { counter: 'n', mode: 'add', number: '1' },
  loop: { number: '3' },
  pwm: { frequency: '1 kHz', duty: '50%' },
  end: {},
};

const sizeOf = (kind: string): { width: number; height: number } => ({ width: 176, height: kind === 'decision' ? 96 : 56 });

const COMPARISONS:readonly (readonly [string, string])[] = [['==', '='], ['!=', '≠'], ['<', '<'], ['<=', '≤'], ['>', '>'], ['>=', '≥']];
const COUNTER_SIGNS: Readonly<Record<string, string>> = { set: '=', add: '+', subtract: '−' };

/** What the drawing library can do and a chart has no place for: it would be lost on saving. */
const REFUSED_EDITS: ReadonlySet<string> = new Set(['text', 'tone', 'ports', 'group', 'ungroup', 'fold', 'lanes', 'subchart', 'resize', 'waypoint', 'connection']);

const NOTHING_SELECTED: FlowSelection = { blocks: [], connections: [] };

/**
 * The flowchart of a chip without a model (docs/mercator_simulation_PRD.md D34): the drawing library's editor, with a form for the
 * selected block and the list of what `checkFlow` finds. The same form connects and deletes, for a keyboard and a finger.
 */
@Component({
  selector: 'app-flow-editor',
  imports: [
    BsButtonTypeDirective,
    BsFlowchartComponent,
    BsFlowchartPaletteComponent,
    BsFormComponent,
    BsFormControlDirective,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    SparkIconComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './flow-editor.component.html',
  styleUrl: './flow-editor.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Every key stays here: Delete and Ctrl+Z are the chart's, not the drawing's.
  host: { 'data-own-keys': '' },
})
export class FlowEditorComponent {
  private readonly lang = inject(SparkLanguageService);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly chart = input.required<FlowChart>();
  readonly pins = input<readonly FlowPinChoice[]>([]);
  /** The blocks a run stands at. */
  readonly active = input<readonly string[]>([]);
  readonly locked = input(false);
  readonly changed = output<FlowChart>();

  protected readonly colors = Color;
  protected readonly comparisons = COMPARISONS;
  protected readonly editor = new FlowEditor();
  /** The chart as it is now: the input, and after that the user's own edits. */
  private readonly current = linkedSignal(() => this.chart());
  private readonly selection = signal<FlowSelection>(NOTHING_SELECTED);
  private readonly loads = signal(0);
  private loaded = '';
  private loadedChart = '';

  protected readonly selected = computed(() => {
    const { blocks } = this.selection();
    return blocks.length === 1 ? (this.current().blocks.find(({ id }) => id === blocks[0]) ?? null) : null;
  });
  protected readonly selectedCount = computed(() => this.selection().blocks.length + this.selection().connections.length);
  protected readonly exits = computed(() => {
    const block = this.selected();
    if (block === null) return [];
    return flowExits(block.kind).map((exit) => ({
      exit,
      label: exit === 'out' ? this.lang.t('app.simFlowThen') : this.lang.t(`app.simFlowExit_${exit}`),
      to: this.current().arrows.find((arrow) => arrow.from === block.id && arrow.exit === exit)?.to ?? '',
    }));
  });
  /** The blocks an arrow can lead to, numbered so that two that say the same can be told apart. */
  protected readonly targets = computed(() =>
    this.current().blocks.flatMap((block, at) => (block.kind === 'start' ? [] : [{ id: block.id, label: `${at + 1}. ${this.summary(block)}` }])),
  );
  protected readonly faults = computed(() => {
    const blocks = this.current().blocks;
    const found = checkFlow(flowOf(this.current()), this.pins().map(({ number }) => number));
    return found.map((fault: FlowFault) => {
      const at = blocks.findIndex(({ id }) => id === fault.block);
      const name = Object.entries(FlowTrouble).find(([, value]) => value === fault.trouble)?.[0] ?? '';
      return {
        block: fault.block,
        warning: fault.warning,
        name,
        where: at < 0 ? '' : `${at + 1}. ${this.summary(blocks[at])}`,
        text: this.lang.t(`app.simFlowTrouble_${name}`),
      };
    });
  });

  constructor() {
    const off = [
      this.editor.subscribe((state) => {
        this.selection.set(state.selection);
        // A block has no text of its own to type: asking for that asks for its settings.
        const editing = state.editing;
        if (editing !== null) queueMicrotask(() => this.editSettings(editing.of, editing.id));
      }),
      this.editor.onEdit(() => this.edited()),
    ];
    inject(DestroyRef).onDestroy(() => off.forEach((stop) => stop()));

    effect(() => {
      const t = (key: string): string => this.lang.t(key);
      const options = {
        kinds: this.kinds(),
        messages: flowMessagesOf(t),
        readonly: this.locked(),
        canChange: (edit: FlowEdit, chart: LibraryChart) => this.mayChange(edit, chart),
      };
      const chart = this.current();
      // The texts are in the library's document: another language or pin list loads it again.
      const library = this.toLibrary(chart);
      untracked(() => {
        this.editor.configure(options);
        const written = writeChart(chart);
        const key = JSON.stringify([written, library.blocks.map(({ text }) => text)]);
        if (key === this.loaded) return;
        const another = written !== this.loadedChart;
        this.loaded = key;
        this.loadedChart = written;
        this.editor.load(library);
        if (another && this.editor.snapshot.size.width > 0) this.editor.fit();
        this.loads.update((count) => count + 1);
      });
    });

    effect(() => {
      this.loads();
      const active = this.active();
      const errors = Object.fromEntries(this.faults().flatMap(({ block, warning, text }) => (warning || block === '' ? [] : [[block, text]])));
      untracked(() => this.editor.mark({ active, errors }));
    });
  }

  protected isLevel(mode: string): boolean {
    return flowIsLevel(mode);
  }

  protected pinLabel({ number, name }: FlowPinChoice): string {
    return name === '' || name === '~' || name === number ? number : `${number} (${name})`;
  }

  protected knownPin(number: string): boolean {
    return this.pins().some((pin) => pin.number === number);
  }

  protected set(id: string, name: FlowSetting, value: string): void {
    const block = this.current().blocks.find((one) => one.id === id);
    if (block === undefined || block[name] === value) return;
    let next: FlowBlock = { ...block, [name]: value };
    // A decision that turns to a counter gets one to compare.
    if (next.kind === 'decision' && name === 'mode' && !flowIsLevel(value)) {
      next = { ...next, counter: next.counter || 'n', number: next.number || '0' };
    }
    this.editor.setBlock(id, { data: settingsOf(next), text: this.summary(next) }, 'data');
  }

  protected typed(id: string, name: FlowSetting, event: Event): void {
    this.set(id, name, (event.target as HTMLInputElement).value.trim());
  }

  protected setTarget(id: string, exit: string, to: string): void {
    const old = this.editor.chart.connections.find(({ from }) => from.block === id && from.port === exit);
    if (to === (old?.to.block ?? '')) return;
    if (to === '') this.editor.remove({ blocks: [], connections: [old!.id] });
    else if (old !== undefined) this.editor.reconnect(old.id, 'to', { block: to, port: 'in' });
    else this.editor.connect({ block: id, port: exit }, { block: to, port: 'in' });
  }

  protected removeSelected(): void {
    this.editor.remove();
  }

  protected show(block: string): void {
    this.editor.goTo(block);
  }

  private editSettings(of: string, id: string): void {
    if (this.editor.snapshot.editing === null) return;
    this.editor.stopEditing();
    if (of !== 'block') return;
    this.editor.select({ blocks: [id], connections: [] });
    // After the form is there and the chart has taken back the focus.
    setTimeout(() => this.element.nativeElement.querySelector<HTMLElement>('[data-flow-form] :is(input, select)')?.focus());
  }

  private edited(): void {
    const { blocks, connections } = this.editor.chart;
    const next: FlowChart = {
      blocks: blocks.map(({ id, kind, x, y, data }) => ({ id, kind, ...settingsOf((data ?? {}) as Partial<FlowSettings>), x: Math.round(x), y: Math.round(y) })),
      arrows: connections.map(({ from, to }) => ({ from: from.block, exit: from.port, to: to.block })),
    };
    this.loadedChart = writeChart(next);
    this.loaded = JSON.stringify([this.loadedChart, next.blocks.map((block) => this.summary(block))]);
    this.current.set(next);
    this.changed.emit(next);
  }

  private mayChange(edit: FlowEdit, chart: LibraryChart): true | string {
    if (edit.path.length > 0 || REFUSED_EDITS.has(edit.name)) return this.lang.t('app.simFlowRefused');
    let count = chart.blocks.length;
    for (const patch of edit.patches) {
      if (patch.of !== 'block') continue;
      // A paste may bring blocks of another chart.
      if (patch.after !== undefined && !isFlowKind(patch.after.kind)) return this.lang.t('app.simFlowRefused');
      count += (patch.after === undefined ? 0 : 1) - (patch.before === undefined ? 0 : 1);
    }
    return count > MAX_FLOW_BLOCKS && count > chart.blocks.length ? this.lang.t('app.simFlowTooMany').replace('{0}', String(MAX_FLOW_BLOCKS)) : true;
  }

  private kinds(): readonly FlowKind[] {
    return FLOW_KINDS.map((kind) => {
      const label = this.lang.t(`app.simFlowKind_${kind}`);
      const data = settingsOf(DEFAULTS[kind]);
      return {
        kind,
        label,
        shape: SHAPES[kind],
        ...sizeOf(kind),
        ports: [
          ...(kind === 'start' ? [] : [{ id: 'in', side: 'top' as const, direction: 'in' as const }]),
          ...flowExits(kind).map((exit, at) => ({
            id: exit,
            side: at === 0 ? ('bottom' as const) : ('right' as const),
            direction: 'out' as const,
            limit: 1,
            ...(exit === 'out' ? {} : { label: this.lang.t(`app.simFlowExit_${exit}`) }),
          })),
        ],
        text: this.summary({ id: '', kind, ...data, x: 0, y: 0 }),
        data: () => ({ ...NO_SETTINGS, ...data }),
      };
    });
  }

  /** What a block does, in a few words. */
  private summary(block: FlowBlock): string {
    const { kind, mode } = block;
    const pin = (): string => {
      const found = this.pins().find(({ number }) => number === block.pin);
      return found === undefined ? block.pin || '?' : this.pinLabel(found);
    };
    const fill = (key: string, ...values: readonly string[]): string =>
      values.reduce((text, value, at) => text.replace(`{${at}}`, () => value || '?'), this.lang.t(key));
    const level = (): string => (mode === '' ? '?' : this.lang.t(`app.simFlowMode_${mode}`));
    const compared = (): string => COMPARISONS.find(([value]) => value === mode)?.[1] ?? '?';

    switch (kind) {
      case 'set':
        return fill(`app.simFlowText_set_${['low', 'open', 'toggle'].includes(mode) ? mode : 'high'}`, pin());
      case 'wait':
        return fill('app.simFlowText_wait', block.duration);
      case 'waitFor':
        return fill('app.simFlowText_waitFor', pin(), level()) + (block.duration === '' ? '' : ` (≤ ${block.duration})`);
      case 'decision':
        return flowIsLevel(mode) ? fill('app.simFlowText_decision', pin(), level()) : `${block.counter || '?'} ${compared()} ${block.number || '?'}?`;
      case 'counter':
        return `${block.counter || '?'} ${COUNTER_SIGNS[mode] ?? '?'} ${block.number || '?'}`;
      case 'loop':
        return fill('app.simFlowText_loop', block.number);
      case 'pwm':
        return fill('app.simFlowText_pwm', pin(), block.frequency, block.duty);
      default:
        return this.lang.t(`app.simFlowKind_${kind}`);
    }
  }

  private toLibrary(chart: FlowChart): LibraryChart {
    return {
      version: 1,
      blocks: chart.blocks.map((block) => ({
        id: block.id,
        kind: block.kind,
        x: block.x,
        y: block.y,
        ...sizeOf(block.kind),
        text: this.summary(block),
        data: settingsOf(block),
      })),
      connections: chart.arrows.map(({ from, exit, to }, at) => ({
        id: `c${at + 1}`,
        from: { block: from, port: exit },
        to: { block: to, port: 'in' },
        ...(exit === 'out' ? {} : { label: this.lang.t(`app.simFlowExit_${exit}`) }),
      })),
    };
  }
}
