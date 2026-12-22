import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { formatAngle, formatLength, parseBearing, type ReadoutAngleUnit } from '@mintplayer/mercator-core';
import type { GivenPoint, GridPlace, JobCorrection, JobPrism, StationPlace } from '@mintplayer/mercator-formats';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { fillText } from '../../fill-text';
import { correctionKey, movesOf, turnTo, typedNumber, withAxis, type PointMove } from './job-corrections-preview';
import { lambert72 } from './job-points';
import { openSurveyJob, type SurveyJobOpened } from './survey-file';

/** A job kept with the drawing (docs/mercator_field_scans_PRD.md D32). */
export interface KeptJob {
  readonly id: string;
  readonly name: string;
}

/** What the window needs of the viewer. */
export interface JobCorrectionsPage {
  /** The jobs kept with the drawing, which only whoever may edit it sees. */
  jobs(): Promise<readonly KeptJob[]>;
  bytes(id: string): Promise<Uint8Array>;
  /** Loads NGI's grid and height model when they aren't there, for a job with GPS points; false when they can't be had. */
  grids(): Promise<boolean>;
  angleUnit(): ReadoutAngleUnit;
  /** The user's sentence for a failure. */
  say(error: unknown): string;
}

/** The points the window lists of what moves; the rest are counted. */
const MOVES = 50;
const TAU = 2 * Math.PI;
const metres = (value: number): string => formatLength(value, 'm', { decimals: 3 });

/**
 * The corrections a user types in for a job kept with the drawing (docs/mercator_field_scans_PRD.md D33, D35): an instrument height, a
 * station's nail, that nail's coordinates, a bearing back, a target's height. The job is computed again with them, and the window shows
 * which points move and how far before anything changes. S3 found each kind to give the instrument's own result.
 */
@Component({
  selector: 'app-job-corrections-dialog',
  templateUrl: './job-corrections-dialog.component.html',
  styleUrl: './job-corrections-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    BsAlertComponent,
    BsButtonTypeDirective,
    BsFormComponent,
    BsFormControlDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsSelectComponent,
    BsSelectOption,
    BsTableComponent,
    TranslateKeyPipe,
  ],
})
export class JobCorrectionsDialogComponent {
  private readonly lang = inject(SparkLanguageService);
  protected readonly colors = Color;

  readonly open = model(false);
  readonly page = input.required<JobCorrectionsPage>();

  /** Null while they are listed. */
  protected readonly jobs = signal<readonly KeptJob[] | null>(null);
  protected readonly chosen = signal<string | null>(null);
  /** Null while the job is read. */
  protected readonly opened = signal<SurveyJobOpened | null>(null);
  protected readonly failed = signal<string | null>(null);
  protected readonly corrections = signal<ReadonlyMap<string, JobCorrection>>(new Map());
  /** The fields whose text is no value: the correction they had stays. */
  protected readonly wrong = signal<ReadonlySet<string>>(new Set());
  /** Each listing and reading counts: an answer to one asked before is dropped. */
  private asked = 0;

