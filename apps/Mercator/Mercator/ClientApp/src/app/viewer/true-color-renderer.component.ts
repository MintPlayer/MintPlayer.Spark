import { ChangeDetectionStrategy, Component, effect, input, signal } from '@angular/core';
import { BsColorPickerComponent } from '@mintplayer/ng-bootstrap/color-picker';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { EntityAttributeDefinition } from '@mintplayer/ng-spark/models';
import type { SparkAttributeEditRenderer } from '@mintplayer/ng-spark/renderers';

/**
 * The `mercatorTrueColor` renderer (docs/spark_client_objects_PRD.md D14): a true colour, #rrggbb. The picker reports
 * every step of a drag, so the colour is committed once, when the interaction ends (the pointer let go, a slider's
 * change, a key let go): one change, one undo step.
 */
@Component({
  selector: 'app-true-color-renderer',
  imports: [BsColorPickerComponent, TranslateKeyPipe],
  templateUrl: './true-color-renderer.component.html',
  styleUrl: './true-color-renderer.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TrueColorRendererComponent implements SparkAttributeEditRenderer {
  readonly value = input<unknown>();
  readonly attribute = input<EntityAttributeDefinition>();
  readonly options = input<Record<string, any>>();
  readonly valueChange = input<(value: unknown) => void>(() => {});

  /** What the picker shows: the value, or what the user is dragging to. */
  protected readonly shown = signal('#ffffff');
  /** The colour last committed (or loaded): an interaction that ends on it commits nothing. */
  private committed = '#ffffff';

  constructor() {
    effect(() => {
      const value = this.value();
      const hex = typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : '#ffffff';
      this.committed = hex;
      this.shown.set(hex);
    });
  }

  protected track(hex: string): void {
    this.shown.set(hex.toLowerCase());
  }

  /** The interaction ended: the colour it ended on is committed, once. */
  protected settle(): void {
    const hex = this.shown();
    if (!/^#[0-9a-f]{6}$/.test(hex) || hex === this.committed) return;
    this.committed = hex;
    this.valueChange()(hex);
  }
}
