import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { raisedSizes, type PcbRulesSettings, type PcbSizes } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { PcbRulesFacts } from '../annotate/annotation.protocol';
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
}

const typed = (sizes: PcbSizes): TypedSizes => Object.fromEntries(SIZE_NAMES.map((name) => [name, String(sizes[name])])) as TypedSizes;
const sizesIn = (sizes: TypedSizes): PcbSizes => Object.fromEntries(SIZE_NAMES.map((name) => [name, typedLength(sizes[name])])) as unknown as PcbSizes;

/**
 * The window "Net classes" (docs/mercator_pcb_PRD.md §5.6 B7): what the board's copper is drawn with, and the net classes with their nets, all as the
 * user wants them. What a maker of the design's boards can't make stays as typed, and the form says what counts for them instead
 * (docs/mercator_pcb_capabilities_PRD.md C-D9, C-D12). A board has no limits of its own: they are its maker's.
 */
@Component({
  selector: 'app-pcb-rules-dialog',
  imports: [
    BsButtonTypeDirective,
    BsFormComponent,
    BsFormControlDirective,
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
  readonly open = input.required<boolean>();
  /** The sizes and classes as they are, the makers and the nets; null while the worker reads them. */
  readonly facts = input<PcbRulesFacts | null>(null);
  readonly submitted = output<PcbRulesSettings>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly sizeNames = SIZE_NAMES;
  protected readonly sizeTexts = SIZE_TEXTS;

  protected readonly classes = signal<readonly ClassRow[]>([]);
  protected readonly netClass = signal<ReadonlyMap<number, number>>(new Map());

  private readonly reset = effect(() => {
    const facts = this.facts();
    if (facts === null) return;
    untracked(() => {
      const { sizes, classes, netClass } = facts.settings;
      this.classes.set([{ id: 0, name: '', ...sizes }, ...classes].map((row) => ({ id: row.id, name: row.name, sizes: typed(row) })));
      this.netClass.set(new Map(Object.entries(netClass).map(([net, own]) => [Number(net), own])));
    });
  });

  protected setName(id: number, name: string): void {
    this.classes.update((rows) => rows.map((row) => (row.id === id ? { ...row, name } : row)));
  }

  protected setSize(id: number, name: SizeName, text: string): void {
    this.classes.update((rows) => rows.map((row) => (row.id === id ? { ...row, sizes: { ...row.sizes, [name]: text } } : row)));
  }

  /** A new class starts with the board's sizes. */
  protected addClass(): void {
    this.classes.update((rows) => {
      const id = Math.max(0, ...rows.map((row) => row.id)) + 1;
      return [...rows, { id, name: `Class ${id}`, sizes: rows[0].sizes }];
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

  /** Every size is one, and every class has a name of its own. */
  protected readonly valid = computed(() => {
    const names = this.classes().filter(({ id }) => id !== 0).map(({ name }) => name.trim().toUpperCase());
    return this.classes().every(({ sizes }) => SIZE_NAMES.every((name) => typedLength(sizes[name]) > 0)) && names.every((name, at) => name !== '' && names.indexOf(name) === at);
  });

  /** What is said under a size: what counts instead on the boards of a maker who can't make it. */
  protected notes({ sizes }: ClassRow, name: SizeName, text: string): readonly string[] {
    const wanted = sizesIn(sizes);
    if (!SIZE_NAMES.every((size) => wanted[size] > 0)) return [];
    return (this.facts()?.makers ?? []).flatMap((maker) => {
      const made = raisedSizes(wanted, maker)[name];
      return Math.abs(made - wanted[name]) < 1e-9 ? [] : [text.replace('{0}', String(made)).replace('{1}', maker.name)];
    });
  }

  protected apply(): void {
    const rows = this.classes();
    if (!this.valid()) return;
    this.submitted.emit({
      sizes: sizesIn(rows[0].sizes),
      classes: rows.slice(1).map(({ id, name, sizes }) => ({ id, name: name.trim(), ...sizesIn(sizes) })),
      netClass: Object.fromEntries((this.facts()?.nets ?? []).map((net) => [net.id, this.classOf(net.id)])),
    });
  }
}
