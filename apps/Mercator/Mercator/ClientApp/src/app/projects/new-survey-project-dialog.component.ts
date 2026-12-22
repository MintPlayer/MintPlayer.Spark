import { ChangeDetectionStrategy, Component, computed, inject, output, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { photographsOf, scanFilesOf, type ScanFile } from '@mintplayer/mercator-formats';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsProgressBarComponent } from '@mintplayer/ng-bootstrap/progress-bar';
import { SparkClientObjectFormComponent } from '@mintplayer/ng-spark/client-objects';
import { sparkLocalFileRenderers, type SparkLocalFile } from '@mintplayer/ng-spark/files';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { provideAttributeRenderers } from '@mintplayer/ng-spark/renderers';
import { sparkLanguageParams } from '@mintplayer/ng-spark/routes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { refusedLines, scansLeftOut } from '../clouds/job-scans';
import { CloudRoomError } from '../clouds/point-clouds.service';
import { fillText } from '../fill-text';
import { failureText } from '../pcb/pcb-parts';
import { DrawingFilesService } from '../viewer/files/drawing-files.service';
import { keepPhotographs } from '../viewer/files/keep-photographs';
import { surveySystem } from '../viewer/points/points-file';
import { NewProjectService, type SurveyProjectMade } from './new-project.service';
import { mercatorSurveyActions, type NewSurvey, type SurveyForm } from './survey-object';

/** The project is made, then the cloud of the survey's scans. */
type Making = 'project' | 'cloud' | 'photographs';

/**
 * The form of "New project from a survey…" (docs/mercator_field_data_PRD.md §5, docs/mercator_field_scans_PRD.md D27, D28, D40): a Spark form of the type
 * MercatorSurvey, which lives in the browser. It takes the survey with its code files, or a job with its folder, chosen or dropped; when the files hold
 * several surveys, the user says which. The project gets the drawing, the code library and the cloud of the job's scans. A cloud that fails doesn't undo
 * the project: it is named. The project opens when it is made, unless there is something to know first: that is read here.
 */
@Component({
  selector: 'app-new-survey-project-dialog',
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
  templateUrl: './new-survey-project-dialog.component.html',
  styleUrl: './new-survey-project-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewSurveyProjectDialogComponent {
  readonly closed = output<void>();

  protected readonly colors = Color;
  protected readonly actions = { MercatorSurvey: mercatorSurveyActions };
  private readonly projects = inject(NewProjectService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly lang = inject(SparkLanguageService);
  private readonly drawingFiles = inject(DrawingFilesService);
  private readonly form = viewChild(SparkClientObjectFormComponent);
  private readonly say = (key: string, ...values: readonly (string | number)[]): string => fillText(this.lang.t(key), ...values);

  /** What the form is loaded from: one for as long as the window is open. */
  protected readonly context: SurveyForm = { make: (survey) => this.make(survey), texts: (key) => this.lang.texts(key) };
  protected readonly making = signal<Making | null>(null);
  protected readonly percent = signal(0);
  protected readonly failed = signal<string | null>(null);
  /** The project, once it is there and has something to say. */
  protected readonly made = signal<SurveyProjectMade | null>(null);
  protected readonly canMake = computed(() => this.making() === null && (this.form()?.dirty() ?? false));

  protected close(): void {
    // What is being made is made or undone: the form waits for it.
    if (this.making() === null) this.closed.emit();
  }

  /** The form checks its fields, then hands them to {@link make}. */
  protected save(): void {
    if (this.canMake()) void this.form()?.save();
  }

  protected async openProject(id: string): Promise<void> {
    this.closed.emit();
    await this.router.navigate(['/projects', id], { queryParams: sparkLanguageParams(this.route.snapshot.queryParams) });
  }

  private async make({ name, survey, codeFiles, files }: NewSurvey): Promise<boolean> {
    this.making.set('project');
    this.failed.set(null);
    try {
      const made = await this.projects.makeOfSurvey({ name, survey: survey.file, codeFiles });
      const notes = [...made.notes];
      if (made.survey !== null && made.survey.scans.length > 0) {
        const found = scanFilesOf(survey, made.survey, files);
        notes.push(...scansLeftOut(found, this.say));
        // A job with scans has records, so its drawing's points name its source (field notes PRD D42), and the cloud names it too.
        if (found.scans.length > 0 && made.source !== null) notes.push(...(await this.cloudOf(made, name, found.scans, surveySystem(made.survey), made.source)));
      }
      // Every photograph of the job's folder, kept with the drawing under the job's source (field notes PRD D50).
      const photographs = photographsOf(survey, files).map(({ file }) => file);
      if (photographs.length > 0 && made.source !== null && made.drawing !== null) notes.push(...(await this.photographsKept(made.drawing, made.source, photographs)));
      if (notes.length > 0) this.made.set({ ...made, notes });
      else await this.openProject(made.id);
      return true;
    } catch (error) {
      this.failed.set(fillText(this.lang.t('app.projectNewFailed'), failureText(error, this.lang)));
      return false;
    } finally {
      this.making.set(null);
    }
  }

  /** Keeps the job's photographs with its drawing (D50); a line when some were refused. The project stays all the same. */
  private async photographsKept(drawing: string, source: string, photographs: readonly File[]): Promise<string[]> {
    this.making.set('photographs');
    this.percent.set(0);
    try {
      const { refused } = await keepPhotographs(this.drawingFiles, drawing, source, photographs, (done, of) => this.percent.set(of === 0 ? 100 : Math.round((100 * done) / of)));
      return refused.length === 0 ? [] : [this.say('app.projectNewSurveyPhotographsRefused', refused.length, refused[0].why)];
    } catch (error) {
      return [this.say('app.projectNewSurveyPhotographsRefused', photographs.length, failureText(error, this.lang))];
    }
  }

  /** The cloud of the scans in the project; what there is to say of it, a line each. A cloud that fails is named, and the project stays (D28). */
  private async cloudOf(made: SurveyProjectMade, name: string, scans: readonly ScanFile<SparkLocalFile>[], crs: string, source: string): Promise<string[]> {
    this.making.set('cloud');
    this.percent.set(0);
    try {
      const cloud = { name, crs, source, scans: scans.map(({ file, station, photographs }) => ({ file: file.file, station, photographs: photographs.map(({ photograph, file: taken }) => ({ photograph, file: taken.file })) })) };
      const refused = await this.projects.addSurveyCloud(made.key, cloud, (part) => this.percent.set(Math.round(100 * part)));
      return refusedLines(refused, this.say);
    } catch (error) {
      const why = error instanceof CloudRoomError ? this.say('app.cloudNoRoom', gigabytes(error.needed, this.lang.language()), gigabytes(error.free, this.lang.language())) : failureText(error, this.lang);
      return [this.say('app.projectNewSurveyCloudFailed', why)];
    }
  }
}

const gigabytes = (bytes: number, language: string): string => new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(bytes / 1e9);
