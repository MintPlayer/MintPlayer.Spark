import { ChangeDetectionStrategy, Component, computed, effect, inject, resource, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { BsSpinnerComponent } from '@mintplayer/ng-bootstrap/spinner';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { GalleryApi, type GalleryCard, type GallerySort } from '../../gallery/gallery';
import { SongCardsComponent } from '../../gallery/song-cards.component';

/** The gallery (D32): everybody's published songs, with a search, the kind of music and the order. What is asked is in the address. */
@Component({
  selector: 'app-gallery',
  imports: [
    BsAlertComponent, BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, BsSelectComponent, BsSelectOption, BsSpinnerComponent,
    SongCardsComponent, SparkIconComponent, TranslateKeyPipe,
  ],
  templateUrl: './gallery.component.html',
  styleUrl: './gallery.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class GalleryComponent {
  private readonly api = inject(GalleryApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly colors = Color;

  protected readonly search = computed(() => this.query().get('q') ?? '');
  protected readonly genre = computed(() => this.query().get('genre') ?? '');
  protected readonly sort = computed<GallerySort>(() => (this.query().get('sort') === 'liked' ? 'liked' : 'newest'));
  protected readonly genres = resource({ loader: () => this.api.genres() });

  protected readonly cards = signal<readonly GalleryCard[]>([]);
  protected readonly total = signal(0);
  protected readonly loading = signal(false);
  protected readonly failed = signal(false);
  /** Counts what was asked, so that an answer that comes late is dropped. */
  private asked = 0;

  constructor() {
    effect(() => {
      this.search();
      this.genre();
      this.sort();
      untracked(() => void this.load(0));
    });
  }

  protected async load(skip: number): Promise<void> {
    const mine = ++this.asked;
    this.loading.set(true);
    this.failed.set(false);
    if (skip === 0) this.cards.set([]);
    try {
      const page = await this.api.list(this.search(), this.genre(), this.sort(), skip);
      if (mine !== this.asked) return;
      // Something published meanwhile moves the rest along: nothing twice.
      this.cards.update((cards) => [...cards, ...page.cards.filter((card) => !cards.some((c) => c.key === card.key))]);
      this.total.set(page.total);
    } catch (error) {
      if (mine !== this.asked) return;
      console.error('The gallery could not be loaded:', error);
      this.failed.set(true);
    } finally {
      if (mine === this.asked) this.loading.set(false);
    }
  }

  protected ask(change: { readonly q?: string; readonly genre?: string; readonly sort?: string }): void {
    const queryParams = Object.fromEntries(Object.entries(change).map(([name, value]) => [name, value.trim() === '' || value === 'newest' ? null : value.trim()]));
    void this.router.navigate([], { relativeTo: this.route, queryParams, queryParamsHandling: 'merge', preserveFragment: true });
  }
}
