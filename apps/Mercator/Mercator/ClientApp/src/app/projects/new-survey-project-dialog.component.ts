import { ChangeDetectionStrategy, Component, computed, effect, type ElementRef, inject, output, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { sparkLanguageParams } from '@mintplayer/ng-spark/routes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { isCodeFile } from '../codes/code-library-import.service';
import { fillText } from '../fill-text';
import { drawingNameOf } from '../import/drawing-upload.service';
import { failureText } from '../pcb/pcb-parts';
import { showFiles } from '../viewer/file-field';
import { NewProjectService, type SurveyProjectMade } from './new-project.service';

/**
 * The form of "New project from a survey…" (docs/mercator_field_data_PRD.md §5): the survey and its code file, chosen or dropped, and a name, which is
 * the survey's until the user gives another. The project opens when it is made, unless there is something to know of the survey: that is read here first.
 */
@Component({
  selector: 'app-new-survey-project-dialog',
  imports: [BsAlertComponent, BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, TranslateKeyPipe],
  templateUrl: './new-survey-project-dialog.component.html',
  styleUrl: './new-survey-project-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewSurveyProjectDialogComponent {
  readonly closed = output<void>();

  protected readonly colors = Color;
  private readonly projects = inject(NewProjectService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly lang = inject(SparkLanguageService);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  private readonly files = signal<readonly File[]>([]);
  private readonly survey = computed(() => this.files().find(({ name }) => !isCodeFile(name)));
  private readonly codeFiles = computed(() => this.files().filter(({ name }) => isCodeFile(name)));
  /** The name as the user typed it; null until then. */
  private readonly typed = signal<string | null>(null);
  protected readonly name = computed(() => {
    const survey = this.survey();
    return this.typed() ?? (survey === undefined ? '' : drawingNameOf(survey.name));
  });
  protected readonly working = signal(false);
  protected readonly failed = signal<string | null>(null);
  /** Only code files were given: they are no survey. */
  protected readonly lacksSurvey = computed(() => this.files().length > 0 && this.survey() === undefined);
  /** The project, once it is there and has something to say. */
  protected readonly made = signal<SurveyProjectMade | null>(null);
  protected readonly valid = computed(() => this.name().trim() !== '' && this.survey() !== undefined && !this.working());

  constructor() {
    effect(() => {
      const [field, files] = [this.field(), this.files()];
      if (field !== undefined && files.length > 0) showFiles(field.nativeElement, files);
    });
  }

  protected pick(event: Event): void {
    this.take([...((event.target as HTMLInputElement).files ?? [])]);
  }

  /** Files let go on the form: without this, the browser would leave the page for them. */
  protected drop(event: DragEvent): void {
    event.preventDefault();
    this.take([...(event.dataTransfer?.files ?? [])]);
  }

  protected rename(name: string): void {
    this.typed.set(name);
  }

  protected close(): void {
    // What is being made is made or undone: the form waits for it.
    if (!this.working()) this.closed.emit();
  }

  protected async make(): Promise<void> {
    const survey = this.survey();
    if (!this.valid() || survey === undefined) return;
    this.working.set(true);
    this.failed.set(null);
    try {
      const made = await this.projects.makeOfSurvey({ name: this.name().trim(), survey, codeFiles: this.codeFiles() });
      if (made.notes.length > 0) this.made.set(made);
      else await this.openProject(made.id);
    } catch (error) {
      this.failed.set(fillText(this.lang.t('app.projectNewFailed'), failureText(error, this.lang)));
    } finally {
      this.working.set(false);
    }
  }

  protected async openProject(id: string): Promise<void> {
    this.closed.emit();
    await this.router.navigate(['/projects', id], { queryParams: sparkLanguageParams(this.route.snapshot.queryParams) });
  }

  /** A survey takes the place of the one before it, and so does a code file: the one that is given alone goes with what is here. */
  private take(files: readonly File[]): void {
    if (this.working() || files.length === 0) return;
    const of = (among: readonly File[], codes: boolean): File[] => among.filter(({ name }) => isCodeFile(name) === codes);
    this.files.update((held) => [false, true].flatMap((codes) => (of(files, codes).length > 0 ? of(files, codes) : of(held, codes))));
  }
}
