import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { AnnotContext } from '@mintplayer/mercator-annotate';
import { defaultLeaderPaperSizes, leaderStyleAtScale, type LeaderPaperSizes, type LeaderStyleAnswer } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { AnnotPictureComponent } from './annot-picture.component';
import { leaderPicture } from './annot-samples';
import { ARROW_CHOICES, arrowLabelKey, parseNumber } from './dim-fields';

/** What LEADERSTYLE gives its form (`leader-commands.ts`). */
export interface LeaderStyleData {
  readonly sizes: LeaderPaperSizes;
  readonly scale: number | null;
  readonly unitsPerMetre: number;
  /** The names of the drawing's multileader styles, and the one new leaders take (annotation PRD D29, M12). */
  readonly styles?: readonly string[];
  readonly current?: string | null;
}

/** The sizes of a leader in the order the form lists them. */
const SIZE_KEYS = ['arrowMm', 'textMm', 'textGapMm', 'landingMm'] as const;
type SizeKey = (typeof SIZE_KEYS)[number];

/**
 * LEADERSTYLE's form (annotation PRD D4, D5, M12): the arrow, the text height, the gap and the landing, in mm on paper, whether the
 * line is a curve, and a live picture of a sample leader drawn by the real builder. It answers the sizes, the arrow and the curve.
 */
@Component({
  selector: 'app-leader-style-dialog',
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
  templateUrl: './leader-style-dialog.component.html',
  styleUrl: './leader-style-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LeaderStyleDialogComponent {
  readonly open = input.required<boolean>();
  readonly data = input<LeaderStyleData | undefined>(undefined);
  readonly context = input<AnnotContext | null>(null);
  readonly submitted = output<LeaderStyleAnswer>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly arrows = ARROW_CHOICES;
  protected readonly arrowLabelKey = arrowLabelKey;
  protected readonly sizeKeys = SIZE_KEYS;
  protected readonly sizes = signal<LeaderPaperSizes>(defaultLeaderPaperSizes);
  protected readonly arrow = signal('');
  protected readonly spline = signal(false);
  /** The style the form's style actions work on, and the name a new style gets. */
  protected readonly styleName = signal('');
  protected readonly newName = signal('');
  /** The sizes whose typed text is no number. */
  protected readonly invalid = signal<ReadonlySet<SizeKey>>(new Set());

  private readonly unitsPerMetre = computed(() => this.data()?.unitsPerMetre ?? 1);
  protected readonly picture = computed(() =>
    leaderPicture(leaderStyleAtScale(this.sizes(), this.data()?.scale ?? 500, { arrow: this.arrow(), spline: this.spline() }, this.unitsPerMetre()), this.data()?.scale ?? 500, this.unitsPerMetre(), this.context()),
  );
  protected readonly canApply = computed(() => this.invalid().size === 0);
  protected readonly styles = computed(() => this.data()?.styles ?? []);
  protected readonly canMakeNew = computed(() => this.canApply() && this.newName().trim() !== '' && !this.styles().some((name) => name.toLowerCase() === this.newName().trim().toLowerCase()));
  protected readonly canUseStyle = computed(() => this.canApply() && this.styleName() !== '');

  constructor() {
    effect(() => {
      const data = this.data();
      if (!this.open() || data === undefined) return;
      untracked(() => {
        this.sizes.set(data.sizes);
        this.arrow.set('');
        this.spline.set(false);
        this.styleName.set(data.current ?? data.styles?.[0] ?? '');
        this.newName.set('');
        this.invalid.set(new Set());
      });
    });
  }

  protected labelKey(key: SizeKey): string {
    return `app.leaderSize_${key}`;
  }

  protected size(key: SizeKey, text: string): void {
    const n = parseNumber(text);
    const ok = Number.isFinite(n) && n >= 0;
    this.invalid.update((set) => {
      const next = new Set(set);
      if (ok) next.delete(key);
      else next.add(key);
      return next;
    });
    if (ok) this.sizes.update((s) => ({ ...s, [key]: n }));
  }

  protected apply(): void {
    if (this.canApply()) this.submitted.emit({ sizes: this.sizes(), arrow: this.arrow(), spline: this.spline() });
  }

  /** The style actions (annotation PRD D29, M12): a new style from the chosen one, the chosen one with these values, or the one new leaders take. */
  protected styleAction(action: 'new' | 'change' | 'current'): void {
    const answer = { sizes: this.sizes(), arrow: this.arrow(), spline: this.spline(), action };
    if (action === 'new' && this.canMakeNew()) this.submitted.emit({ ...answer, name: this.newName().trim(), from: this.styleName() === '' ? null : this.styleName() });
    else if (action !== 'new' && this.canUseStyle()) this.submitted.emit({ ...answer, name: this.styleName() });
  }
}