  protected readonly survey = computed(() => {
    const opened = this.opened();
    return opened?.kind === 'job' ? opened.survey : null;
  });
  protected readonly refusal = computed(() => {
    const opened = this.opened();
    return opened?.kind === 'refused' ? fillText(this.lang.t(opened.reason), opened.found) : null;
  });
  /** The job computed again with the corrections; the survey itself without any (S20: the same to the bit). */
  private readonly corrected = computed(() => {
    const opened = this.opened();
    if (opened?.kind !== 'job') return null;
    const list = [...this.corrections().values()];
    return list.length === 0 ? { job: opened.survey } : opened.job.read(lambert72, list);
  });
  protected readonly correctedRefusal = computed(() => {
    const refusal = this.corrected()?.refusal;
    return refusal === undefined ? null : fillText(this.lang.t(refusal.reason === 'notJob' ? 'app.importPointsJobFile' : `app.importPointsJobRefused_${refusal.reason}`), refusal.found);
  });
  protected readonly moves = computed((): readonly PointMove[] => {
    const survey = this.survey();
    const corrected = this.corrected()?.job;
    return survey === null || corrected === undefined ? [] : movesOf(survey, corrected);
  });
  protected readonly shownMoves = computed(() => this.moves().slice(0, MOVES));
  protected readonly movesText = computed(() => {
    const moves = this.moves();
    if (moves.length === 0) return this.lang.t('app.jobCorrectionsNoMove');
    return fillText(this.lang.t(moves.length === 1 ? 'app.jobCorrectionsMovesOne' : 'app.jobCorrectionsMoves'), moves.length);
  });
  protected readonly moreText = computed(() => {
    const more = this.moves().length - MOVES;
    return more > 0 ? fillText(this.lang.t('app.jobCorrectionsMore'), more) : null;
  });
  protected readonly prisms = computed(() => this.survey()?.prisms.filter(({ readings }) => readings.length > 0) ?? []);

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => void this.list());
    });
  }

  private async list(): Promise<void> {
    const asked = ++this.asked;
    this.jobs.set(null);
    this.forget(null);
    try {
      const jobs = await this.page().jobs();
      if (asked !== this.asked) return;
      this.jobs.set(jobs);
      if (jobs.length > 0) await this.choose(jobs[0].id);
    } catch (error) {
      if (asked === this.asked) this.failed.set(this.page().say(error));
    }
  }

  protected async choose(id: string): Promise<void> {
    const asked = ++this.asked;
    this.forget(id);
    try {
      const bytes = await this.page().bytes(id);
      const opened = await openSurveyJob(bytes, () => this.page().grids());
      if (asked === this.asked) this.opened.set(opened);
    } catch (error) {
      if (asked === this.asked) this.failed.set(this.page().say(error));
    }
  }

  private forget(id: string | null): void {
    this.chosen.set(id);
    this.opened.set(null);
    this.failed.set(null);
    this.clear();
  }

  protected clear(): void {
    this.corrections.set(new Map());
    this.wrong.set(new Set());
  }

  protected kindText(station: StationPlace): string {
    return this.lang.t(station.kind === 'nail' ? 'app.jobCorrectionsKindNail' : station.kind === 'free' ? 'app.jobCorrectionsKindFree' : 'app.jobCorrectionsKindOther');
  }

  protected moveText(move: PointMove): string {
    return this.lang.t(move.kind === 'moved' ? 'app.jobCorrectionsMoved' : move.kind === 'placed' ? 'app.jobCorrectionsPlaced' : 'app.jobCorrectionsUnplaced');
  }

  /** A move in metres, a rise with its sign. */
  protected shift(value: number | null, signed = false): string {
    return value === null ? '' : signed && value > 0 ? `+${metres(value)}` : metres(value);
  }

  protected isWrong(key: string): boolean {
    return this.wrong().has(key);
  }

  // Each field shows the value its correction gives, or the job's own. Text typed as the job's own value shows is no correction: a value
  // shown rounded and typed again would otherwise be one of a fraction of a millimetre.

  protected instrumentHeight(station: StationPlace): string {
    const correction = this.corrections().get(`instrumentHeight:${station.record}`);
    return metres(correction?.kind === 'instrumentHeight' ? correction.height : station.instrumentHeight);
  }

  protected setInstrumentHeight(station: StationPlace, text: string): void {
    const key = `instrumentHeight:${station.record}`;
    const value = typedNumber(text);
    if (value === null || !Number.isFinite(value)) return this.mark(key);
    this.put(key, text.trim() === metres(station.instrumentHeight) ? null : { kind: 'instrumentHeight', station: station.record, height: value });
  }

  /** The nail a station stood on: its own name, or the one its correction gives. */
  protected nail(station: StationPlace): string {
    const correction = this.corrections().get(`nail:${station.record}`);
    return correction?.kind === 'nail' ? correction.name : station.name;
  }

  protected setNail(station: StationPlace, text: string): void {
    const name = text.trim();
    const key = `nail:${station.record}`;
    if (name === '') return this.mark(key);
    this.put(key, name === station.name ? null : { kind: 'nail', station: station.record, name });
  }

  /** The nail's coordinates as the job was given them, when it was: only those can be corrected. */
  protected given(station: StationPlace): GivenPoint | null {
    if (station.kind !== 'nail') return null;
    const name = this.nail(station);
    return this.survey()?.given.find((point) => point.name === name) ?? null;
  }

  protected nailPlace(given: GivenPoint): GridPlace {
    const correction = this.corrections().get(`nailPlace:${given.name}`);
    return correction?.kind === 'nailPlace' ? correction.place : given.place;
  }

  protected axisText(given: GivenPoint, axis: 'x' | 'y' | 'z'): string {
    const value = this.nailPlace(given)[axis];
    return value === null ? '' : metres(value);
  }

  protected setNailAxis(given: GivenPoint, axis: 'x' | 'y' | 'z', text: string): void {
    const key = `nailPlace:${given.name}`;
    const value = typedNumber(text);
    // A nail without a height has a place all the same; without an east or a north it has none.
    if ((value === null && axis !== 'z') || (value !== null && !Number.isFinite(value))) return this.mark(`${key}:${axis}`);
    const own = given.place[axis];
    const typed = own !== null && text.trim() === metres(own) ? own : value;
    const place = withAxis(this.nailPlace(given), axis, typed);
    const same = place.x === given.place.x && place.y === given.place.y && place.z === given.place.z;
    this.unmark(`${key}:${axis}`);
    this.put(key, same ? null : { kind: 'nailPlace', name: given.name, place });
  }

  protected bearingBack(station: StationPlace): string {
    if (station.bearingBack === null) return '';
    const correction = this.corrections().get(`bearingBack:${station.record}`);
    const turn = correction?.kind === 'bearingBack' ? correction.turn : 0;
    return this.angleText(station.bearingBack + turn);
  }

  protected setBearingBack(station: StationPlace, text: string): void {
    const key = `bearingBack:${station.record}`;
    if (station.bearingBack === null) return;
    if (text.trim() === this.angleText(station.bearingBack)) return this.put(key, null);
    const unit = this.page().angleUnit();
    const bearing = parseBearing(text, unit === 'gon' ? 'gon' : 'deg');
    const turn = bearing === null ? null : turnTo(station, bearing);
    if (turn === null) return this.mark(key);
    this.put(key, turn === 0 ? null : { kind: 'bearingBack', station: station.record, turn });
  }

  private angleText(radians: number): string {
    return formatAngle(((radians % TAU) + TAU) % TAU, this.page().angleUnit());
  }

  protected prismHeight(prism: JobPrism): string {
    const correction = this.corrections().get(`targetHeight:${prism.readings.join(',')}`);
    const height = correction?.kind === 'targetHeight' ? correction.height : prism.height;
    return height === null ? '' : metres(height);
  }

  protected setPrismHeight(prism: JobPrism, text: string): void {
    const key = `targetHeight:${prism.readings.join(',')}`;
    const value = typedNumber(text);
    if (value === null || !Number.isFinite(value)) return this.mark(key);
    this.put(key, prism.height !== null && text.trim() === metres(prism.height) ? null : { kind: 'targetHeight', readings: prism.readings, height: value });
  }

  /** Sets or clears the correction a field stands for; its text is a value again. */
  private put(key: string, correction: JobCorrection | null): void {
    if (correction !== null && correctionKey(correction) !== key) throw new Error(`A correction stands at ${correctionKey(correction)}, not ${key}.`);
    this.unmark(key);
    const next = new Map(this.corrections());
    if (correction === null) next.delete(key);
    else next.set(key, correction);
    this.corrections.set(next);
  }

  private mark(key: string): void {
    this.wrong.set(new Set([...this.wrong(), key]));
  }

  private unmark(key: string): void {
    if (!this.wrong().has(key)) return;
    const next = new Set(this.wrong());
    next.delete(key);
    this.wrong.set(next);
  }
}
