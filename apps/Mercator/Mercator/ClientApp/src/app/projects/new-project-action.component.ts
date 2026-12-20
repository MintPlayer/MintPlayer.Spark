import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import type { SparkQueryListContext } from '@mintplayer/ng-spark/panels';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { NewProjectDialogComponent } from './new-project-dialog.component';

/**
 * "New project with boards…" on the projects list (docs/mercator_multi_board_PRD.md D29), registered as a query-page action, beside the list's own New,
 * which makes an empty project. Drawn only for a user who may make one. The form is deferred until it is opened.
 */
@Component({
  selector: 'app-new-project-action',
  imports: [BsButtonTypeDirective, NewProjectDialogComponent, TranslateKeyPipe],
  template: `
    @if (visible()) {
      <button type="button" [color]="colors.secondary" [title]="'app.projectNewBoardsTitle' | t" (click)="open.set(true)" data-new-project-open>{{ 'app.projectNewBoards' | t }}</button>
      @if (open()) {
        @defer (on immediate) {
          <app-new-project-dialog (closed)="open.set(false)" />
        }
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewProjectActionComponent {
  readonly context = input.required<SparkQueryListContext>();

  protected readonly colors = Color;
  protected readonly open = signal(false);
  protected readonly visible = computed(() => this.context().query.name === 'My_Projects' && this.context().permissions?.canCreate === true);
}
