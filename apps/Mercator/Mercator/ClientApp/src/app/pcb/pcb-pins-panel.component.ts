import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { SparkDetailContext } from '@mintplayer/ng-spark/panels';
import { PcbComponentPinsComponent } from './pcb-component-pins.component';

/**
 * "Pins and pads" on a PCB component's page (docs/mercator_pcb_PRD.md §5.4 L7), registered as a detail panel for every page and drawn
 * only on a component's. The panel itself is deferred: it and the PCB library load when a component is opened, not with the app.
 */
@Component({
  selector: 'app-pcb-pins-panel',
  imports: [PcbComponentPinsComponent],
  template: `
    @if (isComponent()) {
      @defer (on immediate) {
        <app-pcb-component-pins [context]="context()" />
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbPinsPanelComponent {
  readonly context = input.required<SparkDetailContext>();

  protected readonly isComponent = computed(() => this.context().entityType.name === 'PcbComponent');
}
