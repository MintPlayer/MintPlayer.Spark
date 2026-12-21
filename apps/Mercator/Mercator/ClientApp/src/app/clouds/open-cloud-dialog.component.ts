import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CLOUD_EXTENSIONS, CloudFileError } from '@mintplayer/mercator-cloud';
import { crsName, PROJECTED_CRS } from '@mintplayer/mercator-core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsProgressBarComponent } from '@mintplayer/ng-bootstrap/progress-bar';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { fillText } from '../fill-text';
import { failureText } from '../pcb/pcb-parts';
import type { SeenCloud } from './cloud.protocol';
import { cloudProblemKey, CloudRoomError, PointCloudsService, wasStopped, type CloudFiles } from './point-clouds.service';

/** A cloud that has a document already, whose points aren't in this browser. */
export interface KnownCloud {
  readonly name: string;
  readonly fingerprint: string;
}

/** The files are chosen; looked into; ready to be opened; and made into tiles. */
type Step = 'choose' | 'looking' | 'ask' | 'making';

const UNITS: readonly { readonly metres: number; readonly label: string }[] = [
  { metres: 1, label: 'app.cloudUnitMetre' },
  { metres: 0.001, label: 'app.cloudUnitMillimetre' },
  { metres: 0.3048, label: 'app.cloudUnitFoot' },
  { metres: 1200 / 3937, label: 'app.cloudUnitSurveyFoot' },
];

/** Files that are left out are named, but not hundreds of them. */
const NAMED = 5;

const baseOf = (name: string): string => name.replace(/(?:\.copc)?\.[^.]*$/iu, '');

