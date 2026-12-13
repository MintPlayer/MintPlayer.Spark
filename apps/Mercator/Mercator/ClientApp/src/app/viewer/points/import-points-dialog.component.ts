import { ChangeDetectionStrategy, Component, computed, effect, type ElementRef, inject, input, model, output, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { codeMark, type ExistingPoints, type PointConflicts, type PointQuality } from '@mintplayer/mercator-cad';
import { formatLength } from '@mintplayer/mercator-core';
import { codeFit, type CodeWriting } from '@mintplayer/mercator-survey';
import {
  decodeText,
  detectEncoding,
  detectListFormat,
  fieldsOf,
  isBinary,
  isJobFile,
  isJobXml,
  linesOf,
  LIST_COLUMNS,
  LIST_SEPARATORS,
  listFormatFor,
  readCoordinateList,
  openJob,
  readJobXml,
  TEXT_ENCODINGS,
  withColumn,
  type BadLine,
  type FilePoint,
  type JobXml,
  type LineProblem,
  type ListColumn,
  type ListFormat,
  type ListResult,
  type ListSeparator,
  type TextEncoding,
} from '@mintplayer/mercator-formats';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsRadioComponent } from '@mintplayer/ng-bootstrap/radio';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import type { CodeFeatureRow } from '../../codes/code-rows';
import { showFile } from '../file-field';
import { CodeLibraryChoiceComponent } from './code-library-choice.component';
import { CodeProblemsComponent } from './code-problems.component';
import type { ImportPointsHost, PointsImported } from './import-points-host';
import { qualityText } from './quality-text';
import { lambert72 } from './job-points';
import { boxOfPoints, crsName, placementFor, placementNote, placementsIn, strayed, systemOf, type PlacedPoints, type PointPlacement } from './points-file';
import type { SurveyCodesHost } from './survey-codes-host';
import { bestLibrary, readSurvey, tableOf, type CodeCorrection, type SurveyPoint } from './survey-reading';

/** The lines the preview shows. */
const PREVIEW = 8;
/** The bad lines that are listed at once: a list read with the wrong separator has nothing else. */
const BAD_LINES = 50;
/** The numbers a sentence names. */
const NUMBERS = 12;

const SEPARATOR_NAMES: Readonly<Record<ListSeparator, string>> = { '\t': 'Tab', ';': 'Semicolon', ',': 'Comma', ' ': 'Space' };
const ENCODING_NAMES: Readonly<Record<TextEncoding, string>> = { 'utf-8': 'UTF-8', 'windows-1252': 'Windows-1252', 'utf-16le': 'UTF-16 LE', 'utf-16be': 'UTF-16 BE' };

/** The file as it was read: a list's text is decoded with the characters the user chose. */
interface OpenedFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

/** What was made of the code in a line of the file: the file itself stays as it is. */
interface Recoded {
  /** As the file has it: read otherwise, by another column or separator, it is another code. */
  readonly from: string;
  readonly to: string;
}

/** A line of the preview: its fields as they stand in the file. */
interface PreviewLine {
  readonly line: number;
  readonly fields: readonly string[];
  readonly problem: LineProblem | null;
}

/**
 * The import of survey points (docs/mercator_surveying_PRD.md D8 to D12, D29, D30): a coordinate list or a JobXML. What a list
 * looks like is told from its lines, shown in a table, and can be changed. Every line that can't be read is there to be
 * corrected, and the numbers the drawing has already are named, before anything is imported. So are the codes, which the
 * lines are drawn from (D15, D18): what they leave open can be solved here, or later in the points window.
 */
