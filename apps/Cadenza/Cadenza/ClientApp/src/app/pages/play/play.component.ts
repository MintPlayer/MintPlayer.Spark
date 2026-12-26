import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { httpResource } from '@angular/common/http';
import { ActivatedRoute } from '@angular/router';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsCardComponent, BsCardHeaderComponent } from '@mintplayer/ng-bootstrap/card';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/** What `GET /api/play/{key}/{token}` answers (the parts this page shows). */
export interface PlayedSong {
  title: string;
  composer: string | null;
  arranger: string | null;
  tracks: { id: string }[];
}

/**
 * The public page behind a link to play (D31, D40): no sign-in. It shows what the song is; playing it comes with the
 * engine.
 */
@Component({
  selector: 'app-play',
  imports: [BsAlertComponent, BsCardComponent, BsCardHeaderComponent, TranslateKeyPipe],
  template: `
    @if (song.error()) {
      <bs-alert color="warning">{{ 'app.playNotFound' | t }}</bs-alert>
    } @else if (song.value(); as shared) {
      <bs-card>
        <bs-card-header>{{ shared.title }}</bs-card-header>
        <div class="p-3">
          @if (shared.composer) {
            <p>{{ 'app.composer' | t }}: {{ shared.composer }}</p>
          }
          @if (shared.arranger) {
            <p>{{ 'app.arranger' | t }}: {{ shared.arranger }}</p>
          }
          <p>{{ 'app.tracks' | t }}: {{ shared.tracks.length }}</p>
          <p>{{ 'app.playSoon' | t }}</p>
        </div>
      </bs-card>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class PlayComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap, { requireSync: true });
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });


  private readonly url = computed(() => {
    const token = this.params().get('token');
    const key = songKey(this.query().get('id'));
    return token && key ? `/api/play/${encodeURIComponent(key)}/${encodeURIComponent(token)}` : undefined;
  });

  protected readonly song = httpResource<PlayedSong>(() => this.url());
}

/** The key of a song's id: the link carries `?id=songs/{key}`. */
export function songKey(id: string | null): string | null {
  return id ? id.replace(/^songs\//i, '') : null;
}
