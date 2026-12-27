import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import type { Song } from '@mintplayer/music-model';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { webLink } from '../../files/song-files';
import { SongPlayerComponent } from '../../player/song-player.component';
import { songOf, type StoredSong } from '../../song/song-content';

/** What `GET /api/play/{key}/{token}` answers. */
export interface PlayedSong extends StoredSong {
  readonly title: string;
  readonly composer: string | null;
  readonly arranger: string | null;
  readonly originSource: string | null;
  readonly originUrl: string | null;
  readonly originLicence: string | null;
}

/** The key of a song's id: the link carries `?id=songs/{key}`. */
export function songKey(id: string | null): string | null {
  return id ? id.replace(/^songs\//i, '') : null;
}

/**
 * The public page behind a link to play (D31, D40): no sign-in. The song is as it was when the page was opened.
 */
@Component({
  selector: 'app-play',
  imports: [BsAlertComponent, SongPlayerComponent, TranslateKeyPipe],
  templateUrl: './play.component.html',
  styleUrl: './play.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class PlayComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap, { requireSync: true });
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });

  protected readonly url = computed(() => {
    const token = this.params().get('token');
    const key = songKey(this.query().get('id'));
    return token && key ? `/api/play/${encodeURIComponent(key)}/${encodeURIComponent(token)}` : undefined;
  });

  protected readonly shared = httpResource<PlayedSong>(() => this.url());
  /** Null while it loads; 'broken' when what the server has is no song. */
  private readonly read = computed<Song | 'broken' | null>(() => {
    if (this.shared.error() || !this.shared.hasValue()) return null;
    try {
      return songOf(this.shared.value());
    } catch (error) {
      console.error('The song could not be read:', error);
      return 'broken';
    }
  });
  protected readonly song = computed(() => {
    const read = this.read();
    return read === 'broken' ? null : read;
  });
  protected readonly unreadable = computed(() => this.read() === 'broken');
  /** A link without a token or an id can't work either. */
  protected readonly notFound = computed(() => this.url() === undefined || this.shared.error() !== undefined);
  protected readonly info = computed(() => (this.shared.error() || !this.shared.hasValue() ? null : this.shared.value()));
  protected readonly link = computed(() => webLink(this.info()?.originUrl));
}