/** The file's name, or what the names of several begin with. */
export function cloudNameOf(names: readonly string[]): string {
  const all = names.map(baseOf);
  if (all.length === 0) return '';
  let same = all[0];
  for (const name of all) while (!name.startsWith(same)) same = same.slice(0, -1);
  // Without what stands between the name and a number.
  if (all.length > 1) same = same.replace(/[\s\-_.(\d]+$/u, '');
  return same.length > 2 ? same : all[0];
}

/**
 * Opens the files of a point cloud (docs/mercator_point_clouds_PRD.md D1, D2, D8, D9): any number of them make one cloud. Its points stay in this browser, as
 * tiles, and the server gets a document that says what is known of it. On another computer the same files are asked for again.
 */
@Component({
  selector: 'app-open-cloud-dialog',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsFormComponent,
    BsFormControlDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsProgressBarComponent,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    TranslateKeyPipe,
  ],
  templateUrl: './open-cloud-dialog.component.html',
  styleUrl: './open-cloud-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OpenCloudDialogComponent {
  private readonly clouds = inject(PointCloudsService);
  private readonly language = inject(SparkLanguageService);

  readonly open = model(false);
  /** Whose files are asked for again; null to open a new one. */
  readonly known = input<KnownCloud | null>(null);
  /** A new cloud has its document. */
  readonly opened = output<{ readonly id: string; readonly key: string }>();
  /** The points of the known one are in this browser. */
  readonly restored = output();

  protected readonly colors = Color;
  protected readonly accept = CLOUD_EXTENSIONS.join();
  protected readonly units = UNITS;
  protected readonly possible = this.clouds.possible;

  protected readonly step = signal<Step>('choose');
  protected readonly seen = signal<SeenCloud | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly percent = signal(0);
  protected readonly name = signal('');
  protected readonly crs = signal<string | null>(null);
  protected readonly unit = signal(1);
  private files: CloudFiles | null = null;

  protected readonly systems = computed(() => {
    const said = this.seen()?.system.crs ?? null;
    return [...new Set([...Object.keys(PROJECTED_CRS), ...(said === null ? [] : [said])])].map((code) => ({ code, name: crsName(code) }));
  });
  /** Where the system that is filled in comes from; while it is another one, the user says so. */
  protected readonly systemFrom = computed(() => {
    const system = this.seen()?.system;
    if (system === undefined || (system.crs !== null && system.crs !== this.crs())) return null;
    return { file: 'app.cloudSystemFile', note: 'app.cloudSystemNote', place: 'app.cloudSystemPlace', none: 'app.cloudSystemNone' }[system.from ?? 'none'];
  });
  protected readonly found = computed(() => {
    const seen = this.seen();
    if (seen === null || seen.files.length === 0) return null;
    const points = new Intl.NumberFormat(this.language.language(), { notation: 'compact', maximumFractionDigits: 1 }).format(seen.points);
    return fillText(this.language.t('app.cloudFound'), seen.files.length, points);
  });
  protected readonly refused = computed(() => {
    const refused = this.seen()?.refused ?? [];
    return refused.slice(0, NAMED).map(({ name, problem }) => `${name}: ${this.language.t(cloudProblemKey(problem))}`);
  });
  protected readonly more = computed(() => {
    const more = (this.seen()?.refused.length ?? 0) - NAMED;
    return more > 0 ? fillText(this.language.t('app.cloudRefusedMore'), more) : null;
  });
  protected readonly ready = computed(() => this.step() === 'ask' && this.found() !== null && (this.known() !== null || this.name().trim() !== ''));

  constructor() {
    effect(() => {
      if (!this.open()) untracked(() => this.reset());
    });
    inject(DestroyRef).onDestroy(() => this.files?.close());
  }

  protected say(key: string, ...values: readonly unknown[]): string {
    return fillText(this.language.t(key), ...values);
  }

  protected pick(event: Event): void {
    void this.look([...((event.target as HTMLInputElement).files ?? [])]);
  }

  protected drop(event: DragEvent): void {
    event.preventDefault();
    if (this.step() !== 'making') void this.look([...(event.dataTransfer?.files ?? [])]);
  }

  protected close(): void {
    this.open.set(false);
  }

  private reset(): void {
    this.files?.close();
    this.files = null;
    this.seen.set(null);
    this.error.set(null);
    this.step.set('choose');
  }

  private async look(chosen: readonly File[]): Promise<void> {
    if (chosen.length === 0) return;
    this.reset();
    this.step.set('looking');
    const files = (this.files = this.clouds.files());
    await this.unlessStopped(async () => {
      const seen = await files.look(chosen);
      this.seen.set(seen);
      this.name.set(cloudNameOf(seen.files.map(({ name }) => name)));
      this.crs.set(seen.system.crs);
      this.unit.set(seen.system.unit);
      this.step.set('ask');
      const known = this.known();
      if (seen.files.length === 0) this.error.set(this.language.t('app.cloudNoFiles'));
      else if (known === null) return;
      else if (seen.fingerprint === known.fingerprint) await this.start();
      else {
        this.seen.set(null);
        this.error.set(this.say('app.cloudOtherFiles', known.name));
      }
    });
  }

  protected start(): Promise<void> {
    const [files, seen, known] = [this.files, this.seen(), this.known()];
    if (files === null || seen === null) return Promise.resolve();
    this.step.set('making');
    this.error.set(null);
    this.percent.set(0);
    const progress = (part: number): void => this.percent.set(Math.round(100 * part));
    return this.unlessStopped(async () => {
      if (known !== null) {
        await this.clouds.restore(files, seen, progress);
        this.restored.emit();
      } else this.opened.emit(await this.clouds.create(files, seen, { name: this.name().trim(), crs: this.crs(), unit: this.unit() }, progress));
      this.close();
    });
  }

  /** What was stopped by the user isn't told, and neither is what comes of files that others took the place of. */
  private async unlessStopped(work: () => Promise<void>): Promise<void> {
    const { files } = this;
    try {
      await work();
    } catch (error) {
      if (wasStopped(error) || files !== this.files) return;
      this.error.set(this.textOf(error));
      // The worker stopped with it, so the files have to be chosen again.
      this.seen.set(null);
      this.step.set('choose');
    }
  }

  private textOf(error: unknown): string {
    if (error instanceof CloudFileError) return this.language.t(cloudProblemKey(error.problem));
    if (!(error instanceof CloudRoomError)) return failureText(error, this.language);
    const size = (bytes: number): string => new Intl.NumberFormat(this.language.language(), { maximumFractionDigits: 1 }).format(bytes / 1e9);
    return this.say('app.cloudNoRoom', size(error.needed), size(error.free));
  }
}
