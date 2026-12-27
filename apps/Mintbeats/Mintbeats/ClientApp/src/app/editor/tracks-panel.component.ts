import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsBadgeComponent } from '@mintplayer/ng-bootstrap/badge';
import { BsButtonGroupComponent } from '@mintplayer/ng-bootstrap/button-group';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsListGroupComponent, BsListGroupItemComponent } from '@mintplayer/ng-bootstrap/list-group';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsRangeComponent } from '@mintplayer/ng-bootstrap/range';
import { BsSelectComponent } from '@mintplayer/ng-bootstrap/select';
import { findInstrument } from '@mintplayer/music-bank';
import type { Track } from '@mintplayer/music-model';
import { tracksOf } from '@mintplayer/music-model';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SongStore } from '../song/song-store';
import { EditorService } from './editor.service';
import { hasEffects } from './effects';
import { EffectsDialogComponent } from './effects-dialog.component';
import { InstrumentNames } from './instrument-names';
import { PlayerService } from './player.service';
import { RangeValueDirective } from './range-value.directive';
import { patchOf } from './synth';
import { SynthDialogComponent } from './synth-dialog.component';
import { mayHaveTab } from './tablature';
import { TabDialogComponent } from './tab-dialog.component';

const MAX_NAME = 100;

/** The tracks with their instruments and the mixer, and who is at work in which. */
@Component({
  selector: 'app-tracks-panel',
  imports: [
    BsBadgeComponent, BsButtonGroupComponent, BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, BsListGroupComponent, BsListGroupItemComponent,
    BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, BsRangeComponent, RangeValueDirective, BsSelectComponent, EffectsDialogComponent, SparkIconComponent, SynthDialogComponent, TabDialogComponent, TranslateKeyPipe,
  ],
  templateUrl: './tracks-panel.component.html',
  styleUrl: './tracks-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TracksPanelComponent {
  protected readonly colors = Color;
  protected readonly store = inject(SongStore);
  protected readonly editor = inject(EditorService);
  protected readonly player = inject(PlayerService);
  protected readonly names = inject(InstrumentNames);
  protected readonly maxName = MAX_NAME;
  protected readonly hasEffects = hasEffects;
  protected readonly patchOf = patchOf;
  protected readonly mayHaveTab = mayHaveTab;

  protected readonly tracks = computed(() => tracksOf(this.store.song()));
  protected readonly choices = computed(() => this.names.choices());
  /** What the dialog that adds a track, or changes one's instrument, has chosen. */
  protected readonly choosing = signal<{ readonly track: Track | null; readonly instrument: string } | null>(null);
  protected readonly removing = signal<Track | null>(null);
  /** The id of the track whose effects are open. */
  protected readonly effects = signal<string | null>(null);
  /** The id of the track whose synth is open. */
  protected readonly synth = signal<string | null>(null);
  /** The id of the track whose strings are open. */
  protected readonly strings = signal<string | null>(null);

  protected choose(instrument: string | null): void {
    if (instrument === null) return;
    this.choosing.update((now) => (now === null ? null : { ...now, instrument }));
  }

  protected chosen(): void {
    const choice = this.choosing();
    const instrument = findInstrument(choice?.instrument ?? '');
    this.choosing.set(null);
    if (choice === null || instrument === undefined) return;
    const name = this.names.of(instrument);
    if (choice.track === null) void this.editor.addTrack(instrument, name);
    else this.editor.setInstrument(choice.track.id, instrument.id, name, this.names.ofId(choice.track.instrument));
  }

  protected rename(track: Track, name: string): void {
    const next = name.trim().slice(0, MAX_NAME);
    if (next !== '' && next !== track.name) this.editor.changeTrack(track.id, { name: next });
  }

  /** While a slider is dragged only the sound follows; the song changes once, when it is let go. */
  protected mix(track: Track, name: 'volume' | 'pan', event: Event, isDone: boolean): void {
    const value = Number((event.target as HTMLInputElement).value) / 100;
    if (!Number.isFinite(value)) return;
    if (isDone) this.editor.changeTrack(track.id, { [name]: value });
    else this.player.setTrackMix(track.id, { [name]: value });
  }

  protected remove(): void {
    const track = this.removing();
    this.removing.set(null);
    if (track !== null) this.editor.removeTrack(track.id);
  }

  protected on(active: boolean): Color {
    return active ? Color.primary : Color.secondary;
  }

  protected percent(value: number): number {
    return Math.round(value * 100);
  }
}
