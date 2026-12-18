import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/** The question before a drawing is left whose last edits could not be saved (docs/mercator_command_ui_PRD.md D65). */
@Component({
  selector: 'app-leave-ask',
  imports: [BsButtonTypeDirective, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, TranslateKeyPipe],
  templateUrl: './leave-ask.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LeaveAskComponent {
  readonly open = input(false);
  /** The drawing's name. */
  readonly name = input('');
  /** True to leave, and lose the edits. */
  readonly answered = output<boolean>();
  protected readonly colors = Color;
}
