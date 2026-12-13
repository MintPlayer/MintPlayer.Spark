import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, input, signal, viewChild } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsInputGroupComponent } from '@mintplayer/ng-bootstrap/input-group';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { pictureOfItem, type StylePicture } from '@mintplayer/mercator-snap';
import { entryMatches } from './entry-match';
import { LibraryUpdateDialogComponent } from './library-update-dialog.component';
import type { LibraryEntry } from './style-library.service';
import { StylePictureComponent } from './style-picture.component';
import type { StylesPage } from './styles-page';

/**
 * The symbol picker of Insert symbol and of the Point tab's Symbol (styles PRD D27, D28), and the dialog of "Update from
 * library" (D25). Both read and write the viewer's `StylesPage`.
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
    LibraryUpdateDialogComponent,
    SparkIconComponent,
    StylePictureComponent,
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
    const first = this.recent();
    return [...first, ...all.filter((entry) => !first.includes(entry))];
  });
  /** Only their names are kept, so of libraries with the same names the first one's symbol is meant. */
  private readonly recent = computed(() => {
    const all = this.page().library.symbols();
    return this.page().library.recent().flatMap((key) => all.find((entry) => entry.key === key) ?? []);
  });
  protected readonly recentCount = computed(() => (this.query().trim() === '' ? this.recent().length : 0));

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

  private readonly pictures = new WeakMap<LibraryEntry, StylePicture>();

  /** The picture of an entry, made once, so the picture component's input stays the same. */
  protected pictureOf(entry: LibraryEntry): StylePicture {
    let picture = this.pictures.get(entry);
    if (picture === undefined) {
      picture = pictureOfItem(entry.item);
      this.pictures.set(entry, picture);
    }
    return picture;
  }

  /** The names that more than one entry has (D9): those rows say which library they are from. */
  private readonly sharedNames = computed(() => {
    const seen = new Set<string>();
    const shared = new Set<string>();
    for (const entry of this.page().library.symbols()) {
      const name = this.nameOf(entry);
      if (seen.has(name)) shared.add(name);
      seen.add(name);
    }
    return shared;
  });

  protected sharesName(entry: LibraryEntry): boolean {
    return this.sharedNames().has(this.nameOf(entry));
  }
}
