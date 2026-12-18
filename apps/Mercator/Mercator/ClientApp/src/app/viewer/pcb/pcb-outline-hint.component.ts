import { ChangeDetectionStrategy, Component, output } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCardBodyComponent, BsCardComponent } from '@mintplayer/ng-bootstrap/card';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/**
 * What a design's board says while it has no outline (docs/mercator_command_ui_PRD.md D7): the edge is what a board starts with, and its
 * button is one of many. It stands in the middle of an empty board, and at the top once parts stand on it (the `beside` class).
 */
@Component({
  selector: 'app-pcb-outline-hint',
  imports: [BsButtonTypeDirective, BsCardBodyComponent, BsCardComponent, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './pcb-outline-hint.component.html',
  styleUrl: './pcb-outline-hint.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbOutlineHintComponent {
  readonly draw = output<void>();
  readonly fromDrawing = output<void>();
  protected readonly colors = Color;
}
