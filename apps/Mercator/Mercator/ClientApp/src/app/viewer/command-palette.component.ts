import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, input, model, output, signal, viewChild } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsInputGroupComponent } from '@mintplayer/ng-bootstrap/input-group';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/** A command as the palette lists it: its id, its name in the user's language, and its aliases. */
export interface PaletteEntry {
  id: string;
  name: string;
  aliases: readonly string[];
  /** The command's first key as the user's keymap shows it (D22); empty when it has none. */
  key?: string;
  /** Its button's icon; none for a command without a button. */
  icon?: string;
  /** Where its button stands, or why it is of no use in this drawing (docs/mercator_command_ui_PRD.md D16). */
  place?: string;
}

/**
 * The command palette (Ctrl+K, D30, PRD §5.34), the search box of the page's header: the tools by what a user calls them (tool-search.ts). A
 * match shows where its button stands, to find it there the next time.
 * The arrows move the choice, Enter runs it, and Escape closes the palette.
 */
@Component({
  selector: 'app-command-palette',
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
  templateUrl: './command-palette.component.html',
  styleUrl: './command-palette.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommandPaletteComponent {
  readonly open = model(false);
  /** The matches for a query, best first. */
  readonly search = input.required<(query: string) => readonly PaletteEntry[]>();
  readonly chosen = output<string>();

  protected readonly colors = Color;
  protected readonly query = signal('');
  protected readonly matches = computed(() => this.search()(this.query()));
  /** The match Enter runs, by its index. */
  protected readonly selected = signal(0);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  constructor() {
    // Each opening starts empty, with the search box focused once the modal has drawn it.
    effect(() => {
      if (!this.open()) return;
      this.query.set('');
      this.selected.set(0);
      setTimeout(() => this.field()?.nativeElement.focus());
    });
  }

  protected type(value: string): void {
    this.query.set(value);
    this.selected.set(0);
  }

  protected key(e: KeyboardEvent): void {
    const count = this.matches().length;
    if (e.key === 'ArrowDown' && count > 0) {
      e.preventDefault();
      this.selected.set((this.selected() + 1) % count);
    } else if (e.key === 'ArrowUp' && count > 0) {
      e.preventDefault();
      this.selected.set((this.selected() - 1 + count) % count);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const entry = this.matches()[this.selected()];
      if (entry !== undefined) this.choose(entry.id);
    }
  }

  protected choose(id: string): void {
    this.open.set(false);
    this.chosen.emit(id);
  }
}
