import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BsBadgeComponent } from '@mintplayer/ng-bootstrap/badge';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { GalleryCard } from './gallery';

/** Published songs in a list, each a link to its page. */
@Component({
  selector: 'app-song-cards',
  imports: [BsBadgeComponent, RouterLink, SparkIconComponent, TranslateKeyPipe],
  template: `
    <ul>
      @for (card of songs(); track card.key) {
        <li>
          <a [routerLink]="['/gallery', card.key]" queryParamsHandling="preserve" data-gallery-song>
            <strong>{{ card.title }}</strong>
            @if (card.composer) {
              <span>{{ card.composer }}</span>
            }
            @if (card.author) {
              <span class="small">{{ 'app.gallery.by' | t }} {{ card.author }}</span>
            }
            <span class="small">
              <spark-icon name="heart" /> {{ card.likes }}
              @if (card.removed) {
                <bs-badge color="danger">{{ 'app.gallery.removed' | t }}</bs-badge>
              }
            </span>
          </a>
        </li>
      }
    </ul>
  `,
  styleUrl: './song-cards.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SongCardsComponent {
  readonly songs = input.required<readonly GalleryCard[]>();
}
