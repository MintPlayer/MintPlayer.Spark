import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { FAB_PRESETS, PCB_RULE_NAMES, presetIsStale, type PcbRuleName, type PcbRulesSettings } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { UserSettingsService } from '../../preferences/user-settings.service';
import type { PcbRulesFacts } from '../annotate/annotation.protocol';
import { typedLength } from './pcb-zone-dialog.component';

/** A user's own preset as the settings keep it (D13). */
export interface MyPcbPreset extends Readonly<Record<PcbRuleName, number>> {
  readonly name: string;
  readonly checked: string | null;
}

/** The user's own presets from the server's answer: what is not one is left out. */
export function myPresets(stored: unknown): MyPcbPreset[] {
  const list = (stored as { pcbPresets?: unknown } | null)?.pcbPresets;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (preset): preset is MyPcbPreset => typeof preset?.name === 'string' && PCB_RULE_NAMES.every((name) => typeof preset[name] === 'number'),
  );
}

/** A class as the form edits it: its lengths as typed. */
interface ClassRow {
  readonly id: number;
  readonly name: string;
  readonly clearance: string;
  readonly trackWidth: string;
  readonly viaDiameter: string;
  readonly viaDrill: string;
}

type ClassLength = 'clearance' | 'trackWidth' | 'viaDiameter' | 'viaDrill';

const DEFAULT_CLASS: ClassRow = { id: 0, name: 'Default', clearance: '0.2', trackWidth: '0.25', viaDiameter: '0.6', viaDrill: '0.3' };
const MY = 'my:';

/** Today as `yyyy-MM-dd`, the date a user's preset was checked. */
const today = (): string => new Date().toISOString().slice(0, 10);

/**
 * RULES' form (docs/mercator_pcb_PRD.md §5.6 B7, D13): the board's minimums, filled from a fab's preset (JLCPCB, PCBWay, Eurocircuits,
 * Aisler, each with the date it was checked; a year old asks to be checked again) or one of the user's own; the net classes and which
 * nets are in them. "Save as my preset" keeps the minimums in the user's settings.
 */
