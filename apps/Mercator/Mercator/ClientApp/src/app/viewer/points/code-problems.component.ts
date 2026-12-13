import { ChangeDetectionStrategy, Component, computed, effect, type ElementRef, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { CodeKind } from '@mintplayer/mercator-survey';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsBadgeComponent } from '@mintplayer/ng-bootstrap/badge';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import type { CodeFeatureRow } from '../../codes/code-rows';
import { retyped, type CodeCorrection, type ProblemFix, type ProblemGroup, type SurveyPoint } from './survey-reading';

/** The problems that are listed at once: a survey read with another office's library has nothing else. */
const GROUPS = 50;
/** The points of a problem that are named at first, and how many more each time. */
const POINTS = 12;
const MORE_POINTS = 60;

/** The longest code a library takes. */
const MAX_CODE = 50;

/** Tells the layer lists of two surveys apart. */
let lists = 0;

const KINDS: readonly CodeKind[] = ['Line', 'Area', 'Point'];

/** What is typed for a problem: another code for its points, or the row an unknown code gets. */
interface OpenForm {
  readonly group: string;
  readonly what: 'code' | 'row';
}

/**
 * What the codes of a survey leave open (docs/mercator_surveying_PRD.md D18): each problem with its suggestion, its points, and
 * what else can be done about it. Nothing is done by itself. A choice is for all the points of the problem, or for the one that
 * was picked among them.
 */
@Component({
  selector: 'app-code-problems',
  imports: [BsBadgeComponent, BsButtonTypeDirective, BsFormControlDirective, BsSelectComponent, BsSelectOption, FormsModule, TranslateKeyPipe],
  templateUrl: './code-problems.component.html',
  styleUrl: './code-problems.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CodeProblemsComponent {
  private readonly lang = inject(SparkLanguageService);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  readonly groups = input.required<readonly ProblemGroup[]>();
  /** The name of the library an unknown code is added to; null when only this drawing takes it. */
  readonly target = input.required<string | null>();
  /** The layers the library draws on already. */
  readonly layers = input<readonly string[]>([]);
  readonly corrected = output<readonly CodeCorrection[]>();
  /** The codes of these points are right as they are. */
  readonly right = output<readonly SurveyPoint[]>();
  readonly added = output<CodeFeatureRow>();
  /** A point was picked. */
  readonly picked = output<SurveyPoint>();

  protected readonly colors = Color;
  protected readonly kinds = KINDS;
  protected readonly maxCode = MAX_CODE;
  protected readonly layerList = `code-problem-layers-${++lists}`;
  protected readonly form = signal<OpenForm | null>(null);
  protected readonly kind = signal<CodeKind>('Line');
  private readonly pickedPoint = signal<{ readonly group: string; readonly point: string } | null>(null);
  private readonly named = signal<ReadonlyMap<string, number>>(new Map());

  protected readonly listed = computed(() => this.groups().slice(0, GROUPS));
  protected readonly unlisted = computed(() => this.groups().length - this.listed().length);

  constructor() {
    effect(() => {
      const field = this.field()?.nativeElement;
      field?.focus();
      field?.select();
    });
  }

  protected numbers({ id, points }: ProblemGroup): readonly SurveyPoint[] {
    return points.slice(0, this.named().get(id) ?? POINTS);
  }

  protected nameMore({ id }: ProblemGroup): void {
    this.named.update((held) => new Map(held).set(id, (held.get(id) ?? POINTS) + MORE_POINTS));
  }

  /** The points a choice is for. */
  protected meant({ id, points }: ProblemGroup): readonly SurveyPoint[] {
    const picked = this.pickedPoint();
    const point = picked?.group === id ? points.find((one) => one.id === picked.point) : undefined;
    return point === undefined ? points : [point];
  }

  protected isPicked({ id }: ProblemGroup, point: SurveyPoint): boolean {
    const picked = this.pickedPoint();
    return picked?.group === id && picked.point === point.id;
  }

  /** Picks one point of the problem, and by a second click all of them again. */
  protected pick(group: ProblemGroup, point: SurveyPoint): void {
    if (this.isPicked(group, point)) {
      this.pickedPoint.set(null);
      return;
    }
    this.pickedPoint.set({ group: group.id, point: point.id });
    this.picked.emit(point);
  }

  protected whatText({ kind, code }: ProblemGroup): string {
    return this.say(`app.codesProblem_${kind}`, code);
  }

  protected countText({ points }: ProblemGroup): string {
    return points.length === 1 ? this.lang.t('app.pointsCountOne') : this.say('app.pointsCount', points.length);
  }

  protected fixText(group: ProblemGroup, fix: ProblemFix): string {
    const [first, second] = this.correctionsOf(group, fix);
    if (first === undefined) return '';
    // A line whose end was forgotten is ended at its last point, which is not the one with the problem.
    if (group.kind === 'startLater') return second === undefined ? this.say('app.codesFixEnd', first.code, first.point.number) : this.say('app.codesFixEnds', fix.code);
    return this.say('app.codesFix', first.code);
  }

  protected take(group: ProblemGroup, fix: ProblemFix): void {
    this.corrected.emit(this.correctionsOf(group, fix));
  }

  protected toggle(group: ProblemGroup, what: OpenForm['what']): void {
    const open = this.form();
    const same = open?.group === group.id && open.what === what;
    this.form.set(same ? null : { group: group.id, what });
    if (!same && group.proposed !== null) this.kind.set(group.proposed.kind);
  }

  protected isOpen({ id }: ProblemGroup, what: OpenForm['what']): boolean {
    const form = this.form();
    return form?.group === id && form.what === what;
  }

  protected retype(group: ProblemGroup, typed: string): void {
    if (typed.trim() === '') return;
    this.form.set(null);
    this.corrected.emit(retyped(group, this.meant(group), typed));
  }

  protected addRow(code: string, layer: string): void {
    const word = code.trim();
    if (word === '' || word.length > MAX_CODE || /\s/u.test(word)) return;
    this.form.set(null);
    const onLayer = layer.trim();
    this.added.emit({ code: word, name: word, kind: this.kind(), layer: onLayer === '' ? null : onLayer, color: null, lineWeight: null, lineStyle: null, symbol: null, symbolSize: null });
  }

  protected say(key: string, ...values: (string | number)[]): string {
    const language = this.lang.language();
    return values.reduce<string>((text, value, i) => text.replace(`{${i}}`, typeof value === 'number' ? value.toLocaleString(language) : value), this.lang.t(key));
  }

  private correctionsOf(group: ProblemGroup, { corrections }: ProblemFix): CodeCorrection[] {
    return this.meant(group).flatMap((point) => corrections.get(point.id) ?? []);
  }
}
