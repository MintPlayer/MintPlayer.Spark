import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { SketchView } from '../sketch-view';
import type { SheetViews } from './sheet-views';

/**
 * A paper layout's views as the user works with them (annotation PRD D9, D10; M5): the frame of the selected view with its grips, the frame
 * of the view the user is inside, a thin grey frame for a view whose layer is not plotted, and a small bar of what a hand needs on a
 * phone too: go into the view or out of it, zoom it, turn it, give it a scale, lock it. The pointer work is `SheetViews`'; this only
 * draws, and its bar buttons call it.
 */
@Component({
  selector: 'app-sheet-overlay',
  imports: [BsSelectComponent, BsSelectOption, FormsModule, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './sheet-overlay.component.html',
  styleUrl: './sheet-overlay.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SheetOverlayComponent {
  readonly sketch = input.required<SketchView>();
  readonly views = input.required<SheetViews>();
}
