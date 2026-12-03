import { afterNextRender, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, input, output, viewChild } from '@angular/core';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsInputGroupComponent } from '@mintplayer/ng-bootstrap/input-group';
import { Color } from '@mintplayer/ng-bootstrap';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/** Lines the command line shows above its prompt. */
const SHOWN_LINES = 3;

/** Whether a key event's target takes typing itself: a field, or editable text. */
export const typesItself = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/**
 * The command line (D30, PRD §5.34): the last lines, the prompt, and what is typed. Typing anywhere but a field goes
 * into it. Enter submits; Space does too unless a command awaits a point, whose angle may hold spaces (DMS). Escape
 * empties it, and the page ends the command. The ↵ button is Enter for touch.
 */
@Component({
  selector: 'app-command-line',
  imports: [BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, BsInputGroupComponent, TranslateKeyPipe],
  templateUrl: './command-line.component.html',
  styleUrl: './command-line.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommandLineComponent {
  /** The prompt, translated, with its options; null when no command runs. */
  readonly prompt = input<string | null>(null);
  /** What happened, oldest first: the last few show. */
  readonly lines = input<readonly string[]>([]);
  /** Whether a command awaits a point: Space is then typed, not submitted. */
  readonly awaitingPoint = input(false);
  /** Whether a printable key outside a field types here; dynamic input (§5.39) takes the typing when it is on. */
  readonly steer = input(true);
  readonly submitted = output<string>();

  protected readonly colors = Color;
  protected readonly shownLines = SHOWN_LINES;
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      // A printable key outside a field types into the command line, as in AutoCAD: focused now, the key lands there.
      const steer = (e: KeyboardEvent): void => {
        if (!this.steer() || e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || typesItself(e.target)) return;
        this.field().nativeElement.focus();
      };
      document.addEventListener('keydown', steer);
      destroyRef.onDestroy(() => document.removeEventListener('keydown', steer));
    });
  }

  protected key(e: KeyboardEvent): void {
    const field = this.field().nativeElement;
    if (e.key === 'Enter' || (e.key === ' ' && (!this.awaitingPoint() || field.value.trim() === ''))) {
      e.preventDefault();
      this.submit();
    } else if (e.key === 'Escape') {
      field.value = '';
      field.blur();
    }
  }

  protected submit(): void {
    const field = this.field().nativeElement;
    const text = field.value;
    field.value = '';
    this.submitted.emit(text);
  }
}
