import { ChangeDetectionStrategy, Component, effect, input, output, signal, untracked } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/**
 * "Comment…" on the shape menu (styles PRD D13, D42): one text for the whole selection, which the viewer sets as one edit.
 * `text` is what the selection shares, shown to start from.
 */
@Component({
  selector: 'app-comment-dialog',
  imports: [BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, TranslateKeyPipe],
  templateUrl: './comment-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommentDialogComponent {
  readonly open = input.required<boolean>();
  readonly text = input('');
  readonly submitted = output<string>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly value = signal('');

  constructor() {
    // Each time the dialog opens it starts from what the selection holds.
    effect(() => {
      if (this.open()) untracked(() => this.value.set(this.text()));
    });
  }

  protected typed(e: Event): void {
    this.value.set((e.target as HTMLTextAreaElement).value);
  }

  protected apply(): void {
    this.submitted.emit(this.value());
  }
}
