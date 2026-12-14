import { ChangeDetectionStrategy, Component, effect, input, output, signal, untracked } from '@angular/core';
import { attributesCsv, type AttributeTable } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { AnnotationHost } from './annotation-host';

/** The file name of a table's CSV: the block's name, without what a file name cannot hold. */
export const csvFileName = (block: string): string => `${block.replace(/[\\/:*?"<>|]/g, '_').trim() || 'attributes'}.csv`;

/** The CSV as a file: the delimiter is a semicolon, which a Belgian spreadsheet opens in columns, and a byte order mark says UTF-8. */
export const csvBlob = (table: AttributeTable): Blob => new Blob(['\uFEFF', attributesCsv(table, ';')], { type: 'text/csv;charset=utf-8' });

/** EATTEXT: the values of every insert of a block as rows, over all the drawing's cells, with a CSV to keep (annotation PRD D17). */
@Component({
  selector: 'app-attribute-table-dialog',
  imports: [BsButtonTypeDirective, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, BsTableComponent, TranslateKeyPipe],
  templateUrl: './attribute-table-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AttributeTableDialogComponent {
  readonly open = input.required<boolean>();
  /** The command's data: the block's name. */
  readonly data = input<{ readonly block: string } | undefined>(undefined);
  readonly host = input.required<AnnotationHost>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  /** Undefined while the worker reads the cells; null when the block has none. */
  protected readonly table = signal<AttributeTable | null | undefined>(undefined);

  constructor() {
    effect(() => {
      const data = this.data();
      if (!this.open() || data === undefined) return;
      untracked(() => {
        this.table.set(undefined);
        void this.host()
          .ask({ kind: 'attributeTable', block: data.block })
          .then((answer) => this.table.set(answer.table));
      });
    });
  }

  protected save(): void {
    const table = this.table();
    if (table === null || table === undefined) return;
    const url = URL.createObjectURL(csvBlob(table));
    const link = document.createElement('a');
    link.href = url;
    link.download = csvFileName(table.block);
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
