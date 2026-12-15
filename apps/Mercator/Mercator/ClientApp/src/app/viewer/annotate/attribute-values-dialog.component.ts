import { ChangeDetectionStrategy, Component, effect, input, output, signal, untracked } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { InsertValue } from './annotation.protocol';
import type { AnnotationHost } from './annotation-host';

/**
 * The values of one insert's attributes, all in one form (ATTEDIT, annotation PRD D11): a title block is filled in here. It answers
 * only the values that changed, by tag.
 */
@Component({
  selector: 'app-attribute-values-dialog',
  imports: [BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, BsGridColumnDirective, BsGridComponent, BsGridRowDirective, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, TranslateKeyPipe],
  templateUrl: './attribute-values-dialog.component.html',
  styleUrl: '../quick-select.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AttributeValuesDialogComponent {
  readonly open = input.required<boolean>();
  /** The command's data: the handle of the insert. */
  readonly data = input<{ readonly handle: string } | undefined>(undefined);
  readonly host = input.required<AnnotationHost>();
  readonly submitted = output<Record<string, string>>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly block = signal<string | null>(null);
  protected readonly items = signal<readonly InsertValue[] | null>(null);
  protected readonly typed = signal<Readonly<Record<string, string>>>({});

  constructor() {
    effect(() => {
      const data = this.data();
      if (!this.open() || data === undefined) return;
      untracked(() => {
        this.items.set(null);
        this.typed.set({});
        void this.host()
          .ask({ kind: 'insertValues', handle: data.handle })
          .then((answer) => {
            this.block.set(answer.block);
            this.items.set(answer.values);
          });
      });
    });
  }

  protected valueOf(item: InsertValue): string {
    return this.typed()[item.tag] ?? item.value;
  }

  protected type(tag: string, value: string): void {
    this.typed.update((typed) => ({ ...typed, [tag]: value }));
  }

  protected apply(): void {
    const changed = Object.fromEntries((this.items() ?? []).filter((item) => this.typed()[item.tag] !== undefined && this.typed()[item.tag] !== item.value).map((item) => [item.tag, this.typed()[item.tag]]));
    if (Object.keys(changed).length === 0) this.dismissed.emit();
    else this.submitted.emit(changed);
  }
}
