import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { PartPreview, PreviewItem } from '@mintplayer/mercator-pcb';

/**
 * A symbol or footprint drawn as SVG (docs/mercator_pcb_PRD.md §5.4 L7), from the PCB library's `symbolPreview` or `footprintPreview`.
 * The items whose key is in `marked` (a pin's or a pad's number) are drawn marked, so a row of the pin-to-pad table shows where it is.
 */
@Component({
  selector: 'app-part-preview',
  templateUrl: './part-preview.component.html',
  styleUrl: './part-preview.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.icon]': 'icon()' },
})
export class PartPreviewComponent {
  readonly preview = input<PartPreview | null>(null);
  /** The pin or pad numbers to mark. */
  readonly marked = input<readonly string[]>([]);
  /** A small picture in one colour, its lines as thick whatever its size: an icon. */
  readonly icon = input(false);
  /** What the picture shows, for a screen reader. */
  readonly label = input('');

  protected readonly viewBox = computed(() => {
    const box = this.preview()?.viewBox;
    return box === undefined ? '0 0 10 10' : `${box.x} ${box.y} ${box.width} ${box.height}`;
  });
  protected readonly items = computed(() => this.preview()?.items ?? []);

  /** The item's class: its layer, filled or stroked, and marked. */
  protected classOf(item: PreviewItem): string {
    const filled = item.kind === 'text' ? '' : item.filled ? ' filled' : ' stroked';
    const marked = item.key !== undefined && this.marked().includes(item.key) ? ' marked' : '';
    return `layer-${item.layer}${filled}${marked}`;
  }
}
