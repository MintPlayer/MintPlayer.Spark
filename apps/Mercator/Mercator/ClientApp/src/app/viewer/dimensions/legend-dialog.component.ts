import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { parseNumber } from './dim-fields';
import { legendAnswer, legendKindKey, setAll, setName, setOn, startLegend, type LegendAnswer, type LegendDialogData, type LegendForm } from './legend-form';

/**
 * LEGEND's form (annotation PRD D8, M11): the symbols, line styles and hatch patterns the drawing uses, each ticked to go into the legend,
 * with a name that can be changed, a title and the text height. The legend is made again when what the drawing uses changes.
 */
@Component({
  selector: 'app-legend-dialog',
  imports: [BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsFormControlDirective, BsGridColumnDirective, BsGridComponent, BsGridRowDirective, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, TranslateKeyPipe],
  templateUrl: './legend-dialog.component.html',
  styleUrl: './legend-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LegendDialogComponent {
  readonly open = input.required<boolean>();
  readonly data = input<LegendDialogData | undefined>(undefined);
  readonly submitted = output<LegendAnswer>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly form = signal<LegendForm | null>(null);
  protected readonly heightInvalid = signal(false);
  protected readonly kindKey = legendKindKey;

  protected readonly ticked = computed(() => this.form()?.choices.filter((c) => c.on).length ?? 0);
  protected readonly canApply = computed(() => this.ticked() > 0 && !this.heightInvalid());

  constructor() {
    effect(() => {
      const data = this.data();
      if (!this.open() || data === undefined) return;
      untracked(() => {
        this.form.set(startLegend(data));
        this.heightInvalid.set(false);
      });
    });
  }

  protected tick(index: number, on: boolean): void {
    this.form.update((f) => (f === null ? f : setOn(f, index, on)));
  }

  protected rename(index: number, name: string): void {
    this.form.update((f) => (f === null ? f : setName(f, index, name)));
  }

  protected tickAll(on: boolean): void {
    this.form.update((f) => (f === null ? f : setAll(f, on)));
  }

  protected setTitle(title: string): void {
    this.form.update((f) => (f === null ? f : { ...f, title }));
  }

  protected setHeight(text: string): void {
    const n = parseNumber(text);
    const ok = Number.isFinite(n) && n > 0 && n <= 50;
    this.heightInvalid.set(!ok);
    if (ok) this.form.update((f) => (f === null ? f : { ...f, textHeightMm: n }));
  }

  protected apply(): void {
    const form = this.form();
    if (form !== null && this.canApply()) this.submitted.emit(legendAnswer(form));
  }
}
