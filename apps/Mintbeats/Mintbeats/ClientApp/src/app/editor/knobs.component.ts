import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { BsRangeComponent } from '@mintplayer/ng-bootstrap/range';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SongStore } from '../song/song-store';
import type { KnobRow } from './knob';
import { RangeValueDirective } from './range-value.directive';

/** Sliders with their names and values. Inside a `<bs-form>`. */
@Component({
  selector: 'app-knobs',
  imports: [BsRangeComponent, RangeValueDirective, TranslateKeyPipe],
  templateUrl: './knobs.component.html',
  styleUrl: './knobs.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KnobsComponent {
  readonly rows = input.required<readonly KnobRow[]>();
  /** Where the names are among the texts: `app.effects`. */
  readonly names = input.required<string>();

  protected readonly store = inject(SongStore);

  protected move(row: KnobRow, event: Event, isDone: boolean): void {
    const value = Number((event.target as HTMLInputElement).value);
    // Let go where it was: nothing to undo.
    if (Number.isFinite(value) && !(isDone && value === row.value)) row.turn(value, isDone);
  }
}
