import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { withSurveyJob, type ImportedPoint, type KeptCorrection } from '@mintplayer/mercator-cad';
import { formatAngle, formatLength, parseBearing, type ReadoutAngleUnit } from '@mintplayer/mercator-core';
import { stationShifts, type FilePoint, type GivenPoint, type GridPlace, type JobCorrection, type JobPoints, type JobPrism, type StationPlace } from '@mintplayer/mercator-formats';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { fillText } from '../../fill-text';
import type { JobSwitched } from './job-corrections-host';
import { correctionKey, movesOf, turnTo, typedNumber, withAxis, type PointMove } from './job-corrections-preview';
import { lambert72 } from './job-points';
import type { JobPlace, JobPointMove, JobSwitchCheck, KeptJobs } from './job-switch.protocol';
import { systemOf } from './points-file';
import { named, openSurveyJob, type SurveyJobOpened } from './survey-file';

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
  /** The corrections the drawing keeps (D34), as a signal has them: the window follows an undo. */
  kept(): KeptJobs;
  /** A job's points where the drawing has them, as the import window places them first; null when NGI's grid can't be had. */
  place(points: readonly FilePoint[], system: string | null): Promise<readonly ImportedPoint[] | null>;
  /** Which of the points the drawing has where the job puts them; null when its points can't be read. */
  check(moves: readonly JobPointMove[]): Promise<JobSwitchCheck | null>;
  /** Moves the points and keeps `jobs` in the drawing, in one command named `name`. */
  switch(name: string, moves: readonly JobPointMove[], handMoved: boolean, jobs: KeptJobs): Promise<JobSwitched>;
}

/** A correction in the list, with what it is about and its value, as the window says them. */
interface Listed {
  readonly key: string;
  readonly on: boolean;
  readonly what: string;
  readonly value: string;
}

type Entries = ReadonlyMap<string, KeptCorrection<JobCorrection>>;

/** The points the window lists of what moves; the rest are counted. */
const MOVES = 50;
const TAU = 2 * Math.PI;
/** The history's name for a switch: the command's own. */
const SWITCH = 'jobCorrections';
const metres = (value: number): string => formatLength(value, 'm', { decimals: 3 });
const entriesOf = (corrections: readonly KeptCorrection<JobCorrection>[]): Entries => new Map(corrections.map((kept) => [correctionKey(kept.correction), kept]));
const onOf = (entries: Entries): JobCorrection[] => [...entries.values()].filter(({ on }) => on).map(({ correction }) => correction);
const sameEntries = (a: Entries, b: Entries): boolean => JSON.stringify([...a].sort(([x], [y]) => x.localeCompare(y))) === JSON.stringify([...b].sort(([x], [y]) => x.localeCompare(y)));

/** The points whose place differs between two reads of the job, by the record each was made from: those that have one in both. */
function changedPoints(before: JobPoints, after: JobPoints): (readonly [FilePoint, FilePoint])[] {
  const now = new Map(after.records.map((record, i) => [record, after.points[i]]));
  return before.records.flatMap((record, i) => {
    const [was, next] = [before.points[i], now.get(record)];
    return next === undefined || (next.x === was.x && next.y === was.y && next.z === was.z) ? [] : [[was, next] as const];
  });
}

const placeOf = ({ x, y, height }: ImportedPoint): JobPlace => ({ x, y, height });

