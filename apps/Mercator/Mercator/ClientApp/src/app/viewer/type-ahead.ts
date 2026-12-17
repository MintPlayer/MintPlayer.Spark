/** What the type-ahead reads of a running command: whether it ended, and the request it waits on. */
export interface TypeAheadCommand {
  readonly done: boolean;
  readonly request: { readonly kind: string } | null;
}

/**
 * Whether a line typed now is held for the command's next prompt: the command runs, and waits on the page, between two prompts or
 * at a request the page answers itself (a form, or a question to the worker, as ROUTE's board before each track). Such a request
 * takes no typed line (it ignores Enter and has no options), so a line typed there was lost before (PR #870).
 */
export const holdsTypedLine = (command: TypeAheadCommand | null): boolean =>
  command !== null && !command.done && (command.request === null || command.request.kind === 'dialog');

/**
 * The lines typed ahead of a command, in order (AutoCAD's type-ahead): each answers its next prompt; what is left when it ends is the
 * page's own input (`leftover`); Escape drops them.
 */
export class TypeAhead {
  private lines: string[] = [];

  get size(): number {
    return this.lines.length;
  }

  hold(line: string): void {
    this.lines.push(line);
  }

  /** The oldest line, taken out; undefined when none waits. */
  next(): string | undefined {
    return this.lines.shift();
  }

  /**
   * The oldest line left when the command ended, for the page: empty lines before it are dropped. An empty line answered a prompt of
   * the command ("Enter to finish"); at the page it would run the last command again, which is what PR #870's E2E saw HLABEL do.
   */
  leftover(): string | undefined {
    let line = this.lines.shift();
    while (line !== undefined && line.trim() === '') line = this.lines.shift();
    return line;
  }

  clear(): void {
    this.lines = [];
  }
}
