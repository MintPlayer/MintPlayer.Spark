import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, Injector, input, model, output, signal, untracked, viewChild } from '@angular/core';
import { CLOUD_EXTENSIONS, CloudFileError } from '@mintplayer/mercator-cloud';
import { jobsIn, scanFilesOf, type FolderJob } from '@mintplayer/mercator-formats';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsProgressBarComponent } from '@mintplayer/ng-bootstrap/progress-bar';
import { SparkClientObjectFormComponent } from '@mintplayer/ng-spark/client-objects';
import { sparkLocalFileRenderers, type SparkLocalFile } from '@mintplayer/ng-spark/files';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { provideAttributeRenderers } from '@mintplayer/ng-spark/renderers';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { fillText } from '../fill-text';
import { failureText } from '../pcb/pcb-parts';
import { newSourceId } from '../viewer/files/keep-job';
import { surveySystem } from '../viewer/points/points-file';
import { mercatorCloudActions, type CloudForm, type CloudLook, type KnownCloud } from './cloud-object';
import type { CloudFile, SeenCloud } from './cloud.protocol';
import { refusedLines, scansLeftOut } from './job-scans';
import { cloudProblemKey, CloudRoomError, PointCloudsService, wasStopped, type CloudFiles, type NewCloud } from './point-clouds.service';

/** The files are chosen; looked into; ready to be opened; and made into tiles. */
type Step = 'choose' | 'looking' | 'ask' | 'making';

/** Files that are left out are named, but not hundreds of them. */
const NAMED = 5;

const JOB = /\.job$/iu;
const SCAN = /\.rwcx$/iu;
/** A file of a folder that is read when the folder has no job: one of points, or a note beside them. */
const isCloudFile = (path: string): boolean => CLOUD_EXTENSIONS.some((extension) => path.toLowerCase().endsWith(extension));

/**
 * Opens the files of a point cloud (docs/mercator_point_clouds_PRD.md D1, D2, D8, D9): any number of them make one cloud. Its points stay in this browser, as
 * tiles, and the server gets a document that says what is known of it. On another computer the same files are asked for again. The window is a Spark form
 * of the type MercatorCloud, which lives in the browser (docs/mercator_field_scans_PRD.md D40); a job with its folder gives the cloud of its scans (D28).
 */
