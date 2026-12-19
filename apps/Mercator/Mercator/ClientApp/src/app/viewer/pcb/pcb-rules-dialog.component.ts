import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { makerIsStale, PCB_RULE_NAMES, raisedSizes, sizeLimits, startSizes, type PcbMakerCopy, type PcbRuleName, type PcbRulesSettings, type PcbSizes } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { PcbRulesFacts } from '../annotate/annotation.protocol';
import { PcbMakersService, type MakerRow } from './pcb-makers.service';
import { typedLength } from './pcb-zone-dialog.component';

type SizeName = keyof PcbSizes;
/** Sizes as they are typed. */
type TypedSizes = Readonly<Record<SizeName, string>>;

const SIZE_NAMES: readonly SizeName[] = ['clearance', 'trackWidth', 'viaDiameter', 'viaDrill'];
const SIZE_TEXTS: Readonly<Record<SizeName, string>> = {
  clearance: 'app.pcbRulesClassClearance',
  trackWidth: 'app.pcbRulesClassTrack',
  viaDiameter: 'app.pcbRulesClassVia',
  viaDrill: 'app.pcbRulesClassDrill',
};

/** A class as the form edits it. The one with id 0 is the board itself: what a net without a class is drawn with. */
interface ClassRow {
  readonly id: number;
  readonly name: string;
  readonly sizes: TypedSizes;
  /** Its sizes before a maker raised them (Q-D1); null when none did. */
  readonly was: TypedSizes | null;
}

const typed = (sizes: PcbSizes): TypedSizes => Object.fromEntries(SIZE_NAMES.map((name) => [name, String(sizes[name])])) as TypedSizes;
const sizesIn = (sizes: TypedSizes): PcbSizes => Object.fromEntries(SIZE_NAMES.map((name) => [name, typedLength(sizes[name])])) as unknown as PcbSizes;
const typedMinimums = (minimums: PcbMakerCopy['minimums']): Record<PcbRuleName, string> => Object.fromEntries(PCB_RULE_NAMES.map((name) => [name, String(minimums[name])])) as Record<PcbRuleName, string>;

/** Sizes separated by spaces or semicolons, with a point or a comma; null when one of them is no size. */
export function typedDrills(text: string): number[] | null {
  const drills = text.split(/[\s;]+/).filter((part) => part !== '').map((part) => typedLength(part));
  return drills.every((drill) => drill > 0) ? drills.sort((a, b) => a - b) : null;
}

/**
 * RULES' form (docs/mercator_pcb_PRD.md §5.6 B7, docs/mercator_pcb_quality_PRD.md Q-D1, Q-D21d to Q-D21g): who makes the board, with the numbers the
 * board keeps of them, which can be changed here for this board alone; what its copper is drawn with; and the net classes with their nets. A maker
 * that is chosen raises the sizes they can't make, and the form shows what those were before.
 */
