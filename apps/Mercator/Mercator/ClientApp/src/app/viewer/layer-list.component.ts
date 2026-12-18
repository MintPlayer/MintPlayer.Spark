import { ChangeDetectionStrategy, Component, computed, input, model, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { LayerState, LayerStateMode } from '@mintplayer/mercator-render';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsColorPickerComponent } from '@mintplayer/ng-bootstrap/color-picker';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { layerGroups, type LayerSpace } from './pcb/pcb-layers';

/** What a row of the list changes in a layer's state. */
export type LayerChange = Partial<Pick<LayerState, 'mode' | 'rgb'>>;

/** Styles PRD D14, D43: the four states of the dropdown (the `MercatorLayerMode` lookup's keys), with their texts. */
export const LAYER_MODES: readonly { mode: LayerStateMode; key: string }[] = [
  { mode: 'edit', key: 'app.layerModeEdit' },
  { mode: 'snap', key: 'app.layerModeSnap' },
  { mode: 'frozen', key: 'app.layerModeFrozen' },
  { mode: 'hidden', key: 'app.layerModeHidden' },
];

/**
 * The drawing's layers (PRD §5.21, styles PRD D14, D43): each layer's colour, for this session, and its state, one of
 * Edit, Snap, Frozen and Hidden. The state is saved with the drawing by the viewer (a tab that only views keeps it for
 * its session). The viewer applies a change on the GPU, so it shows at once at any drawing size. Shown in the Layers
 * side panel, and in an ordinary drawing's Layers window (D54), where it fills the window and scrolls inside it.
 *
 * A click on a layer's name makes it the one new shapes go on (docs/mercator_command_ui_PRD.md D32). In a PCB design the layers have plain names and
 * stand in groups, in the order of use (D33).
 */
@Component({
  selector: 'app-layer-list',
  imports: [BsCheckboxComponent, BsColorPickerComponent, BsFormComponent, BsSelectComponent, BsSelectOption, FormsModule, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './layer-list.component.html',
  styleUrl: './layer-list.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LayerListComponent {
  readonly layers = input.required<readonly LayerState[]>();
  readonly space = input<LayerSpace>('drawing');
  /** The layer new shapes go on, or the running tool's. */
  readonly current = input<string | null>(null);
  /** On a board: the other layers are dimmed. */
  readonly dim = model(false);
  readonly chosen = output<string>();
  readonly changed = output<{ index: number; change: LayerChange }>();

  protected readonly groups = computed(() => layerGroups(this.layers(), this.space()));
  /** The folded groups the user opened, by their heading's key. */
  protected readonly unfolded = signal<ReadonlySet<string>>(new Set());

  protected toggle(key: string): void {
    this.unfolded.update((open) => {
      const next = new Set(open);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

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
