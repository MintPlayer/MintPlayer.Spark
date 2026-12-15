import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { defaultLabelForm, type LabelDialogData, type LabelFormOptions } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { AnnotPictureComponent } from './annot-picture.component';
import { labelsPicture } from './annot-samples';
import { parseNumber } from './dim-fields';

/**
 * LABELS' form (annotation PRD D7, M4): which labels (the lengths of the sides, the names of the corners), outside or inside the line, the
 * decimals, the height on paper and the decimal sign, with a small picture of a parcel that has them. It answers the form's choices.
 */
@Component({
  selector: 'app-boundary-labels-dialog',
  imports: [
    AnnotPictureComponent,
    BsButtonTypeDirective,
    BsCheckboxComponent,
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
    FormsModule,
    TranslateKeyPipe,
  ],
  templateUrl: './boundary-labels-dialog.component.html',
  styleUrl: './boundary-labels-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BoundaryLabelsDialogComponent {
  readonly open = input.required<boolean>();
  readonly data = input<LabelDialogData | undefined>(undefined);
  readonly submitted = output<LabelFormOptions>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly form = signal<LabelFormOptions>(defaultLabelForm);
  protected readonly invalid = signal<ReadonlySet<'decimals' | 'height'>>(new Set());

  /** The picture is made in metres: a sample of 40 by 25 metres at the drawing's scale. */
  protected readonly picture = computed(() => labelsPicture(this.form(), this.data()?.scale ?? null, 1));
  protected readonly canApply = computed(() => this.invalid().size === 0 && (this.form().lengths || this.form().corners));
  protected readonly nothing = computed(() => !this.form().lengths && !this.form().corners);

  constructor() {
    effect(() => {
      const data = this.data();
      if (!this.open() || data === undefined) return;
      untracked(() => {
        this.form.set(data.defaults);
        this.invalid.set(new Set());
      });
    });
  }

  protected set<K extends keyof LabelFormOptions>(key: K, value: LabelFormOptions[K]): void {
    this.form.update((f) => ({ ...f, [key]: value }));
  }

  protected setDecimals(text: string): void {
    const n = parseNumber(text);
    const ok = Number.isInteger(n) && n >= 0 && n <= 6;
    this.mark('decimals', ok);
    if (ok) this.set('decimals', n);
  }

  protected setHeight(text: string): void {
    const n = parseNumber(text);
    const ok = Number.isFinite(n) && n > 0 && n <= 50;
    this.mark('height', ok);
    if (ok) this.set('textHeightMm', n);
  }

  protected apply(): void {
    if (this.canApply()) this.submitted.emit(this.form());
  }

  private mark(key: 'decimals' | 'height', ok: boolean): void {
    this.invalid.update((set) => {
      const next = new Set(set);
      if (ok) next.delete(key);
      else next.add(key);
      return next;
    });
  }
}
