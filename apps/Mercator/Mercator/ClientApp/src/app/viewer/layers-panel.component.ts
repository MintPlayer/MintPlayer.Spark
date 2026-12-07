import { ChangeDetectionStrategy, Component, input, model, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { LayerState, LayerStateMode } from '@mintplayer/mercator-render';
import { BsColorPickerComponent } from '@mintplayer/ng-bootstrap/color-picker';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsOffcanvasComponent, BsOffcanvasHeaderDirective } from '@mintplayer/ng-bootstrap/offcanvas';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/** What a row of the panel changes in a layer's state. */
export type LayerChange = Partial<Pick<LayerState, 'mode' | 'rgb'>>;

/** Styles PRD D14, D43: the four states of the dropdown (the `MercatorLayerMode` lookup's keys), with their texts. */
export const LAYER_MODES: readonly { mode: LayerStateMode; key: string }[] = [
  { mode: 'edit', key: 'app.layerModeEdit' },
  { mode: 'snap', key: 'app.layerModeSnap' },
  { mode: 'frozen', key: 'app.layerModeFrozen' },
  { mode: 'hidden', key: 'app.layerModeHidden' },
];

/**
 * The layers panel (PRD §5.21, styles PRD D14, D43): each layer's colour, for this session, and its state, one of Edit,
 * Snap, Frozen and Hidden. The state is saved with the drawing by the viewer (a tab that only views keeps it for its
 * session). The viewer applies a change on the GPU, so it shows at once at any drawing size.
 */
@Component({
  selector: 'app-layers-panel',
  imports: [BsOffcanvasComponent, BsOffcanvasHeaderDirective, BsColorPickerComponent, BsFormComponent, BsSelectComponent, BsSelectOption, FormsModule, TranslateKeyPipe],
  templateUrl: './layers-panel.component.html',
  styleUrl: './layers-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LayersPanelComponent {
  readonly open = model(false);
  readonly layers = input.required<readonly LayerState[]>();
  readonly changed = output<{ index: number; change: LayerChange }>();

  protected readonly modes = LAYER_MODES;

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
