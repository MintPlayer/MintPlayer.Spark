import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { fillText } from '../fill-text';
import type { LibraryChoice, LibraryQuestion } from '../import/library-replace';

/**
 * The question an upload of a library asks when a style drawing of the user's has the name of one of its groups (library update
 * PRD D8, Q1, Q2): Replace, Keep both or Cancel, once per file. It names the libraries about to be replaced, and offers to
 * remove the items the file does not hold, with a tick that is off. Closing the window is Cancel.
 */
@Component({
  selector: 'app-library-replace-dialog',
  imports: [BsAlertComponent, BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, TranslateKeyPipe],
  templateUrl: './library-replace-dialog.component.html',
  styleUrl: './library-replace-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LibraryReplaceDialogComponent {
  private readonly lang = inject(SparkLanguageService);

  /** The question being asked, or null while the window is closed. */
  readonly question = input<LibraryQuestion | null>(null);
  readonly answered = output<LibraryChoice>();

  protected readonly colors = Color;
  /** The tick: off whenever a question opens (Q2). */
  protected readonly remove = signal(false);

  protected readonly lead = computed(() => {
    const libraries = this.question()?.libraries ?? [];
    return libraries.length === 1
      ? fillText(this.lang.t('app.uploadReplaceLeadOne'), libraries[0].name)
      : fillText(this.lang.t('app.uploadReplaceLeadMany'), libraries.map((library) => library.name).join(', '));
  });
  /** Which of several style drawings of one name is the one replaced (F3): the newest. */
  protected readonly duplicated = computed(() => {
    const names = (this.question()?.libraries ?? []).filter((library) => library.duplicates).map((library) => library.name);
    return names.length === 0 ? null : fillText(this.lang.t('app.uploadReplaceDuplicates'), names.join(', '));
  });
  /** The libraries that hold items the file does not, each with the names. */
  protected readonly absent = computed(() =>
    (this.question()?.libraries ?? []).filter((library) => library.absent.length > 0).map((library) => ({ name: library.name, names: library.absent.join(', ') })),
  );
  protected readonly absentCount = computed(() => (this.question()?.libraries ?? []).reduce((sum, library) => sum + library.absent.length, 0));
  protected readonly removeLabel = computed(() => {
    const count = this.absentCount();
    return count === 1 ? this.lang.t('app.uploadReplaceRemoveOne') : fillText(this.lang.t('app.uploadReplaceRemove'), count);
  });

  constructor() {
    effect(() => {
      if (this.question() !== null) untracked(() => this.remove.set(false));
    });
  }

  protected replace(): void {
    this.answered.emit({ action: 'replace', remove: this.remove() && this.absentCount() > 0 });
  }

  protected keepBoth(): void {
    this.answered.emit({ action: 'both' });
  }

  protected cancel(): void {
    this.answered.emit({ action: 'cancel' });
  }
}
