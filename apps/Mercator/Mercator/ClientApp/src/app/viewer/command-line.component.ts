import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, Injector, input, output, signal, untracked, viewChild } from '@angular/core';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsInputGroupComponent } from '@mintplayer/ng-bootstrap/input-group';
import { BsListGroupComponent, BsListGroupItemComponent } from '@mintplayer/ng-bootstrap/list-group';
import { Color } from '@mintplayer/ng-bootstrap';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';

/** Lines the command line shows above its prompt. */
const SHOWN_LINES = 3;

/**
 * Whether a key event's target keeps the key to itself. A tool window being customized, or a menu of one
 * (docs/mercator_tool_customization_PRD.md D16), keeps every key: Delete there is meant for a button, and would erase the
 * selected shapes. The points window's list keeps only the keys it names (surveying PRD D4), a space as `Space`.
 */
export function keepsKeys(target: EventTarget | null, key = ''): boolean {
  const own = target instanceof Element ? target.closest('[data-own-keys], .button-bar-panel') : null;
  if (own === null) return false;
  const keys = own.getAttribute('data-own-keys') ?? '';
  return keys === '' || keys.split(' ').includes(key === ' ' ? 'Space' : key);
}

// Whether the target is a field that takes this key. A checkbox takes a space only: after a click on one, Ctrl+Z and a typed
// command are the drawing's, as they are after a click on a button.
const isField = (target: HTMLElement, key: string): boolean =>
  target instanceof HTMLInputElement && target.type === 'checkbox' ? key === ' ' : /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);

/** Whether a key event's target takes typing itself: a field, editable text, or what keeps every key. */
export const typesItself = (target: EventTarget | null, key = ''): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || isField(target, key) || keepsKeys(target));

/** A suggestion (§5.54): what choosing it submits, its name, and what to type for it (an alias). */
export interface CommandSuggestion {
  readonly value: string;
  readonly label: string;
  readonly hint: string;
  /** Listed only once its hint is being typed, not with nothing typed: `/n` at every point prompt (point-on-shape PRD D16). */
  readonly typedOnly?: boolean;
}

/** The running command's options that match what is typed; with nothing typed, all but the typed-only ones. */
export function optionsFor(options: readonly CommandSuggestion[], text: string): readonly CommandSuggestion[] {
  const typed = text.trim().toUpperCase();
  return typed === ''
    ? options.filter((o) => o.typedOnly !== true)
    : options.filter((o) => o.hint.toUpperCase().startsWith(typed) || o.label.toUpperCase().startsWith(typed));
}

/**
 * The command line (D30, PRD §5.34), shown on demand (§5.54): the last lines, the prompt, and what is typed. Typing
 * anywhere but a field goes into it, and shows it. Enter submits; Space does too unless a command awaits a point, whose
 * angle may hold spaces (DMS). Escape empties it, and the page ends the command; with no command and nothing typed, it
 * hides the strip, as a click outside it does. The ↵ button is Enter for touch.
 *
 * Suggestions (§5.54): the commands matching what is typed, or the running command's options. ↓ and ↑ move through
 * them, Tab takes one into the field, and Enter or a click runs it; Enter runs what is typed when none is chosen.
 *
 * Hidden, the strip keeps its field in the page, out of sight but focusable: a key typed outside a field lands in it
 * as the strip shows, as it did when the strip always showed.
 */
@Component({
  selector: 'app-command-line',
  imports: [
    BsButtonTypeDirective,
    BsFormComponent,
    BsFormControlDirective,
    BsInputGroupComponent,
    BsListGroupComponent,
    BsListGroupItemComponent,
    SparkIconComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './command-line.component.html',
  styleUrl: './command-line.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.collapsed]': '!shown()',
    '(pointerenter)': 'hover(true)',
    '(pointerleave)': 'hover(false)',
    '(focusin)': 'focus(true)',
    '(focusout)': 'focus(false)',
  },
})
export class CommandLineComponent {
  /** Whether the strip shows (§5.54): the page's to decide. */
  readonly shown = input(true);
  /** The prompt, translated, with its options; null when no command runs. */
  readonly prompt = input<string | null>(null);
  /** The running command's options, as suggestions: typed by their aliases. */
  readonly options = input<readonly CommandSuggestion[]>([]);
  /** What is typed, as the commands that match it, best first; asked while no command runs. */
  readonly suggest = input<(text: string) => readonly CommandSuggestion[]>(() => []);
  /** Focuses the field each time it changes (the toolbar's button). */
  readonly focusRequest = input(0);
  /** What happened, oldest first: the last few show. */
  readonly lines = input<readonly string[]>([]);
  /** Whether a command awaits a point: Space is then typed, not submitted. */
  readonly awaitingPoint = input(false);
  /** Whether a printable key outside a field types here; dynamic input (§5.39) takes the typing when it is on. */
  readonly steer = input(true);
  readonly submitted = output<string>();
  /** The user typed here: the page keeps the strip shown after the command ends (§5.54). */
  readonly opened = output<void>();
  /** A click outside the strip, or Escape on an empty field, with no command running: the page hides it. */
  readonly dismissed = output<void>();
  /** The pointer is over the strip or its field has focus: a strip shown for a message stays open (D11). */
  readonly held = output<boolean>();
  /** The (i) button: how the command line works. */
  readonly help = output<void>();

