import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { formatDrawingLength, parseDrawingLength, type ReadoutAngleUnit, type LengthScale } from '@mintplayer/mercator-core';
import type { FitAnswer, FitDialogData, FitForm, FitWay } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { FitPairsTableComponent } from './fit-pairs-table.component';
import type { FitCandidates } from './fit.protocol';
import { download, fitReport, reportFile } from './fit-report';
import { fitOf, modelOf, rowsOf, worstOf, type FitPair } from './fit-rows';

const WAYS: readonly { readonly way: FitWay; readonly name: string }[] = [
  { way: 'helmert', name: 'app.fitWayHelmert' },
  { way: 'helmertScale', name: 'app.fitWayHelmertScale' },
  { way: 'helmertGiven', name: 'app.fitWayHelmertGiven' },
  { way: 'affine', name: 'app.fitWayAffine' },
];

/**
 * FITPOINTS' form (docs/mercator_surveying_PRD.md D21, D22): the pairs the numbers give, the way of fitting and the tolerance. It
 * computes at every change and says what is wrong in words. "Pick points" hands the fields back to the command, which shows the
 * form again after asking for pairs on the drawing.
 */
@Component({
  selector: 'app-fit-dialog',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsFormComponent,
    BsFormControlDirective,
    BsGridColumnDirective,
    BsGridComponent,
    BsGridRowDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsSelectComponent,
    BsSelectOption,
    FitPairsTableComponent,
    FormsModule,
    TranslateKeyPipe,
  ],
  templateUrl: './fit-dialog.component.html',
  // The fields stand as in Quick select.
  styleUrl: '../quick-select.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FitDialogComponent {
  private readonly lang = inject(SparkLanguageService);

  readonly open = input.required<boolean>();
  /** What the command says the form is about; anything else while the form is shut. */
  readonly data = input<unknown>();
  readonly candidates = input<FitCandidates | null>(null);
  readonly scale = input.required<LengthScale>();
  readonly angleUnit = input.required<ReadoutAngleUnit>();
  readonly submitted = output<FitAnswer>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly ways = WAYS;
  protected readonly way = signal<FitWay>('helmert');
  protected readonly givenScale = signal('1');
  protected readonly tolerance = signal('');
  protected readonly unused = signal<ReadonlySet<string>>(new Set());

  private readonly about = computed(() => (this.open() ? (this.data() as FitDialogData | undefined) : undefined));

  constructor() {
    // What was filled in before the points were picked is there again; otherwise a fresh form.
    effect(() => {
      const form = this.about()?.form;
      untracked(() => {
        this.way.set(form?.way ?? 'helmert');
        this.givenScale.set(form?.scale ?? '1');
        this.tolerance.set(form?.tolerance ?? '');
        this.unused.set(new Set(form?.unused ?? []));
      });
    });
  }

  /** The pairs: those the numbers give, then those that were picked. */
  protected readonly pairs = computed<readonly FitPair[]>(() => {
    const t = (key: string): string => this.lang.t(key);
    const own = (this.candidates()?.pairs ?? []).map((pair): FitPair => ({ key: `#${pair.number}`, label: pair.number, from: pair.from, to: pair.to }));
    const picked = (this.about()?.picked ?? []).map((pair, i): FitPair => ({ key: `p${i + 1}`, label: `${t('app.fitPicked')} ${i + 1}`, from: pair.from, to: pair.to }));
    return [...own, ...picked];
  });

  /** The tolerance in drawing units; null when none was typed. */
  private readonly limit = computed(() => {
    const text = this.tolerance().trim();
    return text === '' ? null : parseDrawingLength(text, this.scale());
  });

  protected readonly toleranceWrong = computed(() => this.tolerance().trim() !== '' && this.limit() === null);

  private readonly givenValue = computed(() => {
    const value = Number(this.givenScale().trim().replace(',', '.'));
    return Number.isFinite(value) && value > 0 ? value : null;
  });
  protected readonly scaleWrong = computed(() => this.way() === 'helmertGiven' && this.givenValue() === null);

  protected readonly fit = computed(() => fitOf(this.pairs(), this.unused(), modelOf(this.way(), this.givenValue()), this.limit()));
  protected readonly rows = computed(() => rowsOf(this.pairs(), this.unused(), this.fit()));

  /** The fit when it is one and can be applied: a map that mirrors can't move arcs (D21). */
  protected readonly mirrored = computed(() => {
    const fit = this.fit();
    return fit !== null && fit.ok && fit.parameters.kind === 'affine' && fit.parameters.mirrored;
  });

  /** What the fit says in words: the largest distance left, or why there is none. */
  protected readonly summary = computed(() => {
    const fit = this.fit();
    const t = (key: string): string => this.lang.t(key);
    if (fit === null) return '';
    if (!fit.ok) return t(`app.fitRefused_${fit.reason}`).replace('{0}', String(fit.needed)).replace('{1}', String(fit.given));
    return t('app.fitSummary')
      .replace('{0}', String(fit.used))
      .replace('{1}', formatDrawingLength(worstOf(fit), this.scale(), { suffix: true }));
  });

  /** The numbers that cannot be paired, by side. */
  protected readonly ambiguous = computed(() => {
    const found = this.candidates()?.ambiguous ?? [];
    const t = (key: string): string => this.lang.t(key);
    return found.map(({ number, side, count }) => `${number} (${t(side === 'from' ? 'app.fitAmbiguousShapes' : 'app.fitAmbiguousDrawing')}: ${count})`).join(', ');
  });

  protected readonly canFit = computed(() => {
    const fit = this.fit();
    return fit !== null && fit.ok && !this.mirrored() && !this.toleranceWrong();
  });

  private form(): FitForm {
    return { way: this.way(), scale: this.givenScale(), tolerance: this.tolerance(), unused: [...this.unused()] };
  }

  protected pick(): void {
    this.submitted.emit({ action: 'pick', form: this.form() });
  }

  protected apply(): void {
    const fit = this.fit();
    if (fit === null || !fit.ok || !this.canFit()) return;
    this.submitted.emit({
      action: 'apply',
      matrix: fit.matrix,
      affine: fit.model.kind === 'affine',
      pairs: fit.used,
      worst: formatDrawingLength(worstOf(fit), this.scale(), { suffix: true }),
    });
  }

  protected save(kind: 'text' | 'html'): void {
    const fit = this.fit();
    if (fit === null || !fit.ok) return;
    const report = fitReport(fit, this.pairs(), (key) => this.lang.t(key), this.scale(), this.angleUnit());
    download(reportFile(report, kind, this.lang.language()));
  }
}
