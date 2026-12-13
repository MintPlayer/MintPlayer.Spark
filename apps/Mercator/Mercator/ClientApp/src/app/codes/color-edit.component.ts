import { ChangeDetectionStrategy, Component, effect, input, signal } from '@angular/core';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { SparkAttributeEditRenderer } from '@mintplayer/ng-spark/renderers';
import { TrueColorRendererComponent } from '../viewer/true-color-renderer.component';

/**
 * A code's colour in its dialog: the layer's, or one of its own, chosen with the editor's colour picker. The picker is
 * loaded when it first shows: it is not in the app's first bundle.
 */
@Component({
  selector: 'app-color-edit',
  imports: [BsCheckboxComponent, TranslateKeyPipe, TrueColorRendererComponent],
  templateUrl: './color-edit.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ColorEditComponent implements SparkAttributeEditRenderer {
  readonly value = input<unknown>();
  readonly valueChange = input<(value: unknown) => void>(() => {});

  protected readonly color = signal<string | null>(null);
  /** The colour to come back to when the box is ticked again. */
  private last = '#000000';

  protected readonly choose = (value: unknown): void => this.set(value as string);

  constructor() {
    effect(() => {
      const value = this.value();
      this.color.set(typeof value === 'string' && value !== '' ? value : null);
    });
  }

  protected own(own: boolean): void {
    this.set(own ? this.last : null);
  }

  private set(color: string | null): void {
    this.last = color ?? this.color() ?? this.last;
    this.color.set(color);
    this.valueChange()(color);
  }
}
