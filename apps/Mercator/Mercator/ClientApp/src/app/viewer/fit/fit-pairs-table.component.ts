import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import type { LengthScale } from '@mintplayer/mercator-core';
import { formatDrawingLength } from '@mintplayer/mercator-core';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { FitRow } from './fit-rows';

/**
 * The table of pairs that FITPOINTS and paste special share (docs/mercator_surveying_PRD.md D21, D31): a tick to take a pair part,
 * its number, the distance the fit leaves in x and y and in all, and a mark where that is outside the tolerance. The pair to
 * leave out first is marked too, and it is never left out by itself. The tick in the header takes all pairs or none: who picks
 * pairs by hand starts with none of those that were found by their number.
 */
@Component({
  selector: 'app-fit-pairs-table',
  imports: [BsCheckboxComponent, BsTableComponent, TranslateKeyPipe],
  templateUrl: './fit-pairs-table.component.html',
  styleUrl: './fit-pairs-table.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FitPairsTableComponent {
  readonly rows = input.required<readonly FitRow[]>();
  readonly scale = input.required<LengthScale>();
  /** The keys of the pairs that take no part. */
  readonly unused = model.required<ReadonlySet<string>>();

  protected readonly all = computed(() => this.rows().every((row) => row.used));
  /** Some pairs take part and others don't. */
  protected readonly some = computed(() => !this.all() && this.rows().some((row) => row.used));

  protected take(key: string, used: boolean): void {
    const next = new Set(this.unused());
    if (used) next.delete(key);
    else next.add(key);
    this.unused.set(next);
  }

  protected takeAll(used: boolean): void {
    this.unused.set(new Set(used ? [] : this.rows().map((row) => row.key)));
  }

  protected distance(value: number | null): string {
    return value === null ? '' : formatDrawingLength(value, this.scale());
  }
}
