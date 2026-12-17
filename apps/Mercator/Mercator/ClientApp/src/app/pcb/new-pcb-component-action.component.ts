import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import type { SparkQueryListContext } from '@mintplayer/ng-spark/panels';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { NewPcbComponentDialogComponent } from './new-pcb-component-dialog.component';

/**
 * "New component…" on the components list (docs/mercator_pcb_PRD.md §5.4 L7, D17), registered as a query-page action and drawn only on
 * a list of PCB components, for a user who may make one. The dialog is deferred: it and the PCB library load when it is opened.
 */
@Component({
  selector: 'app-new-pcb-component-action',
  imports: [BsButtonTypeDirective, NewPcbComponentDialogComponent, TranslateKeyPipe],
  template: `
    @if (visible()) {
      <button type="button" [color]="colors.primary" [title]="'app.pcbNewTitle' | t" (click)="open.set(true)" data-pcb-new-open>{{ 'app.pcbNewOpen' | t }}</button>
      @if (open()) {
        @defer (on immediate) {
          <app-new-pcb-component-dialog (closed)="open.set(false)" />
        }
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewPcbComponentActionComponent {
  readonly context = input.required<SparkQueryListContext>();

  protected readonly colors = Color;
  protected readonly open = signal(false);
  protected readonly visible = computed(() => this.context().entityType?.name === 'PcbComponent' && this.context().permissions?.canCreate === true);
}
