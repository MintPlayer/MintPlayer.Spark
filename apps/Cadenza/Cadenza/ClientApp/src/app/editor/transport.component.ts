import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonGroupComponent } from '@mintplayer/ng-bootstrap/button-group';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsSpinnerComponent } from '@mintplayer/ng-bootstrap/spinner';
import type { Song } from '@mintplayer/music-model';
import { barAt, barStart, nearest, toNumber } from '@mintplayer/music-model';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SongStore } from '../song/song-store';
import { EditorService } from './editor.service';
import { PlayerService } from './player.service';

/** The place as musicians say it: the bar, and the beat in it. */
export function placeOf(song: Song, time: number): { readonly bar: number; readonly beat: number } {
  const bar = Math.max(0, Math.min(song.bars - 1, barAt(song, nearest(time, [1, 1024]))));
  const meter = song.meters.findLast((m) => m.bar <= bar) ?? song.meters[0];
  return { bar: bar + 1, beat: Math.floor((time - toNumber(barStart(song, bar))) * meter.unit + 1e-6) + 1 };
}

/** Play, stop, repeat a stretch, count in and the metronome. */
@Component({
  selector: 'app-transport',
  imports: [BsButtonGroupComponent, BsButtonTypeDirective, BsSpinnerComponent, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './transport.component.html',
  styleUrl: './transport.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TransportComponent {
  protected readonly colors = Color;
  protected readonly player = inject(PlayerService);
  protected readonly editor = inject(EditorService);
  private readonly store = inject(SongStore);
  protected readonly countIn = signal(false);
  protected readonly place = computed(() => placeOf(this.store.song(), this.player.playhead() ?? toNumber(this.editor.caret()?.time ?? [0, 1])));

  protected on(active: boolean): Color {
    return active ? Color.primary : Color.secondary;
  }

  protected play(): void {
    if (this.player.isPlaying()) this.player.pause();
    else if (this.player.state() === 'paused') void this.player.play({ countIn: this.countIn() });
    else this.editor.playFromCaret(this.countIn());
  }

  /** Repeats the bars of what is selected, or the bar that the caret is in. */
  protected loop(): void {
    if (this.player.loop() !== null) return this.player.setLoop(null);
    const { from, to } = this.editor.stretch();
    this.player.setLoop({ from, to });
  }
}