@Component({
  selector: 'app-pcb-rules-dialog',
  imports: [
    BsButtonTypeDirective,
    BsCheckboxComponent,
    BsFormComponent,
    BsFormControlDirective,
    BsGridColumnDirective,
    BsGridComponent,
    BsGridRowDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsSelectComponent,
    BsSelectOption,
    BsTableComponent,
    FormsModule,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-rules-dialog.component.html',
  styleUrls: ['../quick-select.component.scss', './pcb-rules-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbRulesDialogComponent {
  private readonly source = inject(PcbMakersService);

  readonly open = input.required<boolean>();
  /** The rules as they are, the nets and the copper layers; null while the worker reads them. */
  readonly facts = input<PcbRulesFacts | null>(null);
  readonly submitted = output<PcbRulesSettings>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly ruleNames = PCB_RULE_NAMES;
  protected readonly sizeNames = SIZE_NAMES;
  protected readonly sizeTexts = SIZE_TEXTS;

  /** The maker whose numbers the form started from. What is typed is beside it. */
  protected readonly maker = signal<PcbMakerCopy | null>(null);
  protected readonly minimums = signal<Readonly<Record<PcbRuleName, string>> | null>(null);
  protected readonly platesHoles = signal(false);
  protected readonly viaDrills = signal('');
  protected readonly classes = signal<readonly ClassRow[]>([]);
  protected readonly netClass = signal<ReadonlyMap<number, number>>(new Map());
  protected readonly reading = signal(false);
  protected readonly gone = signal(false);

  /** The makers to choose from, with the board's own when the user's list has it no more. */
  protected readonly makers = computed<readonly MakerRow[]>(() => {
    const own = this.facts()?.settings.maker;
    const list = this.source.list() ?? [];
    return own === undefined || own.id === '' || list.some(({ id }) => id === own.id) ? list : [{ id: own.id, name: own.name }, ...list];
  });
  /** The maker's numbers were compared with their own more than a year ago: the form asks to do that again. */
  protected readonly stale = computed(() => makerIsStale(this.maker()?.checked ?? '', new Date()));

  private readonly reset = effect(() => {
    const facts = this.facts();
    if (facts === null) return;
    untracked(() => {
      void this.source.load();
      const { maker, sizes, classes, netClass } = facts.settings;
      this.fill(maker);
      this.classes.set([{ id: 0, name: '', ...sizes }, ...classes].map((row) => ({ id: row.id, name: row.name, sizes: typed(row), was: null })));
      this.netClass.set(new Map(Object.entries(netClass).map(([net, own]) => [Number(net), own])));
      this.gone.set(false);
    });
  });

  private fill(maker: PcbMakerCopy): void {
    this.maker.set(maker);
    this.minimums.set(typedMinimums(maker.minimums));
    this.platesHoles.set(maker.platesHoles);
    this.viaDrills.set(maker.viaDrills.join(' '));
  }

  protected ruleKey(name: PcbRuleName): string {
    return `app.pcbRule${name.charAt(0).toUpperCase()}${name.slice(1)}`;
  }

  /** A maker chosen: their numbers fill the form, and what they can't make is raised. Without one the board keeps its numbers as they are. */
  protected async choose(id: string): Promise<void> {
    const before = this.facts()?.settings;
    const current = this.maker();
    if (before === undefined || current === null) return;
    this.gone.set(false);
    if (id === '') {
      this.maker.set({ ...current, id: '', name: '', checked: '' });
      return;
    }
    this.reading.set(true);
    const maker = await this.source.facts(id);
    this.reading.set(false);
    if (maker === null) {
      this.gone.set(true);
      return;
    }
    this.fill(maker);
    this.classes.update((rows) =>
      rows.map((row) => {
        const was = row.was ?? row.sizes;
        // The board is drawn with the maker's own sizes, or the ones the user drew with last for them; a class keeps its own as far as it can.
        const sizes = row.id === 0 && id !== before.maker.id ? startSizes(maker, this.source.lastSizes(id)) : raisedSizes(sizesIn(was), maker);
        return { ...row, sizes: typed(sizes), was };
      }),
    );
  }

  protected setMinimum(name: PcbRuleName, text: string): void {
    this.minimums.update((minimums) => (minimums === null ? null : { ...minimums, [name]: text }));
  }

  protected setName(id: number, name: string): void {
    this.classes.update((rows) => rows.map((row) => (row.id === id ? { ...row, name } : row)));
  }

  protected setSize(id: number, name: SizeName, text: string): void {
    this.classes.update((rows) => rows.map((row) => (row.id === id ? { ...row, sizes: { ...row.sizes, [name]: text }, was: row.was === null ? null : { ...row.was, [name]: text } } : row)));
  }

  /** A new class starts with the board's sizes. */
  protected addClass(): void {
    this.classes.update((rows) => {
      const id = Math.max(0, ...rows.map((row) => row.id)) + 1;
      return [...rows, { id, name: `Class ${id}`, sizes: rows[0].sizes, was: null }];
    });
  }

  protected removeClass(id: number): void {
    if (id === 0) return;
    this.classes.update((rows) => rows.filter((row) => row.id !== id));
    this.netClass.update((map) => new Map([...map].map(([net, netClass]) => [net, netClass === id ? 0 : netClass])));
  }

  protected setNetClass(net: number, netClass: number): void {
    this.netClass.update((map) => new Map([...map, [net, netClass]]));
  }

  protected classOf(net: number): number {
    return this.netClass().get(net) ?? 0;
  }

  /** The maker with the numbers as they are typed; null while one of those is no number. */
  protected readonly chosen = computed<PcbMakerCopy | null>(() => {
    const [maker, minimums, viaDrills] = [this.maker(), this.minimums(), typedDrills(this.viaDrills())];
    if (maker === null || minimums === null || viaDrills === null) return null;
    const lengths = Object.fromEntries(PCB_RULE_NAMES.map((name) => [name, typedLength(minimums[name])])) as Record<PcbRuleName, number>;
    return Object.values(lengths).every((length) => length >= 0) ? { ...maker, minimums: lengths, platesHoles: this.platesHoles(), viaDrills } : null;
  });

  /** Every size is one, and every class has a name of its own. */
  protected readonly valid = computed(() => {
    const names = this.classes().filter(({ id }) => id !== 0).map(({ name }) => name.trim().toUpperCase());
    return this.chosen() !== null && this.classes().every(({ sizes }) => SIZE_NAMES.every((name) => typedLength(sizes[name]) > 0)) && names.every((name, at) => name !== '' && names.indexOf(name) === at);
  });

  /** What is said under a size: what the maker wants when they can't make it, else what it was before they raised it. */
  protected note({ sizes, was }: ClassRow, name: SizeName, texts: { readonly atLeast: string; readonly oneOf: string; readonly was: string }): { readonly text: string; readonly problem: boolean } | null {
    const maker = this.chosen();
    const limit = maker === null ? undefined : sizeLimits(maker, sizesIn(sizes))[name];
    if (limit !== undefined) return { text: limit.oneOf === undefined ? texts.atLeast.replace('{0}', String(limit.atLeast)) : texts.oneOf.replace('{0}', limit.oneOf.join(', ')), problem: true };
    return was === null || was[name] === sizes[name] ? null : { text: texts.was.replace('{0}', was[name]), problem: false };
  }

  protected apply(): void {
    const [maker, rows] = [this.chosen(), this.classes()];
    if (maker === null || !this.valid()) return;
    this.submitted.emit({
      maker,
      sizes: sizesIn(rows[0].sizes),
      classes: rows.slice(1).map(({ id, name, sizes }) => ({ id, name: name.trim(), ...sizesIn(sizes) })),
      netClass: Object.fromEntries((this.facts()?.nets ?? []).map((net) => [net.id, this.classOf(net.id)])),
    });
  }
}