@Component({
  selector: 'app-pcb-rules-dialog',
  imports: [
    BsButtonTypeDirective,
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
  private readonly settings = inject(UserSettingsService);

  readonly open = input.required<boolean>();
  /** The rules as they are, the nets and the copper layers; null while the worker reads them. */
  readonly facts = input<PcbRulesFacts | null>(null);
  readonly submitted = output<PcbRulesSettings>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly ruleNames = PCB_RULE_NAMES;
  protected readonly fabs = FAB_PRESETS;
  protected readonly mine = computed(() => myPresets(this.settings.stored()));
  protected readonly signedIn = this.settings.signedIn;

  protected readonly preset = signal('');
  protected readonly checked = signal('');
  protected readonly minimums = signal<Readonly<Record<PcbRuleName, string>>>(Object.fromEntries(PCB_RULE_NAMES.map((name) => [name, ''])) as Record<PcbRuleName, string>);
  protected readonly classes = signal<readonly ClassRow[]>([DEFAULT_CLASS]);
  protected readonly netClass = signal<ReadonlyMap<number, number>>(new Map());
  protected readonly myName = signal('');
  protected readonly saving = signal(false);
  protected readonly saved = signal(false);

  /** The chosen preset's date is more than a year ago: the form asks to check it again. */
  protected readonly stale = computed(() => this.checked() !== '' && presetIsStale(this.checked(), new Date()));

  private readonly reset = effect(() => {
    const facts = this.facts();
    if (facts === null) return;
    untracked(() => {
      const { settings } = facts;
      this.preset.set(settings.preset);
      this.checked.set(settings.presetChecked);
      this.minimums.set(Object.fromEntries(PCB_RULE_NAMES.map((name) => [name, String(settings.minimums[name])])) as Record<PcbRuleName, string>);
      const rows = settings.classes.map(({ id, name, clearance, trackWidth, viaDiameter, viaDrill }) => ({
        id,
        name,
        clearance: String(clearance),
        trackWidth: String(trackWidth),
        viaDiameter: String(viaDiameter),
        viaDrill: String(viaDrill),
      }));
      this.classes.set(rows.some((row) => row.id === 0) ? rows : [DEFAULT_CLASS, ...rows]);
      this.netClass.set(new Map(Object.entries(settings.netClass).map(([net, netClass]) => [Number(net), netClass])));
      this.myName.set('');
      this.saved.set(false);
    });
  });

  protected ruleKey(name: PcbRuleName): string {
    return `app.pcbRule${name.charAt(0).toUpperCase()}${name.slice(1)}`;
  }

  /** A preset chosen: its minimums fill the form, with its date. */
  protected choose(key: string): void {
    this.preset.set(key);
    const fab = FAB_PRESETS.find((candidate) => candidate.key === key);
    const own = key.startsWith(MY) ? this.mine().find((candidate) => candidate.name === key.slice(MY.length)) : undefined;
    const source = fab?.minimums ?? own;
    if (source === undefined) {
      this.checked.set('');
      return;
    }
    this.checked.set(fab?.checked ?? own?.checked ?? '');
    this.minimums.set(Object.fromEntries(PCB_RULE_NAMES.map((name) => [name, String(source[name])])) as Record<PcbRuleName, string>);
  }

  protected setMinimum(name: PcbRuleName, text: string): void {
    this.minimums.update((minimums) => ({ ...minimums, [name]: text }));
    // A value typed is no longer the preset's.
    this.preset.set('');
    this.checked.set('');
  }

  protected setClass(id: number, field: 'name' | ClassLength, text: string): void {
    this.classes.update((rows) => rows.map((row) => (row.id === id ? { ...row, [field]: text } : row)));
  }

  protected addClass(): void {
    this.classes.update((rows) => {
      const id = Math.max(0, ...rows.map((row) => row.id)) + 1;
      return [...rows, { ...DEFAULT_CLASS, id, name: `Class ${id}` }];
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

  /** Every length typed is a number not below 0, and every class has a name. */
  protected readonly valid = computed(() => {
    const lengths = [...Object.values(this.minimums()), ...this.classes().flatMap((row) => [row.clearance, row.trackWidth, row.viaDiameter, row.viaDrill])];
    return lengths.every((text) => typedLength(text) >= 0) && this.classes().every((row) => row.name.trim() !== '');
  });

  private minimumsOf(): Record<PcbRuleName, number> {
    return Object.fromEntries(PCB_RULE_NAMES.map((name) => [name, typedLength(this.minimums()[name])])) as Record<PcbRuleName, number>;
  }

  /** D13: the minimums kept as the user's own preset, under a name; one of that name is replaced. */
  protected async saveMine(): Promise<void> {
    const name = this.myName().trim();
    if (name === '' || !this.valid()) return;
    const preset: MyPcbPreset = { name, ...this.minimumsOf(), checked: today() };
    this.saving.set(true);
    try {
      await this.settings.save({ pcbPresets: [...this.mine().filter((own) => own.name.toLowerCase() !== name.toLowerCase()), preset] });
      this.preset.set(MY + name);
      this.checked.set(preset.checked ?? '');
      this.saved.set(true);
    } catch {
      this.saved.set(false);
    } finally {
      this.saving.set(false);
    }
  }

  protected apply(): void {
    if (!this.valid()) return;
    const facts = this.facts();
    this.submitted.emit({
      preset: this.preset(),
      presetChecked: this.checked(),
      minimums: this.minimumsOf(),
      classes: this.classes().map((row) => ({
        id: row.id,
        name: row.name.trim(),
        clearance: typedLength(row.clearance),
        trackWidth: typedLength(row.trackWidth),
        viaDiameter: typedLength(row.viaDiameter),
        viaDrill: typedLength(row.viaDrill),
      })),
      netClass: Object.fromEntries((facts?.nets ?? []).map((net) => [net.id, this.classOf(net.id)])),
    });
  }
}
