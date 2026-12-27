import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCardComponent, BsCardHeaderComponent } from '@mintplayer/ng-bootstrap/card';
import { BsToggleButtonComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsRangeComponent } from '@mintplayer/ng-bootstrap/range';
import { creditsFor } from '@mintplayer/music-bank';
import { recordingId } from '@mintplayer/music-engine';
import type { Song } from '@mintplayer/music-model';
import { barStart, sampleOf, toNumber, tracksOf } from '@mintplayer/music-model';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { RecordingFiles } from '../audio/recording-files';
import { PlayerService } from '../editor/player.service';
import { instrumentNames } from '../files/instrument-names';
import { ScoreComponent, type ScoreTap } from '../score/score.component';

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

/**
 * A song to look at and to hear, without editing: the staff, the controls, the tracks and the credits of the sounds. Muting, solo and volume are
 * the listener's own and are kept nowhere. The link to play (D31) and the gallery (D32) show it.
 */
@Component({
  selector: 'app-song-player',
  imports: [
    BsAlertComponent, BsButtonTypeDirective, BsCardComponent, BsCardHeaderComponent, BsRangeComponent, BsToggleButtonComponent, RouterLink,
    ScoreComponent, SparkIconComponent, TranslateKeyPipe,
  ],
  providers: [PlayerService, RecordingFiles],
  templateUrl: './song-player.component.html',
  styleUrl: './song-player.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SongPlayerComponent {
  readonly song = input.required<Song>();
  /** The address of the song; its recordings are under it. */
  readonly address = input.required<string>();

  private readonly language = inject(SparkLanguageService);
  private readonly names = instrumentNames();
  protected readonly player = inject(PlayerService);
  protected readonly colors = Color;

  private readonly changes = signal<ReadonlyMap<string, Listening>>(new Map());
  protected readonly tracks = computed(() => {
    return tracksOf(withListening(this.song(), this.changes())).map((t) => ({
      id: t.id,
      label: t.name || this.nameOf(t.instrument),
      mute: t.mute,
      solo: t.solo,
      volume: Math.round(t.volume * 100),
    }));
  });
  protected readonly credits = computed(() => creditsFor(tracksOf(this.song()).map((t) => t.instrument)));
  protected readonly position = computed(() => ({ bar: barOf(this.song(), this.player.playhead() ?? 0) + 1, of: this.song().bars }));
  protected readonly failed = computed(() => [...this.player.failed()].map((id) => this.nameOf(id)).join(', '));

  constructor() {
    // Before the song: its recordings are fetched from there.
    const recordings = inject(RecordingFiles);
    effect(() => recordings.setAddress(this.address()));
    // Another song in the same page starts with a clean mix. Before the next one: the order of the two matters.
    effect(() => {
      this.song();
      untracked(() => {
        this.player.stop();
        this.changes.set(new Map());
      });
    });
    effect(() => {
      const heard = withListening(this.song(), this.changes());
      untracked(() => this.player.setSong(heard));
    });
  }

  /** An instrument or a recording. */
  private nameOf(id: string): string {
    if (sampleOf(id) !== null) return this.language.t('app.audio.instrument');
    const clips = Object.values(this.song().tracks).flatMap((track) => Object.values(track.clips));
    return clips.find((c) => c.audio !== undefined && recordingId(c.audio.file) === id)?.audio?.name ?? this.names()(id, this.language.language());
  }

  protected change(track: string, change: Listening): void {
    this.changes.update((all) => new Map(all).set(track, { ...all.get(track), ...change }));
  }

  protected seek(tap: ScoreTap): void {
    this.player.seek(toNumber(tap.hit.time));
  }
}
