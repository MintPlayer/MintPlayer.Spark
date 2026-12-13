import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import type { SparkAttributeColumnRenderer, SparkAttributeDetailRenderer } from '@mintplayer/ng-spark/renderers';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';

/**
 * A code's symbol or line style in a list or on a page: the item, with its style drawing as the cell's title. A linetype of
 * the program reads as it does in the pickers, with its record's name as the title.
 */
@Component({
  selector: 'app-style-item-text',
  template: `<span [title]="parts().group" data-style-item>{{ parts().name }}</span>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StyleItemTextComponent implements SparkAttributeColumnRenderer, SparkAttributeDetailRenderer {
  readonly value = input<unknown>();

  private readonly lang = inject(SparkLanguageService);
  private readonly key = computed(() => {
    const value = this.value();
    return typeof value === 'string' ? value : '';
  });
  /** The translation key of the program's linetype `key` names, once it is known. */
  private readonly label = signal<string | null>(null);

  /** `group$name`, or a linetype of the program, which has no group. */
  protected readonly parts = computed(() => {
    const key = this.key();
    const at = key.indexOf('$');
    if (at !== -1) return { group: key.slice(0, at), name: key.slice(at + 1) };
    const label = this.label();
    return label === null ? { group: '', name: key } : { group: key, name: this.lang.t(label) };
  });

  constructor() {
    effect(() => {
      const key = this.key();
      this.label.set(null);
      if (key !== '' && !key.includes('$')) void this.find(key);
    });
  }

  // Loaded here and not with the app: the linetypes come with the renderer of drawings.
  private async find(name: string): Promise<void> {
    const { BUILT_IN_LINETYPES } = await import('@mintplayer/mercator-render');
    const label = BUILT_IN_LINETYPES.find((linetype) => linetype.name.toUpperCase() === name.toUpperCase())?.labelKey ?? null;
    if (this.key() === name) this.label.set(label);
  }
}
