import { ChangeDetectionStrategy, Component, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { FootprintAnswer } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { PcbFootprintFacts } from '../annotate/annotation.protocol';

/** CHOOSEFOOTPRINT's form (docs/mercator_multi_board_PRD.md D42): another footprint of their component for the selected parts, such as a prototype's through-hole ones. */
@Component({
  selector: 'app-pcb-footprint-dialog',
  imports: [BsButtonTypeDirective, BsFormComponent, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, BsSelectComponent, BsSelectOption, FormsModule, TranslateKeyPipe],
  templateUrl: './pcb-footprint-dialog.component.html',
  styleUrl: './pcb-boards-dialogs.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbFootprintDialogComponent {
  readonly open = input.required<boolean>();
  readonly facts = input<PcbFootprintFacts | null>(null);
  /** The implementation it is for; null when the design has only one. */
  readonly implementation = input<string | null>(null);
  readonly submitted = output<FootprintAnswer>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly footprint = signal('');

  private readonly reset = effect(() => {
    const facts = this.facts();
    if (facts !== null) untracked(() => this.footprint.set(facts.chosen === '' ? facts.footprints[0] : facts.chosen));
  });

  protected names(): string {
    return this.facts()?.of.map(({ designator }) => designator).join(', ') ?? '';
  }

  protected apply(): void {
    const facts = this.facts();
    if (facts !== null) this.submitted.emit({ parts: facts.of.map(({ part }) => part), footprint: this.footprint() });
  }
}
