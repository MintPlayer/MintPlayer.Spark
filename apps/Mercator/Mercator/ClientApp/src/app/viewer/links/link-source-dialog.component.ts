import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { LinkPicker, LinkPurpose, LinkSourceRow } from './document-links';

/**
 * The document a link copies from (docs/mercator_pcb_PRD.md §5.8 J5, J6): one of the user's drawings for the board's edge, a drawing or
 * a PCB design for a reference. A row is chosen with its button; the filter narrows the list by name. A reference then lists what the document
 * has to show: a drawing's layers, or the boards of a design with several. It shows those left checked.
 */
@Component({
  selector: 'app-link-source-dialog',
  imports: [BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsFormControlDirective, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, BsTableComponent, TranslateKeyPipe],
  templateUrl: './link-source-dialog.component.html',
  styleUrl: './link-source-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LinkSourceDialogComponent {
  /** The open picker; null when it is closed. */
  readonly picker = input<LinkPicker | null>(null);
  /** The chosen source is being read. */
  readonly busy = input(false);
  readonly chosen = output<LinkSourceRow>();
  readonly partsChosen = output<readonly string[]>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly titles: Readonly<Record<LinkPurpose, string>> = { outline: 'app.linkSourceOutline', reference: 'app.linkSourceReference', enclosure: 'app.linkSourceEnclosure' };
  protected readonly notes: Readonly<Record<LinkPurpose, string>> = { outline: 'app.linkSourceOutlineNote', reference: 'app.linkSourceReferenceNote', enclosure: 'app.linkSourceEnclosureNote' };
  protected readonly filter = signal('');
  protected readonly checked = signal<ReadonlySet<string>>(new Set());
  protected readonly shown = computed(() => {
    const rows = this.picker()?.rows ?? [];
    const words = this.filter().trim().toLowerCase();
    return words === '' ? rows : rows.filter((row) => row.name.toLowerCase().includes(words));
  });

  constructor() {
    effect(() => this.checked.set(new Set(this.picker()?.parts?.checked ?? [])));
  }

  protected typed(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected when(row: LinkSourceRow): string {
    return row.modifiedAt === null ? '' : new Date(row.modifiedAt).toLocaleString();
  }

  protected toggle(key: string, on: boolean): void {
    const next = new Set(this.checked());
    if (on) next.add(key);
    else next.delete(key);
    this.checked.set(next);
  }

  protected applyParts(): void {
    const list = this.picker()?.parts?.list ?? [];
    this.partsChosen.emit(list.map(({ key }) => key).filter((key) => this.checked().has(key)));
  }
}
