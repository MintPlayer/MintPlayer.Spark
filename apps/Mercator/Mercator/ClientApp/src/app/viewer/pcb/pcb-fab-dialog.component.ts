import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { FAB_BOTTOM_PARTS, FAB_HOUSES, type BottomParts, type FabHouse } from '@mintplayer/mercator-pcb';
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
import type { PanelNote } from './panel-notes';
import type { FabChecks, FabChoice, OutputBoard, OutputTarget } from './pcb-outputs';
import { typedLength } from './pcb-zone-dialog.component';

/** A fab as the form names it: the fabs by their own names, the plain set by a translated one. */
const FAB_NAMES: Readonly<Record<FabHouse, string>> = { jlcpcb: 'JLCPCB', pcbway: 'PCBWay', eurocircuits: 'Eurocircuits', aisler: 'AISLER', generic: '' };

/** The turns the form submits: the footprints with a number, 0 too, in degrees. */
export function typedOffsets(typed: Readonly<Record<string, string>>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(typed).flatMap(([footprint, text]) => {
      const degrees = typedLength(text);
      return Number.isFinite(degrees) ? [[footprint, degrees]] : [];
    }),
  );
}

/**
 * FAB's form (docs/mercator_pcb_PRD.md §5.7 F4): the fab whose names the files take, whether the job file, the BOM and the
 * pick-and-place file go with the Gerbers and drills, and the turn the pick-and-place file adds per footprint: the fab's own where that is known,
 * or the one typed, which stays in the design for that fab (docs/mercator_pcb_quality_PRD.md Q-D34).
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
  /** The boards to choose from, and what the files are made for. */
  readonly boards = input<readonly OutputBoard[]>([]);
  readonly board = input<OutputTarget>(null);
  /** There is a panel to choose too (multi-board PRD D34), and what is wrong with it once it is chosen. */
  readonly panelled = input(false);
  readonly notes = input<readonly PanelNote[]>([]);
  /** The boards among those that have no outline. */
  readonly bare = input<readonly string[]>([]);
  readonly boardChange = output<OutputTarget>();
  readonly submitted = output<FabChoice>();
  /** The board as a KiCad project in place of Gerbers: the only file from which AISLER places parts. */
  readonly kicad = output<void>();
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
  /** AISLER places no parts from Gerbers, whatever lists go with them. */
  protected readonly needsKicad = computed(() => this.fab() === 'aisler' && (this.bom() || this.cpl()));
  /** The turn of the fab's own parts is known for one of the footprints. */
  protected readonly knowsTurns = computed(() => Object.values(this.facts()?.turns ?? {}).some((turns) => turns[this.fab()] !== undefined));
  protected readonly valid = computed(() => Object.values(this.offsets()).every((text) => text.trim() === '' || Number.isFinite(typedLength(text))) && !this.notes().some(({ stops }) => stops));

  constructor() {
    // The form starts from the design's fab and turns each time the facts come.
    effect(() => {
      const facts = this.facts();
      if (facts === null) return;
      untracked(() => {
        this.fab.set(FAB_HOUSES.includes(facts.fab as FabHouse) ? (facts.fab as FabHouse) : 'generic');
        this.bottomParts.set(facts.bottomParts);
        this.keepOffsets(facts);
      });
    });
  }

  /** The turns somebody gave for the fab that is chosen: those of another fab say nothing about it. */
  private keepOffsets({ footprints, rotationOffsets }: PcbFabFacts): void {
    const kept = new Map(rotationOffsets.filter(({ fab }) => fab === this.fab()).map(({ footprint, degrees }) => [footprint, degrees]));
    this.offsets.set(Object.fromEntries(footprints.map((footprint) => [footprint, kept.has(footprint) ? String(kept.get(footprint)) : ''])));
  }

  /** The fab's own turn of a footprint, as the field shows it while it is empty. */
  protected ownTurn(footprint: string): string {
    return String(this.facts()?.turns[footprint]?.[this.fab()] ?? 0);
  }

  /** Another fab has turns of its own, and reads those of a part on the bottom in its own way, whatever the board's maker does. */
  protected chooseFab(fab: FabHouse): void {
    this.fab.set(fab);
    const facts = this.facts();
    this.bottomParts.set(fab === facts?.fab ? facts.bottomParts : (FAB_BOTTOM_PARTS[fab] ?? ''));
    if (facts !== null) this.keepOffsets(facts);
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
      rotationOffsets: { ...Object.fromEntries((this.facts()?.rotationOffsets ?? []).filter(({ fab, footprint }) => fab === this.fab() && !(footprint in this.offsets())).map(({ footprint, degrees }) => [footprint, degrees])), ...typedOffsets(this.offsets()) },
    });
  }
}
