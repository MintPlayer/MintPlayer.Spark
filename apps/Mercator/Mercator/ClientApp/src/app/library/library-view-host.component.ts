import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { SparkQueryViewContext } from '@mintplayer/ng-spark/panels';
import { LibraryViewComponent } from './library-view.component';

/**
 * What `withQueryViews` registers for My drawings: the view itself is deferred, so the file manager and its dialogs load
 * only on that page. Registered directly, they were in the first bundle of every page, the editor's included: 1.56 MB
 * instead of 1.42 MB, 333 kB transferred instead of 306 (2026-12-10). Deferred, they are a chunk of 113 kB (29 kB).
 */
@Component({
  selector: 'app-library-view-host',
  imports: [LibraryViewComponent],
  template: `
    @defer (on immediate) {
      <app-library-view [context]="context()" />
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LibraryViewHostComponent {
  readonly context = input.required<SparkQueryViewContext>();
}
