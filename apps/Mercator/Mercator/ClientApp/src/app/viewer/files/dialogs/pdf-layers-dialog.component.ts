import { ChangeDetectionStrategy, Component, effect, input, model, output, signal, untracked } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { PdfLayersAnswer } from '../file-dialogs';

/**
 * The `pdfLayers` dialog (annotation PRD D26, M9): the layers of an underlay's PDF, each on or off. Answers the names that are off (none
 * switches them all on), or null when the user gave up. A layer that is off draws nothing and gives no lines to snap to.
 */
@Component({
  selector: 'app-pdf-layers-dialog',
  imports: [BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, TranslateKeyPipe],
  templateUrl: './pdf-layers-dialog.component.html',
  styleUrl: './pdf-layers-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PdfLayersDialogComponent {
  readonly open = model(false);
  /** The names of the PDF's layers. */
  readonly layers = input.required<readonly string[]>();
  /** The names that are off now. */
  readonly off = input<readonly string[]>([]);
  readonly answered = output<PdfLayersAnswer | null>();

  protected readonly colors = Color;
  protected readonly chosen = signal<ReadonlySet<string>>(new Set());

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => this.chosen.set(new Set(this.off())));
    });
  }

  protected toggle(name: string, shown: boolean): void {
    const next = new Set(this.chosen());
    if (shown) next.delete(name);
    else next.add(name);
    this.chosen.set(next);
  }

  protected all(shown: boolean): void {
    this.chosen.set(shown ? new Set() : new Set(this.layers()));
  }

  protected finish(apply: boolean): void {
    if (!this.open()) return;
    this.open.set(false);
    this.answered.emit(apply ? this.layers().filter((name) => this.chosen().has(name)) : null);
  }
}
