import { afterRenderEffect, Directive, ElementRef, inject } from '@angular/core';
import { BsRangeComponent } from '@mintplayer/ng-bootstrap/range';

/**
 * Puts the thumb of a slider where its value is. `bs-range` (ng-bootstrap 22.44) gives its input the value before the bounds, so the browser first cuts
 * it to 0 to 100: a track that is panned to the left had its thumb in the middle. It can go when the component does it itself.
 */
@Directive({ selector: 'bs-range' })
export class RangeValueDirective {
  constructor() {
    const range = inject(BsRangeComponent, { self: true });
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterRenderEffect(() => {
      // Read, so that it follows them.
      const [value] = [range.value(), range.min(), range.max(), range.step()];
      const input = host.querySelector('input');
      if (input !== null && value !== null && Number(input.value) !== value) input.value = String(value);
    });
  }
}
