import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { PcbAdvancedAnswer, PcbLengthRow } from '../annotate/annotation.protocol';

/** A length as the window shows it, in mm with two decimals; a dash for none. */
export const lengthText = (value: number | null): string => (value === null ? '–' : value.toFixed(2));

/** Whether a row is outside what is asked of it: a net past its group's tolerance, a pair's skew past its allowance. */
export const rowOff = (row: PcbLengthRow): boolean => row.off !== null && row.tolerance !== null && (row.kind === 'pair' ? row.off !== 0 : Math.abs(row.off) > row.tolerance);

/**
 * LENGTHS (docs/mercator_pcb_PRD.md §5.9 A8): each net of a length group with its length, the group's target and how far off it is,
 * and each differential pair with its skew. A row outside its tolerance stands out; TUNE brings it in.
 */
@Component({
  selector: 'app-pcb-lengths-dialog',
  imports: [BsButtonTypeDirective, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, BsTableComponent, TranslateKeyPipe],
  templateUrl: './pcb-lengths-dialog.component.html',
  styleUrl: './pcb-lengths-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbLengthsDialogComponent {
  readonly open = input.required<boolean>();
  /** The rows; null while the worker reads them. */
  readonly facts = input<PcbAdvancedAnswer>(null);
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly text = lengthText;
  protected readonly off = rowOff;
  protected readonly rows = computed(() => {
    const facts = this.facts();
    return Array.isArray(facts) ? (facts as readonly PcbLengthRow[]) : null;
  });
}
