import { signal, type Signal } from '@angular/core';

/** How long the command strip stays open after its last message (D11, shortcuts PRD §4.8). */
export const FLASH_MS = 4000;

/**
 * The command strip's flash (D11): while the strip is hidden, a message opens it, and it hides again {@link FLASH_MS}
 * after the last one. One timer, reset by each message, so a burst never stacks. A pointer over the strip or focus in its
 * field holds it open; when that ends, the timer starts again. The flash never focuses anything, so typing goes where it went.
 */
export class CommandStripFlash {
  private readonly shown = signal(false);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private held = false;

  /** Whether the strip is open because of a message. */
  readonly open: Signal<boolean> = this.shown.asReadonly();

  constructor(private readonly delay: number = FLASH_MS) {}

  /** A message was logged while the strip was hidden: show the strip, and (re)start the timer. */
  message(): void {
    this.shown.set(true);
    this.restart();
  }

  /** The pointer is over the strip, or its field has focus (`true`), or neither is any more (`false`). */
  hold(held: boolean): void {
    if (held === this.held) return;
    this.held = held;
    if (held) this.stop();
    else if (this.shown()) this.restart();
  }

  /** The strip is shown some other way (the user opened it, a command prompts): the flash is over. */
  cancel(): void {
    this.stop();
    this.shown.set(false);
  }

  dispose(): void {
    this.stop();
  }

  private restart(): void {
    this.stop();
    if (this.held) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.shown.set(false);
    }, this.delay);
  }

  private stop(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }
}
