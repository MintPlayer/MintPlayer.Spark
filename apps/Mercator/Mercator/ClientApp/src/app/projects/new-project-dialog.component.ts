import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { sparkLanguageParams } from '@mintplayer/ng-spark/routes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { fillText } from '../fill-text';
import { failureText } from '../pcb/pcb-parts';
import { NewProjectService } from './new-project.service';

/** A design may have more boards than this, but nobody begins with them. */
const MOST_BOARDS = 8;

/** The form of "New project with boards…" (docs/mercator_multi_board_PRD.md D29): a name, the number of boards and an enclosure. The project opens when it is made. */
@Component({
  selector: 'app-new-project-dialog',
  imports: [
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
    FormsModule,
    TranslateKeyPipe,
  ],
  templateUrl: './new-project-dialog.component.html',
  styleUrl: './new-project-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewProjectDialogComponent {
  readonly closed = output<void>();

  protected readonly colors = Color;
  private readonly projects = inject(NewProjectService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly lang = inject(SparkLanguageService);

  protected readonly name = signal('');
  protected readonly boards = signal(1);
  protected readonly enclosure = signal(true);
  protected readonly working = signal(false);
  protected readonly failed = signal<string | null>(null);
  protected readonly counts = Array.from({ length: MOST_BOARDS }, (_, at) => at + 1);
  protected readonly valid = computed(() => this.name().trim() !== '' && !this.working());

  protected close(): void {
    // What is being made is made or undone: the form waits for it.
    if (!this.working()) this.closed.emit();
  }

  protected async make(): Promise<void> {
    if (!this.valid()) return;
    this.working.set(true);
    this.failed.set(null);
    try {
      const id = await this.projects.make({ name: this.name().trim(), boards: this.boards(), enclosure: this.enclosure() });
      this.closed.emit();
      await this.router.navigate(['/projects', id], { queryParams: sparkLanguageParams(this.route.snapshot.queryParams) });
    } catch (error) {
      this.failed.set(fillText(this.lang.t('app.projectNewFailed'), failureText(error, this.lang)));
    } finally {
      this.working.set(false);
    }
  }
}
