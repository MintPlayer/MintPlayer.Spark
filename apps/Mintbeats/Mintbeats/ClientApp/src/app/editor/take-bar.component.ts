import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent } from '@mintplayer/ng-bootstrap/select';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { MidiKeyboard } from './midi-keyboard';
import { MidiTakeService } from './midi-take';
import { PlayerService } from './player.service';
import { fill } from './words';

const GRIDS = [
  { value: 8, triplets: false },
  { value: 8, triplets: true },
  { value: 16, triplets: false },
  { value: 16, triplets: true },
  { value: 32, triplets: true },
];

/** Playing along and recording notes (docs/mintbeats_PRD.md D70). While it is there, keys play instead of writing. */
@Component({
  selector: 'app-take-bar',
  imports: [BsButtonTypeDirective, BsFormComponent, BsSelectComponent, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './take-bar.component.html',
  styleUrl: './take-bar.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TakeBarComponent {
  protected readonly colors = Color;
  protected readonly takes = inject(MidiTakeService);
  protected readonly midi = inject(MidiKeyboard);
  protected readonly player = inject(PlayerService);
  private readonly language = inject(SparkLanguageService);

  protected readonly grid = signal('3');
  protected readonly grids = computed(() =>
    GRIDS.map(({ value, triplets }, i) => ({ value: `${i}`, label: fill(this.language.t(triplets ? 'app.take.gridTriplets' : 'app.take.gridPlain'), { value }) })),
  );
  /** What became of the last recording. */
  protected readonly said = signal<string | null>(null);
  protected readonly waiting = computed(() => fill(this.language.t('app.take.waiting'), { count: this.takes.take()?.keys.length ?? 0 }));

  constructor() {
    inject(DestroyRef).onDestroy(() => this.takes.close());
  }

  protected record(): void {
    this.said.set(null);
    void this.takes.record();
  }

  protected async keep(): Promise<void> {
    const kept = await this.takes.keep(GRIDS[Number(this.grid())]);
    if (kept !== null) this.said.set(fill(this.language.t(kept.isNewTrack ? 'app.take.keptBelow' : 'app.take.kept'), { count: kept.notes }));
  }
}
