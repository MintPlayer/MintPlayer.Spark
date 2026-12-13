import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { formatDrawingLength, isWorldUcs, type ReadoutAngleUnit, type LengthScale, type Ucs } from '@mintplayer/mercator-core';
import { pointAfterShape, type PasteAxes, type PasteMirror, type PasteShape, type PasteSpecialAnswer } from '@mintplayer/mercator-snap';
import { pairByNumber } from '@mintplayer/mercator-survey';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { download, fitReport, reportFile } from './fit-report';
import { FitPairsTableComponent } from './fit-pairs-table.component';
import { fitOf, rowsOf, worstOf, type FitPair } from './fit-rows';
import type { PasteInfo } from './fit.protocol';

type Place = 'own' | 'point' | 'numbers';

/**
 * Paste special's window (docs/mercator_surveying_PRD.md D31, #759): the scale in percent, the mirror, the axes, and the place.
 * They work in this order, all in the active coordinate system: the axes, the mirror, the scale, then the place. A place by
 * numbers shows the table of pairs, as FITPOINTS does.
 */
@Component({
  selector: 'app-paste-special-dialog',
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
  templateUrl: './paste-special-dialog.component.html',
  // The fields stand as in Quick select.
  styleUrl: '../quick-select.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PasteSpecialDialogComponent {
  private readonly lang = inject(SparkLanguageService);

  readonly open = input.required<boolean>();
  /** What the clipboard holds: undefined while the worker reads it, null when it is empty. */
  readonly info = input<PasteInfo | null | undefined>(undefined);
  readonly ucs = input.required<Ucs>();
  readonly scale = input.required<LengthScale>();
  readonly angleUnit = input.required<ReadoutAngleUnit>();
  readonly submitted = output<PasteSpecialAnswer>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly percent = signal('100');
  protected readonly mirror = signal<PasteMirror>('none');
  protected readonly axes = signal<PasteAxes>('none');
  protected readonly place = signal<Place>('point');
  protected readonly keepScale = signal(true);
  protected readonly unused = signal<ReadonlySet<string>>(new Set());

  constructor() {
    // Each time the window opens it starts anew: a paste special is rarely the same twice.
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.percent.set('100');
        this.mirror.set('none');
        this.axes.set('none');
        this.place.set('point');
        this.keepScale.set(true);
        this.unused.set(new Set());
      });
    });
  }

  /** The name of the system whose axes count. */
  protected readonly systemName = computed(() => {
    const ucs = this.ucs();
    return ucs.name ?? this.lang.t(isWorldUcs(ucs) ? 'app.pasteSpecialWorld' : 'app.pasteSpecialTemporary');
  });

  private readonly percentValue = computed(() => {
    const value = Number(this.percent().trim().replace(',', '.').replace(/%$/u, ''));
    return Number.isFinite(value) && value > 0 ? value : null;
  });
  protected readonly percentWrong = computed(() => this.percentValue() === null);

  private readonly shape = computed<PasteShape | null>(() => {
    const percent = this.percentValue();
    return percent === null ? null : { axes: this.axes(), mirror: this.mirror(), percent };
  });

  /** The pairs the numbers give: where the clipboard's points stand after the changes, and the points of the drawing. */
  private readonly paired = computed(() => {
    const info = this.info();
    const shape = this.shape();
    if (info == null || shape === null) return { pairs: [] as FitPair[], ambiguous: '' };
    const ucs = this.ucs();
    const from = info.points.flatMap((point) => {
      const at = pointAfterShape(shape, ucs, point);
      return at === null ? [] : [{ number: point.number, x: at[0], y: at[1] }];
    });
    const found = pairByNumber(from, info.targets);
    const t = (key: string): string => this.lang.t(key);
    return {
      pairs: found.pairs.map((pair): FitPair => ({ key: `#${pair.number}`, label: pair.number, from: pair.from, to: pair.to })),
      ambiguous: found.ambiguous.map(({ number, side, count }) => `${number} (${t(side === 'from' ? 'app.fitAmbiguousClipboard' : 'app.fitAmbiguousDrawing')}: ${count})`).join(', '),
    };
  });
  protected readonly pairs = computed(() => this.paired().pairs);
  protected readonly ambiguous = computed(() => this.paired().ambiguous);

  protected readonly fit = computed(() => (this.place() === 'numbers' ? fitOf(this.pairs(), this.unused(), { kind: 'helmert', scale: this.keepScale() ? 1 : 'free' }, null) : null));
  protected readonly rows = computed(() => rowsOf(this.pairs(), this.unused(), this.fit()));

  protected readonly summary = computed(() => {
    const fit = this.fit();
    if (fit === null) return '';
    const t = (key: string): string => this.lang.t(key);
    if (!fit.ok) return t(`app.fitRefused_${fit.reason}`).replace('{0}', String(fit.needed)).replace('{1}', String(fit.given));
    return t('app.fitSummary')
      .replace('{0}', String(fit.used))
      .replace('{1}', formatDrawingLength(worstOf(fit), this.scale(), { suffix: true }));
  });

  protected readonly canPaste = computed(() => {
    if (this.info() == null || this.shape() === null) return false;
    if (this.place() !== 'numbers') return true;
    const fit = this.fit();
    return fit !== null && fit.ok;
  });

  protected apply(): void {
    const shape = this.shape();
    if (shape === null || !this.canPaste()) return;
    const fit = this.fit();
    const place = this.place();
    this.submitted.emit({ shape, where: place === 'numbers' && fit !== null && fit.ok ? { kind: 'numbers', matrix: fit.matrix } : place === 'point' ? { kind: 'point' } : { kind: 'own' } });
  }

  protected save(kind: 'text' | 'html'): void {
    const fit = this.fit();
    if (fit === null || !fit.ok) return;
    const report = fitReport(fit, this.pairs(), (key) => this.lang.t(key), this.scale(), this.angleUnit());
    download(reportFile(report, kind, this.lang.language()));
  }
}
