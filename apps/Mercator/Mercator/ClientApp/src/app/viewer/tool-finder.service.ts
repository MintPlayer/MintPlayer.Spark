import { Injectable, signal, type Signal } from '@angular/core';

/** What the page's header needs to offer the tool search: how to open it, and the key that does the same. */
export interface ToolFinderOffer {
  readonly open: () => void;
  /** The key as the user's keymap has it now; empty for none. */
  readonly key: Signal<string>;
}

/** Joins the search box in the page's header (docs/mercator_command_ui_PRD.md D15) to the drawing that is open, which has the tools. */
@Injectable({ providedIn: 'root' })
export class ToolFinderService {
  private readonly current = signal<ToolFinderOffer | null>(null);
  /** The open drawing's offer; null on every other page, where there is nothing to find. */
  readonly offer = this.current.asReadonly();

  /** Offers the search until the returned function is called. Another drawing's later offer stays. */
  provide(offer: ToolFinderOffer): () => void {
    this.current.set(offer);
    return () => this.current.update((now) => (now === offer ? null : now));
  }
}
