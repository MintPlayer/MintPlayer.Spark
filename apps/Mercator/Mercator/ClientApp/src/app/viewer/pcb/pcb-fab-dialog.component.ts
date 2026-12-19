import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { FAB_BOTTOM_PARTS, type BottomParts, type FabHouse } from '@mintplayer/mercator-pcb';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { PcbFabFacts } from '../annotate/annotation.protocol';
import { FAB_HOUSES, type FabChecks, type FabChoice, type OutputBoard } from './pcb-outputs';
import { typedLength } from './pcb-zone-dialog.component';

/** A fab as the form names it: the fabs by their own names, the plain set by a translated one. */
const FAB_NAMES: Readonly<Record<FabHouse, string>> = { jlcpcb: 'JLCPCB', pcbway: 'PCBWay', eurocircuits: 'Eurocircuits', aisler: 'AISLER', generic: '' };

/** The turns the form submits: the footprints with a number other than 0, in degrees. */
export function typedOffsets(typed: Readonly<Record<string, string>>): Record<string, number> {
  const offsets: Record<string, number> = {};
  for (const [footprint, text] of Object.entries(typed)) {
    const degrees = typedLength(text);
    if (Number.isFinite(degrees) && degrees % 360 !== 0) offsets[footprint] = degrees;
  }
  return offsets;
}

/**
 * FAB's form (docs/mercator_pcb_PRD.md §5.7 F4): the fab whose names the files take, whether the job file, the BOM and the
 * pick-and-place file go with the Gerbers and drills, and the turn the pick-and-place file adds per footprint (kept in the design).
 * What DRC found is said when the files are made, and does not stop them.
 */
@Component({
  selector: 'app-pcb-fab-dialog',
  imports: [
    BsAlertComponent,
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
  templateUrl: './pcb-fab-dialog.component.html',
  styleUrl: './pcb-rules-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbFabDialogComponent {
  readonly open = input.required<boolean>();
  /** Null while the worker reads them. */
  readonly facts = input<PcbFabFacts | null>(null);
  readonly checks = input<FabChecks | null>(null);
  readonly busy = input(false);
  /** The boards to choose from, and the one whose files are made: null for every one of them (multi-board PRD D32). */
  readonly boards = input<readonly OutputBoard[]>([]);
  readonly board = input<number | null>(null);
  /** The boards among those that have no outline. */
  readonly bare = input<readonly string[]>([]);
  readonly boardChange = output<number | null>();
  readonly submitted = output<FabChoice>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly houses = FAB_HOUSES;
  protected readonly names = FAB_NAMES;

  protected readonly fab = signal<FabHouse>('generic');
  protected readonly job = signal(true);
  protected readonly bom = signal(true);
  protected readonly cpl = signal(true);
  /** §5.11 I5: the electrical test's netlist, the component layers, and IPC-2581; off until chosen. */
  protected readonly ipcD356 = signal(false);
  protected readonly gerberX3 = signal(false);
  protected readonly ipc2581 = signal(false);
  /** How the pick-and-place file turns a part on the bottom; '' until somebody says it. */
  protected readonly bottomParts = signal<'' | BottomParts>('');
  /** The turns as typed, by footprint. */
  protected readonly offsets = signal<Readonly<Record<string, string>>>({});
  protected readonly valid = computed(() => Object.values(this.offsets()).every((text) => text.trim() === '' || Number.isFinite(typedLength(text))));

  constructor() {
    // The form starts from the design's fab and turns each time the facts come.
    effect(() => {
      const facts = this.facts();
      if (facts === null) return;
      untracked(() => {
        this.fab.set(FAB_HOUSES.includes(facts.fab as FabHouse) ? (facts.fab as FabHouse) : 'generic');
        this.bottomParts.set(facts.bottomParts);
        const kept = new Map(facts.rotationOffsets.map((offset) => [offset.footprint, offset.degrees]));
        this.offsets.set(Object.fromEntries(facts.footprints.map((footprint) => [footprint, kept.has(footprint) ? String(kept.get(footprint)) : ''])));
      });
    });
  }

  /** Another fab reads the turn of a part on the bottom in its own way, whatever the board's maker does. */
  protected chooseFab(fab: FabHouse): void {
    this.fab.set(fab);
    const facts = this.facts();
    this.bottomParts.set(fab === facts?.fab ? facts.bottomParts : (FAB_BOTTOM_PARTS[fab] ?? ''));
  }

  protected setOffset(footprint: string, text: string): void {
    this.offsets.update((offsets) => ({ ...offsets, [footprint]: text }));
  }

  protected apply(): void {
    if (this.facts() === null || !this.valid() || this.busy()) return;
    this.submitted.emit({
      fab: this.fab(),
      job: this.job(),
      bom: this.bom(),
      cpl: this.cpl(),
      ipcD356: this.ipcD356(),
      gerberX3: this.gerberX3(),
      ipc2581: this.ipc2581(),
      bottomParts: this.bottomParts(),
      // The turns of footprints that are not in this list, those of another board, stay as they are.
      rotationOffsets: { ...Object.fromEntries((this.facts()?.rotationOffsets ?? []).filter(({ footprint }) => !(footprint in this.offsets())).map(({ footprint, degrees }) => [footprint, degrees])), ...typedOffsets(this.offsets()) },
    });
  }
}
