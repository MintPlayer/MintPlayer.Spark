import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import type { LayerState } from '@mintplayer/mercator-render';
import { BsOffcanvasComponent, BsOffcanvasHeaderDirective } from '@mintplayer/ng-bootstrap/offcanvas';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { LayerListComponent, type LayerChange } from './layer-list.component';
import type { LayerSpace } from './pcb/pcb-layers';

export { LAYER_MODES, type LayerChange } from './layer-list.component';

/**
 * The layers panel (PRD §5.21): the drawing's layers (`app-layer-list`) in a side panel. A style drawing's Layers command
 * opens it; an ordinary drawing's opens its Layers window instead (styles PRD D54), and a viewer without the editor (the
 * lab's) keeps it too.
 */
@Component({
  selector: 'app-layers-panel',
  imports: [BsOffcanvasComponent, BsOffcanvasHeaderDirective, LayerListComponent, TranslateKeyPipe],
  templateUrl: './layers-panel.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LayersPanelComponent {
  readonly open = model(false);
  readonly layers = input.required<readonly LayerState[]>();
  readonly space = input<LayerSpace>('drawing');
  readonly current = input<string | null>(null);
  readonly dim = model(false);
  readonly chosen = output<string>();
  readonly changed = output<{ index: number; change: LayerChange }>();
}
