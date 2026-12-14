import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { fillText } from '../../fill-text';
import type { UpdateRow } from './library-updates';
import { shownKey } from './linetype-choices';
import type { LibraryDrawing } from './style-library.service';
import { StylePictureComponent } from './style-picture.component';
import type { StylesPage } from './styles-page';

const KINDS = { symbol: 'app.styleKindSymbol', lineStyle: 'app.styleKindLineStyle', pattern: 'app.styleKindPattern' } as const;

/**
 * What "Update from library" is about to change (library update PRD D5): a row for each symbol, line style and pattern of the
 * drawing that looks different in the user's libraries, with its old and its new shape side by side and why it is there. Nothing
 * changes before OK. A symbol no library has gets its replacement by hand (D20).
 */
@Component({
  selector: 'app-library-update-dialog',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsCheckboxComponent,
    BsFormComponent,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsSelectComponent,
    BsSelectOption,
    BsTableComponent,
    FormsModule,
    StylePictureComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './library-update-dialog.component.html',
  styleUrl: './library-update-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LibraryUpdateDialogComponent {
  private readonly lang = inject(SparkLanguageService);

  readonly page = input.required<StylesPage>();

  protected readonly colors = Color;
  protected readonly kinds = KINDS;
  protected readonly updates = computed(() => this.page().updates);
  /** Away while the symbol window is open for one of its rows, and back with what was chosen there. */
  protected readonly open = computed(() => this.updates().open() && !(this.page().pickerOpen() && this.page().pickerPurpose() === 'update'));
  protected readonly all = computed(() => this.updates().tickable().length > 0 && this.updates().tickable().every(({ ticked }) => ticked));
  protected readonly some = computed(() => !this.all() && this.updates().ticked().length > 0);

  protected nameOf({ copy }: UpdateRow): string {
    return shownKey(copy.name);
  }

  protected reasonOf({ reason, matches, chosen }: UpdateRow): string {
    const text = (key: string, ...fills: string[]): string => fillText(this.lang.t(key), ...fills);
    switch (reason) {
      case 'newer':
        return text('app.updateReasonNewer', this.libraryOf(matches[0].drawing));
      case 'found':
        return matches.length === 1 ? text('app.updateReasonFound', this.libraryOf(matches[0].drawing)) : text('app.updateReasonSeveral');
      case 'none':
        return chosen === null ? text('app.updateReasonNone') : text('app.updateReasonChosen', `${this.libraryOf(chosen.drawing)} › ${chosen.item.name}`);
      case 'unknown':
        return text('app.updateReasonUnknown');
    }
  }

  protected libraryOf({ data, folder }: LibraryDrawing): string {
    return folder === null ? data.name : `${data.name} (${folder})`;
  }

  protected optionOf({ drawing, item }: UpdateRow['matches'][number]): string {
    return `${this.libraryOf(drawing)} › ${item.name}`;
  }

  /** A symbol is replaced by hand only when no library has it: this is an update, not a general exchange (D20). */
  protected choosable({ reason, copy }: UpdateRow): boolean {
    return reason === 'none' && copy.kind === 'symbol';
  }
}
