import { ChangeDetectionStrategy, Component, computed, inject, input, model, output } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { fillText } from '../../../fill-text';
import type { FitResidual, ImageResidualsAnswer } from '../file-dialogs';

/** One line of the table: the point, how far the fit leaves it from where it was picked, along x and y and in all. */
interface Line {
  readonly name: string;
  readonly dx: string;
  readonly dy: string;
  readonly length: string;
  readonly worst: boolean;
}

const fixed = (n: number): string => (Number.isFinite(n) ? n.toFixed(3) : '-');

/**
 * The `imageResiduals` dialog (annotation PRD D17, surveying PRD D21): the residual of each point of a placement by points, so that the user
 * sees how well the picture fits before it is accepted. Answers `accept` or `cancel`.
 */
@Component({
  selector: 'app-image-residuals-dialog',
  imports: [BsButtonTypeDirective, BsFormComponent, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, BsTableComponent, TranslateKeyPipe],
  templateUrl: './image-residuals-dialog.component.html',
  styleUrl: './image-residuals-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImageResidualsDialogComponent {
  private readonly lang = inject(SparkLanguageService);

  readonly open = model(false);
  /** The fit's residuals; a plain number is the length alone. */
  readonly residuals = input.required<readonly (FitResidual | number)[]>();
  readonly sigma0 = input<number | null>(null);
  /** The name of the point to look at first. */
  readonly suggestion = input<string | null>(null);
  readonly answered = output<ImageResidualsAnswer>();

  protected readonly colors = Color;

  protected readonly lines = computed<readonly Line[]>(() => {
    const items = this.residuals().map((r, i) => (typeof r === 'number' ? { name: String(i + 1), dx: NaN, dy: NaN, length: r } : r));
    const largest = Math.max(0, ...items.map((r) => r.length));
    return items.map((r) => ({ name: r.name, dx: fixed(r.dx), dy: fixed(r.dy), length: fixed(r.length), worst: items.length > 1 && r.length === largest }));
  });

  protected readonly sigmaText = computed(() => {
    const s = this.sigma0();
    return s === null ? null : fillText(this.lang.t('app.imageResidualsSigma'), fixed(s));
  });

  protected readonly suggestionText = computed(() => {
    const s = this.suggestion();
    return s === null ? null : fillText(this.lang.t('app.imageResidualsSuggestion'), s);
  });

  protected choose(verdict: 'accept' | 'cancel'): void {
    // The window reports its closing after an answer too: the answer counts once.
    if (!this.open()) return;
    this.open.set(false);
    this.answered.emit(verdict);
  }
}
