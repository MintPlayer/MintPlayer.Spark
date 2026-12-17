import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsToggleButtonComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { rowApplies, type LibraryMode, type LibraryRow } from './pcb-library-sync';

/**
 * "Update parts from library" and "Save to library" (docs/mercator_pcb_PRD.md §5.5 C9): the design's components that came from the
 * library, what the library says of each, and the ones to update or save, the ones that can be ticked at first.
 */
@Component({
  selector: 'app-pcb-library-dialog',
  imports: [BsAlertComponent, BsButtonTypeDirective, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, BsTableComponent, BsToggleButtonComponent, TranslateKeyPipe],
  templateUrl: './pcb-library-dialog.component.html',
  styleUrl: './pcb-library-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbLibraryDialogComponent {
  readonly mode = input.required<LibraryMode | null>();
  /** Null while the library is read. */
  readonly rows = input.required<readonly LibraryRow[] | null>();
  readonly busy = input.required<boolean>();
  readonly submitted = output<readonly string[]>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly chosen = signal<ReadonlySet<string>>(new Set());
  protected readonly title = computed(() => (this.mode() === 'save' ? 'app.cmdPcbSaveLibrary' : 'app.cmdPcbUpdate'));
  protected readonly anyApplies = computed(() => {
    const mode = this.mode();
    return mode !== null && (this.rows() ?? []).some((row) => rowApplies(mode, row));
  });

  constructor() {
    // Each time the list comes, every row that can take part is ticked.
    effect(() => {
      const mode = this.mode();
      const rows = this.rows();
      untracked(() => this.chosen.set(new Set(mode === null || rows === null ? [] : rows.filter((row) => rowApplies(mode, row)).map((row) => row.libraryId))));
    });
  }

  protected applies(row: LibraryRow): boolean {
    const mode = this.mode();
    return mode !== null && rowApplies(mode, row);
  }

  /** The row's state, as a key: gone, newer and changed (both), newer, changed, or the same as the library. */
  protected stateOf(row: LibraryRow): string {
    if (row.gone) return 'app.pcbLibraryGone';
    if (row.newer && row.changed) return 'app.pcbLibraryBoth';
    if (row.newer) return 'app.pcbLibraryNewer';
    if (row.changed) return 'app.pcbLibraryChanged';
    return 'app.pcbLibrarySame';
  }

  protected toggle(row: LibraryRow, on: boolean): void {
    this.chosen.update((chosen) => {
      const next = new Set(chosen);
      if (on) next.add(row.libraryId);
      else next.delete(row.libraryId);
      return next;
    });
  }

  protected submit(): void {
    this.submitted.emit([...this.chosen()]);
  }
}