@Component({
  selector: 'app-open-cloud-dialog',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsProgressBarComponent,
    SparkClientObjectFormComponent,
    TranslateKeyPipe,
  ],
  providers: [provideAttributeRenderers(sparkLocalFileRenderers)],
  templateUrl: './open-cloud-dialog.component.html',
  styleUrl: './open-cloud-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OpenCloudDialogComponent {
  private readonly clouds = inject(PointCloudsService);
  private readonly language = inject(SparkLanguageService);
  private readonly injector = inject(Injector);
  private readonly form = viewChild(SparkClientObjectFormComponent);

  readonly open = model(false);
  /** Whose files are asked for again; null to open a new one. */
  readonly known = input<KnownCloud | null>(null);
  /** A new cloud has its document. */
  readonly opened = output<{ readonly id: string; readonly key: string }>();
  /** The points of the known one are in this browser. */
  readonly restored = output();
  /**
   * The source a job is among the drawings it may belong to (docs/mercator_field_notes_PRD.md D42): the cloud of its scans names it, so that a
   * drawing's corrections of that job move them. Null when no drawing keeps the job: the cloud then names a source of its own.
   */
  readonly sourceOf = input<(name: string, bytes: Uint8Array) => Promise<string | null>>(async () => null);

  protected readonly colors = Color;
  protected readonly actions = { MercatorCloud: mercatorCloudActions };
  protected readonly possible = this.clouds.possible;

  /** What the form is loaded from: another cloud to ask the files of is another form. */
  protected readonly context = computed<CloudForm>(() => ({
    known: this.known(),
    look: (files, job) => this.look(files, job),
    open: (cloud) => this.start(cloud),
    texts: (key) => this.language.texts(key),
  }));
  protected readonly step = signal<Step>('choose');
  protected readonly seen = signal<SeenCloud | null>(null);
  /** The scans of the job that are not in the cloud, a line for each reason. */
  protected readonly left = signal<readonly string[]>([]);
  /** The system of the job whose scans were looked into, which its drawing has too (D22). */
  private readonly jobSystem = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly percent = signal(0);
  private files: CloudFiles | null = null;

  /** Where the system that is filled in comes from. */
  protected readonly systemFrom = computed(() => {
    const system = this.seen()?.system;
    if (system === undefined || this.known() !== null) return null;
    if (this.jobSystem() !== null) return 'app.cloudSystemJob';
    return { file: 'app.cloudSystemFile', note: 'app.cloudSystemNote', place: 'app.cloudSystemPlace', none: 'app.cloudSystemNone' }[system.from ?? 'none'];
  });
  protected readonly found = computed(() => {
    const seen = this.seen();
    if (seen === null || seen.files.length === 0) return null;
    const points = new Intl.NumberFormat(this.language.language(), { notation: 'compact', maximumFractionDigits: 1 }).format(seen.points);
    return fillText(this.language.t('app.cloudFound'), seen.files.length, points);
  });
  protected readonly refused = computed(() => refusedLines((this.seen()?.refused ?? []).slice(0, NAMED), this.say));
  protected readonly more = computed(() => {
    const more = (this.seen()?.refused.length ?? 0) - NAMED;
    return more > 0 ? fillText(this.language.t('app.cloudRefusedMore'), more) : null;
  });
  protected readonly ready = computed(() => this.step() === 'ask' && this.found() !== null && this.known() === null);

  constructor() {
    effect(() => {
      if (!this.open()) untracked(() => this.reset());
    });
    inject(DestroyRef).onDestroy(() => this.files?.close());
  }

  protected readonly say = (key: string, ...values: readonly (string | number)[]): string => fillText(this.language.t(key), ...values);

  protected close(): void {
    this.open.set(false);
  }

  /** The form checks its fields, then opens the cloud through its client actions. */
  protected save(): void {
    if (this.ready()) void this.form()?.save();
  }

  private reset(): void {
    this.files?.close();
    this.files = null;
    this.seen.set(null);
    this.left.set([]);
    this.jobSystem.set(null);
    this.error.set(null);
    this.step.set('choose');
  }

  /**
   * Looks into the files given. A job among them gives its scans, each placed by its station (D21), and the files given on their own beside it; the rest
   * of its folder is not read (D26). Without a job, the files of points are read, and those given on their own whatever they are.
   */
  private async look(given: readonly SparkLocalFile[], picked: string | null): Promise<CloudLook> {
    const jobs = jobsIn(given);
    const job = jobs.length === 1 ? jobs[0] : (jobs.find(({ file }) => file.path === picked) ?? null);
    this.reset();
    // Several jobs: which one is asked first.
    if (given.length === 0 || (jobs.length > 1 && job === null)) return { jobs, job, seen: null, system: null };
    this.step.set('looking');
    const files = (this.files = this.clouds.files());
    await this.unlessStopped(async () => {
      const seen = await files.look(await this.cloudFilesOf(given, job), job === null ? undefined : await this.jobSource(job));
      if (files !== this.files) return;
      this.seen.set(seen);
      this.step.set('ask');
      const known = this.known();
      if (seen.files.length === 0) this.error.set(this.language.t('app.cloudNoFiles'));
      else if (known === null) return;
      else if (seen.fingerprint === known.fingerprint) await this.start(null);
      else {
        this.seen.set(null);
        this.error.set(this.say('app.cloudOtherFiles', known.name));
      }
    });
    return { jobs, job, seen: this.seen(), system: this.jobSystem() };
  }

  /** The job's source among the drawings it may belong to, else one of its own. */
  private async jobSource({ file: { file } }: FolderJob<SparkLocalFile>): Promise<string> {
    try {
      return (await this.sourceOf()(file.name, new Uint8Array(await file.arrayBuffer()))) ?? newSourceId();
    } catch {
      return newSourceId();
    }
  }

  private async cloudFilesOf(given: readonly SparkLocalFile[], job: FolderJob<SparkLocalFile> | null): Promise<CloudFile[]> {
    const alone = (path: string): boolean => !path.includes('/');
    if (job === null) return given.filter(({ path }) => alone(path) || isCloudFile(path)).map(({ file }) => ({ file }));
    // Loaded on demand: the readers of surveys are not in the app's first bundle.
    const { SurveyUploadService } = await import('../import/survey-upload');
    const survey = await this.injector.get(SurveyUploadService).surveyOf(job.file.file);
    const found = scanFilesOf(job.file, survey, given);
    this.left.set(scansLeftOut(found, this.say));
    this.jobSystem.set(surveySystem(survey));
    const beside = given.filter(({ path }) => alone(path) && !JOB.test(path) && !SCAN.test(path));
    return [...found.scans.map(({ file, station, photographs }) => ({ file: file.file, station, photographs: photographs.map(({ photograph, file: taken }) => ({ photograph, file: taken.file })) })), ...beside.map(({ file }) => ({ file }))];
  }

  /** Makes the tiles of what was seen, of a new cloud or of the known one; false when that failed, which the window says. */
  private async start(cloud: NewCloud | null): Promise<boolean> {
    const [files, seen, known] = [this.files, this.seen(), this.known()];
    if (files === null || seen === null) return false;
    this.step.set('making');
    this.error.set(null);
    this.percent.set(0);
    const progress = (part: number): void => this.percent.set(Math.round(100 * part));
    return this.unlessStopped(async () => {
      if (known !== null) {
        await this.clouds.restore(files, seen, progress);
        this.restored.emit();
      } else if (cloud !== null) this.opened.emit(await this.clouds.create(files, seen, cloud, progress));
      this.close();
    });
  }

  /** What was stopped by the user isn't told, and neither is what comes of files that others took the place of. False when it didn't happen. */
  private async unlessStopped(work: () => Promise<void>): Promise<boolean> {
    const { files } = this;
    try {
      await work();
      return true;
    } catch (error) {
      if (wasStopped(error) || files !== this.files) return false;
      this.error.set(this.textOf(error));
      // The worker stopped with it, so the files have to be given again.
      this.seen.set(null);
      this.step.set('choose');
      return false;
    }
  }

  private textOf(error: unknown): string {
    if (error instanceof CloudFileError) return this.language.t(cloudProblemKey(error.problem));
    if (!(error instanceof CloudRoomError)) return failureText(error, this.language);
    const size = (bytes: number): string => new Intl.NumberFormat(this.language.language(), { maximumFractionDigits: 1 }).format(bytes / 1e9);
    return this.say('app.cloudNoRoom', size(error.needed), size(error.free));
  }
}
