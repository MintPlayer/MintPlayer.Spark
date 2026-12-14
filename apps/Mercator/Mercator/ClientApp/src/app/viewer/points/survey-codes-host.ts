import { computed, signal } from '@angular/core';
import { codeMark } from '@mintplayer/mercator-cad';
import { codeFit, CodeReader, type CodeWriting } from '@mintplayer/mercator-survey';
import { BUILT_IN_LINETYPES } from '@mintplayer/mercator-render';
import type { PropertyChange, SelectedEntity } from '@mintplayer/mercator-snap';
import type { CodeLibrariesService } from '../../codes/code-libraries.service';
import type { CodeFeatureRow, CodeLibrary } from '../../codes/code-rows';
import type { StyleLibraryService } from '../styles/style-library.service';
import { NO_USES } from '../styles/style-uses';
import type { ViewRequest, ViewResponse } from '../view.protocol';
import type { PointLabelNames } from './point-label-names';
import type { PointsHost } from './points-host';
import type { CodesDrawn, CodesToDraw, FeatureCodes } from './survey-codes.protocol';
import { bestLibrary, codesOfLibrary, readSurvey, tableOf, withRows, type CodeCorrection, type SurveyPoint, type SurveyReading } from './survey-reading';

// The page's side of the lines that are drawn from a survey's codes (docs/mercator_surveying_PRD.md D13, D15 to D18): which codes
// each survey of the drawing is read with, what they leave open, and the redraw that is looked at before it is done.

/** What it needs of the viewer. */
export interface SurveyCodesPage {
  send(request: ViewRequest): void;
  /** The sketch in view, by its block record. */
  owner(): string | null;
  /** Whether this tab changes the drawing; says so when it doesn't. */
  mayEdit(): boolean;
  currentStyle(): readonly PropertyChange[];
  pointLabels(): PointLabelNames;
  select(entities: readonly SelectedEntity[]): void;
  /** The preview came or went. */
  redraw(): void;
  /** A redraw was done. */
  drawn(done: CodesDrawn): void;
}

/** Read with the codes the drawing keeps, and not with a library as it is now. No library has this id. */
export const KEPT = 'kept';

/** What was chosen for a survey; what is left out is as the drawing has it. */
interface SurveyChoice {
  readonly library?: string | null;
  readonly writing?: CodeWriting;
}

/** Surveys of the sketch in view that are read with the same codes. */
export interface Survey {
  readonly key: string;
  readonly runs: FeatureCodes['runs'];
  readonly points: readonly SurveyPoint[];
  /** The codes its lines were drawn with; null when none was drawn yet. */
  readonly kept: FeatureCodes | null;
  /** `KEPT`, the id of a library, or null for none. */
  readonly chosen: string | null;
  /** Null when no codes are chosen, or the library isn't there. */
  readonly codes: FeatureCodes | null;
  readonly reading: SurveyReading | null;
}

/** What a redraw would do. */
export type CodesPlan = Pick<Extract<ViewResponse, { type: 'codesPlanned' }>, 'add' | 'remove' | 'byHand'> & { readonly done: CodesDrawn };

type Answer = Extract<ViewResponse, { type: 'codesPlanned' | 'codesDrawn' }>;

export class SurveyCodesHost {
  private readonly kept = signal<readonly FeatureCodes[]>([]);
  private readonly choices = signal<ReadonlyMap<string, SurveyChoice>>(new Map());
  /** Codes for this drawing alone, by the library they are read beside: one that is a starter, or that is gone. */
  private readonly extra = signal<ReadonlyMap<string, readonly CodeFeatureRow[]>>(new Map());
  private asked = 0;
  private readonly answers = new Map<number, (answer: Answer | null) => void>();

  /** Whether the points window shows the codes, and not its list. */
  readonly shown = signal(false);
  /** Whether a redraw is being looked at. */
  readonly previewing = signal(false);
  /** Also the lines that were changed or erased by hand. */
  readonly all = signal(false);
  readonly plan = signal<CodesPlan | null>(null);
  readonly state = signal<'ready' | 'planning' | 'drawing' | 'failed'>('ready');

