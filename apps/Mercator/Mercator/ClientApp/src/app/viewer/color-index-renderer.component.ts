import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Color } from '@mintplayer/mercator-cad';
import type { EntityAttributeDefinition } from '@mintplayer/ng-spark/models';
import { ResolveTranslationPipe } from '@mintplayer/ng-spark/pipes';
import type { SparkAttributeEditRenderer } from '@mintplayer/ng-spark/renderers';

/** One AutoCAD Color Index colour as a swatch. */
interface Swatch {
  readonly index: number;
  readonly css: string;
}

const swatchOf = (index: number): Swatch => {
  const color = new Color(index);
  return { index, css: `rgb(${color.r}, ${color.g}, ${color.b})` };
};

/** AutoCAD's own arrangement: the nine standard colours, the 240 of the grid (10 to 249), and the six greys. */
const STANDARD = Array.from({ length: 9 }, (_, i) => swatchOf(i + 1));
const GRID = Array.from({ length: 240 }, (_, i) => swatchOf(i + 10));
const GREYS = Array.from({ length: 6 }, (_, i) => swatchOf(i + 250));

/**
 * The `mercatorColorIndex` renderer (docs/spark_client_objects_PRD.md D14): the 255 AutoCAD Color Index colours, which
 * plot styles (CTB) map. A click is a commit: one change, one undo step.
 */
@Component({
  selector: 'app-color-index-renderer',
  imports: [ResolveTranslationPipe],
  templateUrl: './color-index-renderer.component.html',
  styleUrl: './color-index-renderer.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ColorIndexRendererComponent implements SparkAttributeEditRenderer {
  readonly value = input<unknown>();
  readonly attribute = input<EntityAttributeDefinition>();
  readonly options = input<Record<string, any>>();
  readonly valueChange = input<(value: unknown) => void>(() => {});

  protected readonly standard = STANDARD;
  protected readonly grid = GRID;
  protected readonly greys = GREYS;
  protected readonly chosen = computed(() => {
    const value = Number(this.value());
    return Number.isInteger(value) ? value : null;
  });

  protected choose(index: number): void {
    if (index !== this.chosen()) this.valueChange()(index);
  }
}
