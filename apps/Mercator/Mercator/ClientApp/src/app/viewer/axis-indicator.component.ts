import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { Ucs } from '@mintplayer/mercator-core';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/**
 * The axis indicator (styles PRD D10, D38): a white 3rem square at the toolbar's end with the active system's X (red) and Y
 * (green) arrows, turned as they stand on screen. Its tooltip names the system. It is not a button in look, but pressing it
 * toggles the axes drawn on the drawing, and it looks pressed while they show.
 */
@Component({
  selector: 'app-axis-indicator',
  imports: [TranslateKeyPipe],
  templateUrl: './axis-indicator.component.html',
  styleUrl: './axis-indicator.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AxisIndicatorComponent {
  readonly ucs = input.required<Ucs>();
  /** The arrows' CSS rotations in degrees, from `arrowRotations`. */
  readonly rotations = input<{ x: number; y: number }>({ x: 0, y: 0 });
  /** Whether the axes show on the drawing: the square looks pressed. */
  readonly pressed = input(false);
  readonly toggled = output<void>();

  /** The tooltip: the system's name, or World. */
  protected readonly name = computed(() => this.ucs().name);
}
