import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { GalleryApi, type Artist } from '../../gallery/gallery';
import { SongCardsComponent } from '../../gallery/song-cards.component';

/** Somebody's page in the gallery (D46): the name they publish under, what they say about themselves, and their songs. */
@Component({
  selector: 'app-artist',
  imports: [BsAlertComponent, BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, SongCardsComponent, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './artist.component.html',
  styleUrl: './artist.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class ArtistComponent {
  private readonly api = inject(GalleryApi);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap, { requireSync: true });
  protected readonly colors = Color;

  private readonly key = computed(() => this.params().get('key') ?? '');
  protected readonly page = httpResource<Artist>(() => `/api/gallery/artists/${encodeURIComponent(this.key())}`);
  protected readonly artist = computed(() => (this.page.error() || !this.page.hasValue() ? null : this.page.value()));

  protected readonly editing = signal(false);
  protected readonly name = signal('');
  protected readonly about = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected edit(artist: Artist): void {
    this.name.set(artist.name);
    this.about.set(artist.about ?? '');
    this.error.set(null);
    this.editing.set(true);
  }

  protected async save(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.saveArtist(this.key(), { name: this.name(), about: this.about() });
      this.editing.set(false);
      this.page.reload();
    } catch (error) {
      this.error.set(this.api.why(error));
    } finally {
      this.busy.set(false);
    }
  }
}
