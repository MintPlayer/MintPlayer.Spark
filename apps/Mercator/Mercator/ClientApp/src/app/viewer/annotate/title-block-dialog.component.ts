import { ChangeDetectionStrategy, Component, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { SelectedEntity, TitleBlockAnswer, TitleBlockCandidate } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { AnnotationHost } from './annotation-host';

/** A line of the list as the user edits it. */
interface Line {
  readonly candidate: TitleBlockCandidate;
  ticked: boolean;
  name: string;
}

/** The answer of the list: the ticked texts with the names they got; null when nothing is ticked or a name is missing or twice. */
export function titleBlockAnswer(name: string, lines: readonly { readonly candidate: TitleBlockCandidate; readonly ticked: boolean; readonly name: string }[]): TitleBlockAnswer | null {
  const ticked = lines.filter((line) => line.ticked);
  const names = ticked.map((line) => line.name.trim().toUpperCase());
  if (ticked.length === 0 || name.trim() === '' || names.some((tag) => tag === '' || /\s/.test(tag)) || new Set(names).size !== names.length) return null;
  return {
    name: name.trim(),
    fields: ticked.map((line) => ({ handle: line.candidate.handle, name: line.name.trim(), field: line.candidate.field === null ? null : { kind: line.candidate.field, format: null } })),
  };
}

/**
 * TITLEBLOCK's list (annotation PRD D11, D24): the texts of the selected sheet drawing, each with the name it gets, and the ones the
 * user ticks become the block's attributes. A scale or a date is proposed as a field that fills itself in.
 */
@Component({
  selector: 'app-title-block-dialog',
  imports: [BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsFormControlDirective, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, BsTableComponent, FormsModule, TranslateKeyPipe],
  templateUrl: './title-block-dialog.component.html',
  styleUrl: './title-block-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TitleBlockDialogComponent {
  readonly open = input.required<boolean>();
  readonly data = input<{ readonly entities: readonly SelectedEntity[] } | undefined>(undefined);
  readonly host = input.required<AnnotationHost>();
  readonly submitted = output<TitleBlockAnswer>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly lines = signal<readonly Line[] | null>(null);
  protected readonly blockName = signal('TitleBlock');

  constructor() {
    effect(() => {
      const data = this.data();
      if (!this.open() || data === undefined) return;
      untracked(() => {
        this.lines.set(null);
        void this.host()
          .ask({ kind: 'sheetTexts', entities: data.entities })
          .then((answer) => this.lines.set(answer.candidates.map((candidate) => ({ candidate, ticked: candidate.field !== null, name: candidate.name }))));
      });
    });
  }

  protected tick(index: number, ticked: boolean): void {
    this.lines.update((lines) => lines?.map((line, i) => (i === index ? { ...line, ticked } : line)) ?? null);
  }

  protected rename(index: number, name: string): void {
    this.lines.update((lines) => lines?.map((line, i) => (i === index ? { ...line, name } : line)) ?? null);
  }

  protected answer(): TitleBlockAnswer | null {
    return titleBlockAnswer(this.blockName(), this.lines() ?? []);
  }

  protected apply(): void {
    const answer = this.answer();
    if (answer !== null) this.submitted.emit(answer);
  }
}
