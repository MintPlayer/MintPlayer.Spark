import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { CodeWriting } from '@mintplayer/mercator-survey';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import type { CodeLibrariesService } from '../../codes/code-libraries.service';
import { KEPT } from './survey-codes-host';
import type { FeatureCodes } from './survey-codes.protocol';
import { linesOf, type SurveyPoint, type SurveyReading } from './survey-reading';

/** The ways of writing a code, by the key of their name. */
const WRITINGS: readonly { readonly writing: CodeWriting; readonly name: string }[] = [
  { writing: 'Glued', name: 'app.codesWritingGlued' },
  { writing: 'Spaced', name: 'app.codesWritingSpaced' },
];

/**
 * Which library a survey's codes are read with, and how they are written (docs/mercator_surveying_PRD.md D13, D15): with how
 * many of them it knows, and how many lines each way of writing gives.
 */
@Component({
  selector: 'app-code-library-choice',
  imports: [BsAlertComponent, BsButtonTypeDirective, BsSelectComponent, BsSelectOption, FormsModule, TranslateKeyPipe],
  templateUrl: './code-library-choice.component.html',
  styleUrl: './code-library-choice.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CodeLibraryChoiceComponent {
  private readonly lang = inject(SparkLanguageService);

  /** Tells the fields of two surveys apart. */
  readonly name = input.required<string>();
  readonly source = input.required<Pick<CodeLibrariesService, 'libraries' | 'state' | 'load'>>();
  readonly points = input.required<readonly SurveyPoint[]>();
  /** The id of a library, `KEPT`, or null for none. */
  readonly chosen = input.required<string | null>();
  /** What the chosen library has for these points; null without one. */
  readonly codes = input.required<FeatureCodes | null>();
  readonly reading = input.required<SurveyReading | null>();
  /** The name of the library the survey was drawn with; null when it wasn't. */
  readonly kept = input<string | null>(null);
  readonly chosenChange = output<string | null>();
  readonly writingChange = output<CodeWriting>();

  protected readonly colors = Color;
  protected readonly keptId = KEPT;
  protected readonly writings = computed(() => {
    const codes = this.codes();
    if (codes === null) return [];
    return WRITINGS.map(({ writing, name }) => ({ writing, text: this.say(name, linesOf(this.points(), { ...codes, writing })) }));
  });

  protected say(key: string, ...values: (string | number)[]): string {
    const language = this.lang.language();
    return values.reduce<string>((text, value, i) => text.replace(`{${i}}`, typeof value === 'number' ? value.toLocaleString(language) : value), this.lang.t(key));
  }
}
