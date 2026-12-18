import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCardBodyComponent, BsCardComponent } from '@mintplayer/ng-bootstrap/card';

/** A command's question over the drawing: what it says, how far it is, and its answers. */
export interface CommandReview {
  readonly text: string;
  readonly options: readonly { readonly alias: string; readonly label: string; readonly key: string }[];
  /** The key of the answer Enter gives. */
  readonly primary: string | null;
}

/**
 * The result of a command that is kept or discarded, with a button per answer (docs/mercator_command_ui_PRD.md D45: "Nothing changes before
 * that"), or a command at work that can be stopped. The same answers stand on the command line, which keeps hidden meanwhile.
 */
@Component({
  selector: 'app-command-review',
  imports: [BsButtonTypeDirective, BsCardBodyComponent, BsCardComponent],
  templateUrl: './command-review.component.html',
  styleUrl: './command-review.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Enter on a button presses that button; elsewhere it is the command's own answer.
  host: { role: 'status', 'data-own-keys': 'Enter Space' },
})
export class CommandReviewComponent {
  readonly review = input.required<CommandReview>();
  /** The command's last message, such as the pass the router is in. */
  readonly note = input<string | null>(null);
  /** The answer's alias, as the command line takes it. */
  readonly answered = output<string>();
  protected readonly colors = Color;
}
