import { ChangeDetectionStrategy, Component, input, model, output, signal } from '@angular/core';
import type { LayerState } from '@mintplayer/mercator-render';
import { BsToggleButtonComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsColorPickerComponent } from '@mintplayer/ng-bootstrap/color-picker';
import { BsOffcanvasComponent, BsOffcanvasHeaderDirective } from '@mintplayer/ng-bootstrap/offcanvas';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/** What a row of the panel changes in a layer's state. */
export type LayerChange = Partial<Pick<LayerState, 'on' | 'frozen' | 'locked' | 'rgb'>>;

/**
 * The layers panel (PRD §5.21): each layer's colour, on/off, freeze and lock, for this session. The viewer applies a
 * change on the GPU, so it shows at once at any drawing size.
 */
@Component({
  selector: 'app-layers-panel',
  imports: [BsOffcanvasComponent, BsOffcanvasHeaderDirective, BsToggleButtonComponent, BsColorPickerComponent, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './layers-panel.component.html',
  styleUrl: './layers-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LayersPanelComponent {
  readonly open = model(false);
  readonly layers = input.required<readonly LayerState[]>();
  readonly changed = output<{ index: number; change: LayerChange }>();

  /** The layer whose colour is being picked. */
  protected readonly picking = signal<number | null>(null);

  protected hex(rgb: readonly number[]): string {
    return `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  }

  protected set(index: number, change: LayerChange): void {
    this.changed.emit({ index, change });
  }

  protected pick(index: number): void {
    this.picking.set(this.picking() === index ? null : index);
  }

  protected colour(index: number, hex: string): void {
    const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex);
    if (match === null) return;
    this.set(index, { rgb: [parseInt(match[1], 16), parseInt(match[2], 16), parseInt(match[3], 16)] });
  }
}
