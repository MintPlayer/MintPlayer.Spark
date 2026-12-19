import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  BOARD_THICKNESSES,
  COPPER_PRESETS,
  COPPER_WEIGHTS,
  copperFor,
  copperLayerNames,
  SURFACE_FINISHES,
  type BoardSetup,
  type BoardStack,
} from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { PcbCopperSelectComponent } from './pcb-copper-select.component';

/**
 * BOARDSETUP's form (docs/mercator_pcb_PRD.md §5.6 B1, D9): the copper preset (1, 2, 4 or 6 layers, one of them on either side), the board's thickness, each copper
 * layer's weight and the surface finish. A layer the preset drops that still holds something stays, and the form says so before it is
 * applied. It opens with the stack as it is, which the page asks the worker for.
 */
@Component({
  selector: 'app-pcb-board-setup-dialog',
  imports: [
    BsButtonTypeDirective,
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
    PcbCopperSelectComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-board-setup-dialog.component.html',
  styleUrl: '../quick-select.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbBoardSetupDialogComponent {
  readonly open = input.required<boolean>();
  /** The stack as it is; null while the worker reads it. */
  readonly stack = input<BoardStack | null>(null);
  readonly submitted = output<BoardSetup>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly weightsOffered = COPPER_WEIGHTS;
  protected readonly thicknesses = BOARD_THICKNESSES;
  protected readonly finishes = SURFACE_FINISHES;

  protected readonly copper = signal(2);
  /** One layer: on the bottom, which the worker proposes for leaded parts on the top (docs/mercator_pcb_quality_PRD.md Q-D21). */
  protected readonly copperBottom = signal(true);
  protected readonly thickness = signal(1.6);
  protected readonly finish = signal(SURFACE_FINISHES[0]);
  protected readonly weights = signal<ReadonlyMap<string, number>>(new Map());

  /** The preset's layers, top to bottom, each with its weight: what the stack had, else 1 oz outside and 0.5 oz inside. */
  protected readonly layers = computed(() => {
    const names = copperLayerNames(this.copper(), this.copperBottom());
    return names.map((name, at) => ({ name, ounces: this.weights().get(name) ?? (at === 0 || at === names.length - 1 ? 1 : 0.5) }));
  });

  /** The layers the preset drops that hold something, and so stay. */
  protected readonly kept = computed(() => {
    const stack = this.stack();
    return stack === null ? [] : copperFor(stack.layers, stack.copperBottom, { copper: this.copper(), copperBottom: this.copperBottom() }).kept;
  });

  private readonly reset = effect(() => {
    const stack = this.stack();
    if (stack === null) return;
    untracked(() => {
      this.copper.set(COPPER_PRESETS.includes(stack.layers.length) ? stack.layers.length : COPPER_PRESETS.find((count) => count >= stack.layers.length) ?? 6);
      this.copperBottom.set(stack.copperBottom);
      this.thickness.set(stack.thickness);
      this.finish.set(SURFACE_FINISHES.includes(stack.finish) ? stack.finish : SURFACE_FINISHES[0]);
      this.weights.set(new Map(stack.layers.map((layer) => [layer.name, layer.ounces])));
    });
  });

  /** The thicknesses offered, with the board's own when it is another. */
  protected readonly thicknessChoices = computed(() => (this.thicknesses.includes(this.thickness()) ? this.thicknesses : [...this.thicknesses, this.thickness()].sort((a, b) => a - b)));

  /** A finish's translation key: `app.pcbFinishEnig` for `enig`. */
  protected finishName(key: string): string {
    return `app.pcbFinish${key.charAt(0).toUpperCase()}${key.slice(1)}`;
  }

  protected setWeight(name: string, ounces: number): void {
    this.weights.update((weights) => new Map([...weights, [name, ounces]]));
  }

  protected apply(): void {
    this.submitted.emit({
      copper: this.copper(),
      copperBottom: this.copper() === 1 && this.copperBottom(),
      thickness: this.thickness(),
      finish: this.finish(),
      weights: this.layers().map(({ name, ounces }) => ({ name, ounces })),
    });
  }
}
