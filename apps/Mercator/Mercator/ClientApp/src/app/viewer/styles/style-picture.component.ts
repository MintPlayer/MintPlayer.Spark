import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, input, signal } from '@angular/core';
import { picturePaths, type PictureBox, type StylePicture } from '@mintplayer/mercator-snap';

// One observer for every picture: a library can hold hundreds of symbols, and a picture is drawn once it has been in view
// (docs/mercator_library_update_PRD.md D18). Without IntersectionObserver (jsdom) a picture is drawn at once.
const callbacks = new WeakMap<Element, () => void>();
let shared: IntersectionObserver | null = null;

function whenSeen(element: Element, seen: () => void, destroyRef: DestroyRef): void {
  if (typeof IntersectionObserver === 'undefined') {
    seen();
    return;
  }
  shared ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      shared?.unobserve(entry.target);
      callbacks.get(entry.target)?.();
      callbacks.delete(entry.target);
    }
  });
  callbacks.set(element, seen);
  shared.observe(element);
  destroyRef.onDestroy(() => {
    callbacks.delete(element);
    shared?.unobserve(element);
  });
}

const css = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

/**
 * The picture of a symbol, a line style or a pattern, with its insertion point (D18). It takes the text colour and draws
 * only while in view; `box` makes two pictures show at one scale.
 */
@Component({
  selector: 'app-style-picture',
  templateUrl: './style-picture.component.html',
  styleUrl: './style-picture.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.role]': 'label() === "" ? null : "img"',
    '[attr.aria-label]': 'label() === "" ? null : label()',
    '[attr.aria-hidden]': 'label() === "" ? "true" : null',
  },
})
export class StylePictureComponent {
  readonly picture = input.required<StylePicture | null>();
  readonly box = input<PictureBox | null>(null);
  readonly label = input('');

  private readonly seen = signal(false);

  protected readonly drawn = computed(() => {
    const picture = this.picture();
    if (!this.seen() || picture === null) return null;
    const result = picturePaths(picture, this.box());
    if (result === null) return null;
    const arm = result.markSize;
    return {
      viewBox: result.viewBox,
      paths: result.paths.map((path) => ({ d: path.d, filled: path.filled, color: path.color === null ? null : css(path.color) })),
      marks: result.marks.map(([x, y]) => `M${x - arm} ${y}H${x + arm}M${x} ${y - arm}V${y + arm}`).join(''),
    };
  });

  constructor() {
    whenSeen(inject<ElementRef<Element>>(ElementRef).nativeElement, () => this.seen.set(true), inject(DestroyRef));
  }
}
