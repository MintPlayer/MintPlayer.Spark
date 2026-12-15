import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, output, signal, untracked } from '@angular/core';
import type { CodeWriting } from '@mintplayer/mercator-survey';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import type { CodeFeatureRow } from '../../codes/code-rows';
import { CodeLibraryChoiceComponent } from './code-library-choice.component';
import { CodeProblemsComponent } from './code-problems.component';
import type { Survey, SurveyCodesHost } from './survey-codes-host';

/** What a redraw does, with the colour the drawing shows it in. */
interface PlanLine {
  readonly kind: 'add' | 'change' | 'remove' | 'points' | 'by-hand' | 'erased' | 'locked';
  readonly text: string;
}

/**
 * The codes of the drawing's surveys, in the points window (docs/mercator_surveying_PRD.md D13, D17, D18): the library they are
 * read with, what they leave open, and the redraw of their lines, which is shown in the drawing before it is done.
 */
@Component({
  selector: 'app-survey-codes-panel',
  imports: [BsAlertComponent, BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, CodeLibraryChoiceComponent, CodeProblemsComponent, TranslateKeyPipe],
  templateUrl: './survey-codes-panel.component.html',
  styleUrl: './survey-codes-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SurveyCodesPanelComponent {
  private readonly lang = inject(SparkLanguageService);

  readonly host = input.required<SurveyCodesHost>();
  /** A point of a problem was picked, by its handle. */
  readonly picked = output<string>();

  protected readonly colors = Color;
  /** Why a code could not be added to the library. */
  protected readonly refused = signal<string | null>(null);

  protected readonly changedText = computed(() => {
    const changed = this.host().changed();
    if (changed === 0) return '';
    return changed === 1 ? this.lang.t('app.codesChangedOne') : this.say('app.codesChanged', changed);
  });
  protected readonly planned = computed<readonly PlanLine[]>(() => {
    const done = this.host().plan()?.done;
    if (done === undefined) return [];
    const counts: readonly (readonly [PlanLine['kind'], string, number])[] = [
      ['add', 'app.codesPlanAdded', done.added],
      ['change', 'app.codesPlanChanged', done.changed],
      ['remove', 'app.codesPlanRemoved', done.removed],
      ['points', 'app.codesPlanPoints', done.points],
      ['by-hand', 'app.codesPlanByHand', done.byHand.length],
      ['erased', 'app.codesPlanErased', done.erased],
    ];
    const lines = counts.filter(([, , count]) => count > 0).map(([kind, key, count]): PlanLine => ({ kind, text: this.say(key, count) }));
    return done.locked.length === 0 ? lines : [...lines, { kind: 'locked', text: this.say('app.codesPlanLocked', done.locked.join(', ')) }];
  });

  constructor() {
    effect(() => {
      const host = this.host();
      untracked(() => void host.libraries.load());
    });
    // What is looked at follows the corrections: each of them changes the points.
    effect(() => {
      const host = this.host();
      if (!host.previewing()) return;
      host.surveys();
      host.all();
      untracked(() => void host.look());
    });
    inject(DestroyRef).onDestroy(() => this.host().cancel());
  }

  protected look(): void {
    // The effect asks for the plan.
    this.host().previewing.set(true);
  }

  protected choose(survey: Survey, library: string | null): void {
    this.host().choose(survey, { library, writing: undefined });
  }

  protected write(survey: Survey, writing: CodeWriting): void {
    this.host().choose(survey, { writing });
  }

  protected async add({ codes }: Survey, row: CodeFeatureRow): Promise<void> {
    if (codes !== null) this.refused.set(await this.host().add(codes.library, row));
  }

  protected targetOf({ codes }: Survey): string | null {
    return codes === null ? null : this.host().targetOf(codes.library);
  }

  protected layersOf({ codes }: Survey): string[] {
    return [...new Set((codes?.rows ?? []).flatMap(({ layer }) => layer ?? []))].sort((a, b) => a.localeCompare(b));
  }

  protected nameOf({ runs, points }: Survey): string {
    const numbers = runs.filter((run) => run !== null);
    return numbers.length === 0 ? this.say('app.codesSurveyNone', points.length) : this.say('app.codesSurvey', numbers.join(', '), points.length);
  }

  protected say(key: string, ...values: (string | number)[]): string {
    const language = this.lang.language();
    return values.reduce<string>((text, value, i) => text.replace(`{${i}}`, typeof value === 'number' ? value.toLocaleString(language) : value), this.lang.t(key));
  }
}
