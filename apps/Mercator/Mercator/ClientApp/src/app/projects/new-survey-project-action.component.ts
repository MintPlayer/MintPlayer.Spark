import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import type { SparkQueryListContext } from '@mintplayer/ng-spark/panels';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { DrawingUploadService } from '../import/drawing-upload.service';
import { NewSurveyProjectDialogComponent } from './new-survey-project-dialog.component';

/**
 * "New project from a survey…" on the projects list (docs/mercator_field_data_PRD.md §5), registered as a query-page action beside "New project with
 * boards…". Drawn only for a user who may make a project, in a browser that can read a file into a drawing. The form is deferred until it is opened.
 */
@Component({
  selector: 'app-new-survey-project-action',
  imports: [BsButtonTypeDirective, NewSurveyProjectDialogComponent, TranslateKeyPipe],
  template: `
    @if (visible()) {
      <button type="button" [color]="colors.secondary" [title]="'app.projectNewSurveyTitle' | t" (click)="open.set(true)" data-new-survey-project-open>{{ 'app.projectNewSurvey' | t }}</button>
      @if (open()) {
        @defer (on immediate) {
          <app-new-survey-project-dialog (closed)="open.set(false)" />
        }
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewSurveyProjectActionComponent {
  readonly context = input.required<SparkQueryListContext>();

  protected readonly colors = Color;
  protected readonly open = signal(false);
  private readonly canImport = inject(DrawingUploadService).supported();
  protected readonly visible = computed(() => this.canImport && this.context().query.name === 'My_Projects' && this.context().permissions?.canCreate === true);
}
