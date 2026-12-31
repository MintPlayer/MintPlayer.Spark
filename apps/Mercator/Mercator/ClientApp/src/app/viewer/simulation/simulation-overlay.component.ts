import { ChangeDetectionStrategy, Component, effect, ElementRef, input, viewChild } from '@angular/core';
import type { SketchView } from '../sketch-view';
import type { SimulationSheets } from './simulation-sheets';

/** The canvas a run is drawn on, over a sheet (docs/mercator_simulation_PRD.md D12). What it shows can be read in the Simulation window too. */
@Component({
  selector: 'app-simulation-overlay',
  template: `<canvas #canvas aria-hidden="true" data-simulation-overlay></canvas>`,
  styles: `
    :host,
    canvas {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SimulationOverlayComponent {
  readonly sketch = input.required<SketchView>();
  readonly sheets = input.required<SimulationSheets>();
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  private readonly shown = effect((onCleanup) => onCleanup(this.sheets().shown(this.sketch(), this.canvas().nativeElement)));
}
