import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { PageFrames } from './page-frames';

/**
 * The page frames over Model's pane (docs/mercator_image_icon_export_PRD.md D10, M4): an outline and name for every sheet view and image
 * zone, the grips of the selected one, and a small bar to rename or delete a selected zone. The pointer work is `PageFrames`'; this only
 * draws, and its bar calls it.
 */
@Component({
  selector: 'app-frames-overlay',
  imports: [BsFormComponent, BsFormControlDirective, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './frames-overlay.component.html',
  styleUrl: './frames-overlay.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FramesOverlayComponent {
  readonly frames = input.required<PageFrames>();

  protected renamed(id: string, event: Event): void {
    this.frames().rename(id, (event.target as HTMLInputElement).value);
  }
}
