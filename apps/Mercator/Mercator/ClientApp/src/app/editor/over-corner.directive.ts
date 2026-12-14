import { Directive, effect, ElementRef, inject, input } from '@angular/core';

/**
 * Places its host over the top left corner of another element, which it isn't inside, and keeps it there as either changes
 * size. The host knows that element's width as `--under-width`. The element knows how much of its top the host covers as
 * `--covered-top`, so that what stands there can make room. The host's margin is its distance to the corner.
 */
@Directive({ selector: '[appOverCorner]' })
export class OverCornerDirective {
  readonly appOverCorner = input.required<HTMLElement | null>();

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    effect((onCleanup) => {
      const under = this.appOverCorner();
      if (under === null) return;
      const place = () => {
        const from = host.offsetParent?.getBoundingClientRect() ?? { left: 0, top: 0 };
        const corner = under.getBoundingClientRect();
        host.style.left = `${corner.left - from.left}px`;
        host.style.top = `${corner.top - from.top}px`;
        host.style.setProperty('--under-width', `${corner.width}px`);
        const covered = host.offsetHeight === 0 ? 0 : host.getBoundingClientRect().bottom - corner.top;
        under.style.setProperty('--covered-top', `${covered}px`);
      };
      place();
      const sizes = new ResizeObserver(place);
      sizes.observe(under);
      sizes.observe(host);
      onCleanup(() => {
        sizes.disconnect();
        under.style.removeProperty('--covered-top');
      });
    });
  }
}