/**
 * The corrections of a job kept with the drawing (docs/mercator_field_scans_PRD.md D33 to D36): an instrument height, a station's nail, that
 * nail's coordinates, a bearing back, a target's height. They are a list, each with its own checkbox under one that switches them all; the job
 * is computed again with those that are on, and the window shows which points move and how far before anything changes. Apply moves them in the
 * drawing, with what is linked to them, and keeps the list in it: one step, which Undo takes back. A point moved by hand since is named first.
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
    BsCheckboxComponent,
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
  /** The list as the user is making it: by the field each correction stands for, in the order they came. */
  protected readonly entries = signal<Entries>(new Map());
  /** The corrections as the fields show them, on or off. */
  protected readonly corrections = computed(() => new Map([...this.entries()].map(([key, { correction }]) => [key, correction])));
  /** The fields whose text is no value: the correction they had stays. */
  protected readonly wrong = signal<ReadonlySet<string>>(new Set());
  /** Whether a point moved by hand since goes along (D34): the user says so. */
  protected readonly handMoved = signal(false);
  protected readonly applying = signal(false);
  /** What the last Apply did, as a sentence; null before one, and once the list changes again. */
  protected readonly applied = signal<{ readonly text: string; readonly failed: boolean } | null>(null);
  /** Each listing and reading counts: an answer to one asked before is dropped. */
  private asked = 0;
  private checked = 0;

  protected readonly survey = computed(() => {
    const opened = this.opened();
    return opened?.kind === 'job' ? opened.survey : null;
  });
  protected readonly refusal = computed(() => {
    const opened = this.opened();
    return opened?.kind === 'refused' ? fillText(this.lang.t(opened.reason), opened.found) : null;
  });
  private readonly jobName = computed(() => this.jobs()?.find(({ id }) => id === this.chosen())?.name ?? null);
  /** What the drawing keeps of the job: the corrections its points are in now. */
  private readonly stored = computed((): Entries => {
    const name = this.jobName();
    const kept = name === null ? undefined : this.page().kept().find(({ job }) => job === name);
    return entriesOf(kept?.corrections ?? []);
  });
  /** The job as the drawing has it, computed with the corrections it keeps switched on; the survey itself without any (S20: the same to the bit). */
  private readonly current = computed(() => this.readWith(onOf(this.stored())));
  /** The job with the corrections that are on in the list. */
  private readonly corrected = computed(() => this.readWith(onOf(this.entries())));
  protected readonly correctedRefusal = computed(() => {
    const refusal = this.corrected()?.refusal;
    return refusal === undefined ? null : fillText(this.lang.t(refusal.reason === 'notJob' ? 'app.importPointsJobFile' : `app.importPointsJobRefused_${refusal.reason}`), refusal.found);
  });
  /** Whether the list is other than what the drawing keeps. */
  protected readonly changed = computed(() => !sameEntries(this.entries(), this.stored()));
  protected readonly moves = computed((): readonly PointMove[] => {
    const [current, corrected] = [this.current()?.job, this.corrected()?.job];
    return current === undefined || corrected === undefined ? [] : movesOf(current, corrected);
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

  /** The points the drawing would move, in its numbers, and which of them it has where the job puts them; null while that is found out. */
  protected readonly switching = signal<{ readonly moves: readonly JobPointMove[]; readonly check: JobSwitchCheck | null } | null>(null);
  protected readonly handMovedText = computed(() => {
    const names = this.switching()?.check?.handMoved ?? [];
    return names.length === 0 ? null : named(this.say, 'app.jobCorrectionsHandMoved', names);
  });
  protected readonly lockedText = computed(() => {
    const names = this.switching()?.check?.locked ?? [];
    return names.length === 0 ? null : named(this.say, 'app.jobCorrectionsLocked', names);
  });
  protected readonly absentText = computed(() => {
    const absent = this.switching()?.check?.absent ?? 0;
    return absent === 0 ? null : fillText(this.lang.t('app.jobCorrectionsAbsent'), absent);
  });
  protected readonly canApply = computed(() => this.changed() && this.switching() !== null && this.correctedRefusal() === null && !this.applying());

  protected readonly listed = computed((): readonly Listed[] =>
    [...this.entries()].map(([key, { correction, on }]) => ({ key, on, what: this.whatOf(correction), value: this.valueOf(correction) })),
  );
  protected readonly allOn = computed(() => this.listed().length > 0 && this.listed().every(({ on }) => on));
  protected readonly someOn = computed(() => this.listed().some(({ on }) => on) && !this.allOn());

  private readonly say = (key: string, ...values: (string | number)[]): string => fillText(this.lang.t(key), ...values);

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => void this.list());
    });
    // What the drawing keeps is the list to start from: after an Apply, an undo, or another tab's change too.
    effect(() => {
      const stored = this.stored();
      untracked(() => {
        this.entries.set(stored);
        this.wrong.set(new Set());
      });
    });
    effect(() => {
      const [current, corrected, survey, changed] = [this.current()?.job, this.corrected()?.job, this.survey(), this.changed()];
      untracked(() => void this.prepare(current, corrected, survey, changed));
    });
  }

  private readWith(corrections: readonly JobCorrection[]) {
    const opened = this.opened();
    if (opened?.kind !== 'job') return null;
    return corrections.length === 0 ? { job: opened.survey } : opened.job.read(lambert72, corrections);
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
    this.applied.set(null);
    this.handMoved.set(false);
    this.discard();
  }

  /** Back to the list the drawing keeps. */
  protected discard(): void {
    this.entries.set(this.stored());
    this.wrong.set(new Set());
  }

  /** The points that would move, placed as the drawing has them, and which of them the drawing has where the job put them. */
  private async prepare(current: JobPoints | undefined, corrected: JobPoints | undefined, survey: JobPoints | null, changed: boolean): Promise<void> {
    const asked = ++this.checked;
    this.switching.set(null);
    if (current === undefined || corrected === undefined || survey === null || !changed) return;
    const pairs = changedPoints(current, corrected);
    if (pairs.length === 0) {
      this.switching.set({ moves: [], check: { here: 0, handMoved: [], locked: [], absent: 0 } });
      return;
    }
    const placed = await this.page().place([...pairs.map(([was]) => was), ...pairs.map(([, next]) => next)], systemOf(survey.points, survey));
    if (asked !== this.checked) return;
    if (placed === null) {
      this.applied.set({ text: this.lang.t('app.importPointsJobNoGrids'), failed: true });
      return;
    }
    const moves = pairs.map(([was], i): JobPointMove => ({ number: was.number, from: placeOf(placed[i]), to: placeOf(placed[pairs.length + i]) }));
    const check = await this.page().check(moves);
    if (asked === this.checked) this.switching.set({ moves, check });
  }

  /** Moves the points in the drawing, with what is linked to them, and keeps the list in it, in one step. */
  protected async apply(): Promise<void> {
    const [name, switching, survey, corrected] = [this.jobName(), this.switching(), this.survey(), this.corrected()?.job];
    if (name === null || switching === null || survey === null || corrected === undefined || !this.canApply()) return;
    // The scans move with the stations from where the job itself put them (D23): their cloud was made of the job as it was measured.
    const job = { job: name, corrections: [...this.entries().values()], stations: stationShifts(survey.stationPlaces, corrected.stationPlaces) };
    this.applying.set(true);
    try {
      const done = await this.page().switch(SWITCH, switching.moves, this.handMoved(), withSurveyJob(this.page().kept(), job));
      this.applied.set(
        done.refused !== null
          ? { text: this.lang.t(`app.jobCorrectionsRefused_${done.refused}`), failed: true }
          : { text: done.moved === 0 ? this.lang.t('app.jobCorrectionsAppliedNone') : fillText(this.lang.t(done.moved === 1 ? 'app.jobCorrectionsAppliedOne' : 'app.jobCorrectionsApplied'), done.moved), failed: false },
      );
    } finally {
      this.applying.set(false);
    }
  }

  protected switchAll(on: boolean): void {
    this.entries.set(new Map([...this.entries()].map(([key, kept]) => [key, { ...kept, on }])));
    this.applied.set(null);
  }

  protected switchOne(key: string, on: boolean): void {
    const kept = this.entries().get(key);
    if (kept === undefined) return;
    this.entries.set(new Map(this.entries()).set(key, { ...kept, on }));
    this.applied.set(null);
  }

  /** Takes a correction off the list: its field shows the job's own value again. */
  protected remove(key: string): void {
    const next = new Map(this.entries());
    next.delete(key);
    this.entries.set(next);
    this.unmark(key);
    this.applied.set(null);
  }

  private stationName(record: number): string {
    return this.survey()?.stationPlaces.find((station) => station.record === record)?.name ?? String(record);
  }

  private whatOf(correction: JobCorrection): string {
    switch (correction.kind) {
      case 'instrumentHeight':
        return this.say('app.jobCorrectionsEntryInstrumentHeight', this.stationName(correction.station));
      case 'targetHeight': {
        const readings = correction.readings.join(',');
        const prism = this.survey()?.prisms.find((one) => one.readings.join(',') === readings);
        return this.say('app.jobCorrectionsEntryTargetHeight', prism?.name ?? correction.readings.length);
      }
      case 'nail':
        return this.say('app.jobCorrectionsEntryNail', this.stationName(correction.station));
      case 'nailPlace':
        return this.say('app.jobCorrectionsEntryNailPlace', correction.name);
      case 'bearingBack':
        return this.say('app.jobCorrectionsEntryBearingBack', this.stationName(correction.station));
    }
  }

  private valueOf(correction: JobCorrection): string {
    switch (correction.kind) {
      case 'instrumentHeight':
      case 'targetHeight':
        return metres(correction.height);
      case 'nail':
        return correction.name;
      case 'nailPlace': {
        const { x, y, z } = correction.place;
        return [x, y, ...(z === null ? [] : [z])].map(metres).join(' / ');
      }
      case 'bearingBack': {
        const back = this.survey()?.stationPlaces.find((station) => station.record === correction.station)?.bearingBack ?? null;
        return back === null ? '' : this.angleText(back + correction.turn);
      }
    }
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

  /** Sets or takes away the correction a field stands for; its text is a value again. One that is typed in is on: it is there to be applied. */
  private put(key: string, correction: JobCorrection | null): void {
    if (correction !== null && correctionKey(correction) !== key) throw new Error(`A correction stands at ${correctionKey(correction)}, not ${key}.`);
    this.unmark(key);
    const next = new Map(this.entries());
    if (correction === null) next.delete(key);
    else next.set(key, { correction, on: true });
    this.entries.set(next);
    this.applied.set(null);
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
