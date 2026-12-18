import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/** A design without an enclosure (docs/mercator_command_ui_PRD.md D56): its Enclosure tab offers to make the drawing, or to choose one the user has. */
@Component({
  selector: 'app-enclosure-dialog',
  imports: [BsButtonTypeDirective, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, TranslateKeyPipe],
  templateUrl: './enclosure-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EnclosureDialogComponent {
  readonly open = input(false);
  /** The new drawing is being made. */
  readonly busy = input(false);
  /** Why none was made, in the user's language; null when nothing went wrong. */
  readonly failed = input<string | null>(null);
  readonly make = output<void>();
  readonly choose = output<void>();
  readonly dismissed = output<void>();
  protected readonly colors = Color;
}
