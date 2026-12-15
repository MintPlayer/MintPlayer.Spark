import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import type { AnnotContext, DimStyle } from '@mintplayer/mercator-annotate';
import { defaultDimStyle } from '@mintplayer/mercator-annotate';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { AnnotPictureComponent } from './annot-picture.component';
import { dimensionPicture } from './annot-samples';
import { differingKeys } from './dim-fields';
import { DimFieldsComponent } from './dim-fields.component';
import { overrideAnswer, startValues, type DimOverridesData } from './dim-overrides';

/**
 * DIMOVERRIDE's form (annotation PRD D4, F10): the same fields as the style form, for the selected dimensions only. A field that
 * differs from the style is marked, and "as in the style" puts it back. It answers what is the dimensions' own now.
 */
@Component({
  selector: 'app-dim-overrides-dialog',
  imports: [AnnotPictureComponent, BsButtonTypeDirective, BsFormComponent, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, DimFieldsComponent, TranslateKeyPipe],
  templateUrl: './dim-overrides-dialog.component.html',
  styleUrl: './dim-overrides-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DimOverridesDialogComponent {
  readonly open = input.required<boolean>();
  readonly data = input<DimOverridesData | undefined>(undefined);
  readonly context = input<AnnotContext | null>(null);
  readonly submitted = output<Partial<DimStyle>>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly values = signal<DimStyle>(defaultDimStyle);

  protected readonly base = computed<DimStyle>(() => this.data()?.style ?? defaultDimStyle);
  protected readonly fields = computed(() => this.data()?.fields ?? []);
  protected readonly unitsPerMetre = computed(() => this.data()?.unitsPerMetre ?? 1);
  protected readonly scale = computed(() => this.data()?.scale ?? null);
  protected readonly count = computed(() => this.data()?.count ?? 0);
  protected readonly own = computed(() => differingKeys(this.fields(), this.base(), this.values()).size);
  protected readonly picture = computed(() => dimensionPicture(this.values(), this.unitsPerMetre(), this.context(), this.scale()));
  private readonly answer = computed(() => {
    const data = this.data();
    return data === undefined ? {} : overrideAnswer(data, this.values());
  });
  protected readonly canApply = computed(() => Object.keys(this.answer()).length > 0);

  constructor() {
    effect(() => {
      const data = this.data();
      if (this.open() && data !== undefined) untracked(() => this.values.set(startValues(data)));
    });
  }

  protected change(changes: Partial<DimStyle>): void {
    this.values.update((v) => ({ ...v, ...changes }));
  }

  protected reset(key: keyof DimStyle): void {
    this.values.update((v) => ({ ...v, [key]: this.base()[key] }));
  }

  protected apply(): void {
    if (this.canApply()) this.submitted.emit(this.answer());
  }
}
