import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { AutorouteForm, AutorouteSettings } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/** What AUTOROUTE can go for. */
export const AUTOROUTE_AIMS = [
  { value: 'balanced', key: 'app.pcbAutorouteBalanced' },
  { value: 'vias', key: 'app.pcbAutorouteVias' },
  { value: 'length', key: 'app.pcbAutorouteLength' },
] as const;

/** AUTOROUTE's settings (docs/mercator_pcb_quality_PRD.md Q-D31): what it goes for, and the copper layers it may lay tracks on. */
@Component({
  selector: 'app-pcb-autoroute-dialog',
  imports: [
    BsButtonTypeDirective,
    BsCheckboxComponent,
    BsFormComponent,
    BsGridColumnDirective,
    BsGridComponent,
    BsGridRowDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-autoroute-dialog.component.html',
  styleUrl: '../quick-select.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbAutorouteDialogComponent {
  readonly open = input.required<boolean>();
  readonly form = input<AutorouteForm | null>(null);
  readonly submitted = output<AutorouteSettings>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly aims = AUTOROUTE_AIMS;

  protected readonly aim = signal<AutorouteSettings['aim']>('balanced');
  protected readonly layers = signal(0);

  protected readonly copper = computed(() => {
    const form = this.form();
    const layers = this.layers();
    return form === null ? [] : Array.from({ length: form.copperCount }, (_, layer) => ({ bit: 1 << layer, on: (layers & (1 << layer)) !== 0, name: form.layerNames[layer] ?? String(layer + 1) }));
  });

  private readonly reset = effect(() => {
    const form = this.form();
    if (!this.open() || form === null) return;
    untracked(() => {
      this.aim.set(form.settings.aim);
      this.layers.set(form.settings.layers);
    });
  });

  protected toggle(bit: number, on: boolean): void {
    this.layers.update((layers) => (on ? layers | bit : layers & ~bit));
  }

  protected apply(): void {
    if (this.layers() !== 0) this.submitted.emit({ aim: this.aim(), layers: this.layers() });
  }
}
