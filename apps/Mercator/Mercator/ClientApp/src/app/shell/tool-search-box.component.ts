import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { ToolFinderService } from '../viewer/tool-finder.service';

/**
 * "Search tools" in the page's header, while a drawing is open (docs/mercator_command_ui_PRD.md D15). It looks like the field it opens. On a
 * narrow page it is a magnifier alone, which is a finger's only way to the search.
 */
@Component({
  selector: 'app-tool-search-box',
  imports: [SparkIconComponent, TranslateKeyPipe],
  template: `
    @if (finder.offer(); as offer) {
      <button type="button" class="box" [title]="'app.viewerPaletteTitle' | t" [attr.aria-label]="'app.paletteSearch' | t" aria-haspopup="dialog" (click)="offer.open()" data-tool-search>
        <spark-icon name="search" />
        <span class="text">{{ 'app.paletteSearch' | t }}</span>
        @if (offer.key(); as key) {
          <kbd class="key">{{ key }}</kbd>
        }
      </button>
    }
  `,
  styleUrl: './tool-search-box.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ToolSearchBoxComponent {
  protected readonly finder = inject(ToolFinderService);
}