@Component({
  selector: 'app-import-points-dialog',
  imports: [
    BsAlertComponent,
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
    BsRadioComponent,
    BsSelectComponent,
    BsSelectOption,
    BsTableComponent,
    CodeLibraryChoiceComponent,
    CodeProblemsComponent,
    FormsModule,
    TranslateKeyPipe,
  ],
  templateUrl: './import-points-dialog.component.html',
  styleUrl: './import-points-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportPointsDialogComponent {
  private readonly lang = inject(SparkLanguageService);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  readonly open = model(false);
  readonly host = input.required<ImportPointsHost>();
  readonly codes = input.required<SurveyCodesHost>();
  /** A file that was dropped on the drawing: the dialog opens with it. */
  readonly dropped = input<File | null>(null);
  readonly imported = output<PointsImported>();

  protected readonly colors = Color;
  protected readonly listColumns = LIST_COLUMNS;
  protected readonly separators = LIST_SEPARATORS;
  protected readonly separatorNames = SEPARATOR_NAMES;
  protected readonly encodings = TEXT_ENCODINGS;
  protected readonly encodingNames = ENCODING_NAMES;
  protected readonly choices: readonly ExistingPoints[] = ['renumber', 'skip', 'move'];

  protected readonly file = signal<OpenedFile | null>(null);
  protected readonly encoding = signal<TextEncoding>('utf-8');
  protected readonly format = signal<ListFormat | null>(null);
  private readonly corrections = signal<ReadonlyMap<number, string>>(new Map());
  /** The instrument's job, when the file is a JobXML. */
  protected readonly job = signal<JobXml | null>(null);
  /** The file can't be read at all: the key of the reason. */
  protected readonly unreadable = signal<string | null>(null);
  /** What a refused .job was found to be, to fill into the reason (D34). */
  private readonly unreadableFound = signal('');
  /** The points of a .job whose code may differ from the JobXML's: it was changed in the field. */
  protected readonly uncertainCodes = signal<readonly string[]>([]);
  protected readonly uncheckedStations = signal<readonly string[]>([]);
  protected readonly references = signal(false);
  /** A height of exactly 0 is none (D2): Pythagoras takes no empty one, so a list that was made for it has 0 there. */
  protected readonly zeroIsNone = signal(true);
  private readonly chosenPlacement = signal<PointPlacement | null>(null);
  protected readonly existing = signal<ExistingPoints>('renumber');
  protected readonly running = signal(false);
  protected readonly failed = signal<string | null>(null);
  /** Where the points go, and the numbers that are there already; null while that is worked out. */
  protected readonly placed = signal<PlacedPoints | null>(null);
  protected readonly conflicts = signal<PointConflicts | null>(null);
  protected readonly checking = signal(false);
  protected readonly trouble = signal<'grid' | 'numbers' | null>(null);
  private working = 0;

  private readonly text = computed(() => {
    const file = this.file();
    return file === null || this.job() !== null ? '' : decodeText(file.bytes, this.encoding());
  });
  private readonly read = computed<ListResult>(() => {
    const format = this.format();
    return format === null ? { points: [], bad: [] } : readCoordinateList(this.text(), format, this.corrections());
  });
  private readonly own = computed<readonly FilePoint[]>(() => {
    const job = this.job();
    if (job === null) return this.read().points;
    return this.references() ? [...job.references, ...job.points].sort((a, b) => a.line - b.line) : job.points;
  });
  protected readonly zeros = computed(() => this.own().filter((point) => point.z === 0).length);
  private readonly recoded = signal<ReadonlyMap<number, Recoded>>(new Map());
  /** The codes that are right though they are a problem, by their line. */
  private readonly checked = signal<ReadonlyMap<number, string>>(new Map());
  protected readonly points = computed<readonly FilePoint[]>(() => {
    const zeroIsNone = this.zeroIsNone();
    const recoded = this.recoded();
    return this.own().map((point) => {
      const code = recoded.get(point.line);
      const isNew = code !== undefined && code.from === point.code;
      const isNone = zeroIsNone && point.z === 0;
      return isNew || isNone ? { ...point, ...(isNew ? { code: code.to } : {}), ...(isNone ? { z: null } : {}) } : point;
    });
  });

  // ---- the codes ----
  private readonly chosenLibrary = signal<string | null | undefined>(undefined);
  private readonly chosenWriting = signal<CodeWriting | undefined>(undefined);
  /** The codes as the file has them: a correction doesn't change which library fits them best. */
  private readonly written = computed(() => this.own().flatMap(({ code }) => (code === '' ? [] : [code])));
  protected readonly coded = computed(() => this.written().length > 0);
  /** Of two libraries that read as much, the one the drawing was drawn with, then the user's own. */
  private readonly best = computed(() => {
    const { libraries } = this.codes().libraries;
    return this.coded() ? bestLibrary(this.written(), [...libraries()].sort((a, b) => Number(this.codes().keeps(b.id)) - Number(this.codes().keeps(a.id)))) : null;
  });
  protected readonly library = computed(() => {
    const chosen = this.chosenLibrary();
    if (chosen === undefined) return this.best()?.library ?? null;
    return this.codes().libraries.libraries().find(({ id }) => id === chosen) ?? null;
  });
  protected readonly libraryCodes = computed(() => {
    const library = this.library();
    return library === null ? null : this.codes().codesOf(library, this.chosenWriting() ?? codeFit(this.written(), tableOf(library)).writing, []);
  });
  protected readonly surveyPoints = computed<readonly SurveyPoint[]>(() => {
    const checked = this.checked();
    return this.points().map(({ line, number, x, y, code }) => ({ id: String(line), number, x, y, code, checked: checked.get(line) }));
  });
  protected readonly reading = computed(() => {
    const codes = this.libraryCodes();
    if (codes === null) return null;
    return readSurvey(this.surveyPoints(), codes, this.codes().libraries.libraries().filter(({ id }) => id !== codes.library));
  });
  protected readonly layers = computed(() => [...new Set((this.libraryCodes()?.rows ?? []).flatMap(({ layer }) => layer ?? []))].sort((a, b) => a.localeCompare(b)));
  protected readonly target = computed(() => {
    const library = this.library();
    return library === null ? null : this.codes().targetOf(library.id);
  });
  /** Why a code could not be added to the library. */
  protected readonly refused = signal<string | null>(null);

  /** X or Y is in no column: nothing can be read until the user says where. */
  protected readonly unplaced = computed(() => {
    const columns = this.format()?.columns;
    return columns !== undefined && !(columns.includes('x') && columns.includes('y'));
  });
  protected readonly preview = computed<readonly PreviewLine[]>(() => {
    const format = this.format();
    if (format === null) return [];
    const problems = new Map(this.read().bad.map(({ line, problem }) => [line, problem]));
    const corrections = this.corrections();
    const shown: PreviewLine[] = [];
    const lines = linesOf(this.text());
    for (let i = format.header; i < lines.length && shown.length < PREVIEW; i++) {
      const written = corrections.get(i + 1) ?? lines[i];
      if (written.trim() !== '') shown.push({ line: i + 1, fields: fieldsOf(written, format.separator), problem: problems.get(i + 1) ?? null });
    }
    return shown;
  });
  /** What the file itself calls its columns, from the last line above the points. */
  protected readonly headings = computed<readonly string[]>(() => {
    const format = this.format();
    if (format === null || format.header === 0) return [];
    return fieldsOf(linesOf(this.text())[format.header - 1] ?? '', format.separator);
  });
  protected readonly jobPreview = computed(() => this.points().slice(0, PREVIEW));
  protected readonly bad = computed<readonly BadLine[]>(() => this.read().bad);
  protected readonly badShown = computed(() => this.bad().slice(0, BAD_LINES));
  protected readonly notFixed = computed(() => this.points().filter((point) => point.quality?.fixed === false));

  private readonly system = computed(() => systemOf(this.points(), this.job()));
  protected readonly placements = computed(() => (this.open() ? placementsIn(this.host().page.crs(), this.host().page.ucs()) : []));
  protected readonly placement = computed<PointPlacement>(() => {
    const chosen = this.chosenPlacement();
    return chosen ?? placementFor(this.system(), this.host().page.crs(), this.host().page.ucs());
  });
  protected readonly note = computed(() => (this.points().length === 0 ? null : placementNote(this.placement(), this.system(), this.host().page.crs())));
  protected readonly strayed = computed(() => {
    const placed = this.placed();
    return placed === null || this.note() === 'otherSystem' ? null : strayed(placed.points, this.host().page.drawn(), this.host().page.scale());
  });

  /** The libraries are read once, at the opening: without them the points would come in without their lines. */
  private readonly waiting = computed(() => this.coded() && ['none', 'loading'].includes(this.codes().libraries.state()));
  protected readonly ready = computed(() => !this.running() && !this.checking() && !this.waiting() && this.trouble() !== 'grid' && this.points().length > 0);

  constructor() {
    effect(() => {
      const dropped = this.dropped();
      if (dropped !== null) untracked(() => void this.take(dropped));
    });
    effect(() => {
      const field = this.field();
      const dropped = this.dropped();
      if (field !== undefined && dropped !== null) showFile(field.nativeElement, dropped);
    });
    // A closed dialog keeps nothing: the file is the client's.
    effect(() => {
      if (!this.open()) untracked(() => this.clear());
      else untracked(() => void this.codes().libraries.load());
    });
    effect(() => {
      const points = this.points();
      const placement = this.placement();
      if (this.open()) untracked(() => void this.prepare(points, placement));
    });
  }

  protected pick(event: Event): void {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (file !== undefined) void this.take(file);
  }

  /** A file let go on the dialog: without this, the browser would leave the drawing for it. */
  protected drop(event: DragEvent): void {
    event.preventDefault();
    const file = event.dataTransfer?.files[0];
    if (file === undefined || this.running()) return;
    showFile(this.field()!.nativeElement, file);
    void this.take(file);
  }

  protected setEncoding(encoding: TextEncoding): void {
    this.encoding.set(encoding);
  }

  protected setSeparator(separator: ListSeparator): void {
    // A comma between the fields can't be in the numbers too.
    this.reformat(separator, separator === ',' ? '.' : this.format()!.decimal);
  }

  protected setDecimal(decimal: '.' | ','): void {
    this.reformat(this.format()!.separator, decimal);
  }

  protected setHeader(text: string): void {
    const header = Number(text);
    if (Number.isInteger(header) && header >= 0) this.format.update((format) => format && { ...format, header });
  }

  protected setColumn(at: number, column: ListColumn): void {
    this.format.update((format) => format && { ...format, columns: withColumn(format.columns, at, column) });
  }

  protected exchange(): void {
    this.format.update((format) => format && { ...format, columns: format.columns.map((column) => (column === 'x' ? 'y' : column === 'y' ? 'x' : column)) });
  }

  protected correct(line: number, text: string): void {
    this.corrections.update((held) => new Map([...held, [line, text]]));
  }

  protected chooseLibrary(library: string | null): void {
    this.chosenLibrary.set(library);
    this.chosenWriting.set(undefined);
  }

  protected setWriting(writing: CodeWriting): void {
    this.chosenWriting.set(writing);
  }

  /** Gives points another code than the file's. */
  protected recode(corrections: readonly CodeCorrection[]): void {
    const own = new Map(this.own().map((point) => [point.line, point.code]));
    this.recoded.update((held) => new Map([...held, ...corrections.map(({ point, code }): [number, Recoded] => [Number(point.id), { from: own.get(Number(point.id)) ?? '', to: code }])]));
  }

  protected setRight(points: readonly SurveyPoint[]): void {
    this.checked.update((held) => new Map([...held, ...points.map(({ id, code }): [number, string] => [Number(id), codeMark(code)])]));
  }

  protected async addCode(row: CodeFeatureRow): Promise<void> {
    const library = this.library();
    if (library !== null) this.refused.set(await this.codes().add(library.id, row));
  }

  protected setPlacement(placement: PointPlacement): void {
    this.chosenPlacement.set(placement);
  }

  protected async go(): Promise<void> {
    const placed = this.placed();
    if (!this.ready() || placed === null) return;
    this.running.set(true);
    this.failed.set(null);
    const codes = this.libraryCodes();
    const points = this.surveyPoints();
    const draw = codes === null ? null : await this.codes().toDraw(codes, points.map(({ code }) => code));
    const marked = placed.points.map((point, i) => (points[i].checked === codeMark(point.code) ? { ...point, checked: true as const } : point));
    const done = await this.host().import(marked, this.existing(), draw);
    this.running.set(false);
    if (done.refused !== null) {
      this.failed.set(done.refused === 'noEditLayer' ? 'app.messageNoEditLayer' : 'app.importPointsFailed');
      return;
    }
    this.open.set(false);
    this.imported.emit(done);
  }

  protected columnName(column: ListColumn): string {
    return `app.importPointsColumn${column.charAt(0).toUpperCase()}${column.slice(1)}`;
  }

  protected placementName(placement: PointPlacement): string {
    const { page } = this.host();
    if (placement === 'ucs') return this.say('app.importPointsInUcs', page.ucs().name ?? this.lang.t('app.importPointsUcsUnnamed'));
    if (placement !== 'drawing') return this.say('app.importPointsConvert', crsName(placement));
    return page.crs() === '' ? this.lang.t('app.importPointsAsTheyAre') : this.say('app.importPointsInDrawing', crsName(page.crs()));
  }

  protected noteText(): string {
    const crs = crsName(this.host().page.crs());
    const system = this.system();
    switch (this.note()) {
      case 'converted':
        return this.say('app.importPointsConverted', crsName(this.placement()), crs);
      case 'otherSystem':
        return this.say('app.importPointsOtherSystem', crsName(system ?? ''), crs);
      default:
        return this.say('app.importPointsNoSystem', crs);
    }
  }

  /** How many points there are, and where: a survey in the wrong place shows itself here. */
  protected whereText(): string {
    const points = this.points();
    const box = boxOfPoints(points);
    if (box === null) return '';
    const metres = (value: number): string => formatLength(value, 'm', { decimals: 2 });
    return this.say(points.length === 1 ? 'app.importPointsWhereOne' : 'app.importPointsWhere', points.length, metres(box[2] - box[0]), metres(box[3] - box[1]), metres((box[0] + box[2]) / 2), metres((box[1] + box[3]) / 2));
  }

  protected startText(): string {
    const { length } = this.points();
    return length === 0 ? this.lang.t('app.importStart') : this.say(length === 1 ? 'app.importPointsStartOne' : 'app.importPointsStart', length);
  }

  protected strayedText(metres: number): string {
    return this.say('app.importPointsFar', Math.round(metres / 1000));
  }

  /** The first numbers, and that there are more. */
  protected named(key: string, numbers: readonly string[]): string {
    return this.say(key, numbers.length, numbers.slice(0, NUMBERS).join(', ') + (numbers.length > NUMBERS ? ' …' : ''));
  }

  protected qualityText(quality: PointQuality | null): string {
    return qualityText(quality, this.lang.t('app.pointsNotFixed'));
  }

  protected numbersOf(points: readonly FilePoint[]): string[] {
    return points.map((point) => point.number);
  }

  protected reason({ problem, value }: BadLine): string {
    return value === '' && problem !== 'short' ? this.lang.t(`app.importPointsEmpty_${problem}`) : this.say(`app.importPointsBad_${problem}`, value);
  }

  protected say(key: string, ...values: (string | number)[]): string {
    const language = this.lang.language();
    return values.reduce<string>((text, value, i) => text.replace(`{${i}}`, typeof value === 'number' ? value.toLocaleString(language) : value), this.lang.t(key));
  }

  private reformat(separator: ListSeparator, decimal: '.' | ','): void {
    this.format.set(listFormatFor(this.text(), separator, decimal));
  }

  private async take(file: File): Promise<void> {
    this.clear();
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (isJobFile(bytes)) {
      this.file.set({ name: file.name, bytes });
      await this.takeJob(bytes);
      return;
    }
    const encoding = detectEncoding(bytes);
    const text = decodeText(bytes, encoding);
    this.file.set({ name: file.name, bytes });
    this.encoding.set(encoding);
    if (isJobXml(text)) {
      const job = readJobXml(text);
      if (job === null) this.unreadable.set('app.importPointsBrokenXml');
      else this.job.set(job);
    } else if (isBinary(text)) this.unreadable.set(/\.job$/iu.test(file.name) ? 'app.importPointsJobFile' : 'app.importPointsNoText');
    else if (text.trim() === '') this.unreadable.set('app.importPointsNothing');
    else this.format.set(detectListFormat(text));
  }

  /**
   * A Trimble `.job` (D34): its GPS points are computed from the base and the vectors, and go to the drawing through NGI's two grids;
   * its total station's points are computed from the readings, from the station on. It needs no column choices and names its own
   * system. A job that is not fully understood is refused whole, with what was found, and the refusals that need no grid come first.
   */
  private async takeJob(bytes: Uint8Array): Promise<void> {
    const opened = openJob(bytes);
    if (opened.refusal !== undefined) {
      this.refuseJob(opened.refusal);
      return;
    }
    const { page } = this.host();
    if (opened.job.needsGrid && (!(await page.grid()) || !(await page.heights()))) {
      this.unreadable.set('app.importPointsJobNoGrids');
      return;
    }
    const { job, refusal } = opened.job.read(lambert72);
    if (refusal !== undefined) {
      this.refuseJob(refusal);
      return;
    }
    this.uncertainCodes.set(job.uncertainCodes);
    this.uncheckedStations.set(job.uncheckedStations);
    this.job.set(job);
  }

  private refuseJob(refusal: { readonly reason: string; readonly found: string }): void {
    this.unreadableFound.set(refusal.found);
    this.unreadable.set(refusal.reason === 'notJob' ? 'app.importPointsJobFile' : `app.importPointsJobRefused_${refusal.reason}`);
  }

  /** Why the file can't be read, with what was found in it. */
  protected unreadableText(reason: string): string {
    return this.say(reason, this.unreadableFound());
  }

  /**
   * Works out where the points go, and asks which numbers are there already. A later change makes an earlier answer void. The
   * last answer stays in view until the next one is there, so a corrected code doesn't move the dialog under the user's hand.
   */
  private async prepare(points: readonly FilePoint[], placement: PointPlacement): Promise<void> {
    const working = ++this.working;
    this.checking.set(points.length > 0);
    if (points.length === 0) {
      this.placed.set(null);
      this.conflicts.set(null);
      this.trouble.set(null);
      return;
    }
    const placed = await this.host().place(points, placement);
    if (working !== this.working) return;
    this.placed.set(placed);
    this.trouble.set(null);
    if (placed === null) {
      this.conflicts.set(null);
      this.trouble.set('grid');
      this.checking.set(false);
      return;
    }
    const conflicts = await this.host().check(placed.points);
    if (working !== this.working) return;
    this.conflicts.set(conflicts);
    if (conflicts === null) this.trouble.set('numbers');
    this.checking.set(false);
  }

  protected again(): void {
    void this.prepare(this.points(), this.placement());
  }

  private clear(): void {
    this.working++;
    this.file.set(null);
    this.format.set(null);
    this.job.set(null);
    this.corrections.set(new Map());
    this.recoded.set(new Map());
    this.checked.set(new Map());
    this.chosenLibrary.set(undefined);
    this.chosenWriting.set(undefined);
    this.refused.set(null);
    this.unreadable.set(null);
    this.unreadableFound.set('');
    this.uncertainCodes.set([]);
    this.uncheckedStations.set([]);
    this.references.set(false);
    this.zeroIsNone.set(true);
    this.chosenPlacement.set(null);
    this.existing.set('renumber');
    this.failed.set(null);
    this.placed.set(null);
    this.conflicts.set(null);
    this.trouble.set(null);
    this.checking.set(false);
  }
}
