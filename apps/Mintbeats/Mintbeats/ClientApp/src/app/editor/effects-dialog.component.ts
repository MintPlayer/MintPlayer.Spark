import { ChangeDetectionStrategy, Component, computed, inject, model } from '@angular/core';
import type { SongDelay, SongMix, SongReverb, Track, TrackEffects } from '@mintplayer/music-model';
import {
  automatedOf, CHORUS, COMPRESSOR, COMPRESSOR_KINDS, DELAY_KINDS, DISTORTION, FLAT, PHASER, REVERB_KINDS, setMix, tracksOf, WARM_COMPRESSOR,
} from '@mintplayer/music-model';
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
import {
  CHORUS_KNOBS, COMPRESSOR_KNOBS, DISTORTION_KNOBS, ECHOES, EQUALIZER_KNOBS, PHASER_KNOBS, SEND_KNOBS, SONG_KNOBS, TAPE_KNOBS, WARM_KNOBS,
} from './effects';
import type { Edit, Knob, KnobRow } from './knob';
import { rowsOf } from './knob';
import { KnobsComponent } from './knobs.component';
import { PlayerService } from './player.service';

/** What each one begins with when it is switched on. */
const FIRST = { equalizer: FLAT, compressor: COMPRESSOR, distortion: DISTORTION, chorus: CHORUS, phaser: PHASER } satisfies Partial<TrackEffects>;
type Insert = keyof typeof FIRST;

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

  protected readonly equalizer = computed(() => this.rowsFor('equalizer', EQUALIZER_KNOBS));
  protected readonly compressor = computed(() => {
    const own = this.shown()?.effects.compressor ?? null;
    if (own === null) return [];
    // When it became the other kind meanwhile, the slider has nothing to turn any more.
    return own.kind === 'warm'
      ? rowsOf(WARM_KNOBS, own, (edit, isDone) => this.change((e) => (e.compressor?.kind === 'warm' ? { ...e, compressor: edit(e.compressor) } : e), isDone))
      : rowsOf(COMPRESSOR_KNOBS, own, (edit, isDone) => this.change((e) => (e.compressor?.kind === 'precise' ? { ...e, compressor: edit(e.compressor) } : e), isDone));
  });
  /** What changes the sound of the track itself, in the order in which it goes through them. */
  protected readonly sounds = computed((): readonly { readonly key: Insert; readonly isOn: boolean; readonly rows: readonly KnobRow[] }[] => {
    const effects = this.shown()?.effects;
    if (effects === undefined) return [];
    return [
      { key: 'distortion', isOn: effects.distortion !== null, rows: this.rowsFor('distortion', DISTORTION_KNOBS) },
      { key: 'chorus', isOn: effects.chorus !== null, rows: this.rowsFor('chorus', CHORUS_KNOBS) },
      { key: 'phaser', isOn: effects.phaser !== null, rows: this.rowsFor('phaser', PHASER_KNOBS) },
    ];
  });
  protected readonly sends = computed(() => {
    const track = this.shown();
    if (track === null) return [];
    const lines = automatedOf(track.automation);
    return rowsOf(SEND_KNOBS, track.effects, (edit, isDone) => this.change(edit, isDone)).map((row) => ({
      ...row,
      isLine: lines.some((what) => what === row.key),
    }));
  });
  protected readonly shared = computed(() =>
    rowsOf(this.mix().delay.kind === 'tape' ? [...SONG_KNOBS, ...TAPE_KNOBS] : SONG_KNOBS, this.mix(), (edit, isDone) => isDone && this.changeSong(edit)),
  );

  protected readonly compressors = this.kinds('compressorKind', COMPRESSOR_KINDS);
  protected readonly reverbs = this.kinds('reverbKind', REVERB_KINDS);
  protected readonly delays = this.kinds('delayKind', DELAY_KINDS);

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

  private kinds(name: string, kinds: readonly string[]) {
    return computed(() => kinds.map((kind) => ({ value: kind, label: this.language.t(`app.effects.${name}.${kind}`) })));
  }

  /** The sliders of an effect that is there or not. */
  private rowsFor<K extends Exclude<Insert, 'compressor'>>(name: K, knobs: readonly Knob<NonNullable<TrackEffects[K]>>[]): readonly KnobRow[] {
    const own = this.shown()?.effects[name] ?? null;
    if (own === null) return [];
    return rowsOf(knobs, own, (edit, isDone) =>
      this.change((effects) => {
        const newest = effects[name];
        return newest === null ? effects : { ...effects, [name]: edit(newest) };
      }, isDone),
    );
  }

  protected use(name: Insert, isOn: boolean): void {
    this.change((effects) => ({ ...effects, [name]: isOn ? FIRST[name] : null }), true);
  }

  /** The other kind has other sliders; the track that it follows stays. */
  protected press(kind: string | null): void {
    const own = this.shown()?.effects.compressor;
    if (!own || kind === null || kind === own.kind) return;
    this.change((effects) => ({ ...effects, compressor: { ...(kind === 'warm' ? WARM_COMPRESSOR : COMPRESSOR), key: effects.compressor?.key ?? null } }), true);
  }

  protected reverberate(kind: string | null): void {
    if (kind !== null && kind !== this.mix().reverb.kind) this.changeSong((mix) => ({ ...mix, reverb: { ...mix.reverb, kind: kind as SongReverb['kind'] } }));
  }

  protected echoAs(kind: string | null): void {
    if (kind !== null && kind !== this.mix().delay.kind) this.changeSong((mix) => ({ ...mix, delay: { ...mix.delay, kind: kind as SongDelay['kind'] } }));
  }

  protected follow(key: string | null): void {
    const own = this.shown()?.effects.compressor;
    if (own && (key ?? '') !== (own.key ?? '')) this.change((e) => (e.compressor === null ? e : { ...e, compressor: { ...e.compressor, key: key || null } }), true);
  }

  protected echoAt(quarters: string | null): void {
    if (quarters !== null && Number(quarters) !== this.mix().delay.quarters) this.changeSong((mix) => ({ ...mix, delay: { ...mix.delay, quarters: Number(quarters) } }));
  }

  /** While a slider is dragged only the sound follows. What works in the worklet follows when it is let go. */
  private change(edit: Edit<TrackEffects>, isDone: boolean): void {
    const track = this.shown();
    if (track === null) return;
    if (isDone) this.editor.editTrack(track.id, ({ effects }) => ({ effects: edit(effects) }));
    else {
      const { equalizer, reverb, delay } = edit(track.effects);
      this.player.setTrackMix(track.id, { equalizer, reverb, delay });
    }
  }

  private changeSong(edit: Edit<SongMix>): void {
    void this.store.run('changeMix', (song) => setMix(song, edit(song.mix)));
  }
}
