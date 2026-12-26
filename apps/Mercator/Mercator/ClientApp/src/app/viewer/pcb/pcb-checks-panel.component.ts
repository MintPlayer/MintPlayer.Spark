import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import type { PcbRepair } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsBadgeComponent } from '@mintplayer/ng-bootstrap/badge';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import type { PcbMarker } from '../annotate/annotation.protocol';
import { markerCounts, markerId, markerText, repairsOf, visibleMarkers, wantsMaker, type RepairFacts } from './pcb-checks-state';

/** A marker excluded with its reason, or taken back (reason null). */
export interface PcbExclusionAction {
  readonly marker: PcbMarker;
  readonly reason: string | null;
}

/** A repair chosen for a marker. */
export interface PcbRepairAction {
  readonly marker: PcbMarker;
  readonly repair: PcbRepair;
}

const REPAIR_TEXTS: Readonly<Record<PcbRepair, string>> = {
  otherSide: 'app.pcbRepairOtherSide',
  addVia: 'app.pcbRepairAddVia',
  plateHoles: 'app.pcbRepairPlateHoles',
  plateAll: 'app.pcbMakerPlateAll',
  viaSizes: 'app.pcbRepairViaSizes',
};

/**
 * The Checks window (docs/mercator_pcb_PRD.md §5.5 C7, D13): the ERC's markers, errors first. A marker's button shows it on its sheet; a
 * marker can be excluded with a reason, which the design keeps, and taken back. P3's DRC lists its markers here too. The page checks again after
 * every change (multi-board PRD D50, §8.7), so the window has no button to run them.
 */
@Component({
  selector: 'app-pcb-checks-panel',
  imports: [BsBadgeComponent, BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsFormControlDirective, BsTableComponent, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './pcb-checks-panel.component.html',
  styleUrl: './pcb-checks-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The rest goes to the drawing: Ctrl+Z takes a change back, a letter starts a command.
  host: { 'data-own-keys': 'ArrowDown ArrowUp Enter Space' },
})
export class PcbChecksPanelComponent {
  private readonly lang = inject(SparkLanguageService);

  /** The markers of the last check; null before the first. */
  readonly markers = input.required<readonly PcbMarker[] | null>();
  /** The worker is checking. */
  readonly checking = input(false);
  /** The drawing is a design: the rules check a design only. */
  readonly design = input(true);
  /** The design's links that need a look (§5.8 J7): conflicts, a source gone, updates waiting. The Links window has the rest. */
  readonly links = input(0);
  /** A board's name for a check of one; empty in a design with a single board. */
  readonly boardName = input<(board: number | null) => string>(() => '');
  /** Puts the names of the boards in a check's text. */
  readonly withNames = input<(text: string) => string>((text) => text);
  /** What the maker of a marker's board can do. */
  readonly makers = input<(board: number | null) => RepairFacts>(() => ({ plates: false, unknown: false }));
  readonly repair = output<PcbRepairAction>();
  /** "Choose a manufacturer". */
  readonly chooseMaker = output<void>();
  readonly show = output<PcbMarker>();
  readonly exclude = output<PcbExclusionAction>();
  readonly showLinks = output<void>();

  protected readonly colors = Color;
  protected readonly idOf = markerId;
  protected readonly repairTexts = REPAIR_TEXTS;
  protected readonly showExcluded = signal(false);
  /** The marker whose reason is being typed, by key, and the reason so far. */
  protected readonly excluding = signal<string | null>(null);
  protected readonly reason = signal('');

  protected readonly counts = computed(() => markerCounts(this.markers() ?? []));
  protected readonly shown = computed(() => visibleMarkers(this.markers() ?? [], this.showExcluded()));
  protected readonly linksText = computed(() => this.lang.t('app.pcbChecksLinks').replace('{0}', String(this.links())));

  /** A click or Enter on a row shows its check (followups PRD D19, #881); one on its buttons or its reason box is theirs. */
  protected rowShown(marker: PcbMarker, event: Event): void {
    if (event.target instanceof Element && event.target.closest('button, input') !== null) return;
    this.show.emit(marker);
  }

  protected text(marker: PcbMarker): string {
    return this.withNames()(markerText(marker, (key) => this.lang.t(key)));
  }

  protected repairs(marker: PcbMarker): readonly PcbRepair[] {
    return marker.excluded === null ? repairsOf(marker, this.makers()(marker.board)) : [];
  }

  protected wantsMaker(marker: PcbMarker): boolean {
    return marker.excluded === null && wantsMaker(marker, this.makers()(marker.board));
  }

  protected typed(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected startExclude(marker: PcbMarker): void {
    this.excluding.set(markerId(marker));
    this.reason.set('');
  }

  protected confirmExclude(marker: PcbMarker): void {
    const reason = this.reason().trim();
    if (reason === '') return;
    this.excluding.set(null);
    this.exclude.emit({ marker, reason });
  }

  protected include(marker: PcbMarker): void {
    this.exclude.emit({ marker, reason: null });
  }
}
