import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCardBodyComponent, BsCardComponent } from '@mintplayer/ng-bootstrap/card';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/**
 * What a design's board says while it has no outline (docs/mercator_command_ui_PRD.md D7): the edge is what a board starts with, and its
 * button is one of many. It stands in the middle of an empty board, and at the top once something stands on it (the `beside` class). When shapes
 * are drawn that do not close, it says so and shows where (D37). An outline beside the edge is offered to become a board of its own
 * (docs/mercator_multi_board_PRD.md F1).
 */
@Component({
  selector: 'app-pcb-outline-hint',
  imports: [BsButtonTypeDirective, BsCardBodyComponent, BsCardComponent, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './pcb-outline-hint.component.html',
  styleUrl: './pcb-outline-hint.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbOutlineHintComponent {
  /** How many ends of the outline meet nothing. */
  readonly looseEnds = input(0);
  readonly showEnd = output<void>();
  /** An outline lies beside the board's edge. */
  readonly second = input(false);
  readonly split = output<void>();
  readonly draw = output<void>();
  readonly fromDrawing = output<void>();
  /** The design has an enclosure (D56): the edge is offered from it, and OUTLINE itself still takes one from any drawing. */
  readonly enclosure = input(false);
  readonly fromEnclosure = output<void>();
  protected readonly colors = Color;
}
