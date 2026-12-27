import { ChangeDetectionStrategy, Component, computed, inject, model } from '@angular/core';
import { findInstrument } from '@mintplayer/music-bank';
import type { Oscillator, SynthPatch, Track, Wave } from '@mintplayer/music-model';
import { MAX_OSCILLATORS, WAVES } from '@mintplayer/music-model';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent } from '@mintplayer/ng-bootstrap/select';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { SongStore } from '../song/song-store';
import { EditorService } from './editor.service';
import type { Edit, Knob, KnobRow } from './knob';
import { rowsOf } from './knob';
import { KnobsComponent } from './knobs.component';
import { PlayerService } from './player.service';
import type { Extra } from './synth';
import {
  AMP_KNOBS, EXTRAS, FILTER_ENVELOPE_KNOBS, FILTER_KNOBS, FM_KNOBS, LEVEL_KNOBS, NEW_OSCILLATOR, OSCILLATOR_KNOBS, patchOf, SWEEP_KNOBS, VIBRATO_KNOBS,
} from './synth';

/** The sound of a track that a synth plays (docs/mintbeats_PRD.md D68). It is the instrument's until something is changed. Each change is one edit, which can be undone. */
@Component({
  selector: 'app-synth-dialog',
  imports: [
    BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, BsSelectComponent, KnobsComponent, SparkIconComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './synth-dialog.component.html',
  styleUrl: './synth-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SynthDialogComponent {
  /** The id of the track whose sound is shown; null: closed. */
  readonly track = model<string | null>(null);

  private readonly editor = inject(EditorService);
  private readonly language = inject(SparkLanguageService);
  protected readonly player = inject(PlayerService);
  protected readonly store = inject(SongStore);
  protected readonly colors = Color;

  /** Null as well when somebody else removed the track, or gave it another instrument. */
  protected readonly shown = computed((): { readonly track: Track; readonly patch: SynthPatch } | null => {
    const track = this.store.song().tracks[this.track() ?? ''];
    const patch = track === undefined ? null : patchOf(track);
    return patch === null ? null : { track, patch };
  });

  protected readonly waves = computed(() => WAVES.map((wave) => ({ value: wave as string, label: this.language.t(`app.synth.${wave}`) })));
  protected readonly oscillators = computed(() =>
    (this.shown()?.patch.oscillators ?? []).map((oscillator, i) => ({
      wave: oscillator.wave as string,
      rows: rowsOf(OSCILLATOR_KNOBS, oscillator, (edit, isDone) => this.setOscillator(i, edit, isDone)),
    })),
  );
  protected readonly canAdd = computed(() => this.oscillators().length < MAX_OSCILLATORS);
  protected readonly level = this.rows(LEVEL_KNOBS);
  protected readonly amp = this.rows(AMP_KNOBS);
  protected readonly filter = this.rows(FILTER_KNOBS);
  protected readonly filterEnvelope = this.rows(FILTER_ENVELOPE_KNOBS);

  protected readonly extras = computed((): readonly { readonly key: Extra; readonly isOn: boolean; readonly rows: readonly KnobRow[] }[] => {
    const patch = this.shown()?.patch;
    if (patch === undefined) return [];
    const { vibrato, sweep, fm } = patch;
    return [
      { key: 'vibrato', isOn: vibrato !== undefined, rows: vibrato === undefined ? [] : rowsOf(VIBRATO_KNOBS, vibrato, (edit, isDone) => this.change((p) => (p.vibrato === undefined ? p : { ...p, vibrato: edit(p.vibrato) }), isDone)) },
      { key: 'sweep', isOn: sweep !== undefined, rows: sweep === undefined ? [] : rowsOf(SWEEP_KNOBS, sweep, (edit, isDone) => this.change((p) => (p.sweep === undefined ? p : { ...p, sweep: edit(p.sweep) }), isDone)) },
      { key: 'fm', isOn: fm !== undefined, rows: fm === undefined ? [] : rowsOf(FM_KNOBS, fm, (edit, isDone) => this.change((p) => (p.fm === undefined ? p : { ...p, fm: edit(p.fm) }), isDone)) },
    ];
  });

  private rows(knobs: readonly Knob<SynthPatch>[]) {
    return computed(() => {
      const patch = this.shown()?.patch;
      return patch === undefined ? [] : rowsOf(knobs, patch, (edit, isDone) => this.change(edit, isDone));
    });
  }

  protected setWave(i: number, wave: string | null): void {
    const oscillator = this.shown()?.patch.oscillators[i];
    if (oscillator !== undefined && wave !== null && wave !== oscillator.wave) this.setOscillator(i, (newest) => ({ ...newest, wave: wave as Wave }), true);
  }

  private setOscillator(i: number, edit: Edit<Oscillator>, isDone: boolean): void {
    this.change((patch) => ({ ...patch, oscillators: patch.oscillators.map((o, at) => (at === i ? edit(o) : o)) }), isDone);
  }

  protected addOscillator(): void {
    this.change((patch) => (patch.oscillators.length < MAX_OSCILLATORS ? { ...patch, oscillators: [...patch.oscillators, NEW_OSCILLATOR] } : patch), true);
  }

  protected removeOscillator(i: number): void {
    this.change((patch) => (patch.oscillators.length > 1 ? { ...patch, oscillators: patch.oscillators.filter((_, at) => at !== i) } : patch), true);
  }

  protected use(extra: Extra, isOn: boolean): void {
    this.change((patch) => ({ ...patch, [extra]: isOn ? EXTRAS[extra] : undefined }), true);
  }

  /** While a slider is dragged only the sound follows, once the track has a sound of its own. */
  private change(edit: Edit<SynthPatch>, isDone: boolean): void {
    const shown = this.shown();
    if (shown === null) return;
    // What is switched off is left out, as a stored song has it.
    const next = (patch: SynthPatch) => Object.fromEntries(Object.entries(edit(patch)).filter(([, value]) => value !== undefined)) as unknown as SynthPatch;
    if (isDone) {
      this.editor.editTrack(shown.track.id, (track) => {
        const patch = patchOf(track);
        return patch === null ? {} : { synth: next(patch) };
      });
    } else if (shown.track.synth !== null) this.player.setTrackSynth(shown.track.id, next(shown.patch));
  }

  protected original(): void {
    const id = this.track();
    if (id !== null) this.editor.changeTrack(id, { synth: null });
  }

  /** One note, in the range of the instrument. */
  protected listen(): void {
    const track = this.shown()?.track;
    if (track !== undefined) this.player.preview(track.id, 60 + (findInstrument(track.instrument)?.transpose ?? 0), 100, 1.5);
  }
}
