import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { SparkAttributeColumnRenderer, SparkAttributeDetailRenderer } from '@mintplayer/ng-spark/renderers';

/**
 * A code's colour: a swatch, with its value beside it on a page. In a list, whose columns need the room, the value is the
 * swatch's title. Nothing for the layer's colour.
 */
@Component({
  selector: 'app-color-text',
  template: `
    @if (color(); as color) {
      <span class="swatch" role="img" [title]="color" [attr.aria-label]="color" [style.background-color]="color" data-color></span>
      @if (!column()) {
        <span>{{ color }}</span>
      }
    }
  `,
  styleUrl: './color-text.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ColorTextComponent implements SparkAttributeColumnRenderer, SparkAttributeDetailRenderer {
  readonly value = input<unknown>();
  /** Set in a list only. */
  readonly column = input<any>();

  protected readonly color = computed(() => {
    const value = this.value();
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : null;
  });
}
