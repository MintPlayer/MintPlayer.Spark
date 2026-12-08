import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, input, signal, viewChild } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsInputGroupComponent } from '@mintplayer/ng-bootstrap/input-group';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { entryMatches } from './entry-match';
import type { LibraryEntry } from './style-library.service';
import type { StylesPage } from './styles-page';

/**
 * The symbol picker of Insert symbol and of the Point tab's Symbol (styles PRD D27, D28), and the list "update from
 * library" shows before it replaces the older copies (D25). Both read and write the viewer's `StylesPage`.
 */
@Component({
  selector: 'app-styles-dialogs',
  imports: [
    BsButtonTypeDirective,
    BsFormComponent,
    BsFormControlDirective,
    BsInputGroupComponent,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsTableComponent,
    SparkIconComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './styles-dialogs.component.html',
  styleUrl: './styles-dialogs.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StylesDialogsComponent {
  readonly page = input.required<StylesPage>();

  protected readonly colors = Color;
  protected readonly query = signal('');
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  /** The symbols that match, the recent ones first when there is no search. */
  protected readonly matches = computed<readonly LibraryEntry[]>(() => {
    const page = this.page();
    const all = page.library.symbols();
    const query = this.query().trim();
    if (query !== '') return all.filter((entry) => entryMatches(entry, query));
    const recent = page.library.recent();
    const first = recent.map((key) => all.find((entry) => entry.key === key)).filter((entry): entry is LibraryEntry => entry !== undefined);
    return [...first, ...all.filter((entry) => !recent.includes(entry.key))];
  });
  protected readonly recentCount = computed(() => (this.query().trim() === '' ? this.page().library.recent().filter((key) => this.page().library.entry(key) !== undefined).length : 0));

  constructor() {
    // Each opening starts with an empty search, focused once the modal has drawn it.
    effect(() => {
      if (!this.page().pickerOpen()) return;
      this.query.set('');
      setTimeout(() => this.field()?.nativeElement.focus());
    });
  }

  protected keyDown(event: KeyboardEvent): void {
    const first = this.matches()[0];
    if (event.key === 'Enter' && first !== undefined) {
      event.preventDefault();
      this.page().choose(first);
    }
  }

  protected nameOf(entry: LibraryEntry): string {
    return `${entry.item.group} › ${entry.item.name}`;
  }
}