  readonly surveys = computed<readonly Survey[]>(() => {
    this.points.revision();
    const owner = this.page.owner();
    if (owner === null) return [];
    const runs = new Map<number | null, SurveyPoint[]>();
    for (const { handle, number, x, y, code, run, drawn, checked } of this.points.table.inOrder(owner)) {
      const point = { id: handle, number, x, y, code, run, drawn, checked };
      const own = runs.get(run ?? null);
      if (own === undefined) runs.set(run ?? null, [point]);
      else own.push(point);
    }
    const kept = this.kept();
    const sets = kept.map((codes) => ({ codes: codes as FeatureCodes | null, runs: codes.runs.filter((run) => runs.has(run)) }));
    sets.push({ codes: null, runs: [...runs].filter(([run, points]) => points.some(({ code }) => code !== '') && !kept.some((codes) => codes.runs.includes(run))).map(([run]) => run) });
    return sets.filter((set) => set.runs.length > 0).map(({ codes, runs: own }) => this.surveyOf(codes, own, own.flatMap((run) => runs.get(run)!)));
  });
  readonly problems = computed(() => this.surveys().reduce((sum, { reading }) => sum + (reading?.problems ?? 0), 0));
  /** The codes that changed since their lines were drawn. With another library than the drawing's, that says nothing. */
  readonly changed = computed(() => this.surveys().reduce((sum, { chosen, reading }) => sum + (chosen === KEPT ? (reading?.changed ?? 0) : 0), 0));
  readonly drawable = computed(() => this.surveys().some(({ codes }) => codes !== null));

  constructor(
    private readonly page: SurveyCodesPage,
    private readonly points: PointsHost,
    readonly libraries: Pick<CodeLibrariesService, 'libraries' | 'state' | 'load' | 'add'>,
    private readonly styles: Pick<StyleLibraryService, 'refresh' | 'entry' | 'usesOf'>,
  ) {}

  /** The drawing has opened, again perhaps. The worker tells of its codes next. */
  opened(): void {
    this.answers.forEach((answer) => answer(null));
    this.answers.clear();
    this.kept.set([]);
    this.choices.set(new Map());
    this.extra.set(new Map());
    this.cancel();
  }

  receive(message: Extract<ViewResponse, { type: 'surveyCodes' }> | Answer): void {
    if (message.type === 'surveyCodes') {
      this.kept.set(message.codes);
      return;
    }
    this.answers.get(message.seq)?.(message);
    this.answers.delete(message.seq);
  }

  /** Whether the drawing has lines that were drawn with this library. */
  keeps(library: string): boolean {
    return this.kept().some((codes) => codes.library === library);
  }

  choose({ key }: Survey, choice: SurveyChoice): void {
    this.choices.update((held) => new Map(held).set(key, { ...held.get(key), ...choice }));
  }

  /** The codes a library has for these surveys, with those that were added for this drawing alone. */
  codesOf(library: CodeLibrary, writing: CodeWriting, runs: FeatureCodes['runs']): FeatureCodes {
    return codesOfLibrary(library, writing, this.extra().get(library.id) ?? [], runs);
  }

  /** The name of the library that a code is added to; null when only this drawing takes it. */
  targetOf(library: string): string | null {
    return this.own(library)?.name ?? null;
  }

  /** Adds a code to a library of the user's, or beside another one for this drawing. Answers why not, or null. */
  async add(library: string, row: CodeFeatureRow): Promise<string | null> {
    if (this.own(library) !== undefined) return this.libraries.add(library, [row]);
    this.extra.update((held) => new Map(held).set(library, [...(held.get(library) ?? []), row]));
    return null;
  }

  correct(corrections: readonly CodeCorrection[]): void {
    this.change(corrections.map(({ point, code }) => ({ handle: point.id, code })));
  }

  /** The codes of these points are right as they are. */
  right(points: readonly SurveyPoint[]): void {
    this.change(points.map(({ id, code }) => ({ handle: id, checked: codeMark(code) })));
  }

  /** These codes, and what of the user's style drawings the rows name that `written` uses. */
  async toDraw(codes: FeatureCodes, written: Iterable<string>): Promise<CodesToDraw> {
    const reader = new CodeReader(codes);
    const keys = new Set<string>();
    for (const code of written) {
      const { row } = reader.read(code);
      if (row?.symbol != null) keys.add(row.symbol);
      if (row?.lineStyle != null) keys.add(row.lineStyle);
    }
    if (keys.size === 0) return { codes, uses: NO_USES };
    await this.styles.refresh();
    const items = [...keys].filter((key) => this.styles.entry(key) !== undefined);
    return { codes, uses: this.styles.usesOf(items, BUILT_IN_LINETYPES.map(({ name }) => name).filter((name) => keys.has(name))) };
  }

  /** Works out what a redraw would do, and shows it. A later call makes the answer to an earlier one void. */
  async look(): Promise<void> {
    // What it draws changes the points, which is no reason to look again.
    if (this.state() === 'drawing') return;
    const draw = this.surveys().flatMap(({ codes }) => (codes === null ? [] : [{ codes, uses: NO_USES }]));
    const owner = this.page.owner();
    if (owner === null || draw.length === 0) {
      this.cancel();
      return;
    }
    this.previewing.set(true);
    this.state.set('planning');
    const seq = ++this.asked;
    const answer = await this.ask({ type: 'planCodes', seq, owner, draw, all: this.all(), current: this.page.currentStyle() });
    if (seq !== this.asked || !this.previewing()) return;
    const planned = answer?.type === 'codesPlanned' && answer.done !== null ? { done: answer.done, add: answer.add, remove: answer.remove, byHand: answer.byHand } : null;
    this.state.set(planned === null ? 'failed' : 'ready');
    this.show(planned);
  }