  protected readonly colors = Color;
  protected readonly shownLines = SHOWN_LINES;
  /** What is typed, as the field holds it. */
  protected readonly text = signal('');
  /** The suggestion ↓ and ↑ chose; -1 for none, and Enter then runs what is typed. */
  protected readonly chosen = signal(-1);
  protected readonly suggestions = computed<readonly CommandSuggestion[]>(() => {
    if (this.prompt() !== null) return optionsFor(this.options(), this.text());
    return this.text().trim() === '' ? [] : this.suggest()(this.text());
  });
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    const destroyRef = inject(DestroyRef);
    const injector = inject(Injector);
    afterNextRender(() => {
      // A printable key outside a field types into the command line, as in AutoCAD: focused now, the key lands there.
      const steer = (e: KeyboardEvent): void => {
        if (!this.steer() || e.defaultPrevented || e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || typesItself(e.target, e.key)) return;
        this.field().nativeElement.focus();
        this.opened.emit();
      };
      // A press outside the strip hides it while no command runs; the toolbar's button toggles it itself.
      const outside = (e: PointerEvent): void => {
        if (!this.shown() || this.prompt() !== null) return;
        const target = e.target;
        if (target instanceof Node && this.host.nativeElement.contains(target)) return;
        if (target instanceof Element && target.closest('[data-viewer-command-toggle]') !== null) return;
        this.dismiss();
      };
      document.addEventListener('keydown', steer);
      document.addEventListener('pointerdown', outside, true);
      destroyRef.onDestroy(() => {
        document.removeEventListener('keydown', steer);
        document.removeEventListener('pointerdown', outside, true);
      });
    });
    // The toolbar's button asks for the field: once the strip shows, it is focused.
    effect(() => {
      if (this.focusRequest() === 0) return;
      afterNextRender({ write: () => this.field().nativeElement.focus() }, { injector });
    });
    // Hidden, the strip lets go of the focus and of what was typed: the next key typed outside a field shows it again.
    effect(() => {
      if (this.shown()) return;
      untracked(() => {
        this.reset();
        this.hovered = false;
        this.focused = false;
        this.held.emit(false);
      });
    });
    // A new list of suggestions starts with none chosen.
    effect(() => {
      this.suggestions();
      untracked(() => this.chosen.set(-1));
    });
  }

  private hovered = false;
  private focused = false;

  protected hover(on: boolean): void {
    this.hovered = on;
    this.held.emit(this.hovered || this.focused);
  }

  protected focus(on: boolean): void {
    this.focused = on;
    this.held.emit(this.hovered || this.focused);
  }

  protected input(): void {
    this.text.set(this.field().nativeElement.value);
  }

  protected key(e: KeyboardEvent): void {
    const field = this.field().nativeElement;
    const suggestions = this.suggestions();
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && suggestions.length > 0) {
      e.preventDefault();
      // From none, ↓ takes the first and ↑ the last; past either end, none again.
      const next = this.chosen() + (e.key === 'ArrowDown' ? 1 : -1);
      this.chosen.set(next < -1 ? suggestions.length - 1 : next >= suggestions.length ? -1 : next);
    } else if (e.key === 'Tab' && suggestions.length > 0) {
      e.preventDefault();
      // Its alias, or its id for a command without one: never an empty field, which Enter would take for the last command.
      const taken = suggestions[Math.max(0, this.chosen())];
      const filled = taken.hint !== '' ? taken.hint : taken.value;
      field.value = filled;
      this.text.set(filled);
    } else if (e.key === 'Enter' || (e.key === ' ' && (!this.awaitingPoint() || field.value.trim() === ''))) {
      e.preventDefault();
      const chosen = this.chosen();
      if (chosen >= 0 && chosen < suggestions.length) this.take(suggestions[chosen]);
      else this.submit();
    } else if (e.key === 'Escape') {
      if (field.value === '' && this.prompt() === null) {
        this.dismiss();
        return;
      }
      field.value = '';
      this.text.set('');
      field.blur();
    }
  }

  /** A suggestion clicked, or chosen and Entered: it runs, as if typed. */
  protected take(suggestion: CommandSuggestion): void {
    this.clear();
    this.submitted.emit(suggestion.value);
  }

  protected submit(): void {
    const text = this.field().nativeElement.value;
    this.clear();
    this.submitted.emit(text);
  }

  private clear(): void {
    this.field().nativeElement.value = '';
    this.text.set('');
  }

  private reset(): void {
    this.clear();
    const field = this.field().nativeElement;
    if (document.activeElement === field) field.blur();
  }

  /** Asks the page to hide the strip; hidden, it lets go of what was typed (the `shown` effect). The page may keep it. */
  private dismiss(): void {
    this.dismissed.emit();
  }
}
