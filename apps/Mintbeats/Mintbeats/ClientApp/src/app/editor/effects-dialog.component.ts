import { ChangeDetectionStrategy, Component, computed, inject, model } from '@angular/core';
import type { SongMix, Track, TrackEffects } from '@mintplayer/music-model';
import { automatedOf, COMPRESSOR, FLAT, setMix, tracksOf } from '@mintplayer/music-model';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { SongStore } from '../song/song-store';
import { EditorService } from './editor.service';
import { COMPRESSOR_KNOBS, ECHOES, EQUALIZER_KNOBS, SEND_KNOBS, SONG_KNOBS } from './effects';
import { rowsOf } from './knob';
import { KnobsComponent } from './knobs.component';
import { PlayerService } from './player.service';

/** The effects of a track, and the reverb and the delay that the song's tracks share. Each change is one edit, which can be undone. */
@Component({
  selector: 'app-effects-dialog',
  imports: [
    BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, KnobsComponent,
    BsSelectComponent, TranslateKeyPipe,
  ],
  templateUrl: './effects-dialog.component.html',
  styleUrl: './effects-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EffectsDialogComponent {
  /** The id of the track whose effects are shown; null: closed. */
  readonly track = model<string | null>(null);

  private readonly editor = inject(EditorService);
  private readonly language = inject(SparkLanguageService);
  private readonly player = inject(PlayerService);
  protected readonly store = inject(SongStore);
  protected readonly colors = Color;

  /** Null as well when somebody else removed the track meanwhile. */
  protected readonly shown = computed((): Track | null => this.store.song().tracks[this.track() ?? ''] ?? null);
  protected readonly mix = computed(() => this.store.song().mix);

  protected readonly equalizer = computed(() => {
    const own = this.shown()?.effects.equalizer ?? null;
    return own === null ? [] : rowsOf(EQUALIZER_KNOBS, own, (equalizer, isDone) => this.change({ equalizer }, isDone));
  });
  protected readonly compressor = computed(() => {
    const own = this.shown()?.effects.compressor ?? null;
    return own === null ? [] : rowsOf(COMPRESSOR_KNOBS, own, (compressor, isDone) => this.change({ compressor }, isDone));
  });
  protected readonly sends = computed(() => {
    const track = this.shown();
    if (track === null) return [];
    const lines = automatedOf(track.automation);
    return rowsOf(SEND_KNOBS, track.effects, ({ reverb, delay }, isDone) => this.change({ reverb, delay }, isDone)).map((row) => ({
      ...row,
      isLine: lines.some((what) => what === row.key),
    }));
  });
  protected readonly shared = computed(() => rowsOf(SONG_KNOBS, this.mix(), (mix, isDone) => isDone && this.changeSong(mix)));

  /** The tracks whose level the compressor can follow. */
  protected readonly keys = computed(() => [
    { value: '', label: this.language.t('app.effects.keyOwn') },
    ...tracksOf(this.store.song()).filter((t) => t.id !== this.track()).map((t) => ({ value: t.id, label: t.name })),
  ]);
  protected readonly key = computed(() => {
    const key = this.shown()?.effects.compressor?.key ?? '';
    return this.keys().some((k) => k.value === key) ? key : '';
  });
  protected readonly echoes = ECHOES.map(({ quarters, text }) => ({ value: String(quarters), label: text }));
  protected readonly echo = computed(() => String(this.mix().delay.quarters));

  protected use(name: 'equalizer' | 'compressor', isOn: boolean): void {
    if (name === 'equalizer') this.change({ equalizer: isOn ? FLAT : null }, true);
    else this.change({ compressor: isOn ? COMPRESSOR : null }, true);
  }

  protected follow(key: string | null): void {
    const compressor = this.shown()?.effects.compressor;
    if (compressor && (key ?? '') !== (compressor.key ?? '')) this.change({ compressor: { ...compressor, key: key || null } }, true);
  }

  protected echoAt(quarters: string | null): void {
    const { delay } = this.mix();
    if (quarters !== null && Number(quarters) !== delay.quarters) this.changeSong({ ...this.mix(), delay: { ...delay, quarters: Number(quarters) } });
  }

  /** While a slider is dragged only the sound follows. A compressor is in the worklet and follows when it is let go. */
  private change(change: Partial<TrackEffects>, isDone: boolean): void {
    const track = this.shown();
    if (track === null) return;
    if (isDone) this.editor.changeTrack(track.id, { effects: { ...track.effects, ...change } });
    else if (change.compressor === undefined) {
      const { compressor: _, ...heard } = change;
      this.player.setTrackMix(track.id, heard);
    }
  }

  private changeSong(mix: SongMix): void {
    void this.store.run('changeMix', (song) => setMix(song, mix));
  }
}