  /** Does what was looked at. */
  async draw(): Promise<void> {
    const owner = this.page.owner();
    if (owner === null || !this.page.mayEdit()) return;
    const surveys = this.surveys().filter(({ codes }) => codes !== null);
    this.state.set('drawing');
    const seq = ++this.asked;
    const draw: CodesToDraw[] = [];
    for (const { codes, points } of surveys) draw.push(await this.toDraw(codes!, points.map(({ code }) => code)));
    // Another drawing may have been opened meanwhile.
    if (seq !== this.asked) return;
    const answer = await this.ask({ type: 'drawCodes', seq, name: 'redrawCodes', owner, draw, all: this.all(), current: this.page.currentStyle(), pointLabels: this.page.pointLabels() });
    if (seq !== this.asked) return;
    if (answer?.type !== 'codesDrawn' || answer.done === null) {
      this.state.set('failed');
      return;
    }
    // The drawing keeps these codes now.
    this.choices.update((held) => new Map([...held].filter(([key]) => !surveys.some((survey) => survey.key === key))));
    this.cancel();
    this.page.drawn(answer.done);
  }

  cancel(): void {
    this.asked++;
    this.previewing.set(false);
    this.all.set(false);
    this.state.set('ready');
    this.show(null);
  }

  /** Selects the lines that were changed by hand: a redraw leaves them alone. */
  selectByHand(): void {
    this.page.select(this.plan()?.done.byHand ?? []);
  }

  private show(plan: CodesPlan | null): void {
    this.plan.set(plan);
    this.page.redraw();
  }

  private ask(request: Extract<ViewRequest, { type: 'planCodes' | 'drawCodes' }>): Promise<Answer | null> {
    return new Promise((resolve) => {
      this.answers.set(request.seq, resolve);
      this.page.send(request);
    });
  }

  private change(changes: Extract<ViewRequest, { type: 'changeCodes' }>['changes']): void {
    if (changes.length > 0 && this.page.mayEdit()) this.page.send({ type: 'changeCodes', name: 'changeCodes', changes, pointLabels: this.page.pointLabels() });
  }

  private find(id: string): CodeLibrary | undefined {
    return this.libraries.libraries().find((library) => library.id === id);
  }

  private own(id: string): CodeLibrary | undefined {
    const library = this.find(id);
    return library?.starter === false ? library : undefined;
  }

  private surveyOf(kept: FeatureCodes | null, runs: FeatureCodes['runs'], points: readonly SurveyPoint[]): Survey {
    const key = runs.join();
    const choice = this.choices().get(key);
    const chosen = choice?.library === undefined ? (kept === null ? this.bestFor(points) : KEPT) : choice.library;
    const codes = this.chosenCodes(kept, runs, points, chosen, choice?.writing);
    const others = this.libraries.libraries().filter(({ id }) => id !== codes?.library);
    return { key, runs, points, kept, chosen, codes, reading: codes === null ? null : readSurvey(points, codes, others) };
  }

  /**
   * The library a survey that has no lines yet starts with: the one that fits it best, as in the import window (the survey upload's
   * D14). Only where the codes are shown: until then nobody asked for lines, and the points have no problems.
   */
  private bestFor(points: readonly SurveyPoint[]): string | null {
    if (!this.shown()) return null;
    const written = points.flatMap(({ code }) => (code === '' ? [] : [code]));
    const libraries = [...this.libraries.libraries()].sort((a, b) => Number(this.keeps(b.id)) - Number(this.keeps(a.id)));
    return bestLibrary(written, libraries)?.library.id ?? null;
  }

  private chosenCodes(kept: FeatureCodes | null, runs: FeatureCodes['runs'], points: readonly SurveyPoint[], chosen: string | null, writing: CodeWriting | undefined): FeatureCodes | null {
    if (chosen === null) return null;
    if (chosen !== KEPT) {
      const library = this.find(chosen);
      if (library === undefined) return null;
      return this.codesOf(library, writing ?? codeFit(points.map(({ code }) => code), tableOf(library)).writing, runs);
    }
    if (kept === null) return null;
    // A code the survey didn't have is the library's of today; one that it has stays as it was drawn (D16).
    const more = [...(this.find(kept.library)?.features ?? []), ...(this.extra().get(kept.library) ?? [])];
    return { ...kept, runs, rows: withRows(kept.rows, more), writing: writing ?? kept.writing };
  }
}
