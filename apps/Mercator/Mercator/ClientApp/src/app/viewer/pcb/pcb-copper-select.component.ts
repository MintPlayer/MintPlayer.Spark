import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { COPPER_PRESETS } from '@mintplayer/mercator-snap';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/** How many layers of copper a board has, and for one layer on which side (docs/mercator_pcb_quality_PRD.md Q-D21): the forms that make or change a board. */
@Component({
  selector: 'app-pcb-copper-select',
  imports: [BsSelectComponent, BsSelectOption, FormsModule, TranslateKeyPipe],
  template: `
    <div class="copper">
      <bs-select [id]="selectId()" [title]="'app.pcbBoardSetupCopperTitle' | t" [ngModel]="copper()" (ngModelChange)="copper.set($event)" data-pcb-copper-count>
        @for (count of presets; track count) {
          <option [ngValue]="count">{{ count }} {{ (count === 1 ? 'app.pcbBoardSetupLayer' : 'app.pcbBoardSetupLayers') | t }}</option>
        }
      </bs-select>
      @if (copper() === 1) {
        <bs-select [title]="'app.pcbCopperSideTitle' | t" [attr.aria-label]="'app.pcbCopperSideTitle' | t" [ngModel]="bottom()" (ngModelChange)="bottom.set($event)" data-pcb-copper-side>
          <option [ngValue]="true">{{ 'app.pcbCopperBottom' | t }}</option>
          <option [ngValue]="false">{{ 'app.pcbCopperTop' | t }}</option>
        </bs-select>
      }
    </div>
  `,
  styles: `
    .copper {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbCopperSelectComponent {
  readonly copper = model.required<number>();
  /** One layer: its copper is on the bottom. */
  readonly bottom = model.required<boolean>();
  readonly selectId = input<string>('');

  protected readonly presets = COPPER_PRESETS;
}
