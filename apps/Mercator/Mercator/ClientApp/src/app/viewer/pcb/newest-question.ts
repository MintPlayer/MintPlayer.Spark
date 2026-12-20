import { signal } from '@angular/core';

/** Questions of a form that changes faster than it is answered: while one is being answered only the newest waits, for what came between is no longer what the form says. */
export class NewestQuestion<Q, A> {
  /** The last answer, and whether a newer one is being made. */
  readonly answer = signal<A | null>(null);
  readonly busy = signal(false);
  private next: { readonly question: Q } | null = null;

  /** `none`: the question has no answer. The last one stays. */
  constructor(
    private readonly ask: (question: Q) => Promise<A | null>,
    private readonly none: () => void,
  ) {}

  async put(question: Q): Promise<void> {
    this.next = { question };
    if (this.busy()) return;
    this.busy.set(true);
    try {
      while (this.next !== null) {
        const { question: now } = this.next;
        this.next = null;
        const answer = await this.ask(now);
        // Put while this one was answered.
        if (this.next !== null) continue;
        if (answer === null) this.none();
        else this.answer.set(answer);
      }
    } finally {
      this.busy.set(false);
    }
  }
}
