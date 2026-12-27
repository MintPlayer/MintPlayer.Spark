import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import type { Song } from '@mintplayer/music-model';
import { SparkAuthService } from '@mintplayer/ng-spark/auth/core';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import {
  SparkModerationService, SparkModeratorPanelComponent, SparkRemovalNoticeComponent, SparkReportDialogComponent, type ModerationVoteState,
} from '@mintplayer/ng-spark/moderation';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { webLink } from '../../files/song-files';
import { GalleryApi, licenceName, licenceUrl, PUBLICATION, type PublishedSong } from '../../gallery/gallery';
import { SongCardsComponent } from '../../gallery/song-cards.component';
import { SongPlayerComponent } from '../../player/song-player.component';
import { songOf } from '../../song/song-content';

/**
 * A published song (D32 to D34): anybody hears it and can report it; whoever is signed in likes it or makes a remix; its author takes it out of the
 * gallery, and reads why when a moderator removed it.
 */
@Component({
  selector: 'app-publication',
  imports: [
    BsAlertComponent, BsButtonTypeDirective, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, RouterLink, SongCardsComponent,
    SongPlayerComponent, SparkIconComponent, SparkModeratorPanelComponent, SparkRemovalNoticeComponent, SparkReportDialogComponent, TranslateKeyPipe,
  ],
  templateUrl: './publication.component.html',
  styleUrl: './publication.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class PublicationComponent {
  private readonly api = inject(GalleryApi);
  private readonly moderation = inject(SparkModerationService);
  private readonly router = inject(Router);
  private readonly language = inject(SparkLanguageService);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap, { requireSync: true });
  protected readonly auth = inject(SparkAuthService);
  protected readonly colors = Color;
  protected readonly type = PUBLICATION;

  private readonly key = computed(() => (this.params().get('id') ?? '').replace(/^publications\//i, ''));
  protected readonly id = computed(() => `publications/${this.key()}`);

  protected readonly address = computed(() => `/api/gallery/${encodeURIComponent(this.key())}`);
  protected readonly published = httpResource<PublishedSong>(() => this.address());
  protected readonly info = computed(() => (this.published.error() || !this.published.hasValue() ? null : this.published.value()));
  /** Null while it loads; 'broken' when what the server has is no song. */
  private readonly read = computed<Song | 'broken' | null>(() => {
    const info = this.info();
    if (info === null) return null;
    try {
      return songOf(info);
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
  protected readonly notFound = computed(() => this.published.error() !== undefined);
  protected readonly link = computed(() => webLink(this.info()?.originUrl));
  protected readonly licence = computed(() => {
    const licence = this.info()?.licence ?? '';
    return { name: licenceName(licence), url: licenceUrl(licence) };
  });
  protected readonly date = computed(() => {
    const at = this.info()?.publishedAt;
    return at === undefined ? null : new Intl.DateTimeFormat(this.language.language(), { dateStyle: 'long' }).format(new Date(at));
  });

  /** For the moderators' panel, which shows itself to them only. */
  protected readonly panel = computed(() => ({
    type: PUBLICATION,
    id: this.id(),
    deleted: null,
    reload: async () => void this.published.reload(),
  }));

  protected readonly votes = signal<ModerationVoteState | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly reporting = signal(false);
  protected readonly withdrawing = signal(false);

  constructor() {
    effect((clean) => {
      const info = this.info();
      this.auth.isAuthenticated();
      let isCurrent = true;
      clean(() => (isCurrent = false));
      untracked(() => this.votes.set(null));
      if (info === null) return;
      this.moderation.voteState(PUBLICATION, info.id).then(
        (state) => isCurrent && this.votes.set(state),
        (error: unknown) => console.error('The likes could not be loaded:', error),
      );
    });
  }

  private async act(action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await action();
    } catch (error) {
      console.error('An action on a published song failed:', error);
      this.error.set(this.api.why(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected like(): Promise<void> {
    return this.act(async () => {
      this.votes.set(await this.moderation.vote(PUBLICATION, this.id(), this.votes()?.myVote === 1 ? 0 : 1));
    });
  }

  protected remix(): Promise<void> {
    return this.act(async () => {
      const key = await this.api.remix(this.key());
      await this.router.navigate(['/songs', key], { queryParamsHandling: 'preserve' });
    });
  }

  protected withdraw(): Promise<void> {
    return this.act(async () => {
      await this.api.withdraw(this.key());
      this.withdrawing.set(false);
      await this.router.navigate(['/songs', this.key()], { queryParamsHandling: 'preserve' });
    });
  }
}
