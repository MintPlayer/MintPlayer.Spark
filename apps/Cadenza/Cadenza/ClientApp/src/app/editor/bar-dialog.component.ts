import { ChangeDetectionStrategy, Component, computed, effect, inject, model, signal, untracked } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent } from '@mintplayer/ng-bootstrap/select';
import { barStart, compare, keyAt, meterAt } from '@mintplayer/music-model';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { SongStore } from '../song/song-store';
import { EditorService } from './editor.service';

const METERS = ['2/4', '3/4', '4/4', '5/4', '6/4', '2/2', '3/2', '3/8', '6/8', '7/8', '9/8', '12/8'];
/** The names of the major keys from seven flats to seven sharps, and of the minor ones with the same signs. */
const MAJOR = ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
const MINOR = ['Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#', 'G#', 'D#', 'A#'];

/** What the tracks share, from the bar that the caret is in: tempo, meter, key, repeats, and bars that come in or go. */
@Component({
  selector: 'app-bar-dialog',
  imports: [BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, BsSelectComponent, TranslateKeyPipe],
  templateUrl: './bar-dialog.component.html',
  styleUrl: './bar-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BarDialogComponent {
  protected readonly colors = Color;
  readonly open = model(false);

  protected readonly editor = inject(EditorService);
  protected readonly store = inject(SongStore);
  private readonly language = inject(SparkLanguageService);

  protected readonly bar = signal(0);
  protected readonly tempo = signal(120);
  protected readonly meter = signal('4/4');
  protected readonly key = signal('0 major');
  protected readonly count = signal(1);
  protected readonly times = signal(2);

  protected readonly meters = computed(() => [...new Set([...METERS, this.meter()])].map((value) => ({ value, label: value })));
  protected readonly keys = computed(() =>
    (['major', 'minor'] as const).map((mode) => ({
      label: this.language.t(`app.key.${mode}`),
      options: (mode === 'major' ? MAJOR : MINOR).map((name, i) => ({
        value: `${i - 7} ${mode}`,
        label: `${this.language.t(`app.pitch.${'CDEFGAB'.indexOf(name[0])}`)}${name.slice(1).replace('b', '♭').replace('#', '♯')}`,
      })),
    })),
  );
  protected readonly repeats = computed(() => this.store.song().repeats.some((r) => r.from <= this.bar() && r.to > this.bar()));

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => this.fill());
    });
  }

  private fill(): void {
    const song = this.store.song();
    const bar = this.editor.bar();
    const start = barStart(song, bar);
    const meter = meterAt(song, bar);
    const key = keyAt(song, bar);
    this.bar.set(bar);
    this.tempo.set(Math.round((song.tempos.findLast((t) => compare(t.at, start) <= 0) ?? song.tempos[0]).bpm));
    this.meter.set(`${meter.beats}/${meter.unit}`);
    this.key.set(`${key.fifths} ${key.mode}`);
    this.count.set(1);
  }

  protected number(event: Event, low: number, high: number): number {
    const value = Math.round(Number((event.target as HTMLInputElement).value));
    return Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : low;
  }

  protected setTempo(): void {
    this.editor.setTempo(this.tempo(), this.bar());
  }

  protected setMeter(value: string | null): void {
    if (value === null) return;
    this.meter.set(value);
    const [beats, unit] = value.split('/').map(Number);
    this.editor.setMeter({ bar: this.bar(), beats, unit });
  }

  protected setKey(value: string | null): void {
    if (value === null) return;
    this.key.set(value);
    const [fifths, mode] = value.split(' ');
    this.editor.setKey(this.bar(), Number(fifths), mode === 'minor' ? 'minor' : 'major');
  }

  protected insert(after: boolean): void {
    this.editor.insertBars(this.count(), this.bar() + (after ? 1 : 0));
  }

  protected remove(): void {
    this.editor.deleteBars(this.count(), this.bar());
  }

  /** The bars of what is selected, or this one. */
  protected repeat(times: number): void {
    const { firstBar, endBar } = this.editor.stretch();
    this.editor.setRepeat(firstBar, endBar, times);
  }
}
