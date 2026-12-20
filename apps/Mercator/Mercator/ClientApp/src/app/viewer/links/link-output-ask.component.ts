import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { linkTitle, type OutputAsk } from './document-links';
import { linkState } from './links-panel.component';

/**
 * The question before an output (docs/mercator_pcb_PRD.md §5.8 J7): printing, exporting or making the fab's files of a drawing whose
 * links have conflicts, wait for updates, or lost their source asks first, so a panel is never cut from an old board by accident.
 */
@Component({
  selector: 'app-link-output-ask',
  imports: [BsButtonTypeDirective, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, TranslateKeyPipe],
  templateUrl: './link-output-ask.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LinkOutputAskComponent {
  readonly ask = input<OutputAsk | null>(null);
  readonly answered = output<boolean>();
  /** The user wants to see the links first: the question is answered no and the Links window shows. */
  readonly showLinks = output<void>();

  protected readonly colors = Color;
  protected readonly state = linkState;
  protected readonly title = linkTitle;
}
