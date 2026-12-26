import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCardComponent, BsCardHeaderComponent } from '@mintplayer/ng-bootstrap/card';
import { BsToggleButtonComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsRangeComponent } from '@mintplayer/ng-bootstrap/range';
import { creditsFor } from '@mintplayer/music-bank';
import type { Song } from '@mintplayer/music-model';
import { barStart, toNumber, tracksOf } from '@mintplayer/music-model';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { PlayerService } from '../../editor/player.service';
import { instrumentNames } from '../../files/instrument-names';
import { webLink } from '../../files/song-files';
import { ScoreComponent, type ScoreTap } from '../../score/score.component';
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

/** What the listener changed about a track, for themselves. */
export interface Listening {
  readonly mute?: boolean;
  readonly solo?: boolean;
  readonly volume?: number;
}

/** The song as this listener hears it. */
export function withListening(song: Song, changes: ReadonlyMap<string, Listening>): Song {
  if (changes.size === 0) return song;
  const tracks = Object.fromEntries(Object.entries(song.tracks).map(([id, track]) => [id, { ...track, ...changes.get(id) }]));
  return { ...song, tracks };
}

/** The bar of a place in the song, the first is 0. The place is in whole notes. */
export function barOf(song: Song, place: number): number {
  let bar = 0;
  while (bar + 1 < song.bars && toNumber(barStart(song, bar + 1)) <= place + 1e-9) bar++;
  return bar;
}

/** The key of a song's id: the link carries `?id=songs/{key}`. */
export function songKey(id: string | null): string | null {
  return id ? id.replace(/^songs\//i, '') : null;
}

/**
 * The public page behind a link to play (D31, D40): no sign-in. It shows the staff and plays the song; muting, solo and volume are the
 * listener's own and are kept nowhere. The song is as it was when the page was opened.
 */
@Component({
  selector: 'app-play',
  imports: [
    BsAlertComponent, BsButtonTypeDirective, BsCardComponent, BsCardHeaderComponent, BsRangeComponent, BsToggleButtonComponent,
    RouterLink, ScoreComponent, SparkIconComponent, TranslateKeyPipe,
  ],
  providers: [PlayerService],
  templateUrl: './play.component.html',
  styleUrl: './play.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class PlayComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap, { requireSync: true });
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  private readonly language = inject(SparkLanguageService);
  private readonly names = instrumentNames();
  protected readonly player = inject(PlayerService);
  protected readonly colors = Color;

  private readonly url = computed(() => {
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

  private readonly changes = signal<ReadonlyMap<string, Listening>>(new Map());
  protected readonly tracks = computed(() => {
    const song = this.song();
    if (song === null) return [];
    const language = this.language.language();
    return tracksOf(withListening(song, this.changes())).map((t) => ({
      id: t.id,
      label: t.name || this.names()(t.instrument, language),
      mute: t.mute,
      solo: t.solo,
      volume: Math.round(t.volume * 100),
    }));
  });
  protected readonly credits = computed(() => {
    const song = this.song();
    return song === null ? [] : creditsFor(tracksOf(song).map((t) => t.instrument));
  });
  protected readonly position = computed(() => {
    const song = this.song();
    return song === null ? null : { bar: barOf(song, this.player.playhead() ?? 0) + 1, of: song.bars };
  });
  protected readonly failed = computed(() => [...this.player.failed()].map((id) => this.names()(id, this.language.language())).join(', '));

  constructor() {
    effect(() => {
      const song = this.song();
      if (song === null) return;
      const heard = withListening(song, this.changes());
      untracked(() => this.player.setSong(heard));
    });
    // Another link in the same page starts with a clean mix.
    effect(() => {
      this.url();
      untracked(() => {
        this.player.stop();
        this.changes.set(new Map());
      });
    });
  }

  protected change(track: string, change: Listening): void {
    this.changes.update((all) => new Map(all).set(track, { ...all.get(track), ...change }));
  }

  protected seek(tap: ScoreTap): void {
    this.player.seek(toNumber(tap.hit.time));
  }
}
